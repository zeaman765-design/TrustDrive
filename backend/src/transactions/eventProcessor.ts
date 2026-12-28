import { Interface, getAddress, isAddress } from 'ethers';
import { env, type Env } from '../config/env.js';
import {
  BlockchainConfigError,
  BlockchainConnectionError,
  TRUSTDRIVE_LICENSING_ABI,
  createJsonRpcProvider,
  resolveContractAddress,
  sanitizeBlockchainError,
  withTimeout,
} from '../blockchain/index.js';
import type { Prisma } from '../../generated/prisma/client.js';
import {
  TransactionValidationError,
  collectEnvSecrets,
  isPrismaUniqueConstraintError,
  toJsonValue,
  type BlockchainEventRecord,
  type EventProcessorDbClient,
  type EventProcessorDbModels,
  type EventProviderLike,
  type TransactionLogLike,
} from './types.js';

const DEFAULT_TIMEOUT_MS = 30_000;
const DEFAULT_MAX_BLOCK_RANGE = 10;
const DEFAULT_CONFIRMATION_LAG = 0;

const trustDriveInterface = new Interface(TRUSTDRIVE_LICENSING_ABI);

export interface ParsedTrustDriveEvent {
  eventName: string;
  signature: string;
  contractAddress: string;
  txHash: string;
  logIndex: number;
  blockNumber: bigint;
  blockHash: string;
  args: Record<string, unknown>;
  payload: Prisma.InputJsonValue;
}

export interface ParseTrustDriveLogsResult {
  parsed: ParsedTrustDriveEvent[];
  ignoredCount: number;
}

export interface ProcessEventsOptions {
  db: EventProcessorDbClient;
  provider?: EventProviderLike;
  contractAddress?: string;
  chainId?: number;
  fromBlock?: number | bigint;
  toBlock?: number | bigint;
  initialFromBlock?: number | bigint;
  confirmationLag?: number;
  maxBlockRange?: number;
  timeoutMs?: number;
  env?: Partial<Env>;
  rpcUrl?: string;
  now?: () => Date;
  clock?: () => Date;
  onEvent?: (
    event: BlockchainEventRecord,
    parsed: ParsedTrustDriveEvent,
    db: EventProcessorDbModels
  ) => Promise<void> | void;
}

export interface ProcessEventsResult {
  chainId: number;
  contractAddress: string;
  fromBlock: bigint;
  toBlock: bigint;
  fetchedLogs: number;
  insertedCount: number;
  duplicateCount: number;
  ignoredCount: number;
  lastProcessedBlock: bigint | null;
}

function parseBlockNumber(value: unknown, fieldName = 'blockNumber'): bigint {
  if (typeof value === 'bigint') {
    if (value < 0n) {
      throw new TransactionValidationError(
        `${fieldName} must be a non-negative integer.`,
        'INVALID_BLOCK_NUMBER'
      );
    }
    return value;
  }

  if (
    typeof value === 'number' &&
    Number.isSafeInteger(value) &&
    value >= 0
  ) {
    return BigInt(value);
  }

  throw new TransactionValidationError(
    `${fieldName} must be a non-negative safe integer or bigint.`,
    'INVALID_BLOCK_NUMBER'
  );
}

function validateNonNegativeInt(value: unknown, fieldName: string): number {
  if (
    typeof value !== 'number' ||
    !Number.isSafeInteger(value) ||
    value < 0
  ) {
    throw new TransactionValidationError(
      `${fieldName} must be a non-negative safe integer.`,
      'INVALID_EVENT_PROCESSOR_CONFIG'
    );
  }
  return value;
}

function validatePositiveInt(value: unknown, fieldName: string): number {
  if (
    typeof value !== 'number' ||
    !Number.isSafeInteger(value) ||
    value <= 0
  ) {
    throw new TransactionValidationError(
      `${fieldName} must be a positive safe integer.`,
      'INVALID_EVENT_PROCESSOR_CONFIG'
    );
  }
  return value;
}

function normalizeContractAddressFilter(contractAddress: string): string {
  if (
    typeof contractAddress !== 'string' ||
    !isAddress(contractAddress.trim())
  ) {
    throw new TransactionValidationError(
      'contractAddress must be a valid Ethereum address.',
      'INVALID_CONTRACT_ADDRESS'
    );
  }
  return getAddress(contractAddress.trim());
}

