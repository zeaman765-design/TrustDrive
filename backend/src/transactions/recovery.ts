import { env, type Env } from '../config/env.js';
import { prisma } from '../lib/prisma.js';
import {
  BlockchainConfigError,
  createJsonRpcProvider,
  sanitizeBlockchainError,
  withTimeout,
} from '../blockchain/index.js';
import {
  assertValidTxTransition,
  syncTransactionReceipt,
} from './lifecycle.js';
import {
  BlockchainTxStatus,
  TransactionValidationError,
  collectEnvSecrets,
  type BlockchainTransactionRecord,
  type RecoveryDbClient,
  type RecoveryProviderLike,
} from './types.js';

const DEFAULT_TIMEOUT_MS = 30_000;
const DEFAULT_LIMIT = 100;

export interface RecoverStaleTransactionsOptions {
  db?: RecoveryDbClient;
  provider?: RecoveryProviderLike;
  staleAfterMs?: number;
  confirmations?: number;
  timeoutMs?: number;
  limit?: number;
  chainId?: number;
  now?: () => Date;
  env?: Partial<Env>;
  rpcUrl?: string;
}

export interface RecoveryRecordError {
  transactionId: string;
  txHash: string | null;
  error: string;
}

export interface RecoveryReport {
  scanned: number;
  mined: number;
  confirmed: number;
  failed: number;
  dropped: number;
  stillPending: number;
  errors: RecoveryRecordError[];
}

function validatePositiveSafeInt(
  value: unknown,
  fieldName: string,
  code: string
): number {
  if (
    typeof value !== 'number' ||
    !Number.isSafeInteger(value) ||
    value <= 0
  ) {
    throw new TransactionValidationError(
      `${fieldName} must be a positive safe integer.`,
      code
    );
  }
  return value;
}

function isRecoveryProviderLike(value: unknown): value is RecoveryProviderLike {
  return (
    value !== null &&
    typeof value === 'object' &&
    typeof (value as RecoveryProviderLike).getTransactionReceipt === 'function' &&
    typeof (value as RecoveryProviderLike).getBlockNumber === 'function' &&
    typeof (value as RecoveryProviderLike).getTransactionCount === 'function' &&
    typeof (value as RecoveryProviderLike).getTransaction === 'function'
  );
}

