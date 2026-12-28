import {
  BlockchainTxStatus,
  OperationalRole,
} from '../../generated/prisma/enums.js';
import type { Prisma, PrismaClient } from '../../generated/prisma/client.js';
import type { Env } from '../config/env.js';
import {
  type OperationalBlockchainRole,
} from '../blockchain/index.js';

export type BlockchainTransactionRecord = Prisma.BlockchainTransactionModel;
export type BlockchainEventRecord = Prisma.BlockchainEventModel;
export type BlockchainSyncStateRecord = Prisma.BlockchainSyncStateModel;

export interface TransactionsDbModels {
  blockchainTransaction: {
    findUnique(args: {
      where: Prisma.BlockchainTransactionWhereUniqueInput;
    }): PromiseLike<BlockchainTransactionRecord | null>;
    findMany(args?: {
      where?: Prisma.BlockchainTransactionWhereInput;
      orderBy?:
        | Prisma.BlockchainTransactionOrderByWithRelationInput
        | Prisma.BlockchainTransactionOrderByWithRelationInput[];
      take?: number;
    }): PromiseLike<BlockchainTransactionRecord[]>;
    create(args: {
      data: Prisma.BlockchainTransactionUncheckedCreateInput;
    }): PromiseLike<BlockchainTransactionRecord>;
    update(args: {
      where: Prisma.BlockchainTransactionWhereUniqueInput;
      data: Prisma.BlockchainTransactionUncheckedUpdateInput;
    }): PromiseLike<BlockchainTransactionRecord>;
  };
  blockchainEvent: {
    findUnique(args: {
      where: Prisma.BlockchainEventWhereUniqueInput;
    }): PromiseLike<BlockchainEventRecord | null>;
    findMany(args?: {
      where?: Prisma.BlockchainEventWhereInput;
      orderBy?:
        | Prisma.BlockchainEventOrderByWithRelationInput
        | Prisma.BlockchainEventOrderByWithRelationInput[];
      take?: number;
    }): PromiseLike<BlockchainEventRecord[]>;
    create(args: {
      data: Prisma.BlockchainEventUncheckedCreateInput;
    }): PromiseLike<BlockchainEventRecord>;
  };
  blockchainSyncState: {
    findUnique(args: {
      where: Prisma.BlockchainSyncStateWhereUniqueInput;
    }): PromiseLike<BlockchainSyncStateRecord | null>;
    upsert(args: {
      where: Prisma.BlockchainSyncStateWhereUniqueInput;
      create: Prisma.BlockchainSyncStateUncheckedCreateInput;
      update: Prisma.BlockchainSyncStateUncheckedUpdateInput;
    }): PromiseLike<BlockchainSyncStateRecord>;
  };
}

export interface TransactionsDbClient extends TransactionsDbModels {
  $transaction?: <T>(
    fn: (tx: TransactionsDbModels) => Promise<T>
  ) => Promise<T>;
}

export interface IdempotencyDbClient {
  blockchainTransaction: Pick<
    TransactionsDbModels['blockchainTransaction'],
    'findUnique' | 'create'
  >;
}

export interface NonceDbClient {
  blockchainTransaction: Pick<
    TransactionsDbModels['blockchainTransaction'],
    'findMany'
  >;
}

export interface LifecycleDbClient {
  blockchainTransaction: Pick<
    TransactionsDbModels['blockchainTransaction'],
    'findUnique' | 'update'
  >;
}

export interface RecoveryDbClient extends LifecycleDbClient {
  blockchainTransaction: Pick<
    TransactionsDbModels['blockchainTransaction'],
    'findUnique' | 'findMany' | 'update'
  >;
}

export interface EventProcessorDbModels {
  blockchainEvent: Pick<
    TransactionsDbModels['blockchainEvent'],
    'findMany' | 'create'
  >;
  blockchainSyncState: Pick<
    TransactionsDbModels['blockchainSyncState'],
    'findUnique' | 'upsert'
  >;
  license?: {
    findUnique(args: {
      where: { id?: string; onChainLicenseId?: string };
    }): Promise<any>;
    update(args: {
      where: { id: string };
      data: Record<string, any>;
    }): Promise<any>;
  };
}

export interface EventProcessorDbClient extends EventProcessorDbModels {
  $transaction?: <T>(
    fn: (tx: EventProcessorDbModels) => Promise<T>,
    options?: { maxWait?: number; timeout?: number }
  ) => Promise<T>;
}

type _AssertPrismaClientAssignable =
  PrismaClient extends TransactionsDbClient ? true : never;
type _AssertPrismaIdempotencyAssignable =
  PrismaClient extends IdempotencyDbClient ? true : never;
type _AssertPrismaNonceAssignable =
  PrismaClient extends NonceDbClient ? true : never;