function normalizeDecodedArg(value: unknown): unknown {
  if (
    typeof value === 'object' &&
    value !== null &&
    (value as { _isIndexed?: unknown })._isIndexed === true &&
    typeof (value as { hash?: unknown }).hash === 'string'
  ) {
    return (value as { hash: string }).hash;
  }

  if (Array.isArray(value)) {
    return value.map((item) => normalizeDecodedArg(item));
  }

  return value;
}

export function resolveLogIndex(log: TransactionLogLike): number {
  const rawIndex = typeof log.index === 'number' ? log.index : log.logIndex;
  if (
    typeof rawIndex !== 'number' ||
    !Number.isSafeInteger(rawIndex) ||
    rawIndex < 0
  ) {
    throw new TransactionValidationError(
      'Event log is missing a valid non-negative integer index/logIndex.',
      'INVALID_LOG_INDEX'
    );
  }
  return rawIndex;
}

export function sortEventLogs<T extends TransactionLogLike>(
  logs: readonly T[]
): T[] {
  return [...logs].sort((a, b) => {
    const blockA = parseBlockNumber(a.blockNumber, 'log.blockNumber');
    const blockB = parseBlockNumber(b.blockNumber, 'log.blockNumber');
    if (blockA < blockB) {
      return -1;
    }
    if (blockA > blockB) {
      return 1;
    }
    return resolveLogIndex(a) - resolveLogIndex(b);
  });
}

export function parseTrustDriveLogs(
  logs: readonly TransactionLogLike[],
  contractAddress?: string
): ParseTrustDriveLogsResult {
  const normalizedFilter =
    contractAddress !== undefined
      ? normalizeContractAddressFilter(contractAddress)
      : undefined;

  const parsed: ParsedTrustDriveEvent[] = [];
  let ignoredCount = 0;

  for (const log of logs) {
    if (normalizedFilter !== undefined) {
      if (
        typeof log.address !== 'string' ||
        !isAddress(log.address.trim()) ||
        getAddress(log.address.trim()).toLowerCase() !==
          normalizedFilter.toLowerCase()
      ) {
        ignoredCount += 1;
        continue;
      }
    }

    const decoded = trustDriveInterface.parseLog({
      topics: [...log.topics],
      data: log.data,
    });

    if (decoded === null) {
      ignoredCount += 1;
      continue;
    }

    if (
      typeof log.address !== 'string' ||
      !isAddress(log.address.trim())
    ) {
      throw new TransactionValidationError(
        'Event log is missing a valid contract address.',
        'INVALID_LOG_ADDRESS'
      );
    }

    if (
      typeof log.transactionHash !== 'string' ||
      log.transactionHash.trim().length === 0
    ) {
      throw new TransactionValidationError(
        'Event log is missing a valid transactionHash.',
        'INVALID_TX_HASH'
      );
    }

    if (typeof log.blockHash !== 'string' || log.blockHash.trim().length === 0) {
      throw new TransactionValidationError(
        'Event log is missing a valid blockHash.',
        'INVALID_BLOCK_HASH'
      );
    }

    const logIndex = resolveLogIndex(log);
    const blockNumber = parseBlockNumber(log.blockNumber, 'log.blockNumber');

    const rawArgs: Record<string, unknown> = {};
    decoded.fragment.inputs.forEach((input, idx) => {
      const paramName =
        typeof input.name === 'string' && input.name.trim().length > 0
          ? input.name.trim()
          : `arg${idx}`;
      rawArgs[paramName] = normalizeDecodedArg(decoded.args[idx]);
    });

    const payload = toJsonValue(rawArgs);

    parsed.push({
      eventName: decoded.name,
      signature: decoded.signature,
      contractAddress: getAddress(log.address.trim()),
      txHash: log.transactionHash.trim(),
      logIndex,
      blockNumber,
      blockHash: log.blockHash.trim(),
      args: payload as Record<string, unknown>,
      payload,
    });
  }

  return { parsed, ignoredCount };
}

