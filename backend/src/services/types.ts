import type {
  AuditLog,
  Applicant,
  BlockchainTransaction,
  License,
  Prisma,
  PrismaClient,
  QualificationCycle,
  User,
  VerificationRecord,
} from '../../generated/prisma/client.js';
import type {
  BlockchainTxStatus,
  ExamResult,
  LicenseStatus,
  OperationalRole,
  QualificationCycleStatus,
  QualificationCycleType,
} from '../../generated/prisma/enums.js';
import type { Env } from '../config/env.js';
import type { AuthUser } from '../middleware/auth.js';
import type {
  SendRoleTransactionDeps,
  SendRoleTransactionInput,
  SendRoleTransactionResult,
  TransactionsDbModels,
} from '../transactions/index.js';

export type UserRecord = User;
export type ApplicantRecord = Applicant;
export type QualificationCycleRecord = QualificationCycle;
export type LicenseRecord = License;
export type BlockchainTransactionRecord = BlockchainTransaction;
export type VerificationRecordModel = VerificationRecord;
export type AuditLogRecord = AuditLog;

export interface AuthDbClient {
  user: {
    findUnique(args: {
      where: Prisma.UserWhereUniqueInput;
    }): PromiseLike<UserRecord | null>;
  };
  auditLog?: {
    create(args: {
      data: Prisma.AuditLogUncheckedCreateInput;
    }): PromiseLike<AuditLogRecord>;
  };
}

export interface LicensingDbClient {
  user: {
    findUnique(args: {
      where: Prisma.UserWhereUniqueInput;
    }): PromiseLike<UserRecord | null>;
  };
  applicant: {
    findUnique(args: {
      where: Prisma.ApplicantWhereUniqueInput;
    }): PromiseLike<ApplicantRecord | null>;
    findFirst(args?: {
      where?: Prisma.ApplicantWhereInput;
      orderBy?:
        | Prisma.ApplicantOrderByWithRelationInput
        | Prisma.ApplicantOrderByWithRelationInput[];
    }): PromiseLike<ApplicantRecord | null>;
    findMany(args?: {
      where?: Prisma.ApplicantWhereInput;
      orderBy?:
        | Prisma.ApplicantOrderByWithRelationInput
        | Prisma.ApplicantOrderByWithRelationInput[];
      skip?: number;
      take?: number;
    }): PromiseLike<ApplicantRecord[]>;
    count(args?: {
      where?: Prisma.ApplicantWhereInput;
    }): PromiseLike<number>;
    create(args: {
      data: Prisma.ApplicantUncheckedCreateInput;
    }): PromiseLike<ApplicantRecord>;
    update(args: {
      where: Prisma.ApplicantWhereUniqueInput;
      data: Prisma.ApplicantUncheckedUpdateInput;
    }): PromiseLike<ApplicantRecord>;
  };
  qualificationCycle: {
    findUnique(args: {
      where: Prisma.QualificationCycleWhereUniqueInput;
    }): PromiseLike<QualificationCycleRecord | null>;
    findFirst(args?: {
      where?: Prisma.QualificationCycleWhereInput;
      orderBy?:
        | Prisma.QualificationCycleOrderByWithRelationInput
        | Prisma.QualificationCycleOrderByWithRelationInput[];
    }): PromiseLike<QualificationCycleRecord | null>;
    findMany(args?: {
      where?: Prisma.QualificationCycleWhereInput;
      orderBy?:
        | Prisma.QualificationCycleOrderByWithRelationInput
        | Prisma.QualificationCycleOrderByWithRelationInput[];
      skip?: number;
      take?: number;
    }): PromiseLike<QualificationCycleRecord[]>;
    count(args?: {
      where?: Prisma.QualificationCycleWhereInput;
    }): PromiseLike<number>;
    create(args: {
      data: Prisma.QualificationCycleUncheckedCreateInput;
    }): PromiseLike<QualificationCycleRecord>;
    update(args: {
      where: Prisma.QualificationCycleWhereUniqueInput;
      data: Prisma.QualificationCycleUncheckedUpdateInput;
    }): PromiseLike<QualificationCycleRecord>;
  };
  license: {
    findUnique(args: {
      where: Prisma.LicenseWhereUniqueInput;
    }): PromiseLike<LicenseRecord | null>;
    findFirst(args?: {
      where?: Prisma.LicenseWhereInput;
      orderBy?:
        | Prisma.LicenseOrderByWithRelationInput
        | Prisma.LicenseOrderByWithRelationInput[];
    }): PromiseLike<LicenseRecord | null>;
    findMany(args?: {
      where?: Prisma.LicenseWhereInput;
      orderBy?:
        | Prisma.LicenseOrderByWithRelationInput
        | Prisma.LicenseOrderByWithRelationInput[];
      skip?: number;
      take?: number;
    }): PromiseLike<LicenseRecord[]>;
    count(args?: {
      where?: Prisma.LicenseWhereInput;
    }): PromiseLike<number>;
    create(args: {
      data: Prisma.LicenseUncheckedCreateInput;
    }): PromiseLike<LicenseRecord>;
    update(args: {
      where: Prisma.LicenseWhereUniqueInput;
      data: Prisma.LicenseUncheckedUpdateInput;
    }): PromiseLike<LicenseRecord>;
  };
  blockchainTransaction: TransactionsDbModels['blockchainTransaction'];
  blockchainEvent?: TransactionsDbModels['blockchainEvent'];
  blockchainSyncState?: TransactionsDbModels['blockchainSyncState'];
  verificationRecord: {
    create(args: {
      data: Prisma.VerificationRecordUncheckedCreateInput;
    }): PromiseLike<VerificationRecordModel>;
  };
  auditLog: {
    create(args: {
      data: Prisma.AuditLogUncheckedCreateInput;
    }): PromiseLike<AuditLogRecord>;
  };
  $transaction?: <T>(
    fn: (tx: TransactionsDbModels) => Promise<T>
  ) => Promise<T>;
}

