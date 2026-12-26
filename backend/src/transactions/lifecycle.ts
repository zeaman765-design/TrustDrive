import { env, type Env } from '../config/env.js';
import {
  BlockchainConnectionError,
  sanitizeBlockchainError,
  withTimeout,
} from '../blockchain/index.js';
import {
  BlockchainTxStatus,
  InvalidTxTransitionError,
  TransactionNotFoundError,
  TransactionValidationError,
  collectEnvSecrets,
  type BlockchainTransactionRecord,
  type LifecycleDbClient,
  type LifecycleProviderLike,
  type TransactionReceiptLike,
} from './types.js';

const DEFAULT_TIMEOUT_MS = 30_000;
const DEFAULT_POLL_INTERVAL_MS = 1_000;

export const VALID_TX_STATUS_TRANSITIONS: Readonly<
  Record<BlockchainTxStatus, readonly BlockchainTxStatus[]>
> = Object.freeze({
  [BlockchainTxStatus.PENDING]: Object.freeze([
    BlockchainTxStatus.BROADCAST,
    BlockchainTxStatus.FAILED,
    BlockchainTxStatus.DROPPED,
  ]),
  [BlockchainTxStatus.BROADCAST]: Object.freeze([
    BlockchainTxStatus.MINED,
    BlockchainTxStatus.CONFIRMED,
    BlockchainTxStatus.FAILED,
    BlockchainTxStatus.DROPPED,
  ]),
  [BlockchainTxStatus.MINED]: Object.freeze([
    BlockchainTxStatus.CONFIRMED,
    BlockchainTxStatus.FAILED,
    BlockchainTxStatus.DROPPED,
  ]),
  [BlockchainTxStatus.CONFIRMED]: Object.freeze([]),
  [BlockchainTxStatus.FAILED]: Object.freeze([]),
  [BlockchainTxStatus.DROPPED]: Object.freeze([]),
});

export const TERMINAL_TX_STATUSES: ReadonlySet<BlockchainTxStatus> = new Set([
  BlockchainTxStatus.CONFIRMED,
  BlockchainTxStatus.FAILED,
  BlockchainTxStatus.DROPPED,
]);

export interface TxTransitionPatch {
  txHash?: string | null;
  nonce?: number | null;
  blockNumber?: bigint | null;
  blockHash?: string | null;
  gasUsed?: bigint | null;
  confirmations?: number;
  retryCount?: number;
  lastErrorCode?: string | null;
  lastErrorMessage?: string | null;
  broadcastAt?: Date | null;
  minedAt?: Date | null;
  confirmedAt?: Date | null;
}

export interface SyncReceiptOptions {
  confirmations?: number;
  timeoutMs?: number;
  env?: Partial<Env>;
  rpcUrl?: string;
  now?: () => Date;
}

export interface ReceiptSyncResult {
  transaction: BlockchainTransactionRecord;
  updated: boolean;
  confirmations: number;
}