function wrapRpcError(
  error: unknown,
  contextMessage: string,
  extraSecrets: readonly string[]
): Error {
  if (error instanceof BlockchainConnectionError) {
    return error;
  }

  const sanitized = sanitizeBlockchainError(
    error,
    contextMessage,
    extraSecrets
  );
  return new BlockchainConnectionError(
    sanitized.message,
    (sanitized as Error & { code?: string }).code
  );
}

async function resolveChainId(
  explicitChainId: number | undefined,
  sourceEnv: Partial<Env>,
  provider: EventProviderLike,
  timeoutMs: number,
  extraSecrets: readonly string[]
): Promise<number> {
  if (explicitChainId !== undefined) {
    return validatePositiveInt(explicitChainId, 'chainId');
  }

  if (sourceEnv.blockchainChainId !== undefined) {
    return validatePositiveInt(sourceEnv.blockchainChainId, 'chainId');
  }

  const maybeNetworkProvider = provider as EventProviderLike & {
    getNetwork?: () => Promise<{ chainId: bigint }>;
  };

  if (typeof maybeNetworkProvider.getNetwork === 'function') {
    let network: { chainId: bigint };
    try {
      network = await withTimeout(
        maybeNetworkProvider.getNetwork(),
        timeoutMs,
        'getNetwork'
      );
    } catch (error) {
      throw wrapRpcError(
        error,
        'Failed to query blockchain network chainId',
        extraSecrets
      );
    }

    const numericChainId = Number(network.chainId);
    if (!Number.isSafeInteger(numericChainId) || numericChainId <= 0) {
      throw new BlockchainConfigError(
        'Provider returned an invalid blockchain chainId.'
      );
    }
    return numericChainId;
  }

  throw new BlockchainConfigError(
    'Blockchain chainId is not configured and provider does not expose getNetwork().'
  );
}

function toSafeBlockNumberArg(block: bigint, label: string): number {
  if (block > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new TransactionValidationError(
      `${label} exceeds Number.MAX_SAFE_INTEGER.`,
      'INVALID_BLOCK_NUMBER'
    );
  }
  return Number(block);
}