type _CheckAuthDb = PrismaClient extends AuthDbClient ? true : never;
type _CheckLicensingDb = PrismaClient extends LicensingDbClient ? true : never;

const _assertAuthDb: _CheckAuthDb = true;
const _assertLicensingDb: _CheckLicensingDb = true;

void _assertAuthDb;
void _assertLicensingDb;

export type TransactionDispatcher = (
  input: SendRoleTransactionInput,
  deps?: SendRoleTransactionDeps
) => Promise<SendRoleTransactionResult>;

export type OnChainVerifyTuple = readonly [
  isValid: boolean,
  effectiveStatus: number | bigint,
  issuedAt: bigint,
  expiresAt: bigint,
  issuer: string,
  category: number | bigint,
];

export type OnChainVerifyObject = {
  isValid: boolean;
  effectiveStatus: number | bigint;
  issuedAt?: bigint;
  expiresAt?: bigint;
  issuer?: string;
  category?: number | bigint;
};

export interface ReadOnlyVerifierContract {
  verifyLicense?: (
    licenseId: string
  ) => Promise<OnChainVerifyTuple | OnChainVerifyObject>;
}

export type SerializedBlockchainTransaction = Omit<
  BlockchainTransactionRecord,
  'blockNumber' | 'gasUsed'
> & {
  blockNumber: string | null;
  gasUsed: string | null;
};

