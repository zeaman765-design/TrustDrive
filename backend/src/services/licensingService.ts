import { randomBytes, randomUUID } from 'node:crypto';
import {
  BlockchainTxStatus,
  ExamResult,
  LicenseStatus,
  OperationalRole,
  QualificationCycleStatus,
  QualificationCycleType,
} from '../../generated/prisma/enums.js';
import {
  BlockchainConfigError,
  BlockchainConnectionError,
  createJsonRpcProvider,
  sanitizeBlockchainError,
  scrubSensitiveText,
} from '../blockchain/index.js';
import { env } from '../config/env.js';
import { getPrismaClient } from '../lib/prisma.js';
import type { AuthUser } from '../middleware/auth.js';
import { AppError } from '../middleware/errorHandler.js';
import {
  IdempotencyConflictError,
  InvalidTxTransitionError,
  NonceSyncError,
  TransactionBroadcastError,
  TransactionNotFoundError,
  TransactionValidationError,
  collectEnvSecrets,
  sendRoleTransaction,
  toJsonValue,
  trackTransactionConfirmation,
  validateIdempotencyKey,
  type LifecycleDbClient,
  type LifecycleProviderLike,
  type SendRoleTransactionDeps,
  type SendRoleTransactionResult,
  type TransactionsDbClient,
} from '../transactions/index.js';
import type {
  ApplicantRecord,
  BlockchainTransactionRecord,
  CancelCycleInput,
  CreateApplicantInput,
  CycleMutationResult,
  IssueLicenseInput,
  LicenseMutationResult,
  LicenseRecord,
  LicenseStatusReasonInput,
  LicenseWithVerifyUrl,
  LicensingDbClient,
  LicensingService,
  LicensingServiceDeps,
  ListApplicantsQuery,
  ListCyclesQuery,
  ListLicensesQuery,
  OnChainVerifyObject,
  OnChainVerifyTuple,
  PaginatedResult,
  QualificationCycleRecord,
  RecordExamInput,
  RenewLicenseInput,
  SerializedBlockchainTransaction,
  StartCycleInput,
  TransactionDispatcher,
  VerifyLicenseResult,
} from './types.js';

const BYTES32_HEX_REGEX = /^0x[0-9a-fA-F]{64}$/;
const DEFAULT_PAGE = 1;
const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 100;

const CYCLE_START_ACTIONS: Record<QualificationCycleType, string> = {
  [QualificationCycleType.INITIAL]: 'startInitialCycle',
  [QualificationCycleType.RENEWAL]: 'startRenewalCycle',
  [QualificationCycleType.REAPPLICATION]: 'startReapplicationCycle',
};

const CYCLE_ISSUE_ACTIONS: Record<QualificationCycleType, string> = {
  [QualificationCycleType.INITIAL]: 'issueLicense',
  [QualificationCycleType.RENEWAL]: 'renewLicense',
  [QualificationCycleType.REAPPLICATION]: 'issueReappliedLicense',
};

const ALL_ISSUE_ACTIONS = new Set<string>(Object.values(CYCLE_ISSUE_ACTIONS));

export function serializeBlockchainTransaction(
  tx: BlockchainTransactionRecord
): SerializedBlockchainTransaction {
  return {
    ...tx,
    blockNumber: tx.blockNumber !== null ? tx.blockNumber.toString() : null,
    gasUsed: tx.gasUsed !== null ? tx.gasUsed.toString() : null,
  };
}

export function normalizeIdempotencyKey(headerValue?: string | null): string {
  if (headerValue === undefined) {
    return randomUUID();
  }

  try {
    return validateIdempotencyKey(headerValue);
  } catch (error) {
    if (error instanceof TransactionValidationError) {
      throw new AppError(400, 'VALIDATION_ERROR', error.message);
    }
    throw error;
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return (
    value !== null &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    !(value instanceof Date)
  );
}

function areJsonPayloadsEqual(a: unknown, b: unknown): boolean {
  const normA = toJsonValue(a ?? {});
  const normB = toJsonValue(b ?? {});

  const compare = (left: unknown, right: unknown): boolean => {
    if (Object.is(left, right)) {
      return true;
    }

    if (left === null || right === null) {
      return left === right;
    }

    if (typeof left !== typeof right) {
      return false;
    }

    if (Array.isArray(left) && Array.isArray(right)) {
      if (left.length !== right.length) {
        return false;
      }
      for (let i = 0; i < left.length; i += 1) {
        if (!compare(left[i], right[i])) {
          return false;
        }
      }
      return true;
    }

    if (isPlainObject(left) && isPlainObject(right)) {
      const keysA = Object.keys(left)
        .filter((k) => left[k] !== undefined)
        .sort();
      const keysB = Object.keys(right)
        .filter((k) => right[k] !== undefined)
        .sort();

      if (keysA.length !== keysB.length) {
        return false;
      }

      for (let i = 0; i < keysA.length; i += 1) {
        const key = keysA[i];
        if (key !== keysB[i]) {
          return false;
        }
        if (!compare(left[key], right[key])) {
          return false;
        }
      }

      return true;
    }

    return false;
  };

  return compare(normA, normB);
}

function generateBytes32Hex(): string {
  return `0x${randomBytes(32).toString('hex')}`;
}

function generateLicenseNumber(category: number, timestamp: Date): string {
  const year = timestamp.getUTCFullYear();
  const suffix = randomBytes(4).toString('hex').toUpperCase();
  return `TD-C${category}-${year}-${suffix}`;
}

function parsePagination(query?: { page?: number; limit?: number }): {
  page: number;
  limit: number;
  skip: number;
} {
  const rawPage = query?.page ?? DEFAULT_PAGE;
  const rawLimit = query?.limit ?? DEFAULT_LIMIT;
  const page =
    typeof rawPage === 'number' && Number.isSafeInteger(rawPage) && rawPage >= 1
      ? rawPage
      : DEFAULT_PAGE;
  const limit =
    typeof rawLimit === 'number' &&
    Number.isSafeInteger(rawLimit) &&
    rawLimit >= 1 &&
    rawLimit <= MAX_LIMIT
      ? rawLimit
      : DEFAULT_LIMIT;

  return {
    page,
    limit,
    skip: (page - 1) * limit,
  };
}

function parseDate(value: Date | string, fieldName: string): Date {
  const parsed = value instanceof Date ? new Date(value.getTime()) : new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    throw new AppError(
      400,
      'VALIDATION_ERROR',
      `${fieldName} must be a valid date`
    );
  }
  return parsed;
}

function getPrismaErrorCode(error: unknown): string | undefined {
  if (error !== null && typeof error === 'object' && 'code' in error) {
    const code = (error as { code?: unknown }).code;
    return typeof code === 'string' ? code : undefined;
  }
  return undefined;
}

function mapDbError(error: unknown): never {
  if (error instanceof AppError) {
    throw error;
  }

  const code = getPrismaErrorCode(error);
  if (code === 'P2002') {
    throw new AppError(409, 'CONFLICT', 'Resource already exists');
  }
  if (code === 'P2003') {
    throw new AppError(
      400,
      'VALIDATION_ERROR',
      'Referenced resource does not exist'
    );
  }
  if (code === 'P2025') {
    throw new AppError(404, 'NOT_FOUND', 'Requested resource was not found');
  }

  throw error;
}

function mapTxError(error: unknown, extraSecrets: readonly string[]): never {
  if (error instanceof AppError) {
    throw error;
  }

  const prismaCode = getPrismaErrorCode(error);
  if (prismaCode === 'P2002' || prismaCode === 'P2003' || prismaCode === 'P2025') {
    mapDbError(error);
  }

  if (error instanceof IdempotencyConflictError) {
    throw new AppError(409, 'IDEMPOTENCY_CONFLICT', error.message);
  }

  if (error instanceof TransactionValidationError) {
    throw new AppError(400, 'VALIDATION_ERROR', error.message);
  }

  if (error instanceof TransactionNotFoundError) {
    throw new AppError(404, 'NOT_FOUND', error.message);
  }

  if (error instanceof BlockchainConnectionError) {
    const scrubbed = scrubSensitiveText(error.message, extraSecrets);
    if (error.code === 'TIMEOUT') {
      throw new AppError(504, 'BLOCKCHAIN_TIMEOUT', scrubbed);
    }
    throw new AppError(502, 'BLOCKCHAIN_ERROR', scrubbed);
  }

  if (
    error instanceof BlockchainConfigError ||
    error instanceof TransactionBroadcastError ||
    error instanceof NonceSyncError ||
    error instanceof InvalidTxTransitionError
  ) {
    const scrubbed = scrubSensitiveText(error.message, extraSecrets);
    throw new AppError(502, 'BLOCKCHAIN_ERROR', scrubbed);
  }

  const sanitized = sanitizeBlockchainError(
    error,
    'Blockchain transaction failed',
    extraSecrets
  );
  throw new AppError(502, 'BLOCKCHAIN_ERROR', sanitized.message);
}