type _AssertPrismaLifecycleAssignable =
  PrismaClient extends LifecycleDbClient ? true : never;
type _AssertPrismaRecoveryAssignable =
  PrismaClient extends RecoveryDbClient ? true : never;
type _AssertPrismaEventProcessorAssignable =
  PrismaClient extends EventProcessorDbClient ? true : never;

const _assertPrismaCompatible: _AssertPrismaClientAssignable = true;
const _assertPrismaIdempotencyCompatible: _AssertPrismaIdempotencyAssignable = true;
const _assertPrismaNonceCompatible: _AssertPrismaNonceAssignable = true;
const _assertPrismaLifecycleCompatible: _AssertPrismaLifecycleAssignable = true;
const _assertPrismaRecoveryCompatible: _AssertPrismaRecoveryAssignable = true;
const _assertPrismaEventProcessorCompatible: _AssertPrismaEventProcessorAssignable = true;

void _assertPrismaCompatible;
void _assertPrismaIdempotencyCompatible;
void _assertPrismaNonceCompatible;
void _assertPrismaLifecycleCompatible;
void _assertPrismaRecoveryCompatible;
void _assertPrismaEventProcessorCompatible;

export interface TransactionReceiptLike {
  hash: string;
  blockNumber: number | bigint;
  blockHash: string;
  status: number | null;
  gasUsed?: bigint | number;
  confirmations?: () => Promise<number>;
}

export interface TransactionResponseLike {
  hash: string;
  nonce: number;
  blockNumber?: number | null;
  blockHash?: string | null;
  wait?: (confirms?: number) => Promise<TransactionReceiptLike | null>;
}

export interface TransactionLogLike {
  address: string;
  topics: readonly string[];
  data: string;
  blockNumber: number | bigint;
  blockHash: string;
  transactionHash: string;
  index?: number;
  logIndex?: number;
}

export interface BlockLike {
  number: number | bigint;
  hash: string | null;
}

export interface NonceProviderLike {
  getTransactionCount(
    address: string,
    blockTag?: string | number
  ): Promise<number>;
}

export interface SenderProviderLike extends NonceProviderLike {
  getNetwork?: () => Promise<{ chainId: bigint }>;
  destroy?: () => void;
}

export interface LifecycleProviderLike {
  getTransactionReceipt(txHash: string): Promise<TransactionReceiptLike | null>;
  getBlockNumber(): Promise<number>;
}

export interface RecoveryProviderLike
  extends LifecycleProviderLike,
    NonceProviderLike {
  getTransaction(txHash: string): Promise<TransactionResponseLike | null>;
}

export interface EventProviderLike {
  getBlockNumber(): Promise<number>;
  getLogs(filter: {
    address?: string;
    fromBlock?: number | bigint;
    toBlock?: number | bigint;
    topics?: Array<string | string[] | null>;
  }): Promise<TransactionLogLike[]>;
  getBlock?(blockHashOrTag: string | number): Promise<BlockLike | null>;
}

export interface ContractRunnerLike {
  address?: string;
  getAddress?: () => Promise<string>;
  provider?: unknown;
  privateKey?: string;
}

export interface RoleContractLike {
  getAddress(): Promise<string>;
  runner?: ContractRunnerLike | unknown;
  [method: string]: unknown;
}

export class TransactionValidationError extends Error {
  readonly code?: string;

  constructor(message: string, code?: string) {
    super(message);
    this.name = 'TransactionValidationError';
    if (code !== undefined) {
      this.code = code;
    }
  }
}

export class IdempotencyConflictError extends Error {
  readonly idempotencyKey: string;

  constructor(idempotencyKey: string, message?: string) {
    super(
      message ??
        `Idempotency key '${idempotencyKey}' was already used for a different transaction payload.`
    );
    this.name = 'IdempotencyConflictError';
    this.idempotencyKey = idempotencyKey;
  }
}

export class InvalidTxTransitionError extends Error {
  readonly fromStatus: BlockchainTxStatus;
  readonly toStatus: BlockchainTxStatus;

  constructor(
    fromStatus: BlockchainTxStatus,
    toStatus: BlockchainTxStatus,
    message?: string
  ) {
    super(
      message ??
        `Invalid blockchain transaction status transition from '${fromStatus}' to '${toStatus}'.`
    );
    this.name = 'InvalidTxTransitionError';
    this.fromStatus = fromStatus;
    this.toStatus = toStatus;
  }
}

export class TransactionBroadcastError extends Error {
  readonly code?: string;
  readonly transactionId?: string;

  constructor(message: string, code?: string, transactionId?: string) {
    super(message);
    this.name = 'TransactionBroadcastError';
    if (code !== undefined) {
      this.code = code;
    }
    if (transactionId !== undefined) {
      this.transactionId = transactionId;
    }
  }
}