export async function processContractEvents(
  options: ProcessEventsOptions
): Promise<ProcessEventsResult> {
  const sourceEnv: Partial<Env> =
    options.env !== undefined ? options.env : env;
  const now = options.now ?? options.clock ?? (() => new Date());

  const timeoutMs = validatePositiveInt(
    options.timeoutMs ?? sourceEnv.blockchainTxTimeoutMs ?? DEFAULT_TIMEOUT_MS,
    'timeoutMs'
  );
  const confirmationLag = validateNonNegativeInt(
    options.confirmationLag ?? DEFAULT_CONFIRMATION_LAG,
    'confirmationLag'
  );
  const maxBlockRange = validatePositiveInt(
    options.maxBlockRange ?? DEFAULT_MAX_BLOCK_RANGE,
    'maxBlockRange'
  );

  const contractAddress = resolveContractAddress(
    options.contractAddress,
    sourceEnv
  );
  const extraSecrets = collectEnvSecrets(sourceEnv, options.rpcUrl);

  const ownsProvider = options.provider === undefined;
  let ownedProvider:
    | (EventProviderLike & { destroy?: () => void })
    | undefined;
  const provider: EventProviderLike =
    options.provider ??
    (ownedProvider = createJsonRpcProvider({
      rpcUrl: options.rpcUrl,
      timeoutMs,
      env: sourceEnv,
    }));

  try {
    const chainId = await resolveChainId(
      options.chainId,
      sourceEnv,
      provider,
      timeoutMs,
      extraSecrets
    );

    const syncState = await options.db.blockchainSyncState.findUnique({
      where: {
        chainId_contractAddress: {
          chainId,
          contractAddress,
        },
      },
    });

    let lastProcessedBlock: bigint | null =
      syncState !== null ? syncState.lastProcessedBlock : null;

    const effectiveFromBlock =
      options.fromBlock !== undefined
        ? parseBlockNumber(options.fromBlock, 'fromBlock')
        : syncState !== null
          ? syncState.lastProcessedBlock + 1n
          : options.initialFromBlock !== undefined
            ? parseBlockNumber(options.initialFromBlock, 'initialFromBlock')
            : 0n;

    let effectiveToBlock: bigint;
    if (options.toBlock !== undefined) {
      effectiveToBlock = parseBlockNumber(options.toBlock, 'toBlock');
    } else {
      let head: number;
      try {
        head = await withTimeout(
          provider.getBlockNumber(),
          timeoutMs,
          'getBlockNumber'
        );
      } catch (error) {
        throw wrapRpcError(
          error,
          'Failed to query current block number',
          extraSecrets
        );
      }

      validateNonNegativeInt(head, 'headBlockNumber');
      effectiveToBlock = BigInt(Math.max(0, head - confirmationLag));
    }

    if (effectiveFromBlock > effectiveToBlock) {
      return {
        chainId,
        contractAddress,
        fromBlock: effectiveFromBlock,
        toBlock: effectiveToBlock,
        fetchedLogs: 0,
        insertedCount: 0,
        duplicateCount: 0,
        ignoredCount: 0,
        lastProcessedBlock,
      };
    }

    let fetchedLogs = 0;
    let insertedCount = 0;
    let duplicateCount = 0;
    let ignoredCount = 0;

    const rangeSize = BigInt(maxBlockRange);

    for (
      let chunkStart = effectiveFromBlock;
      chunkStart <= effectiveToBlock;
      chunkStart += rangeSize
    ) {
      const candidateEnd = chunkStart + rangeSize - 1n;
      const chunkEnd =
        candidateEnd < effectiveToBlock ? candidateEnd : effectiveToBlock;

      const fromBlockNum = toSafeBlockNumberArg(chunkStart, 'chunkStart');
      const toBlockNum = toSafeBlockNumberArg(chunkEnd, 'chunkEnd');

      let rawLogs: TransactionLogLike[];
      try {
        rawLogs = await withTimeout(
          provider.getLogs({
            address: contractAddress,
            fromBlock: fromBlockNum,
            toBlock: toBlockNum,
          }),
          timeoutMs,
          'getLogs'
        );
      } catch (error) {
        throw wrapRpcError(
          error,
          `Failed to fetch contract logs for blocks ${chunkStart.toString()}-${chunkEnd.toString()}`,
          extraSecrets
        );
      }

      fetchedLogs += rawLogs.length;

      const matchingAddressLogs: TransactionLogLike[] = [];
      let foreignAddressIgnored = 0;
      for (const log of rawLogs) {
        if (
          typeof log.address === 'string' &&
          isAddress(log.address.trim()) &&
          getAddress(log.address.trim()).toLowerCase() ===
            contractAddress.toLowerCase()
        ) {
          matchingAddressLogs.push(log);
        } else {
          foreignAddressIgnored += 1;
        }
      }

      const sortedLogs = sortEventLogs(matchingAddressLogs);
      const { parsed, ignoredCount: unparsedIgnored } = parseTrustDriveLogs(
        sortedLogs,
        contractAddress
      );
      ignoredCount += foreignAddressIgnored + unparsedIgnored;

      let chunkEndBlockHash: string | null = null;
      for (const item of parsed) {
        if (item.blockNumber === chunkEnd) {
          chunkEndBlockHash = item.blockHash;
        }
      }
      if (chunkEndBlockHash === null && matchingAddressLogs.length > 0) {
        for (const log of sortedLogs) {
          if (
            parseBlockNumber(log.blockNumber, 'log.blockNumber') === chunkEnd &&
            typeof log.blockHash === 'string' &&
            log.blockHash.trim().length > 0
          ) {
            chunkEndBlockHash = log.blockHash.trim();
          }
        }
      }
      if (chunkEndBlockHash === null && typeof provider.getBlock === 'function') {
        let block;
        try {
          block = await withTimeout(
            provider.getBlock(toBlockNum),
            timeoutMs,
            'getBlock'
          );
        } catch (error) {
          throw wrapRpcError(
            error,
            `Failed to fetch block ${chunkEnd.toString()} metadata`,
            extraSecrets
          );
        }
        chunkEndBlockHash = block?.hash ?? null;
      }

      if (typeof options.db.$transaction === 'function') {
        const runChunkTransaction = async (): Promise<{
          chunkInserted: number;
          chunkDuplicates: number;
        }> =>
          options.db.$transaction!(async (tx) => {
            let chunkInserted = 0;
            let chunkDuplicates = 0;

            const existingKeys = new Set<string>();
            if (parsed.length > 0) {
              const uniqueTxHashes = Array.from(
                new Set(parsed.map((item) => item.txHash))
              );
              const existingRows = await tx.blockchainEvent.findMany({
                where: {
                  txHash: { in: uniqueTxHashes },
                },
              });

              for (const row of existingRows) {
                existingKeys.add(`${row.txHash.toLowerCase()}:${row.logIndex}`);
              }
            }

            for (const item of parsed) {
              const dedupeKey = `${item.txHash.toLowerCase()}:${item.logIndex}`;
              if (existingKeys.has(dedupeKey)) {
                chunkDuplicates += 1;
                continue;
              }

              const created = await tx.blockchainEvent.create({
                data: {
                  chainId,
                  contractAddress,
                  txHash: item.txHash,
                  logIndex: item.logIndex,
                  blockNumber: item.blockNumber,
                  blockHash: item.blockHash,
                  eventName: item.eventName,
                  payload: item.payload,
                  processedAt: now(),
                },
              });

              existingKeys.add(dedupeKey);
              chunkInserted += 1;
              await options.onEvent?.(created, item, tx);
            }

            await tx.blockchainSyncState.upsert({
              where: {
                chainId_contractAddress: {
                  chainId,
                  contractAddress,
                },
              },
              create: {
                chainId,
                contractAddress,
                lastProcessedBlock: chunkEnd,
                lastProcessedBlockHash: chunkEndBlockHash,
                lastSyncedAt: now(),
              },
              update: {
                lastProcessedBlock: chunkEnd,
                lastProcessedBlockHash: chunkEndBlockHash,
                lastSyncedAt: now(),
              },
            });

            return { chunkInserted, chunkDuplicates };
          }, { maxWait: 15_000, timeout: 15_000 });

        let chunkResult: { chunkInserted: number; chunkDuplicates: number };
        try {
          chunkResult = await runChunkTransaction();
        } catch (error) {
          if (isPrismaUniqueConstraintError(error)) {
            chunkResult = await runChunkTransaction();
          } else {
            throw error;
          }
        }

        insertedCount += chunkResult.chunkInserted;
        duplicateCount += chunkResult.chunkDuplicates;
        lastProcessedBlock = chunkEnd;
      } else {
        for (const item of parsed) {
          try {
            const created = await options.db.blockchainEvent.create({
              data: {
                chainId,
                contractAddress,
                txHash: item.txHash,
                logIndex: item.logIndex,
                blockNumber: item.blockNumber,
                blockHash: item.blockHash,
                eventName: item.eventName,
                payload: item.payload,
                processedAt: now(),
              },
            });
            insertedCount += 1;
            await options.onEvent?.(created, item, options.db);
          } catch (error) {
            if (isPrismaUniqueConstraintError(error)) {
              duplicateCount += 1;
              continue;
            }
            throw error;
          }
        }

        await options.db.blockchainSyncState.upsert({
          where: {
            chainId_contractAddress: {
              chainId,
              contractAddress,
            },
          },
          create: {
            chainId,
            contractAddress,
            lastProcessedBlock: chunkEnd,
            lastProcessedBlockHash: chunkEndBlockHash,
            lastSyncedAt: now(),
          },
          update: {
            lastProcessedBlock: chunkEnd,
            lastProcessedBlockHash: chunkEndBlockHash,
            lastSyncedAt: now(),
          },
        });

        lastProcessedBlock = chunkEnd;
      }
    }

    return {
      chainId,
      contractAddress,
      fromBlock: effectiveFromBlock,
      toBlock: effectiveToBlock,
      fetchedLogs,
      insertedCount,
      duplicateCount,
      ignoredCount,
      lastProcessedBlock,
    };
  } finally {
    if (ownsProvider && ownedProvider !== undefined) {
      ownedProvider.destroy?.();
    }
  }
}
