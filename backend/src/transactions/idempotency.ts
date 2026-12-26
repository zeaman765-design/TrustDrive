import { getAddress, isAddress } from 'ethers';
import { assertOperationalRole } from '../blockchain/index.js';
import {
  BlockchainTxStatus,
  IdempotencyConflictError,
  TransactionValidationError,
  isPrismaUniqueConstraintError,
  toJsonValue,
  type BlockchainTransactionRecord,
  type IdempotencyDbClient,
  type OperationalBlockchainRole,
} from './types.js';

export const MIN_IDEMPOTENCY_KEY_LENGTH = 1;
export const MAX_IDEMPOTENCY_KEY_LENGTH = 128;

const DISALLOWED_IDEMPOTENCY_KEY_CHARS = /[\s\u0000-\u001F\u007F]/;

export interface AcquireIdempotentTransactionInput {
  idempotencyKey: string;
  signerRole: OperationalBlockchainRole;
  signerAddress: string;
  contractAddress: string;
  chainId: number;
  action: string;
  requestPayload?: unknown;
  submittedByUserId?: string | null;
  licenseId?: string | null;
}

export type IdempotencyAcquireResult =
  | { status: 'created'; record: BlockchainTransactionRecord }
  | { status: 'existing'; record: BlockchainTransactionRecord };

export function validateIdempotencyKey(
  key: unknown,
  maxLength = MAX_IDEMPOTENCY_KEY_LENGTH
): string {
  if (
    typeof maxLength !== 'number' ||
    !Number.isSafeInteger(maxLength) ||
    maxLength < MIN_IDEMPOTENCY_KEY_LENGTH
  ) {
    throw new TransactionValidationError(
      'maxLength for idempotencyKey must be a positive safe integer.',
      'INVALID_IDEMPOTENCY_CONFIG'
    );
  }

  if (typeof key !== 'string') {
    throw new TransactionValidationError(
      'idempotencyKey must be a non-empty string.',
      'INVALID_IDEMPOTENCY_KEY'
    );
  }

  const trimmed = key.trim();
  if (trimmed.length < MIN_IDEMPOTENCY_KEY_LENGTH) {
    throw new TransactionValidationError(
      'idempotencyKey must not be empty.',
      'INVALID_IDEMPOTENCY_KEY'
    );
  }

  if (trimmed.length > maxLength) {
    throw new TransactionValidationError(
      `idempotencyKey must not exceed ${maxLength} characters.`,
      'INVALID_IDEMPOTENCY_KEY'
    );
  }

  if (DISALLOWED_IDEMPOTENCY_KEY_CHARS.test(trimmed)) {
    throw new TransactionValidationError(
      'idempotencyKey must not contain whitespace or control characters.',
      'INVALID_IDEMPOTENCY_KEY'
    );
  }

  return trimmed;
}

function normalizeAddress(value: unknown, fieldName: string): string {
  if (typeof value !== 'string' || !isAddress(value.trim())) {
    throw new TransactionValidationError(
      `${fieldName} must be a valid Ethereum address.`,
      'INVALID_ADDRESS'
    );
  }

  return getAddress(value.trim());
}

function assertCompatibleExistingRecord(
  existing: BlockchainTransactionRecord,
  expected: {
    idempotencyKey: string;
    action: string;
    signerRole: OperationalBlockchainRole;
    chainId: number;
    contractAddress: string;
  }
): void {
  if (
    existing.action !== expected.action ||
    existing.signerRole !== expected.signerRole ||
    existing.chainId !== expected.chainId ||
    existing.contractAddress.toLowerCase() !==
      expected.contractAddress.toLowerCase()
  ) {
    throw new IdempotencyConflictError(expected.idempotencyKey);
  }
}

export async function acquireIdempotentTransaction(
  db: IdempotencyDbClient,
  input: AcquireIdempotentTransactionInput
): Promise<IdempotencyAcquireResult> {
  const idempotencyKey = validateIdempotencyKey(input.idempotencyKey);

  assertOperationalRole(input.signerRole);

  const signerAddress = normalizeAddress(input.signerAddress, 'signerAddress');
  const contractAddress = normalizeAddress(
    input.contractAddress,
    'contractAddress'
  );

  if (
    typeof input.chainId !== 'number' ||
    !Number.isSafeInteger(input.chainId) ||
    input.chainId <= 0
  ) {
    throw new TransactionValidationError(
      'chainId must be a positive safe integer.',
      'INVALID_CHAIN_ID'
    );
  }

  if (typeof input.action !== 'string' || input.action.trim().length === 0) {
    throw new TransactionValidationError(
      'action must be a non-empty string.',
      'INVALID_ACTION'
    );
  }
  const action = input.action.trim();

  const requestPayload = toJsonValue(input.requestPayload ?? {});

  const expected = {
    idempotencyKey,
    action,
    signerRole: input.signerRole,
    chainId: input.chainId,
    contractAddress,
  };

  const existing = await db.blockchainTransaction.findUnique({
    where: { idempotencyKey },
  });

  if (existing !== null) {
    assertCompatibleExistingRecord(existing, expected);
    return { status: 'existing', record: existing };
  }

  try {
    const record = await db.blockchainTransaction.create({
      data: {
        idempotencyKey,
        signerRole: input.signerRole,
        signerAddress,
        contractAddress,
        chainId: input.chainId,
        action,
        status: BlockchainTxStatus.PENDING,
        requestPayload,
        submittedByUserId: input.submittedByUserId ?? null,
        licenseId: input.licenseId ?? null,
      },
    });

    return { status: 'created', record };
  } catch (error) {
    if (isPrismaUniqueConstraintError(error)) {
      const raced = await db.blockchainTransaction.findUnique({
        where: { idempotencyKey },
      });
      if (raced !== null) {
        assertCompatibleExistingRecord(raced, expected);
        return { status: 'existing', record: raced };
      }
    }

    throw error;
  }
}