export interface PublicUserDto {
  id: string;
  email: string;
  fullName: string;
  role: OperationalRole;
  walletAddress: string | null;
  organizationName: string | null;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface LoginInput {
  email: string;
  password: string;
}

export interface LoginResult {
  token: string;
  expiresIn: string;
  user: PublicUserDto;
}

export interface AuthServiceDeps {
  db?: AuthDbClient;
  env?: Partial<Env>;
  now?: () => Date;
}

export interface AuthService {
  login(input: LoginInput): Promise<LoginResult>;
  getCurrentUser(userId: string): Promise<PublicUserDto>;
}

export interface PaginatedResult<T> {
  items: T[];
  total: number;
  page: number;
  limit: number;
}

export interface CreateApplicantInput {
  nationalIdNumber: string;
  fullName: string;
  dateOfBirth: Date | string;
  phoneNumber?: string | null;
  address?: string | null;
  onChainApplicantId?: string;
}

export interface ListApplicantsQuery {
  page?: number;
  limit?: number;
  search?: string;
}

export interface StartCycleInput {
  applicantId: string;
  category: number;
  cycleType: QualificationCycleType;
  priorLicenseId?: string | null;
}

export interface ListCyclesQuery {
  page?: number;
  limit?: number;
  applicantId?: string;
  category?: number;
  status?: QualificationCycleStatus;
}

export interface CancelCycleInput {
  reason: string;
}

export interface RecordExamInput {
  result: Extract<ExamResult, 'PASSED' | 'FAILED'>;
}

export interface IssueLicenseInput {
  cycleId: string;
  licenseNumber?: string;
  metadataHash?: string;
  expiresAt: Date | string;
}

export interface RenewLicenseInput {
  expiresAt: Date | string;
  cycleId?: string | null;
  licenseNumber?: string;
  metadataHash?: string;
}

export interface LicenseStatusReasonInput {
  reason?: string;
}

export interface ListLicensesQuery {
  page?: number;
  limit?: number;
  applicantId?: string;
  category?: number;
  status?: LicenseStatus;
}

export type LicenseWithVerifyUrl = LicenseRecord & {
  verifyUrl: string | null;
};

export interface CycleMutationResult {
  cycle: QualificationCycleRecord;
  transaction: SerializedBlockchainTransaction;
  deduplicated: boolean;
}

export interface LicenseMutationResult {
  license: LicenseRecord;
  verifyUrl: string | null;
  transaction: SerializedBlockchainTransaction;
  deduplicated: boolean;
}

export interface VerifyLicenseResult {
  licenseId: string;
  onChainLicenseId: string;
  licenseNumber: string;
  category: number;
  isValid: boolean;
  effectiveStatus: string;
  issuedAt: Date | null;
  expiresAt: Date;
  verifyUrl: string | null;
  verificationRecordId: string;
  verifiedAt: Date;
}

export interface LicensingServiceDeps {
  db?: LicensingDbClient;
  sendTransaction?: TransactionDispatcher;
  txDeps?: SendRoleTransactionDeps;
  readContract?: ReadOnlyVerifierContract;
  env?: Partial<Env>;
  now?: () => Date;
}

export interface LicensingService {
  createApplicant(
    input: CreateApplicantInput,
    actor: AuthUser
  ): Promise<ApplicantRecord>;
  listApplicants(
    query?: ListApplicantsQuery
  ): Promise<PaginatedResult<ApplicantRecord>>;
  getApplicantById(id: string): Promise<ApplicantRecord>;

  startCycle(
    input: StartCycleInput,
    actor: AuthUser,
    idempotencyKey?: string | null
  ): Promise<CycleMutationResult>;
  listCycles(
    query?: ListCyclesQuery
  ): Promise<PaginatedResult<QualificationCycleRecord>>;
  getCycleById(id: string): Promise<QualificationCycleRecord>;
  cancelCycle(
    cycleId: string,
    input: CancelCycleInput,
    actor: AuthUser,
    idempotencyKey?: string | null
  ): Promise<CycleMutationResult>;
  recordTraining(
    cycleId: string,
    actor: AuthUser,
    idempotencyKey?: string | null
  ): Promise<CycleMutationResult>;
  recordExam(
    cycleId: string,
    input: RecordExamInput,
    actor: AuthUser,
    idempotencyKey?: string | null
  ): Promise<CycleMutationResult>;

  issueLicense(
    input: IssueLicenseInput,
    actor: AuthUser,
    idempotencyKey?: string | null
  ): Promise<LicenseMutationResult>;
  renewLicense(
    licenseId: string,
    input: RenewLicenseInput,
    actor: AuthUser,
    idempotencyKey?: string | null
  ): Promise<LicenseMutationResult>;
  suspendLicense(
    licenseId: string,
    input: LicenseStatusReasonInput,
    actor: AuthUser,
    idempotencyKey?: string | null
  ): Promise<LicenseMutationResult>;
  reinstateLicense(
    licenseId: string,
    actor: AuthUser,
    idempotencyKey?: string | null
  ): Promise<LicenseMutationResult>;
  revokeLicense(
    licenseId: string,
    input: LicenseStatusReasonInput,
    actor: AuthUser,
    idempotencyKey?: string | null
  ): Promise<LicenseMutationResult>;
  listLicenses(
    query?: ListLicensesQuery
  ): Promise<PaginatedResult<LicenseWithVerifyUrl>>;
  getLicenseById(id: string): Promise<LicenseWithVerifyUrl>;

  verifyLicense(
    licenseIdOrOnChainId: string,
    actor?: AuthUser,
    channel?: string
  ): Promise<VerifyLicenseResult>;

  getTransactionById(id: string): Promise<SerializedBlockchainTransaction>;
  getTransactionByIdempotencyKey(
    key: string
  ): Promise<SerializedBlockchainTransaction>;
}

export type { BlockchainTxStatus, OperationalRole };