export async function recoverStaleTransactions(
  options: RecoverStaleTransactionsOptions = {}
): Promise<RecoveryReport> {
  const sourceEnv: Partial<Env> =
    options.env !== undefined ? options.env : env;

  const staleAfterMs = validatePositiveSafeInt(
    options.staleAfterMs ??
      sourceEnv.blockchainTxTimeoutMs ??
      DEFAULT_TIMEOUT_MS,
    'staleAfterMs',
    'INVALID_STALE_AFTER_MS'
  );
  const requiredConfirmations = validatePositiveSafeInt(
    options.confirmations ?? sourceEnv.blockchainTxConfirmations ?? 1,
    'confirmations',
    'INVALID_CONFIRMATIONS'
  );
  const timeoutMs = validatePositiveSafeInt(
    options.timeoutMs ??
      sourceEnv.blockchainTxTimeoutMs ??
      DEFAULT_TIMEOUT_MS,
    'timeoutMs',
    'INVALID_TIMEOUT_MS'
  );
  const limit = validatePositiveSafeInt(
    options.limit ?? DEFAULT_LIMIT,
    'limit',
    'INVALID_LIMIT'
  );

  if (options.chainId !== undefined) {
    validatePositiveSafeInt(
      options.chainId,
      'chainId',
      'INVALID_CHAIN_ID'
    );
  }

  const db = options.db ?? prisma;
  const now = options.now ?? (() => new Date());
  const extraSecrets = collectEnvSecrets(sourceEnv, options.rpcUrl);

  let ownedProvider:
    | (RecoveryProviderLike & { destroy?: () => void })
    | undefined;
  let provider: RecoveryProviderLike;

  if (options.provider !== undefined) {
    if (!isRecoveryProviderLike(options.provider)) {
      throw new BlockchainConfigError(
        'Provided recovery provider must implement getTransactionReceipt, getBlockNumber, getTransactionCount, and getTransaction.'
      );
    }
    provider = options.provider;
  } else {
    ownedProvider = createJsonRpcProvider({
      rpcUrl: options.rpcUrl,
      timeoutMs,
      env: sourceEnv,
    });
    provider = ownedProvider;
  }

  const report: RecoveryReport = {
    scanned: 0,
    mined: 0,
    confirmed: 0,
    failed: 0,
    dropped: 0,
    stillPending: 0,
    errors: [],
  };

  try {
    const cutoff = new Date(now().getTime() - staleAfterMs);

    const staleRecords = await db.blockchainTransaction.findMany({
      where: {
        ...(options.chainId !== undefined ? { chainId: options.chainId } : {}),
        OR: [
          {
            status: BlockchainTxStatus.PENDING,
            createdAt: { lte: cutoff },
          },
          {
            status: BlockchainTxStatus.BROADCAST,
            OR: [
              { broadcastAt: { lte: cutoff } },
              { broadcastAt: null, updatedAt: { lte: cutoff } },
            ],
          },
        ],
      },
      orderBy: { createdAt: 'asc' },
      take: limit,
    });

    const candidates = staleRecords.filter(
      (record) =>
        record.status === BlockchainTxStatus.PENDING ||
        record.status === BlockchainTxStatus.BROADCAST
    );

    report.scanned = candidates.length;

    for (const record of candidates) {
      try {
        if (
          record.status === BlockchainTxStatus.PENDING &&
          record.txHash === null
        ) {
          assertValidTxTransition(record.status, BlockchainTxStatus.DROPPED);
          await db.blockchainTransaction.update({
            where: { id: record.id },
            data: {
              status: BlockchainTxStatus.DROPPED,
              lastErrorCode: 'STALE_PENDING_TIMEOUT',
              lastErrorMessage:
                'Pending transaction timed out before broadcast.',
            },
          });
          report.dropped += 1;
          continue;
        }

        const txHash = record.txHash!;
        const receipt = await withTimeout(
          provider.getTransactionReceipt(txHash),
          timeoutMs,
          'getTransactionReceipt'
        );

        if (receipt !== null) {
          let workingRecord: BlockchainTransactionRecord = record;
          if (workingRecord.status === BlockchainTxStatus.PENDING) {
            assertValidTxTransition(
              workingRecord.status,
              BlockchainTxStatus.BROADCAST
            );
            workingRecord = await db.blockchainTransaction.update({
              where: { id: workingRecord.id },
              data: {
                status: BlockchainTxStatus.BROADCAST,
                ...(workingRecord.nonce !== null
                  ? { nonce: workingRecord.nonce }
                  : {}),
                broadcastAt: workingRecord.broadcastAt ?? now(),
              },
            });
          }

          const syncResult = await syncTransactionReceipt(
            db,
            provider,
            workingRecord,
            {
              confirmations: requiredConfirmations,
              timeoutMs,
              env: sourceEnv,
              rpcUrl: options.rpcUrl,
              now,
            }
          );

          switch (syncResult.transaction.status) {
            case BlockchainTxStatus.CONFIRMED:
              report.confirmed += 1;
              break;
            case BlockchainTxStatus.MINED:
              report.mined += 1;
              break;
            case BlockchainTxStatus.FAILED:
              report.failed += 1;
              break;
            default:
              break;
          }
          continue;
        }

        const onChainTx = await withTimeout(
          provider.getTransaction(txHash),
          timeoutMs,
          'getTransaction'
        );

        if (onChainTx !== null) {
          if (record.status === BlockchainTxStatus.PENDING) {
            assertValidTxTransition(
              record.status,
              BlockchainTxStatus.BROADCAST
            );
            const resolvedNonce =
              typeof onChainTx.nonce === 'number' &&
              Number.isSafeInteger(onChainTx.nonce) &&
              onChainTx.nonce >= 0
                ? onChainTx.nonce
                : record.nonce;

            await db.blockchainTransaction.update({
              where: { id: record.id },
              data: {
                status: BlockchainTxStatus.BROADCAST,
                ...(resolvedNonce !== null ? { nonce: resolvedNonce } : {}),
                broadcastAt: record.broadcastAt ?? now(),
              },
            });
          }

          report.stillPending += 1;
          continue;
        }

        const latestNonce = await withTimeout(
          provider.getTransactionCount(record.signerAddress, 'latest'),
          timeoutMs,
          'getTransactionCount'
        );

        const isNonceExpired =
          record.nonce !== null && latestNonce > record.nonce;
        const lastErrorCode = isNonceExpired ? 'NONCE_EXPIRED' : 'TX_DROPPED';
        const lastErrorMessage = isNonceExpired
          ? `Transaction nonce ${record.nonce} was superseded on-chain (latest nonce ${latestNonce}).`
          : 'Transaction is no longer present in the mempool or on-chain.';

        assertValidTxTransition(record.status, BlockchainTxStatus.DROPPED);
        await db.blockchainTransaction.update({
          where: { id: record.id },
          data: {
            status: BlockchainTxStatus.DROPPED,
            lastErrorCode,
            lastErrorMessage,
          },
        });
        report.dropped += 1;
      } catch (error) {
        const sanitized = sanitizeBlockchainError(
          error,
          `Failed to recover stale transaction '${record.id}'`,
          extraSecrets
        );
        report.errors.push({
          transactionId: record.id,
          txHash: record.txHash,
          error: sanitized.message,
        });
      }
    }

    return report;
  } finally {
    ownedProvider?.destroy?.();
  }
}