export class TransactionNotFoundError extends Error {
  readonly identifier: string;

  constructor(identifier: string, message?: string) {
    super(message ?? `Blockchain transaction '${identifier}' was not found.`);
    this.name = 'TransactionNotFoundError';
    this.identifier = identifier;
  }
}

export class NonceSyncError extends Error {
  readonly code?: string;
  readonly signerAddress?: string;

  constructor(message: string, code?: string, signerAddress?: string) {
    super(message);
    this.name = 'NonceSyncError';
    if (code !== undefined) {
      this.code = code;
    }
    if (signerAddress !== undefined) {
      this.signerAddress = signerAddress;
    }
  }
}

export function isPrismaUniqueConstraintError(error: unknown): boolean {
  if (error === null || typeof error !== 'object') {
    return false;
  }
  return (error as { code?: unknown }).code === 'P2002';
}

type JsonCompatibleValue =
  | string
  | number
  | boolean
  | null
  | JsonCompatibleValue[]
  | { [key: string]: JsonCompatibleValue };

function normalizeNestedJsonValue(
  value: unknown,
  seen: WeakSet<object>
): JsonCompatibleValue {
  if (value === null || value === undefined) {
    return null;
  }

  if (typeof value === 'string' || typeof value === 'boolean') {
    return value;
  }

  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw new TransactionValidationError(
        'JSON payload cannot contain non-finite numbers (NaN or Infinity).',
        'INVALID_JSON_VALUE'
      );
    }
    return value;
  }

  if (typeof value === 'bigint') {
    return value.toString();
  }

  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) {
      throw new TransactionValidationError(
        'JSON payload cannot contain invalid Date values.',
        'INVALID_JSON_VALUE'
      );
    }
    return value.toISOString();
  }

  if (typeof value === 'function' || typeof value === 'symbol') {
    throw new TransactionValidationError(
      `JSON payload cannot contain ${typeof value} values.`,
      'INVALID_JSON_VALUE'
    );
  }

  if (Array.isArray(value)) {
    if (seen.has(value)) {
      throw new TransactionValidationError(
        'JSON payload cannot contain circular references.',
        'INVALID_JSON_VALUE'
      );
    }
    seen.add(value);
    try {
      return value.map((item) =>
        item === undefined || item === null
          ? null
          : normalizeNestedJsonValue(item, seen)
      );
    } finally {
      seen.delete(value);
    }
  }

  if (typeof value === 'object') {
    if (seen.has(value)) {
      throw new TransactionValidationError(
        'JSON payload cannot contain circular references.',
        'INVALID_JSON_VALUE'
      );
    }
    seen.add(value);
    try {
      const record: { [key: string]: JsonCompatibleValue } = {};
      for (const [key, entryValue] of Object.entries(value)) {
        if (entryValue === undefined) {
          continue;
        }
        record[key] =
          entryValue === null
            ? null
            : normalizeNestedJsonValue(entryValue, seen);
      }
      return record;
    } finally {
      seen.delete(value);
    }
  }

  throw new TransactionValidationError(
    `JSON payload contains unsupported value of type '${typeof value}'.`,
    'INVALID_JSON_VALUE'
  );
}

export function toJsonValue(value: unknown): Prisma.InputJsonValue {
  if (value === null || value === undefined) {
    return {};
  }

  const normalized = normalizeNestedJsonValue(value, new WeakSet<object>());
  return normalized as Prisma.InputJsonValue;
}

function appendRpcSecrets(target: Set<string>, rawUrl: string | undefined): void {
  if (typeof rawUrl !== 'string' || rawUrl.trim().length === 0) {
    return;
  }

  const trimmed = rawUrl.trim();
  target.add(trimmed);

  try {
    const parsed = new URL(trimmed);
    if (parsed.username.length > 0) {
      target.add(parsed.username);
    }
    if (parsed.password.length > 0) {
      target.add(parsed.password);
    }
  } catch {
    // Keep raw string secret even if URL parsing fails
  }
}

export function collectEnvSecrets(
  sourceEnv: Partial<Env>,
  rpcUrl?: string
): string[] {
  const secrets = new Set<string>();

  appendRpcSecrets(secrets, rpcUrl);
  appendRpcSecrets(secrets, sourceEnv.blockchainRpcUrl);

  const privateKeys = [
    sourceEnv.licensingAuthorityPrivateKey,
    sourceEnv.drivingSchoolPrivateKey,
    sourceEnv.examinerPrivateKey,
    sourceEnv.verifierPrivateKey,
  ];

  for (const key of privateKeys) {
    if (typeof key === 'string' && key.trim().length > 0) {
      secrets.add(key.trim());
    }
  }

  return Array.from(secrets);
}

export { BlockchainTxStatus, OperationalRole };
export type { OperationalBlockchainRole };