export interface TrackConfirmationOptions extends SyncReceiptOptions {
  pollIntervalMs?: number;
  sleep?: (ms: number) => Promise<void>;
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

function buildUpdateData(
  toStatus: BlockchainTxStatus,
  patch?: TxTransitionPatch
): Record<string, unknown> {
  const data: Record<string, unknown> = { status: toStatus };
  if (!patch) {
    return data;
  }

  const keys: Array<keyof TxTransitionPatch> = [
    'txHash',
    'nonce',
    'blockNumber',
    'blockHash',
    'gasUsed',
    'confirmations',
    'retryCount',
    'lastErrorCode',
    'lastErrorMessage',
    'broadcastAt',
    'minedAt',
    'confirmedAt',
  ];

  for (const key of keys) {
    if (patch[key] !== undefined) {
      data[key] = patch[key];
    }
  }

  return data;
}

export function canTransitionTxStatus(
  from: BlockchainTxStatus,
  to: BlockchainTxStatus
): boolean {
  const allowed = VALID_TX_STATUS_TRANSITIONS[from];
  return Array.isArray(allowed) && allowed.includes(to);
}

export function assertValidTxTransition(
  from: BlockchainTxStatus,
  to: BlockchainTxStatus
): void {
  if (!canTransitionTxStatus(from, to)) {
    throw new InvalidTxTransitionError(from, to);
  }
}

export async function transitionTransactionStatus(
  db: LifecycleDbClient,
  id: string,
  toStatus: BlockchainTxStatus,
  patch?: TxTransitionPatch
): Promise<BlockchainTransactionRecord> {
  if (typeof id !== 'string' || id.trim().length === 0) {
    throw new TransactionValidationError(
      'Transaction id must be a non-empty string.',
      'INVALID_TRANSACTION_ID'
    );
  }

  const existing = await db.blockchainTransaction.findUnique({
    where: { id },
  });

  if (existing === null) {
    throw new TransactionNotFoundError(id);
  }

  assertValidTxTransition(existing.status, toStatus);

  return db.blockchainTransaction.update({
    where: { id: existing.id },
    data: buildUpdateData(toStatus, patch),
  });
}

async function computeReceiptConfirmations(
  provider: LifecycleProviderLike,
  receipt: TransactionReceiptLike,
  timeoutMs: number,
  extraSecrets: readonly string[]
): Promise<number> {
  if (typeof provider.getBlockNumber === 'function') {
    let head: number;
    try {
      head = await withTimeout(
        provider.getBlockNumber(),
        timeoutMs,
        'getBlockNumber'
      );
    } catch (error) {
      if (error instanceof BlockchainConnectionError) {
        throw error;
      }
      const sanitized = sanitizeBlockchainError(
        error,
        'Failed to query current block number',
        extraSecrets
      );
      throw new BlockchainConnectionError(
        sanitized.message,
        (sanitized as Error & { code?: string }).code
      );
    }

    const diff = BigInt(head) - BigInt(receipt.blockNumber) + 1n;
    return diff > 0n ? Number(diff) : 0;
  }

  if (typeof receipt.confirmations === 'function') {
    try {
      const confs = await withTimeout(
        receipt.confirmations(),
        timeoutMs,
        'receipt.confirmations'
      );
      return Math.max(0, confs);
    } catch (error) {
      if (error instanceof BlockchainConnectionError) {
        throw error;
      }
      const sanitized = sanitizeBlockchainError(
        error,
        'Failed to query receipt confirmations',
        extraSecrets
      );
      throw new BlockchainConnectionError(
        sanitized.message,
        (sanitized as Error & { code?: string }).code
      );
    }
  }

  throw new TransactionValidationError(
    'Provider must implement getBlockNumber to compute transaction confirmations.',
    'INVALID_PROVIDER'
  );
}

export async function syncTransactionReceipt(
  db: LifecycleDbClient,
  provider: LifecycleProviderLike,
  txOrId: BlockchainTransactionRecord | string,
  options?: SyncReceiptOptions
): Promise<ReceiptSyncResult> {
  const sourceEnv: Partial<Env> =
    options?.env !== undefined ? options.env : env;

  const requiredConfirmations = validatePositiveSafeInt(
    options?.confirmations ?? sourceEnv.blockchainTxConfirmations ?? 1,
    'confirmations',
    'INVALID_CONFIRMATIONS'
  );
  const timeoutMs = validatePositiveSafeInt(
    options?.timeoutMs ??
      sourceEnv.blockchainTxTimeoutMs ??
      DEFAULT_TIMEOUT_MS,
    'timeoutMs',
    'INVALID_TIMEOUT_MS'
  );
  const now = options?.now ?? (() => new Date());
  const extraSecrets = collectEnvSecrets(sourceEnv, options?.rpcUrl);

  let record: BlockchainTransactionRecord | null;
  if (typeof txOrId === 'string') {
    if (txOrId.trim().length === 0) {
      throw new TransactionValidationError(
        'Transaction id must be a non-empty string.',
        'INVALID_TRANSACTION_ID'
      );
    }
    record = await db.blockchainTransaction.findUnique({
      where: { id: txOrId },
    });
    if (record === null) {
      throw new TransactionNotFoundError(txOrId);
    }
  } else {
    record = txOrId;
  }

  if (TERMINAL_TX_STATUSES.has(record.status)) {
    return {
      transaction: record,
      updated: false,
      confirmations: record.confirmations,
    };
  }

  if (!record.txHash) {
    return {
      transaction: record,
      updated: false,
      confirmations: 0,
    };
  }

  let receipt: TransactionReceiptLike | null;
  try {
    receipt = await withTimeout(
      provider.getTransactionReceipt(record.txHash),
      timeoutMs,
      'getTransactionReceipt'
    );
  } catch (error) {
    if (error instanceof BlockchainConnectionError) {
      throw error;
    }
    const sanitized = sanitizeBlockchainError(
      error,
      `Failed to fetch receipt for transaction '${record.txHash}'`,
      extraSecrets
    );
    throw new BlockchainConnectionError(
      sanitized.message,
      (sanitized as Error & { code?: string }).code
    );
  }

  if (receipt === null) {
    return {
      transaction: record,
      updated: false,
      confirmations: 0,
    };
  }

  if (receipt.status === null) {
    throw new TransactionValidationError(
      'Transaction receipt status is null; execution status cannot be determined.',
      'INVALID_RECEIPT_STATUS'
    );
  }

  if (receipt.status !== 0 && receipt.status !== 1) {
    throw new TransactionValidationError(
      `Unsupported transaction receipt status '${String(receipt.status)}'.`,
      'INVALID_RECEIPT_STATUS'
    );
  }

  const confirmations = await computeReceiptConfirmations(
    provider,
    receipt,
    timeoutMs,
    extraSecrets
  );

  const blockNumber = BigInt(receipt.blockNumber);
  const gasUsed =
    receipt.gasUsed !== undefined ? BigInt(receipt.gasUsed) : null;
  const timestamp = now();

  if (receipt.status === 0) {
    assertValidTxTransition(record.status, BlockchainTxStatus.FAILED);

    const updated = await db.blockchainTransaction.update({
      where: { id: record.id },
      data: {
        status: BlockchainTxStatus.FAILED,
        blockNumber,
        blockHash: receipt.blockHash,
        gasUsed,
        confirmations,
        minedAt: record.minedAt ?? timestamp,
        lastErrorCode: 'EXECUTION_REVERTED',
        lastErrorMessage:
          'On-chain transaction reverted (receipt status 0).',
      },
    });

    return {
      transaction: updated,
      updated: true,
      confirmations,
    };
  }

  if (confirmations >= requiredConfirmations) {
    assertValidTxTransition(record.status, BlockchainTxStatus.CONFIRMED);

    const updated = await db.blockchainTransaction.update({
      where: { id: record.id },
      data: {
        status: BlockchainTxStatus.CONFIRMED,
        blockNumber,
        blockHash: receipt.blockHash,
        gasUsed,
        confirmations,
        minedAt: record.minedAt ?? timestamp,
        confirmedAt: timestamp,
      },
    });

    return {
      transaction: updated,
      updated: true,
      confirmations,
    };
  }

  if (record.status === BlockchainTxStatus.MINED) {
    if (record.confirmations === confirmations) {
      return {
        transaction: record,
        updated: false,
        confirmations,
      };
    }

    const updated = await db.blockchainTransaction.update({
      where: { id: record.id },
      data: {
        blockNumber,
        blockHash: receipt.blockHash,
        gasUsed,
        confirmations,
      },
    });

    return {
      transaction: updated,
      updated: true,
      confirmations,
    };
  }

  assertValidTxTransition(record.status, BlockchainTxStatus.MINED);

  const updated = await db.blockchainTransaction.update({
    where: { id: record.id },
    data: {
      status: BlockchainTxStatus.MINED,
      blockNumber,
      blockHash: receipt.blockHash,
      gasUsed,
      confirmations,
      minedAt: record.minedAt ?? timestamp,
    },
  });

  return {
    transaction: updated,
    updated: true,
    confirmations,
  };
}

export async function trackTransactionConfirmation(
  db: LifecycleDbClient,
  provider: LifecycleProviderLike,
  txId: string,
  options?: TrackConfirmationOptions
): Promise<BlockchainTransactionRecord> {
  if (typeof txId !== 'string' || txId.trim().length === 0) {
    throw new TransactionValidationError(
      'Transaction id must be a non-empty string.',
      'INVALID_TRANSACTION_ID'
    );
  }

  const sourceEnv: Partial<Env> =
    options?.env !== undefined ? options.env : env;

  const pollIntervalMs = validatePositiveSafeInt(
    options?.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS,
    'pollIntervalMs',
    'INVALID_POLL_INTERVAL'
  );
  const timeoutMs = validatePositiveSafeInt(
    options?.timeoutMs ??
      sourceEnv.blockchainTxTimeoutMs ??
      DEFAULT_TIMEOUT_MS,
    'timeoutMs',
    'INVALID_TIMEOUT_MS'
  );

  if (options?.confirmations !== undefined) {
    validatePositiveSafeInt(
      options.confirmations,
      'confirmations',
      'INVALID_CONFIRMATIONS'
    );
  }

  const now = options?.now ?? (() => new Date());
  const sleep =
    options?.sleep ??
    ((ms: number) =>
      new Promise<void>((resolve) => {
        setTimeout(resolve, ms);
      }));

  const deadlineMs = now().getTime() + timeoutMs;

  while (true) {
    const result = await syncTransactionReceipt(db, provider, txId, {
      confirmations: options?.confirmations,
      timeoutMs,
      env: options?.env,
      rpcUrl: options?.rpcUrl,
      now,
    });

    if (TERMINAL_TX_STATUSES.has(result.transaction.status)) {
      return result.transaction;
    }

    const remainingMs = deadlineMs - now().getTime();
    if (remainingMs <= 0) {
      throw new BlockchainConnectionError(
        `Timed out waiting for confirmation of transaction '${txId}' after ${timeoutMs}ms.`,
        'TIMEOUT'
      );
    }

    await sleep(Math.min(pollIntervalMs, remainingMs));

    if (now().getTime() >= deadlineMs) {
      throw new BlockchainConnectionError(
        `Timed out waiting for confirmation of transaction '${txId}' after ${timeoutMs}ms.`,
        'TIMEOUT'
      );
    }
  }
}