function mapOnChainEffectiveStatus(
  statusValue: number | bigint,
  isValid: boolean,
  fallbackStatus: string
): string {
  const numeric = Number(statusValue);
  switch (numeric) {
    case 1:
      return isValid ? LicenseStatus.ACTIVE : fallbackStatus;
    case 2:
      return LicenseStatus.EXPIRED;
    case 3:
      return LicenseStatus.SUSPENDED;
    case 4:
      return LicenseStatus.REVOKED;
    case 0:
      if (fallbackStatus === LicenseStatus.PENDING) {
        return LicenseStatus.PENDING;
      }
      return !isValid && fallbackStatus !== LicenseStatus.ACTIVE
        ? fallbackStatus
        : LicenseStatus.PENDING;
    default:
      return fallbackStatus;
  }
}

export function createLicensingService(
  deps?: LicensingServiceDeps
): LicensingService {
  const resolveDb = (): LicensingDbClient => deps?.db ?? getPrismaClient();
  const dispatchTransaction: TransactionDispatcher =
    deps?.sendTransaction ?? sendRoleTransaction;
  const now = deps?.now ?? (() => new Date());

  const resolveBaseUrl = (): string | undefined => {
    if (
      deps?.env !== undefined &&
      Object.prototype.hasOwnProperty.call(deps.env, 'publicVerifyBaseUrl')
    ) {
      return deps.env.publicVerifyBaseUrl;
    }
    return env.publicVerifyBaseUrl;
  };

  const buildVerifyUrl = (onChainLicenseId: string): string | null => {
    const base = resolveBaseUrl();
    if (typeof base !== 'string' || base.trim().length === 0) {
      return null;
    }
    return `${base.trim().replace(/\/+$/, '')}/${onChainLicenseId}`;
  };

  const buildTxDeps = (db: LicensingDbClient): SendRoleTransactionDeps => ({
    ...(deps?.txDeps ?? {}),
    db: deps?.txDeps?.db ?? (db as unknown as TransactionsDbClient),
    env: deps?.txDeps?.env ?? deps?.env,
    clock: deps?.txDeps?.clock ?? now,
  });

  const getSecrets = (): string[] =>
    collectEnvSecrets(deps?.env ?? env, deps?.txDeps?.rpcUrl);

  const assertIdempotentPayloadMatch = (
    existingTx: BlockchainTransactionRecord,
    expected: {
      idempotencyKey: string;
      allowedActions: ReadonlySet<string> | string;
      expectedRole: OperationalRole;
      expectedPayload: Record<string, unknown>;
    }
  ): void => {
    const actionMatches =
      typeof expected.allowedActions === 'string'
        ? existingTx.action === expected.allowedActions
        : expected.allowedActions.has(existingTx.action);

    if (
      !actionMatches ||
      existingTx.signerRole !== expected.expectedRole ||
      !areJsonPayloadsEqual(existingTx.requestPayload, expected.expectedPayload)
    ) {
      throw new AppError(
        409,
        'IDEMPOTENCY_CONFLICT',
        `Idempotency key '${expected.idempotencyKey}' was already used for a different request.`
      );
    }
  };

  const runSendTransaction = async (
    db: LicensingDbClient,
    params: Parameters<TransactionDispatcher>[0]
  ): Promise<SendRoleTransactionResult> => {
    try {
      const txDeps = buildTxDeps(db);
      const result = await dispatchTransaction(params, txDeps);

      if (
        !deps?.sendTransaction &&
        (result.transaction.status === BlockchainTxStatus.BROADCAST ||
          result.transaction.status === BlockchainTxStatus.MINED)
      ) {
        const ownsProvider = txDeps.provider === undefined;
        const provider =
          txDeps.provider ??
          createJsonRpcProvider({
            env: txDeps.env ?? env,
            rpcUrl: txDeps.rpcUrl,
          });
        try {
          const tracked = await trackTransactionConfirmation(
            db as unknown as LifecycleDbClient,
            provider as unknown as LifecycleProviderLike,
            result.transaction.id,
            {
              env: txDeps.env ?? env,
              rpcUrl: txDeps.rpcUrl,
              now,
            }
          );

          if (
            tracked.status === BlockchainTxStatus.FAILED ||
            tracked.status === BlockchainTxStatus.DROPPED
          ) {
            throw new TransactionBroadcastError(
              tracked.lastErrorMessage ??
                'On-chain transaction failed or was dropped before confirmation.',
              tracked.lastErrorCode ?? 'EXECUTION_REVERTED'
            );
          }

          return {
            ...result,
            transaction: tracked,
          };
        } finally {
          if (ownsProvider && typeof (provider as { destroy?: () => void }).destroy === 'function') {
            (provider as { destroy: () => void }).destroy();
          }
        }
      }

      return result;
    } catch (error) {
      mapTxError(error, getSecrets());
    }
  };

  const linkTransactionToLicense = async (
    db: LicensingDbClient,
    tx: BlockchainTransactionRecord,
    licenseId: string
  ): Promise<BlockchainTransactionRecord> => {
    if (tx.licenseId === licenseId) {
      return tx;
    }

    const existing = await db.blockchainTransaction.findUnique({
      where: { id: tx.id },
    });
    if (!existing) {
      return { ...tx, licenseId };
    }

    return db.blockchainTransaction.update({
      where: { id: tx.id },
      data: { licenseId },
    });
  };

  return {
    async createApplicant(
      input: CreateApplicantInput,
      actor: AuthUser
    ): Promise<ApplicantRecord> {
      const nationalIdNumber = input.nationalIdNumber.trim();
      const fullName = input.fullName.trim();
      const dateOfBirth = parseDate(input.dateOfBirth, 'dateOfBirth');

      let onChainApplicantId: string;
      if (input.onChainApplicantId !== undefined) {
        const trimmedId = input.onChainApplicantId.trim();
        if (!BYTES32_HEX_REGEX.test(trimmedId)) {
          throw new AppError(
            400,
            'VALIDATION_ERROR',
            'onChainApplicantId must be a 0x-prefixed 32-byte hex string'
          );
        }
        onChainApplicantId = trimmedId.toLowerCase();
      } else {
        onChainApplicantId = generateBytes32Hex();
      }

      const db = resolveDb();

      const existingByNationalId = await db.applicant.findUnique({
        where: { nationalIdNumber },
      });
      if (existingByNationalId) {
        throw new AppError(
          409,
          'CONFLICT',
          'Applicant with this national ID number already exists'
        );
      }

      const existingByOnChainId = await db.applicant.findUnique({
        where: { onChainApplicantId },
      });
      if (existingByOnChainId) {
        throw new AppError(
          409,
          'CONFLICT',
          'Applicant with this on-chain applicant ID already exists'
        );
      }

      let applicant: ApplicantRecord;
      try {
        applicant = await db.applicant.create({
          data: {
            onChainApplicantId,
            nationalIdNumber,
            fullName,
            dateOfBirth,
            phoneNumber:
              input.phoneNumber !== undefined && input.phoneNumber !== null
                ? input.phoneNumber.trim() || null
                : null,
            address:
              input.address !== undefined && input.address !== null
                ? input.address.trim() || null
                : null,
          },
        });
      } catch (error) {
        mapDbError(error);
      }

      await db.auditLog.create({
        data: {
          actorUserId: actor.userId,
          actorRole: actor.role,
          action: 'APPLICANT_CREATED',
          entityType: 'Applicant',
          entityId: applicant.id,
          metadata: {
            onChainApplicantId: applicant.onChainApplicantId,
          },
        },
      });

      return applicant;
    },

    async listApplicants(
      query?: ListApplicantsQuery
    ): Promise<PaginatedResult<ApplicantRecord>> {
      const db = resolveDb();
      const { page, limit, skip } = parsePagination(query);
      const search = query?.search?.trim();

      const where =
        search && search.length > 0
          ? {
              OR: [
                { fullName: { contains: search, mode: 'insensitive' as const } },
                {
                  nationalIdNumber: {
                    contains: search,
                    mode: 'insensitive' as const,
                  },
                },
                {
                  onChainApplicantId: {
                    contains: search,
                    mode: 'insensitive' as const,
                  },
                },
              ],
            }
          : undefined;

      const [items, total] = await Promise.all([
        db.applicant.findMany({
          where,
          skip,
          take: limit,
          orderBy: { createdAt: 'desc' },
        }),
        db.applicant.count({ where }),
      ]);

      return { items, total, page, limit };
    },

    async getApplicantById(id: string): Promise<ApplicantRecord> {
      const db = resolveDb();
      const applicant = await db.applicant.findUnique({ where: { id } });
      if (!applicant) {
        throw new AppError(404, 'NOT_FOUND', 'Applicant not found');
      }
      return applicant;
    },

    async startCycle(
      input: StartCycleInput,
      actor: AuthUser,
      idempotencyKey?: string | null
    ): Promise<CycleMutationResult> {
      const hasExplicitKey = idempotencyKey !== undefined;
      const resolvedKey = normalizeIdempotencyKey(idempotencyKey);
      const action = CYCLE_START_ACTIONS[input.cycleType];

      if (!action) {
        throw new AppError(400, 'VALIDATION_ERROR', 'Invalid cycleType');
      }

      const db = resolveDb();

      const requestPayload = {
        operation: 'startCycle',
        applicantId: input.applicantId,
        category: input.category,
        cycleType: input.cycleType,
        priorLicenseId: input.priorLicenseId ?? null,
      };

      if (hasExplicitKey) {
        const existingTx = await db.blockchainTransaction.findUnique({
          where: { idempotencyKey: resolvedKey },
        });
        if (existingTx) {
          assertIdempotentPayloadMatch(existingTx, {
            idempotencyKey: resolvedKey,
            allowedActions: action,
            expectedRole: OperationalRole.LICENSING_AUTHORITY,
            expectedPayload: requestPayload,
          });

          const existingCycle = await db.qualificationCycle.findFirst({
            where: {
              applicantId: input.applicantId,
              category: input.category,
            },
            orderBy: { cycleNumber: 'desc' },
          });

          if (existingCycle) {
            return {
              cycle: existingCycle,
              transaction: serializeBlockchainTransaction(existingTx),
              deduplicated: true,
            };
          }
        }
      }

      const applicant = await db.applicant.findUnique({
        where: { id: input.applicantId },
      });
      if (!applicant) {
        throw new AppError(404, 'NOT_FOUND', 'Applicant not found');
      }

      if (input.priorLicenseId !== undefined && input.priorLicenseId !== null) {
        const priorLicense = await db.license.findUnique({
          where: { id: input.priorLicenseId },
        });
        if (!priorLicense) {
          throw new AppError(404, 'NOT_FOUND', 'Prior license not found');
        }
        if (
          priorLicense.applicantId !== input.applicantId ||
          priorLicense.category !== input.category
        ) {
          throw new AppError(
            409,
            'CONFLICT',
            'Prior license does not belong to the specified applicant and category'
          );
        }
      }

      const activeCycle = await db.qualificationCycle.findFirst({
        where: {
          applicantId: input.applicantId,
          category: input.category,
          status: QualificationCycleStatus.IN_PROGRESS,
        },
      });
      if (activeCycle) {
        throw new AppError(
          409,
          'CONFLICT',
          'An active qualification cycle is already in progress for this applicant and category'
        );
      }

      const latestCycle = await db.qualificationCycle.findFirst({
        where: {
          applicantId: input.applicantId,
          category: input.category,
        },
        orderBy: { cycleNumber: 'desc' },
      });
      const nextCycleNumber = (latestCycle?.cycleNumber ?? 0) + 1;

      const txResult = await runSendTransaction(db, {
        idempotencyKey: resolvedKey,
        role: OperationalRole.LICENSING_AUTHORITY,
        action,
        args: [applicant.onChainApplicantId, input.category],
        requestPayload,
        submittedByUserId: actor.userId,
      });

      if (txResult.deduplicated) {
        assertIdempotentPayloadMatch(txResult.transaction, {
          idempotencyKey: resolvedKey,
          allowedActions: action,
          expectedRole: OperationalRole.LICENSING_AUTHORITY,
          expectedPayload: requestPayload,
        });

        const existingCycle = await db.qualificationCycle.findFirst({
          where: {
            applicantId: input.applicantId,
            category: input.category,
          },
          orderBy: { cycleNumber: 'desc' },
        });

        if (existingCycle) {
          return {
            cycle: existingCycle,
            transaction: serializeBlockchainTransaction(txResult.transaction),
            deduplicated: true,
          };
        }

        throw new AppError(
          409,
          'CONFLICT',
          'Concurrent request with this Idempotency-Key is still completing; please retry'
        );
      }

      let cycle: QualificationCycleRecord;
      try {
        cycle = await db.qualificationCycle.create({
          data: {
            applicantId: input.applicantId,
            category: input.category,
            cycleNumber: nextCycleNumber,
            cycleType: input.cycleType,
            status: QualificationCycleStatus.IN_PROGRESS,
            priorLicenseId: input.priorLicenseId ?? null,
          },
        });
      } catch (error) {
        mapDbError(error);
      }

      await db.auditLog.create({
        data: {
          actorUserId: actor.userId,
          actorRole: actor.role,
          action: 'CYCLE_STARTED',
          entityType: 'QualificationCycle',
          entityId: cycle.id,
          metadata: {
            applicantId: input.applicantId,
            category: input.category,
            cycleType: input.cycleType,
            cycleNumber: cycle.cycleNumber,
            priorLicenseId: input.priorLicenseId ?? null,
            transactionId: txResult.transaction.id,
          },
        },
      });

      return {
        cycle,
        transaction: serializeBlockchainTransaction(txResult.transaction),
        deduplicated: txResult.deduplicated,
      };
    },

    async listCycles(
      query?: ListCyclesQuery
    ): Promise<PaginatedResult<QualificationCycleRecord>> {
      const db = resolveDb();
      const { page, limit, skip } = parsePagination(query);

      const where = {
        ...(query?.applicantId ? { applicantId: query.applicantId } : {}),
        ...(query?.category !== undefined ? { category: query.category } : {}),
        ...(query?.status !== undefined ? { status: query.status } : {}),
      };

      const [items, total] = await Promise.all([
        db.qualificationCycle.findMany({
          where,
          skip,
          take: limit,
          orderBy: { startedAt: 'desc' },
        }),
        db.qualificationCycle.count({ where }),
      ]);

      return { items, total, page, limit };
    },

    async getCycleById(id: string): Promise<QualificationCycleRecord> {
      const db = resolveDb();
      const cycle = await db.qualificationCycle.findUnique({ where: { id } });
      if (!cycle) {
        throw new AppError(404, 'NOT_FOUND', 'Qualification cycle not found');
      }
      return cycle;
    },

    async cancelCycle(
      cycleId: string,
      input: CancelCycleInput,
      actor: AuthUser,
      idempotencyKey?: string | null
    ): Promise<CycleMutationResult> {
      const hasExplicitKey = idempotencyKey !== undefined;
      const resolvedKey = normalizeIdempotencyKey(idempotencyKey);
      const reason = input.reason.trim();
      const db = resolveDb();

      const requestPayload = {
        operation: 'cancelCycle',
        cycleId,
        reason,
      };

      if (hasExplicitKey) {
        const existingTx = await db.blockchainTransaction.findUnique({
          where: { idempotencyKey: resolvedKey },
        });
        if (existingTx) {
          assertIdempotentPayloadMatch(existingTx, {
            idempotencyKey: resolvedKey,
            allowedActions: 'cancelQualificationCycle',
            expectedRole: OperationalRole.LICENSING_AUTHORITY,
            expectedPayload: requestPayload,
          });

          const existingCycle = await db.qualificationCycle.findUnique({
            where: { id: cycleId },
          });
          if (!existingCycle) {
            throw new AppError(404, 'NOT_FOUND', 'Qualification cycle not found');
          }

          return {
            cycle: existingCycle,
            transaction: serializeBlockchainTransaction(existingTx),
            deduplicated: true,
          };
        }
      }

      const cycle = await db.qualificationCycle.findUnique({
        where: { id: cycleId },
      });
      if (!cycle) {
        throw new AppError(404, 'NOT_FOUND', 'Qualification cycle not found');
      }

      if (cycle.status !== QualificationCycleStatus.IN_PROGRESS) {
        throw new AppError(
          409,
          'CONFLICT',
          `Cannot cancel qualification cycle in status ${cycle.status}`
        );
      }

      const applicant = await db.applicant.findUnique({
        where: { id: cycle.applicantId },
      });
      if (!applicant) {
        throw new AppError(404, 'NOT_FOUND', 'Applicant not found');
      }

      const txResult = await runSendTransaction(db, {
        idempotencyKey: resolvedKey,
        role: OperationalRole.LICENSING_AUTHORITY,
        action: 'cancelQualificationCycle',
        args: [applicant.onChainApplicantId, cycle.category, reason],
        requestPayload,
        submittedByUserId: actor.userId,
      });

      if (txResult.deduplicated) {
        assertIdempotentPayloadMatch(txResult.transaction, {
          idempotencyKey: resolvedKey,
          allowedActions: 'cancelQualificationCycle',
          expectedRole: OperationalRole.LICENSING_AUTHORITY,
          expectedPayload: requestPayload,
        });

        const existingCycle = await db.qualificationCycle.findUnique({
          where: { id: cycleId },
        });
        if (!existingCycle) {
          throw new AppError(404, 'NOT_FOUND', 'Qualification cycle not found');
        }

        return {
          cycle: existingCycle,
          transaction: serializeBlockchainTransaction(txResult.transaction),
          deduplicated: true,
        };
      }

      const cancelledAt = now();
      let updatedCycle: QualificationCycleRecord;
      try {
        updatedCycle = await db.qualificationCycle.update({
          where: { id: cycle.id },
          data: {
            status: QualificationCycleStatus.CANCELLED,
            cancellationReason: reason,
            cancelledAt,
          },
        });
      } catch (error) {
        mapDbError(error);
      }

      await db.auditLog.create({
        data: {
          actorUserId: actor.userId,
          actorRole: actor.role,
          action: 'CYCLE_CANCELLED',
          entityType: 'QualificationCycle',
          entityId: updatedCycle.id,
          metadata: {
            reason,
            transactionId: txResult.transaction.id,
          },
        },
      });

      return {
        cycle: updatedCycle,
        transaction: serializeBlockchainTransaction(txResult.transaction),
        deduplicated: false,
      };
    },

    async recordTraining(
      cycleId: string,
      actor: AuthUser,
      idempotencyKey?: string | null
    ): Promise<CycleMutationResult> {
      const hasExplicitKey = idempotencyKey !== undefined;
      const resolvedKey = normalizeIdempotencyKey(idempotencyKey);
      const db = resolveDb();

      const requestPayload = {
        operation: 'recordTraining',
        cycleId,
      };

      if (hasExplicitKey) {
        const existingTx = await db.blockchainTransaction.findUnique({
          where: { idempotencyKey: resolvedKey },
        });
        if (existingTx) {
          assertIdempotentPayloadMatch(existingTx, {
            idempotencyKey: resolvedKey,
            allowedActions: 'recordTrainingCompletion',
            expectedRole: OperationalRole.DRIVING_SCHOOL,
            expectedPayload: requestPayload,
          });

          const existingCycle = await db.qualificationCycle.findUnique({
            where: { id: cycleId },
          });
          if (!existingCycle) {
            throw new AppError(404, 'NOT_FOUND', 'Qualification cycle not found');
          }

          return {
            cycle: existingCycle,
            transaction: serializeBlockchainTransaction(existingTx),
            deduplicated: true,
          };
        }
      }

      const cycle = await db.qualificationCycle.findUnique({
        where: { id: cycleId },
      });
      if (!cycle) {
        throw new AppError(404, 'NOT_FOUND', 'Qualification cycle not found');
      }

      if (cycle.status !== QualificationCycleStatus.IN_PROGRESS) {
        throw new AppError(
          409,
          'CONFLICT',
          `Cannot record training for qualification cycle in status ${cycle.status}`
        );
      }

      if (cycle.trainingCompleted) {
        throw new AppError(
          409,
          'CONFLICT',
          'Training completion has already been recorded for this cycle'
        );
      }

      const applicant = await db.applicant.findUnique({
        where: { id: cycle.applicantId },
      });
      if (!applicant) {
        throw new AppError(404, 'NOT_FOUND', 'Applicant not found');
      }

      const txResult = await runSendTransaction(db, {
        idempotencyKey: resolvedKey,
        role: OperationalRole.DRIVING_SCHOOL,
        action: 'recordTrainingCompletion',
        args: [applicant.onChainApplicantId, cycle.category],
        requestPayload,
        submittedByUserId: actor.userId,
      });

      if (txResult.deduplicated) {
        assertIdempotentPayloadMatch(txResult.transaction, {
          idempotencyKey: resolvedKey,
          allowedActions: 'recordTrainingCompletion',
          expectedRole: OperationalRole.DRIVING_SCHOOL,
          expectedPayload: requestPayload,
        });

        const existingCycle = await db.qualificationCycle.findUnique({
          where: { id: cycleId },
        });
        if (!existingCycle) {
          throw new AppError(404, 'NOT_FOUND', 'Qualification cycle not found');
        }

        return {
          cycle: existingCycle,
          transaction: serializeBlockchainTransaction(txResult.transaction),
          deduplicated: true,
        };
      }

      const trainingCompletedAt = now();
      let updatedCycle: QualificationCycleRecord;
      try {
        updatedCycle = await db.qualificationCycle.update({
          where: { id: cycle.id },
          data: {
            trainingCompleted: true,
            trainingSchoolAddress: txResult.transaction.signerAddress,
            trainingCompletedAt,
          },
        });
      } catch (error) {
        mapDbError(error);
      }

      await db.auditLog.create({
        data: {
          actorUserId: actor.userId,
          actorRole: actor.role,
          action: 'TRAINING_RECORDED',
          entityType: 'QualificationCycle',
          entityId: updatedCycle.id,
          metadata: {
            trainingSchoolAddress: txResult.transaction.signerAddress,
            transactionId: txResult.transaction.id,
          },
        },
      });

      return {
        cycle: updatedCycle,
        transaction: serializeBlockchainTransaction(txResult.transaction),
        deduplicated: false,
      };
    },

    async recordExam(
      cycleId: string,
      input: RecordExamInput,
      actor: AuthUser,
      idempotencyKey?: string | null
    ): Promise<CycleMutationResult> {
      const hasExplicitKey = idempotencyKey !== undefined;
      const resolvedKey = normalizeIdempotencyKey(idempotencyKey);

      if (input.result !== ExamResult.PASSED && input.result !== ExamResult.FAILED) {
        throw new AppError(
          400,
          'VALIDATION_ERROR',
          'Exam result must be PASSED or FAILED'
        );
      }

      const db = resolveDb();

      const requestPayload = {
        operation: 'recordExam',
        cycleId,
        result: input.result,
      };

      if (hasExplicitKey) {
        const existingTx = await db.blockchainTransaction.findUnique({
          where: { idempotencyKey: resolvedKey },
        });
        if (existingTx) {
          assertIdempotentPayloadMatch(existingTx, {
            idempotencyKey: resolvedKey,
            allowedActions: 'recordExamResult',
            expectedRole: OperationalRole.EXAMINER,
            expectedPayload: requestPayload,
          });

          const existingCycle = await db.qualificationCycle.findUnique({
            where: { id: cycleId },
          });
          if (!existingCycle) {
            throw new AppError(404, 'NOT_FOUND', 'Qualification cycle not found');
          }

          return {
            cycle: existingCycle,
            transaction: serializeBlockchainTransaction(existingTx),
            deduplicated: true,
          };
        }
      }

      const cycle = await db.qualificationCycle.findUnique({
        where: { id: cycleId },
      });
      if (!cycle) {
        throw new AppError(404, 'NOT_FOUND', 'Qualification cycle not found');
      }

      if (cycle.status !== QualificationCycleStatus.IN_PROGRESS) {
        throw new AppError(
          409,
          'CONFLICT',
          `Cannot record exam for qualification cycle in status ${cycle.status}`
        );
      }

      if (!cycle.trainingCompleted) {
        throw new AppError(
          409,
          'CONFLICT',
          'Training must be completed before recording exam results'
        );
      }

      if (cycle.examResult === ExamResult.PASSED) {
        throw new AppError(
          409,
          'CONFLICT',
          'Exam has already been passed for this qualification cycle'
        );
      }

      const applicant = await db.applicant.findUnique({
        where: { id: cycle.applicantId },
      });
      if (!applicant) {
        throw new AppError(404, 'NOT_FOUND', 'Applicant not found');
      }

      const examStatusUint8 = input.result === ExamResult.PASSED ? 2 : 1;

      const txResult = await runSendTransaction(db, {
        idempotencyKey: resolvedKey,
        role: OperationalRole.EXAMINER,
        action: 'recordExamResult',
        args: [applicant.onChainApplicantId, cycle.category, examStatusUint8],
        requestPayload,
        submittedByUserId: actor.userId,
      });

      if (txResult.deduplicated) {
        assertIdempotentPayloadMatch(txResult.transaction, {
          idempotencyKey: resolvedKey,
          allowedActions: 'recordExamResult',
          expectedRole: OperationalRole.EXAMINER,
          expectedPayload: requestPayload,
        });

        const existingCycle = await db.qualificationCycle.findUnique({
          where: { id: cycleId },
        });
        if (!existingCycle) {
          throw new AppError(404, 'NOT_FOUND', 'Qualification cycle not found');
        }

        return {
          cycle: existingCycle,
          transaction: serializeBlockchainTransaction(txResult.transaction),
          deduplicated: true,
        };
      }

      const examRecordedAt = now();
      let updatedCycle: QualificationCycleRecord;
      try {
        updatedCycle = await db.qualificationCycle.update({
          where: { id: cycle.id },
          data: {
            examResult: input.result,
            examinerAddress: txResult.transaction.signerAddress,
            examRecordedAt,
          },
        });
      } catch (error) {
        mapDbError(error);
      }

      await db.auditLog.create({
        data: {
          actorUserId: actor.userId,
          actorRole: actor.role,
          action: 'EXAM_RECORDED',
          entityType: 'QualificationCycle',
          entityId: updatedCycle.id,
          metadata: {
            result: input.result,
            examinerAddress: txResult.transaction.signerAddress,
            transactionId: txResult.transaction.id,
          },
        },
      });

      return {
        cycle: updatedCycle,
        transaction: serializeBlockchainTransaction(txResult.transaction),
        deduplicated: false,
      };
    },

    async issueLicense(
      input: IssueLicenseInput,
      actor: AuthUser,
      idempotencyKey?: string | null
    ): Promise<LicenseMutationResult> {
      const hasExplicitKey = idempotencyKey !== undefined;
      const resolvedKey = normalizeIdempotencyKey(idempotencyKey);
      const expiresAtDate = parseDate(input.expiresAt, 'expiresAt');
      const trimmedLicenseNumber =
        input.licenseNumber !== undefined ? input.licenseNumber.trim() : undefined;
      const trimmedMetadataHash =
        input.metadataHash !== undefined ? input.metadataHash.trim() : undefined;

      if (trimmedLicenseNumber !== undefined && trimmedLicenseNumber.length === 0) {
        throw new AppError(
          400,
          'VALIDATION_ERROR',
          'licenseNumber must not be empty'
        );
      }

      const db = resolveDb();

      const requestPayload = {
        operation: 'issueLicense',
        cycleId: input.cycleId,
        licenseNumber: trimmedLicenseNumber ?? null,
        metadataHash: trimmedMetadataHash ?? null,
        expiresAt: expiresAtDate.toISOString(),
      };

      if (hasExplicitKey) {
        const existingTx = await db.blockchainTransaction.findUnique({
          where: { idempotencyKey: resolvedKey },
        });
        if (existingTx) {
          assertIdempotentPayloadMatch(existingTx, {
            idempotencyKey: resolvedKey,
            allowedActions: ALL_ISSUE_ACTIONS,
            expectedRole: OperationalRole.LICENSING_AUTHORITY,
            expectedPayload: requestPayload,
          });

          const existingLicense = existingTx.licenseId
            ? await db.license.findUnique({ where: { id: existingTx.licenseId } })
            : await db.license.findUnique({ where: { cycleId: input.cycleId } });

          if (existingLicense) {
            return {
              license: existingLicense,
              verifyUrl: buildVerifyUrl(existingLicense.onChainLicenseId),
              transaction: serializeBlockchainTransaction(existingTx),
              deduplicated: true,
            };
          }
        }
      }

      const currentTime = now();
      if (expiresAtDate.getTime() <= currentTime.getTime()) {
        throw new AppError(
          400,
          'VALIDATION_ERROR',
          'expiresAt must be in the future'
        );
      }

      const cycle = await db.qualificationCycle.findUnique({
        where: { id: input.cycleId },
      });
      if (!cycle) {
        throw new AppError(404, 'NOT_FOUND', 'Qualification cycle not found');
      }

      if (cycle.status !== QualificationCycleStatus.IN_PROGRESS) {
        throw new AppError(
          409,
          'CONFLICT',
          `Cannot issue license for qualification cycle in status ${cycle.status}`
        );
      }

      if (cycle.examResult !== ExamResult.PASSED) {
        throw new AppError(
          409,
          'CONFLICT',
          'Qualification cycle exam must be PASSED before issuing a license'
        );
      }

      const applicant = await db.applicant.findUnique({
        where: { id: cycle.applicantId },
      });
      if (!applicant) {
        throw new AppError(404, 'NOT_FOUND', 'Applicant not found');
      }

      const contractAction = CYCLE_ISSUE_ACTIONS[cycle.cycleType];
      const onChainLicenseId = generateBytes32Hex();
      const verificationHash = generateBytes32Hex();
      const metadataHash = trimmedMetadataHash || generateBytes32Hex();
      const licenseNumber =
        trimmedLicenseNumber ?? generateLicenseNumber(cycle.category, currentTime);
      const expiresAtUnixSec = Math.floor(expiresAtDate.getTime() / 1000);

      const txResult = await runSendTransaction(db, {
        idempotencyKey: resolvedKey,
        role: OperationalRole.LICENSING_AUTHORITY,
        action: contractAction,
        args: [
          onChainLicenseId,
          applicant.onChainApplicantId,
          expiresAtUnixSec,
          cycle.category,
        ],
        requestPayload,
        submittedByUserId: actor.userId,
      });

      if (txResult.deduplicated) {
        assertIdempotentPayloadMatch(txResult.transaction, {
          idempotencyKey: resolvedKey,
          allowedActions: contractAction,
          expectedRole: OperationalRole.LICENSING_AUTHORITY,
          expectedPayload: requestPayload,
        });

        const existingLicense = txResult.transaction.licenseId
          ? await db.license.findUnique({
              where: { id: txResult.transaction.licenseId },
            })
          : await db.license.findUnique({ where: { cycleId: input.cycleId } });

        if (existingLicense) {
          return {
            license: existingLicense,
            verifyUrl: buildVerifyUrl(existingLicense.onChainLicenseId),
            transaction: serializeBlockchainTransaction(txResult.transaction),
            deduplicated: true,
          };
        }

        throw new AppError(
          409,
          'CONFLICT',
          'Concurrent request with this Idempotency-Key is still completing; please retry'
        );
      }

      const isConfirmed =
        txResult.transaction.status === BlockchainTxStatus.CONFIRMED;
      const issueTime = now();

      let license: LicenseRecord;
      try {
        license = await db.license.create({
          data: {
            onChainLicenseId,
            licenseNumber,
            applicantId: cycle.applicantId,
            cycleId: cycle.id,
            previousLicenseId: cycle.priorLicenseId ?? null,
            category: cycle.category,
            status: isConfirmed ? LicenseStatus.ACTIVE : LicenseStatus.PENDING,
            metadataHash,
            verificationHash,
            issuerAddress: txResult.transaction.signerAddress,
            issuedByUserId: actor.userId,
            issuedAt: isConfirmed ? issueTime : null,
            expiresAt: expiresAtDate,
          },
        });
      } catch (error) {
        mapDbError(error);
      }

      const linkedTx = await linkTransactionToLicense(
        db,
        txResult.transaction,
        license.id
      );

      await db.qualificationCycle.update({
        where: { id: cycle.id },
        data: { status: QualificationCycleStatus.ISSUED },
      });

      await db.auditLog.create({
        data: {
          actorUserId: actor.userId,
          actorRole: actor.role,
          action: 'LICENSE_ISSUED',
          entityType: 'License',
          entityId: license.id,
          metadata: {
            cycleId: cycle.id,
            onChainLicenseId: license.onChainLicenseId,
            contractAction,
            transactionId: linkedTx.id,
          },
        },
      });

      return {
        license,
        verifyUrl: buildVerifyUrl(license.onChainLicenseId),
        transaction: serializeBlockchainTransaction(linkedTx),
        deduplicated: txResult.deduplicated,
      };
    },

    async renewLicense(
      licenseId: string,
      input: RenewLicenseInput,
      actor: AuthUser,
      idempotencyKey?: string | null
    ): Promise<LicenseMutationResult> {
      const hasExplicitKey = idempotencyKey !== undefined;
      const resolvedKey = normalizeIdempotencyKey(idempotencyKey);
      const expiresAtDate = parseDate(input.expiresAt, 'expiresAt');
      const trimmedLicenseNumber =
        input.licenseNumber !== undefined ? input.licenseNumber.trim() : undefined;
      const trimmedMetadataHash =
        input.metadataHash !== undefined ? input.metadataHash.trim() : undefined;

      if (trimmedLicenseNumber !== undefined && trimmedLicenseNumber.length === 0) {
        throw new AppError(
          400,
          'VALIDATION_ERROR',
          'licenseNumber must not be empty'
        );
      }

      const db = resolveDb();

      const requestPayload = {
        operation: 'renewLicense',
        priorLicenseId: licenseId,
        cycleId: input.cycleId ?? null,
        licenseNumber: trimmedLicenseNumber ?? null,
        metadataHash: trimmedMetadataHash ?? null,
        expiresAt: expiresAtDate.toISOString(),
      };

      const findExistingRenewedLicense = async (
        tx: BlockchainTransactionRecord
      ): Promise<LicenseRecord | null> => {
        if (tx.licenseId) {
          const byId = await db.license.findUnique({ where: { id: tx.licenseId } });
          if (byId) {
            return byId;
          }
        }
        if (input.cycleId) {
          const byCycle = await db.license.findUnique({
            where: { cycleId: input.cycleId },
          });
          if (byCycle) {
            return byCycle;
          }
        }
        return db.license.findFirst({
          where: { previousLicenseId: licenseId },
          orderBy: { createdAt: 'desc' },
        });
      };

      if (hasExplicitKey) {
        const existingTx = await db.blockchainTransaction.findUnique({
          where: { idempotencyKey: resolvedKey },
        });
        if (existingTx) {
          assertIdempotentPayloadMatch(existingTx, {
            idempotencyKey: resolvedKey,
            allowedActions: 'renewLicense',
            expectedRole: OperationalRole.LICENSING_AUTHORITY,
            expectedPayload: requestPayload,
          });

          const existingLicense = await findExistingRenewedLicense(existingTx);
          if (existingLicense) {
            return {
              license: existingLicense,
              verifyUrl: buildVerifyUrl(existingLicense.onChainLicenseId),
              transaction: serializeBlockchainTransaction(existingTx),
              deduplicated: true,
            };
          }
        }
      }

      const currentTime = now();
      if (expiresAtDate.getTime() <= currentTime.getTime()) {
        throw new AppError(
          400,
          'VALIDATION_ERROR',
          'expiresAt must be in the future'
        );
      }

      const priorLicense = await db.license.findUnique({
        where: { id: licenseId },
      });
      if (!priorLicense) {
        throw new AppError(404, 'NOT_FOUND', 'Prior license not found');
      }

      if (
        priorLicense.status === LicenseStatus.REVOKED ||
        priorLicense.status === LicenseStatus.SUSPENDED ||
        priorLicense.status === LicenseStatus.PENDING
      ) {
        throw new AppError(
          409,
          'CONFLICT',
          `Cannot renew license in status ${priorLicense.status}`
        );
      }

      let cycle: QualificationCycleRecord | null = null;
      if (input.cycleId !== undefined && input.cycleId !== null) {
        cycle = await db.qualificationCycle.findUnique({
          where: { id: input.cycleId },
        });
        if (!cycle) {
          throw new AppError(404, 'NOT_FOUND', 'Qualification cycle not found');
        }
        if (
          cycle.applicantId !== priorLicense.applicantId ||
          cycle.category !== priorLicense.category
        ) {
          throw new AppError(
            409,
            'CONFLICT',
            'Qualification cycle does not match prior license applicant and category'
          );
        }
        if (
          cycle.status !== QualificationCycleStatus.IN_PROGRESS ||
          cycle.examResult !== ExamResult.PASSED
        ) {
          throw new AppError(
            409,
            'CONFLICT',
            'Qualification cycle must be IN_PROGRESS with PASSED exam result'
          );
        }
      }

      const applicant = await db.applicant.findUnique({
        where: { id: priorLicense.applicantId },
      });
      if (!applicant) {
        throw new AppError(404, 'NOT_FOUND', 'Applicant not found');
      }

      const newOnChainLicenseId = generateBytes32Hex();
      const verificationHash = generateBytes32Hex();
      const metadataHash = trimmedMetadataHash || generateBytes32Hex();
      const licenseNumber =
        trimmedLicenseNumber ??
        generateLicenseNumber(priorLicense.category, currentTime);
      const expiresAtUnixSec = Math.floor(expiresAtDate.getTime() / 1000);

      const txResult = await runSendTransaction(db, {
        idempotencyKey: resolvedKey,
        role: OperationalRole.LICENSING_AUTHORITY,
        action: 'renewLicense',
        args: [
          newOnChainLicenseId,
          applicant.onChainApplicantId,
          expiresAtUnixSec,
          priorLicense.category,
        ],
        requestPayload,
        submittedByUserId: actor.userId,
      });

      if (txResult.deduplicated) {
        assertIdempotentPayloadMatch(txResult.transaction, {
          idempotencyKey: resolvedKey,
          allowedActions: 'renewLicense',
          expectedRole: OperationalRole.LICENSING_AUTHORITY,
          expectedPayload: requestPayload,
        });

        const existingLicense = await findExistingRenewedLicense(
          txResult.transaction
        );
        if (existingLicense) {
          return {
            license: existingLicense,
            verifyUrl: buildVerifyUrl(existingLicense.onChainLicenseId),
            transaction: serializeBlockchainTransaction(txResult.transaction),
            deduplicated: true,
          };
        }

        throw new AppError(
          409,
          'CONFLICT',
          'Concurrent request with this Idempotency-Key is still completing; please retry'
        );
      }

      const isConfirmed =
        txResult.transaction.status === BlockchainTxStatus.CONFIRMED;
      const issueTime = now();

      let newLicense: LicenseRecord;
      try {
        newLicense = await db.license.create({
          data: {
            onChainLicenseId: newOnChainLicenseId,
            licenseNumber,
            applicantId: priorLicense.applicantId,
            cycleId: cycle ? cycle.id : null,
            previousLicenseId: priorLicense.id,
            category: priorLicense.category,
            status: isConfirmed ? LicenseStatus.ACTIVE : LicenseStatus.PENDING,
            metadataHash,
            verificationHash,
            issuerAddress: txResult.transaction.signerAddress,
            issuedByUserId: actor.userId,
            issuedAt: isConfirmed ? issueTime : null,
            expiresAt: expiresAtDate,
          },
        });
      } catch (error) {
        mapDbError(error);
      }

      const linkedTx = await linkTransactionToLicense(
        db,
        txResult.transaction,
        newLicense.id
      );

      if (cycle) {
        await db.qualificationCycle.update({
          where: { id: cycle.id },
          data: { status: QualificationCycleStatus.ISSUED },
        });
      }

      await db.auditLog.create({
        data: {
          actorUserId: actor.userId,
          actorRole: actor.role,
          action: 'LICENSE_RENEWED',
          entityType: 'License',
          entityId: newLicense.id,
          metadata: {
            previousLicenseId: priorLicense.id,
            cycleId: cycle ? cycle.id : null,
            onChainLicenseId: newLicense.onChainLicenseId,
            transactionId: linkedTx.id,
          },
        },
      });

      return {
        license: newLicense,
        verifyUrl: buildVerifyUrl(newLicense.onChainLicenseId),
        transaction: serializeBlockchainTransaction(linkedTx),
        deduplicated: txResult.deduplicated,
      };
    },

    async suspendLicense(
      licenseId: string,
      input: LicenseStatusReasonInput,
      actor: AuthUser,
      idempotencyKey?: string | null
    ): Promise<LicenseMutationResult> {
      const hasExplicitKey = idempotencyKey !== undefined;
      const resolvedKey = normalizeIdempotencyKey(idempotencyKey);
      const reason = input.reason?.trim() || null;
      const db = resolveDb();

      const requestPayload = {
        operation: 'suspendLicense',
        licenseId,
        reason,
      };

      if (hasExplicitKey) {
        const existingTx = await db.blockchainTransaction.findUnique({
          where: { idempotencyKey: resolvedKey },
        });
        if (existingTx) {
          assertIdempotentPayloadMatch(existingTx, {
            idempotencyKey: resolvedKey,
            allowedActions: 'suspendLicense',
            expectedRole: OperationalRole.LICENSING_AUTHORITY,
            expectedPayload: requestPayload,
          });

          const existingLicense = await db.license.findUnique({
            where: { id: licenseId },
          });
          if (!existingLicense) {
            throw new AppError(404, 'NOT_FOUND', 'License not found');
          }

          return {
            license: existingLicense,
            verifyUrl: buildVerifyUrl(existingLicense.onChainLicenseId),
            transaction: serializeBlockchainTransaction(existingTx),
            deduplicated: true,
          };
        }
      }

      const license = await db.license.findUnique({
        where: { id: licenseId },
      });
      if (!license) {
        throw new AppError(404, 'NOT_FOUND', 'License not found');
      }

      if (license.status !== LicenseStatus.ACTIVE) {
        throw new AppError(
          409,
          'CONFLICT',
          `Cannot suspend license in status ${license.status}`
        );
      }

      const txResult = await runSendTransaction(db, {
        idempotencyKey: resolvedKey,
        role: OperationalRole.LICENSING_AUTHORITY,
        action: 'suspendLicense',
        args: [license.onChainLicenseId],
        requestPayload,
        submittedByUserId: actor.userId,
        licenseId: license.id,
      });

      if (txResult.deduplicated) {
        assertIdempotentPayloadMatch(txResult.transaction, {
          idempotencyKey: resolvedKey,
          allowedActions: 'suspendLicense',
          expectedRole: OperationalRole.LICENSING_AUTHORITY,
          expectedPayload: requestPayload,
        });

        const existingLicense = await db.license.findUnique({
          where: { id: licenseId },
        });
        if (!existingLicense) {
          throw new AppError(404, 'NOT_FOUND', 'License not found');
        }

        return {
          license: existingLicense,
          verifyUrl: buildVerifyUrl(existingLicense.onChainLicenseId),
          transaction: serializeBlockchainTransaction(txResult.transaction),
          deduplicated: true,
        };
      }

      const isConfirmed =
        txResult.transaction.status === BlockchainTxStatus.CONFIRMED;
      const suspendedAt = now();
      let updatedLicense: LicenseRecord = license;
      if (isConfirmed) {
        try {
          updatedLicense = await db.license.update({
            where: { id: license.id },
            data: {
              status: LicenseStatus.SUSPENDED,
              suspendedAt,
            },
          });
        } catch (error) {
          mapDbError(error);
        }
      }

      await db.auditLog.create({
        data: {
          actorUserId: actor.userId,
          actorRole: actor.role,
          action: 'LICENSE_SUSPENDED',
          entityType: 'License',
          entityId: updatedLicense.id,
          metadata: {
            reason,
            transactionId: txResult.transaction.id,
            pendingConfirmation: !isConfirmed,
          },
        },
      });

      return {
        license: updatedLicense,
        verifyUrl: buildVerifyUrl(updatedLicense.onChainLicenseId),
        transaction: serializeBlockchainTransaction(txResult.transaction),
        deduplicated: false,
      };
    },

    async reinstateLicense(
      licenseId: string,
      actor: AuthUser,
      idempotencyKey?: string | null
    ): Promise<LicenseMutationResult> {
      const hasExplicitKey = idempotencyKey !== undefined;
      const resolvedKey = normalizeIdempotencyKey(idempotencyKey);
      const db = resolveDb();

      const requestPayload = {
        operation: 'reinstateLicense',
        licenseId,
      };

      if (hasExplicitKey) {
        const existingTx = await db.blockchainTransaction.findUnique({
          where: { idempotencyKey: resolvedKey },
        });
        if (existingTx) {
          assertIdempotentPayloadMatch(existingTx, {
            idempotencyKey: resolvedKey,
            allowedActions: 'reinstateLicense',
            expectedRole: OperationalRole.LICENSING_AUTHORITY,
            expectedPayload: requestPayload,
          });

          const existingLicense = await db.license.findUnique({
            where: { id: licenseId },
          });
          if (!existingLicense) {
            throw new AppError(404, 'NOT_FOUND', 'License not found');
          }

          return {
            license: existingLicense,
            verifyUrl: buildVerifyUrl(existingLicense.onChainLicenseId),
            transaction: serializeBlockchainTransaction(existingTx),
            deduplicated: true,
          };
        }
      }

      const license = await db.license.findUnique({
        where: { id: licenseId },
      });
      if (!license) {
        throw new AppError(404, 'NOT_FOUND', 'License not found');
      }

      if (license.status !== LicenseStatus.SUSPENDED) {
        throw new AppError(
          409,
          'CONFLICT',
          `Cannot reinstate license in status ${license.status}`
        );
      }

      const txResult = await runSendTransaction(db, {
        idempotencyKey: resolvedKey,
        role: OperationalRole.LICENSING_AUTHORITY,
        action: 'reinstateLicense',
        args: [license.onChainLicenseId],
        requestPayload,
        submittedByUserId: actor.userId,
        licenseId: license.id,
      });

      if (txResult.deduplicated) {
        assertIdempotentPayloadMatch(txResult.transaction, {
          idempotencyKey: resolvedKey,
          allowedActions: 'reinstateLicense',
          expectedRole: OperationalRole.LICENSING_AUTHORITY,
          expectedPayload: requestPayload,
        });

        const existingLicense = await db.license.findUnique({
          where: { id: licenseId },
        });
        if (!existingLicense) {
          throw new AppError(404, 'NOT_FOUND', 'License not found');
        }

        return {
          license: existingLicense,
          verifyUrl: buildVerifyUrl(existingLicense.onChainLicenseId),
          transaction: serializeBlockchainTransaction(txResult.transaction),
          deduplicated: true,
        };
      }

      const isConfirmed =
        txResult.transaction.status === BlockchainTxStatus.CONFIRMED;
      let updatedLicense: LicenseRecord = license;
      if (isConfirmed) {
        try {
          updatedLicense = await db.license.update({
            where: { id: license.id },
            data: {
              status: LicenseStatus.ACTIVE,
              suspendedAt: null,
            },
          });
        } catch (error) {
          mapDbError(error);
        }
      }

      await db.auditLog.create({
        data: {
          actorUserId: actor.userId,
          actorRole: actor.role,
          action: 'LICENSE_REINSTATED',
          entityType: 'License',
          entityId: updatedLicense.id,
          metadata: {
            transactionId: txResult.transaction.id,
            pendingConfirmation: !isConfirmed,
          },
        },
      });

      return {
        license: updatedLicense,
        verifyUrl: buildVerifyUrl(updatedLicense.onChainLicenseId),
        transaction: serializeBlockchainTransaction(txResult.transaction),
        deduplicated: false,
      };
    },

    async revokeLicense(
      licenseId: string,
      input: LicenseStatusReasonInput,
      actor: AuthUser,
      idempotencyKey?: string | null
    ): Promise<LicenseMutationResult> {
      const hasExplicitKey = idempotencyKey !== undefined;
      const resolvedKey = normalizeIdempotencyKey(idempotencyKey);
      const reason = input.reason?.trim() || null;
      const db = resolveDb();

      const requestPayload = {
        operation: 'revokeLicense',
        licenseId,
        reason,
      };

      if (hasExplicitKey) {
        const existingTx = await db.blockchainTransaction.findUnique({
          where: { idempotencyKey: resolvedKey },
        });
        if (existingTx) {
          assertIdempotentPayloadMatch(existingTx, {
            idempotencyKey: resolvedKey,
            allowedActions: 'revokeLicense',
            expectedRole: OperationalRole.LICENSING_AUTHORITY,
            expectedPayload: requestPayload,
          });

          const existingLicense = await db.license.findUnique({
            where: { id: licenseId },
          });
          if (!existingLicense) {
            throw new AppError(404, 'NOT_FOUND', 'License not found');
          }

          return {
            license: existingLicense,
            verifyUrl: buildVerifyUrl(existingLicense.onChainLicenseId),
            transaction: serializeBlockchainTransaction(existingTx),
            deduplicated: true,
          };
        }
      }

      const license = await db.license.findUnique({
        where: { id: licenseId },
      });
      if (!license) {
        throw new AppError(404, 'NOT_FOUND', 'License not found');
      }

      if (license.status === LicenseStatus.REVOKED) {
        throw new AppError(409, 'CONFLICT', 'License is already revoked');
      }

      const txResult = await runSendTransaction(db, {
        idempotencyKey: resolvedKey,
        role: OperationalRole.LICENSING_AUTHORITY,
        action: 'revokeLicense',
        args: [license.onChainLicenseId],
        requestPayload,
        submittedByUserId: actor.userId,
        licenseId: license.id,
      });

      if (txResult.deduplicated) {
        assertIdempotentPayloadMatch(txResult.transaction, {
          idempotencyKey: resolvedKey,
          allowedActions: 'revokeLicense',
          expectedRole: OperationalRole.LICENSING_AUTHORITY,
          expectedPayload: requestPayload,
        });

        const existingLicense = await db.license.findUnique({
          where: { id: licenseId },
        });
        if (!existingLicense) {
          throw new AppError(404, 'NOT_FOUND', 'License not found');
        }

        return {
          license: existingLicense,
          verifyUrl: buildVerifyUrl(existingLicense.onChainLicenseId),
          transaction: serializeBlockchainTransaction(txResult.transaction),
          deduplicated: true,
        };
      }

      const isConfirmed =
        txResult.transaction.status === BlockchainTxStatus.CONFIRMED;
      const revokedAt = now();
      let updatedLicense: LicenseRecord = license;
      if (isConfirmed) {
        try {
          updatedLicense = await db.license.update({
            where: { id: license.id },
            data: {
              status: LicenseStatus.REVOKED,
              revokedAt,
            },
          });
        } catch (error) {
          mapDbError(error);
        }
      }

      await db.auditLog.create({
        data: {
          actorUserId: actor.userId,
          actorRole: actor.role,
          action: 'LICENSE_REVOKED',
          entityType: 'License',
          entityId: updatedLicense.id,
          metadata: {
            reason,
            transactionId: txResult.transaction.id,
            pendingConfirmation: !isConfirmed,
          },
        },
      });

      return {
        license: updatedLicense,
        verifyUrl: buildVerifyUrl(updatedLicense.onChainLicenseId),
        transaction: serializeBlockchainTransaction(txResult.transaction),
        deduplicated: false,
      };
    },

    async listLicenses(
      query?: ListLicensesQuery
    ): Promise<PaginatedResult<LicenseWithVerifyUrl>> {
      const db = resolveDb();
      const { page, limit, skip } = parsePagination(query);

      const where = {
        ...(query?.applicantId ? { applicantId: query.applicantId } : {}),
        ...(query?.category !== undefined ? { category: query.category } : {}),
        ...(query?.status !== undefined ? { status: query.status } : {}),
      };

      const [items, total] = await Promise.all([
        db.license.findMany({
          where,
          skip,
          take: limit,
          orderBy: { createdAt: 'desc' },
        }),
        db.license.count({ where }),
      ]);

      return {
        items: items.map((license) => ({
          ...license,
          verifyUrl: buildVerifyUrl(license.onChainLicenseId),
        })),
        total,
        page,
        limit,
      };
    },

    async getLicenseById(id: string): Promise<LicenseWithVerifyUrl> {
      const db = resolveDb();
      const license = await db.license.findUnique({ where: { id } });
      if (!license) {
        throw new AppError(404, 'NOT_FOUND', 'License not found');
      }
      return {
        ...license,
        verifyUrl: buildVerifyUrl(license.onChainLicenseId),
      };
    },

    async verifyLicense(
      licenseIdOrOnChainId: string,
      actor?: AuthUser,
      channel?: string
    ): Promise<VerifyLicenseResult> {
      const db = resolveDb();
      const trimmedId = licenseIdOrOnChainId.trim();

      let license: LicenseRecord | null;
      if (BYTES32_HEX_REGEX.test(trimmedId)) {
        license = await db.license.findUnique({
          where: { onChainLicenseId: trimmedId },
        });
        if (!license && trimmedId !== trimmedId.toLowerCase()) {
          license = await db.license.findUnique({
            where: { onChainLicenseId: trimmedId.toLowerCase() },
          });
        }
      } else {
        license = await db.license.findUnique({
          where: { id: trimmedId },
        });
      }

      if (!license) {
        throw new AppError(404, 'NOT_FOUND', 'License not found');
      }

      const currentTime = now();
      let effectiveStatus: string = license.status;
      if (
        license.status === LicenseStatus.ACTIVE &&
        license.expiresAt.getTime() <= currentTime.getTime()
      ) {
        effectiveStatus = LicenseStatus.EXPIRED;
      }
      let isValid = effectiveStatus === LicenseStatus.ACTIVE;

      if (deps?.readContract?.verifyLicense) {
        try {
          const onChainResult = await deps.readContract.verifyLicense(
            license.onChainLicenseId
          );
          const onChainIsValid = Boolean(
            'isValid' in onChainResult ? onChainResult.isValid : onChainResult[0]
          );
          const onChainStatusRaw =
            'isValid' in onChainResult
              ? (onChainResult as OnChainVerifyObject).effectiveStatus
              : (onChainResult as OnChainVerifyTuple)[1];

          isValid = onChainIsValid;
          effectiveStatus = mapOnChainEffectiveStatus(
            onChainStatusRaw,
            onChainIsValid,
            effectiveStatus
          );
        } catch (error) {
          if (error instanceof AppError) {
            throw error;
          }
          const extraSecrets = getSecrets();
          if (error instanceof BlockchainConnectionError) {
            const scrubbed = scrubSensitiveText(error.message, extraSecrets);
            if (error.code === 'TIMEOUT') {
              throw new AppError(504, 'BLOCKCHAIN_TIMEOUT', scrubbed);
            }
            throw new AppError(502, 'BLOCKCHAIN_ERROR', scrubbed);
          }
          const sanitized = sanitizeBlockchainError(
            error,
            'Failed to verify license on-chain',
            extraSecrets
          );
          throw new AppError(502, 'BLOCKCHAIN_ERROR', sanitized.message);
        }
      }

      const verificationChannel =
        channel ?? (actor ? 'VERIFIER_API' : 'PUBLIC_API');

      const verificationRecord = await db.verificationRecord.create({
        data: {
          licenseId: license.id,
          onChainLicenseId: license.onChainLicenseId,
          verifiedByUserId: actor?.userId ?? null,
          verifierAddress: null,
          isValid,
          effectiveStatus,
          verificationChannel,
          txHash: null,
          verifiedAt: currentTime,
        },
      });

      await db.auditLog.create({
        data: {
          actorUserId: actor?.userId ?? null,
          actorRole: actor?.role ?? null,
          action: 'LICENSE_VERIFIED',
          entityType: 'License',
          entityId: license.id,
          metadata: {
            onChainLicenseId: license.onChainLicenseId,
            isValid,
            effectiveStatus,
            verificationRecordId: verificationRecord.id,
            verificationChannel,
          },
        },
      });

      return {
        licenseId: license.id,
        onChainLicenseId: license.onChainLicenseId,
        licenseNumber: license.licenseNumber,
        category: license.category,
        isValid,
        effectiveStatus,
        issuedAt: license.issuedAt,
        expiresAt: license.expiresAt,
        verifyUrl: buildVerifyUrl(license.onChainLicenseId),
        verificationRecordId: verificationRecord.id,
        verifiedAt: verificationRecord.verifiedAt,
      };
    },

    async getTransactionById(
      id: string
    ): Promise<SerializedBlockchainTransaction> {
      const db = resolveDb();
      const tx = await db.blockchainTransaction.findUnique({
        where: { id },
      });
      if (!tx) {
        throw new AppError(404, 'NOT_FOUND', 'Blockchain transaction not found');
      }
      return serializeBlockchainTransaction(tx);
    },

    async getTransactionByIdempotencyKey(
      key: string
    ): Promise<SerializedBlockchainTransaction> {
      let validatedKey: string;
      try {
        validatedKey = validateIdempotencyKey(key);
      } catch (error) {
        if (error instanceof TransactionValidationError) {
          throw new AppError(400, 'VALIDATION_ERROR', error.message);
        }
        throw error;
      }

      const db = resolveDb();
      const tx = await db.blockchainTransaction.findUnique({
        where: { idempotencyKey: validatedKey },
      });
      if (!tx) {
        throw new AppError(404, 'NOT_FOUND', 'Blockchain transaction not found');
      }
      return serializeBlockchainTransaction(tx);
    },
  };
}
