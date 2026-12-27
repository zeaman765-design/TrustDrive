import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Prisma } from '../generated/prisma/client.js';
import {
  BlockchainTxStatus,
  ExamResult,
  LicenseStatus,
  OperationalRole,
  QualificationCycleStatus,
  QualificationCycleType,
} from '../generated/prisma/enums.js';

type UpsertResult = PromiseLike<{ id?: string } | void>;

export type SeedDbClient = {
  user: {
    upsert: (args: Prisma.UserUpsertArgs) => UpsertResult;
  };
  applicant: {
    upsert: (args: Prisma.ApplicantUpsertArgs) => UpsertResult;
  };
  qualificationCycle: {
    upsert: (args: Prisma.QualificationCycleUpsertArgs) => UpsertResult;
  };
  license: {
    upsert: (args: Prisma.LicenseUpsertArgs) => UpsertResult;
  };
  blockchainTransaction: {
    upsert: (args: Prisma.BlockchainTransactionUpsertArgs) => UpsertResult;
  };
  blockchainEvent: {
    upsert: (args: Prisma.BlockchainEventUpsertArgs) => UpsertResult;
  };
  blockchainSyncState: {
    upsert: (args: Prisma.BlockchainSyncStateUpsertArgs) => UpsertResult;
  };
  verificationRecord: {
    upsert: (args: Prisma.VerificationRecordUpsertArgs) => UpsertResult;
  };
  auditLog: {
    upsert: (args: Prisma.AuditLogUpsertArgs) => UpsertResult;
  };
};

export type SeedUserFixture = {
  key: string;
  id: string;
  email: string;
  passwordHash: string;
  fullName: string;
  role: OperationalRole;
  walletAddress: string;
  organizationName: string;
  isActive: boolean;
};

export type SeedApplicantFixture = {
  key: string;
  id: string;
  onChainApplicantId: string;
  nationalIdNumber: string;
  fullName: string;
  dateOfBirth: Date;
  phoneNumber: string;
  address: string;
};

export type SeedQualificationCycleFixture = {
  key: string;
  id: string;
  applicantKey: string;
  category: number;
  cycleNumber: number;
  cycleType: QualificationCycleType;
  status: QualificationCycleStatus;
  priorLicenseKey: string | null;
  trainingCompleted: boolean;
  trainingSchoolAddress: string | null;
  trainingCompletedAt: Date | null;
  examResult: ExamResult;
  examinerAddress: string | null;
  examRecordedAt: Date | null;
  cancellationReason: string | null;
  cancelledAt: Date | null;
  startedAt: Date;
};

export type SeedLicenseFixture = {
  key: string;
  id: string;
  onChainLicenseId: string;
  licenseNumber: string;
  applicantKey: string;
  cycleKey: string | null;
  previousLicenseKey: string | null;
  category: number;
  status: LicenseStatus;
  metadataHash: string;
  verificationHash: string;
  issuerAddress: string | null;
  issuedByUserKey: string | null;
  issuedAt: Date | null;
  expiresAt: Date;
  suspendedAt: Date | null;
  revokedAt: Date | null;
};

export type SeedTransactionFixture = {
  key: string;
  id: string;
  idempotencyKey: string;
  signerRole: OperationalRole;
  signerAddress: string;
  contractAddress: string;
  chainId: number;
  action: string;
  txHash: string | null;
  nonce: number | null;
  status: BlockchainTxStatus;
  requestPayload: Prisma.InputJsonValue;
  blockNumber: number | null;
  blockHash: string | null;
  gasUsed: number | null;
  confirmations: number;
  retryCount: number;
  lastErrorCode: string | null;
  lastErrorMessage: string | null;
  submittedByUserKey: string | null;
  licenseKey: string | null;
  broadcastAt: Date | null;
  minedAt: Date | null;
  confirmedAt: Date | null;
};

export type SeedEventFixture = {
  id: string;
  chainId: number;
  contractAddress: string;
  txHash: string;
  logIndex: number;
  blockNumber: number;
  blockHash: string;
  eventName: string;
  payload: Prisma.InputJsonValue;
  processedAt: Date;
};

export type SeedSyncStateFixture = {
  id: string;
  chainId: number;
  contractAddress: string;
  lastProcessedBlock: number;
  lastProcessedBlockHash: string;
  lastSyncedAt: Date;
};

export type SeedVerificationFixture = {
  id: string;
  licenseKey: string | null;
  onChainLicenseId: string;
  verifiedByUserKey: string | null;
  verifierAddress: string | null;
  isValid: boolean;
  effectiveStatus: string;
  verificationChannel: string;
  txHash: string | null;
  verifiedAt: Date;
};

export type SeedAuditLogFixture = {
  id: string;
  actorUserKey: string | null;
  actorRole: OperationalRole | null;
  action: string;
  entityType: string;
  entityKey: string;
  fallbackEntityId: string;
  metadata: Prisma.InputJsonValue;
  createdAt: Date;
};

export type SeedDataset = {
  users: readonly SeedUserFixture[];
  applicants: readonly SeedApplicantFixture[];
  qualificationCycles: readonly SeedQualificationCycleFixture[];
  licenses: readonly SeedLicenseFixture[];
  blockchainTransactions: readonly SeedTransactionFixture[];
  blockchainEvents: readonly SeedEventFixture[];
  blockchainSyncStates: readonly SeedSyncStateFixture[];
  verificationRecords: readonly SeedVerificationFixture[];
  auditLogs: readonly SeedAuditLogFixture[];
};

const TEST_CHAIN_ID = 31337;
const TEST_CONTRACT_ADDRESS = '0x9000000000000000000000000000000000000001';

const WALLET_AUTHORITY = '0x1000000000000000000000000000000000000001';
const WALLET_SCHOOL = '0x1000000000000000000000000000000000000002';
const WALLET_EXAMINER = '0x1000000000000000000000000000000000000003';
const WALLET_VERIFIER = '0x1000000000000000000000000000000000000004';

export function buildSeedData(): SeedDataset {
  const users: SeedUserFixture[] = [
    {
      key: 'user-authority',
      id: '00000000-0000-4000-8000-000000000001',
      email: 'authority.test@trustdrive.local',
      passwordHash: '$seed-test-only-non-login-placeholder-authority',
      fullName: 'Test Licensing Authority Officer',
      role: OperationalRole.LICENSING_AUTHORITY,
      walletAddress: WALLET_AUTHORITY,
      organizationName: 'TrustDrive Test Licensing Authority',
      isActive: true,
    },
    {
      key: 'user-school',
      id: '00000000-0000-4000-8000-000000000002',
      email: 'school.test@trustdrive.local',
      passwordHash: '$seed-test-only-non-login-placeholder-school',
      fullName: 'Test Driving School Instructor',
      role: OperationalRole.DRIVING_SCHOOL,
      walletAddress: WALLET_SCHOOL,
      organizationName: 'TrustDrive Test Driving Academy',
      isActive: true,
    },
    {
      key: 'user-examiner',
      id: '00000000-0000-4000-8000-000000000003',
      email: 'examiner.test@trustdrive.local',
      passwordHash: '$seed-test-only-non-login-placeholder-examiner',
      fullName: 'Test Road Examiner',
      role: OperationalRole.EXAMINER,
      walletAddress: WALLET_EXAMINER,
      organizationName: 'TrustDrive Test Examination Board',
      isActive: true,
    },
    {
      key: 'user-verifier',
      id: '00000000-0000-4000-8000-000000000004',
      email: 'verifier.test@trustdrive.local',
      passwordHash: '$seed-test-only-non-login-placeholder-verifier',
      fullName: 'Test Field Verifier',
      role: OperationalRole.VERIFIER,
      walletAddress: WALLET_VERIFIER,
      organizationName: 'TrustDrive Test Enforcement Unit',
      isActive: true,
    },
  ];

  const applicants: SeedApplicantFixture[] = [
    {
      key: 'applicant-alice',
      id: '00000000-0000-4000-8000-000000000101',
      onChainApplicantId: `0x${'a1'.repeat(32)}`,
      nationalIdNumber: 'TEST-NID-100001',
      fullName: 'Alice Mendoza',
      dateOfBirth: new Date('1994-05-12T00:00:00.000Z'),
      phoneNumber: '+1-555-0101',
      address: '101 Test Boulevard, Metro City',
    },
    {
      key: 'applicant-carlos',
      id: '00000000-0000-4000-8000-000000000102',
      onChainApplicantId: `0x${'b2'.repeat(32)}`,
      nationalIdNumber: 'TEST-NID-100002',
      fullName: 'Carlos Navarro',
      dateOfBirth: new Date('1990-09-23T00:00:00.000Z'),
      phoneNumber: '+1-555-0102',
      address: '202 Test Avenue, Metro City',
    },
    {
      key: 'applicant-elena',
      id: '00000000-0000-4000-8000-000000000103',
      onChainApplicantId: `0x${'c3'.repeat(32)}`,
      nationalIdNumber: 'TEST-NID-100003',
      fullName: 'Elena Reyes',
      dateOfBirth: new Date('1988-11-04T00:00:00.000Z'),
      phoneNumber: '+1-555-0103',
      address: '303 Test Lane, Metro City',
    },
  ];

  const qualificationCycles: SeedQualificationCycleFixture[] = [
    {
      key: 'cycle-alice-cat2-1',
      id: '00000000-0000-4000-8000-000000000201',
      applicantKey: 'applicant-alice',
      category: 2,
      cycleNumber: 1,
      cycleType: QualificationCycleType.INITIAL,
      status: QualificationCycleStatus.ISSUED,
      priorLicenseKey: null,
      trainingCompleted: true,
      trainingSchoolAddress: WALLET_SCHOOL,
      trainingCompletedAt: new Date('2024-01-10T09:00:00.000Z'),
      examResult: ExamResult.PASSED,
      examinerAddress: WALLET_EXAMINER,
      examRecordedAt: new Date('2024-01-15T14:00:00.000Z'),
      cancellationReason: null,
      cancelledAt: null,
      startedAt: new Date('2024-01-02T08:00:00.000Z'),
    },
    {
      key: 'cycle-alice-cat2-2',
      id: '00000000-0000-4000-8000-000000000202',
      applicantKey: 'applicant-alice',
      category: 2,
      cycleNumber: 2,
      cycleType: QualificationCycleType.RENEWAL,
      status: QualificationCycleStatus.IN_PROGRESS,
      priorLicenseKey: 'license-active-2',
      trainingCompleted: true,
      trainingSchoolAddress: WALLET_SCHOOL,
      trainingCompletedAt: new Date('2026-12-01T10:00:00.000Z'),
      examResult: ExamResult.NOT_TAKEN,
      examinerAddress: null,
      examRecordedAt: null,
      cancellationReason: null,
      cancelledAt: null,
      startedAt: new Date('2026-11-25T08:00:00.000Z'),
    },
    {
      key: 'cycle-carlos-cat1-1',
      id: '00000000-0000-4000-8000-000000000203',
      applicantKey: 'applicant-carlos',
      category: 1,
      cycleNumber: 1,
      cycleType: QualificationCycleType.INITIAL,
      status: QualificationCycleStatus.CANCELLED,
      priorLicenseKey: null,
      trainingCompleted: false,
      trainingSchoolAddress: null,
      trainingCompletedAt: null,
      examResult: ExamResult.NOT_TAKEN,
      examinerAddress: null,
      examRecordedAt: null,
      cancellationReason:
        'Applicant requested test cancellation prior to completion',
      cancelledAt: new Date('2025-06-12T16:00:00.000Z'),
      startedAt: new Date('2025-06-01T08:00:00.000Z'),
    },
    {
      key: 'cycle-carlos-cat1-2',
      id: '00000000-0000-4000-8000-000000000204',
      applicantKey: 'applicant-carlos',
      category: 1,
      cycleNumber: 2,
      cycleType: QualificationCycleType.INITIAL,
      status: QualificationCycleStatus.ISSUED,
      priorLicenseKey: null,
      trainingCompleted: true,
      trainingSchoolAddress: WALLET_SCHOOL,
      trainingCompletedAt: new Date('2025-07-10T09:00:00.000Z'),
      examResult: ExamResult.PASSED,
      examinerAddress: WALLET_EXAMINER,
      examRecordedAt: new Date('2025-07-15T15:00:00.000Z'),
      cancellationReason: null,
      cancelledAt: null,
      startedAt: new Date('2025-07-01T08:00:00.000Z'),
    },
    {
      key: 'cycle-elena-cat3-1',
      id: '00000000-0000-4000-8000-000000000205',
      applicantKey: 'applicant-elena',
      category: 3,
      cycleNumber: 1,
      cycleType: QualificationCycleType.REAPPLICATION,
      status: QualificationCycleStatus.ISSUED,
      priorLicenseKey: null,
      trainingCompleted: true,
      trainingSchoolAddress: WALLET_SCHOOL,
      trainingCompletedAt: new Date('2025-08-05T09:00:00.000Z'),
      examResult: ExamResult.PASSED,
      examinerAddress: WALLET_EXAMINER,
      examRecordedAt: new Date('2025-08-12T13:00:00.000Z'),
      cancellationReason: null,
      cancelledAt: null,
      startedAt: new Date('2025-08-01T08:00:00.000Z'),
    },
  ];

  const licenses: SeedLicenseFixture[] = [
    {
      key: 'license-expired-1',
      id: '00000000-0000-4000-8000-000000000301',
      onChainLicenseId: `0x${'d1'.repeat(32)}`,
      licenseNumber: 'TD-TEST-2024-0001',
      applicantKey: 'applicant-alice',
      cycleKey: 'cycle-alice-cat2-1',
      previousLicenseKey: null,
      category: 2,
      status: LicenseStatus.EXPIRED,
      metadataHash: `0x${'e1'.repeat(32)}`,
      verificationHash: `0x${'f1'.repeat(32)}`,
      issuerAddress: WALLET_AUTHORITY,
      issuedByUserKey: 'user-authority',
      issuedAt: new Date('2024-01-16T10:00:00.000Z'),
      expiresAt: new Date('2026-01-16T10:00:00.000Z'),
      suspendedAt: null,
      revokedAt: null,
    },
    {
      key: 'license-active-2',
      id: '00000000-0000-4000-8000-000000000302',
      onChainLicenseId: `0x${'d2'.repeat(32)}`,
      licenseNumber: 'TD-TEST-2026-0002',
      applicantKey: 'applicant-alice',
      cycleKey: null,
      previousLicenseKey: 'license-expired-1',
      category: 2,
      status: LicenseStatus.ACTIVE,
      metadataHash: `0x${'e2'.repeat(32)}`,
      verificationHash: `0x${'f2'.repeat(32)}`,
      issuerAddress: WALLET_AUTHORITY,
      issuedByUserKey: 'user-authority',
      issuedAt: new Date('2026-01-10T10:00:00.000Z'),
      expiresAt: new Date('2029-01-10T10:00:00.000Z'),
      suspendedAt: null,
      revokedAt: null,
    },
    {
      key: 'license-suspended-3',
      id: '00000000-0000-4000-8000-000000000303',
      onChainLicenseId: `0x${'d3'.repeat(32)}`,
      licenseNumber: 'TD-TEST-2025-0003',
      applicantKey: 'applicant-carlos',
      cycleKey: 'cycle-carlos-cat1-2',
      previousLicenseKey: null,
      category: 1,
      status: LicenseStatus.SUSPENDED,
      metadataHash: `0x${'e3'.repeat(32)}`,
      verificationHash: `0x${'f3'.repeat(32)}`,
      issuerAddress: WALLET_AUTHORITY,
      issuedByUserKey: 'user-authority',
      issuedAt: new Date('2025-07-16T10:00:00.000Z'),
      expiresAt: new Date('2028-07-16T10:00:00.000Z'),
      suspendedAt: new Date('2026-05-01T12:00:00.000Z'),
      revokedAt: null,
    },
    {
      key: 'license-revoked-4',
      id: '00000000-0000-4000-8000-000000000304',
      onChainLicenseId: `0x${'d4'.repeat(32)}`,
      licenseNumber: 'TD-TEST-2025-0004',
      applicantKey: 'applicant-elena',
      cycleKey: 'cycle-elena-cat3-1',
      previousLicenseKey: null,
      category: 3,
      status: LicenseStatus.REVOKED,
      metadataHash: `0x${'e4'.repeat(32)}`,
      verificationHash: `0x${'f4'.repeat(32)}`,
      issuerAddress: WALLET_AUTHORITY,
      issuedByUserKey: 'user-authority',
      issuedAt: new Date('2025-08-13T10:00:00.000Z'),
      expiresAt: new Date('2028-08-13T10:00:00.000Z'),
      suspendedAt: null,
      revokedAt: new Date('2026-06-15T15:30:00.000Z'),
    },
    {
      key: 'license-pending-5',
      id: '00000000-0000-4000-8000-000000000305',
      onChainLicenseId: `0x${'d5'.repeat(32)}`,
      licenseNumber: 'TD-TEST-2026-0005',
      applicantKey: 'applicant-alice',
      cycleKey: null,
      previousLicenseKey: 'license-active-2',
      category: 2,
      status: LicenseStatus.PENDING,
      metadataHash: `0x${'e5'.repeat(32)}`,
      verificationHash: `0x${'f5'.repeat(32)}`,
      issuerAddress: WALLET_AUTHORITY,
      issuedByUserKey: 'user-authority',
      issuedAt: null,
      expiresAt: new Date('2030-01-10T10:00:00.000Z'),
      suspendedAt: null,
      revokedAt: null,
    },
  ];

  const txHashBroadcast = `0x${'11'.repeat(32)}`;
  const txHashMined = `0x${'22'.repeat(32)}`;
  const txHashConfirmed = `0x${'33'.repeat(32)}`;
  const txHashFailed = `0x${'44'.repeat(32)}`;

  const blockchainTransactions: SeedTransactionFixture[] = [
    {
      key: 'tx-pending',
      id: '00000000-0000-4000-8000-000000000401',
      idempotencyKey: 'seed-tx-pending-001',
      signerRole: OperationalRole.LICENSING_AUTHORITY,
      signerAddress: WALLET_AUTHORITY,
      contractAddress: TEST_CONTRACT_ADDRESS,
      chainId: TEST_CHAIN_ID,
      action: 'issueLicense',
      txHash: null,
      nonce: null,
      status: BlockchainTxStatus.PENDING,
      requestPayload: {
        onChainLicenseId: `0x${'d5'.repeat(32)}`,
        category: 2,
      },
      blockNumber: null,
      blockHash: null,
      gasUsed: null,
      confirmations: 0,
      retryCount: 0,
      lastErrorCode: null,
      lastErrorMessage: null,
      submittedByUserKey: 'user-authority',
      licenseKey: 'license-pending-5',
      broadcastAt: null,
      minedAt: null,
      confirmedAt: null,
    },
    {
      key: 'tx-broadcast',
      id: '00000000-0000-4000-8000-000000000402',
      idempotencyKey: 'seed-tx-broadcast-002',
      signerRole: OperationalRole.DRIVING_SCHOOL,
      signerAddress: WALLET_SCHOOL,
      contractAddress: TEST_CONTRACT_ADDRESS,
      chainId: TEST_CHAIN_ID,
      action: 'recordTrainingCompletion',
      txHash: txHashBroadcast,
      nonce: 10,
      status: BlockchainTxStatus.BROADCAST,
      requestPayload: {
        onChainApplicantId: `0x${'a1'.repeat(32)}`,
        category: 2,
        cycleNumber: 2,
      },
      blockNumber: null,
      blockHash: null,
      gasUsed: null,
      confirmations: 0,
      retryCount: 0,
      lastErrorCode: null,
      lastErrorMessage: null,
      submittedByUserKey: 'user-school',
      licenseKey: null,
      broadcastAt: new Date('2026-12-01T10:01:00.000Z'),
      minedAt: null,
      confirmedAt: null,
    },
    {
      key: 'tx-mined',
      id: '00000000-0000-4000-8000-000000000403',
      idempotencyKey: 'seed-tx-mined-003',
      signerRole: OperationalRole.EXAMINER,
      signerAddress: WALLET_EXAMINER,
      contractAddress: TEST_CONTRACT_ADDRESS,
      chainId: TEST_CHAIN_ID,
      action: 'recordExamResult',
      txHash: txHashMined,
      nonce: 11,
      status: BlockchainTxStatus.MINED,
      requestPayload: {
        onChainApplicantId: `0x${'b2'.repeat(32)}`,
        category: 1,
        passed: true,
      },
      blockNumber: 1001,
      blockHash: `0x${'aa'.repeat(32)}`,
      gasUsed: 84210,
      confirmations: 1,
      retryCount: 0,
      lastErrorCode: null,
      lastErrorMessage: null,
      submittedByUserKey: 'user-examiner',
      licenseKey: 'license-suspended-3',
      broadcastAt: new Date('2025-07-15T15:00:10.000Z'),
      minedAt: new Date('2025-07-15T15:00:20.000Z'),
      confirmedAt: null,
    },
    {
      key: 'tx-confirmed',
      id: '00000000-0000-4000-8000-000000000404',
      idempotencyKey: 'seed-tx-confirmed-004',
      signerRole: OperationalRole.LICENSING_AUTHORITY,
      signerAddress: WALLET_AUTHORITY,
      contractAddress: TEST_CONTRACT_ADDRESS,
      chainId: TEST_CHAIN_ID,
      action: 'issueLicense',
      txHash: txHashConfirmed,
      nonce: 12,
      status: BlockchainTxStatus.CONFIRMED,
      requestPayload: {
        onChainLicenseId: `0x${'d2'.repeat(32)}`,
        category: 2,
      },
      blockNumber: 1002,
      blockHash: `0x${'bb'.repeat(32)}`,
      gasUsed: 142500,
      confirmations: 6,
      retryCount: 0,
      lastErrorCode: null,
      lastErrorMessage: null,
      submittedByUserKey: 'user-authority',
      licenseKey: 'license-active-2',
      broadcastAt: new Date('2026-01-10T10:00:05.000Z'),
      minedAt: new Date('2026-01-10T10:00:15.000Z'),
      confirmedAt: new Date('2026-01-10T10:01:15.000Z'),
    },
    {
      key: 'tx-failed',
      id: '00000000-0000-4000-8000-000000000405',
      idempotencyKey: 'seed-tx-failed-005',
      signerRole: OperationalRole.VERIFIER,
      signerAddress: WALLET_VERIFIER,
      contractAddress: TEST_CONTRACT_ADDRESS,
      chainId: TEST_CHAIN_ID,
      action: 'verifyLicense',
      txHash: txHashFailed,
      nonce: 13,
      status: BlockchainTxStatus.FAILED,
      requestPayload: {
        onChainLicenseId: `0x${'d4'.repeat(32)}`,
      },
      blockNumber: 1003,
      blockHash: `0x${'cc'.repeat(32)}`,
      gasUsed: 32100,
      confirmations: 2,
      retryCount: 1,
      lastErrorCode: 'EXECUTION_REVERTED',
      lastErrorMessage: 'Simulated revert in test transaction fixture',
      submittedByUserKey: 'user-verifier',
      licenseKey: 'license-revoked-4',
      broadcastAt: new Date('2026-06-16T08:00:00.000Z'),
      minedAt: new Date('2026-06-16T08:00:10.000Z'),
      confirmedAt: null,
    },
    {
      key: 'tx-dropped',
      id: '00000000-0000-4000-8000-000000000406',
      idempotencyKey: 'seed-tx-dropped-006',
      signerRole: OperationalRole.LICENSING_AUTHORITY,
      signerAddress: WALLET_AUTHORITY,
      contractAddress: TEST_CONTRACT_ADDRESS,
      chainId: TEST_CHAIN_ID,
      action: 'suspendLicense',
      txHash: null,
      nonce: 14,
      status: BlockchainTxStatus.DROPPED,
      requestPayload: {
        onChainLicenseId: `0x${'d3'.repeat(32)}`,
      },
      blockNumber: null,
      blockHash: null,
      gasUsed: null,
      confirmations: 0,
      retryCount: 2,
      lastErrorCode: 'NONCE_EXPIRED',
      lastErrorMessage: 'Simulated mempool drop in test transaction fixture',
      submittedByUserKey: 'user-authority',
      licenseKey: 'license-suspended-3',
      broadcastAt: new Date('2026-05-01T11:55:00.000Z'),
      minedAt: null,
      confirmedAt: null,
    },
  ];

  const blockchainEvents: SeedEventFixture[] = [
    {
      id: '00000000-0000-4000-8000-000000000501',
      chainId: TEST_CHAIN_ID,
      contractAddress: TEST_CONTRACT_ADDRESS,
      txHash: txHashMined,
      logIndex: 0,
      blockNumber: 1001,
      blockHash: `0x${'aa'.repeat(32)}`,
      eventName: 'ExamRecorded',
      payload: {
        applicantId: `0x${'b2'.repeat(32)}`,
        category: 1,
        passed: true,
      },
      processedAt: new Date('2025-07-15T15:00:25.000Z'),
    },
    {
      id: '00000000-0000-4000-8000-000000000502',
      chainId: TEST_CHAIN_ID,
      contractAddress: TEST_CONTRACT_ADDRESS,
      txHash: txHashConfirmed,
      logIndex: 0,
      blockNumber: 1002,
      blockHash: `0x${'bb'.repeat(32)}`,
      eventName: 'LicenseIssued',
      payload: {
        licenseId: `0x${'d2'.repeat(32)}`,
        applicantId: `0x${'a1'.repeat(32)}`,
        category: 2,
      },
      processedAt: new Date('2026-01-10T10:01:20.000Z'),
    },
  ];

  const blockchainSyncStates: SeedSyncStateFixture[] = [
    {
      id: '00000000-0000-4000-8000-000000000601',
      chainId: TEST_CHAIN_ID,
      contractAddress: TEST_CONTRACT_ADDRESS,
      lastProcessedBlock: 1003,
      lastProcessedBlockHash: `0x${'cc'.repeat(32)}`,
      lastSyncedAt: new Date('2026-06-16T08:01:00.000Z'),
    },
  ];

  const verificationRecords: SeedVerificationFixture[] = [
    {
      id: '00000000-0000-4000-8000-000000000701',
      licenseKey: 'license-active-2',
      onChainLicenseId: `0x${'d2'.repeat(32)}`,
      verifiedByUserKey: 'user-verifier',
      verifierAddress: WALLET_VERIFIER,
      isValid: true,
      effectiveStatus: LicenseStatus.ACTIVE,
      verificationChannel: 'QR_SCAN',
      txHash: txHashConfirmed,
      verifiedAt: new Date('2026-02-01T09:30:00.000Z'),
    },
    {
      id: '00000000-0000-4000-8000-000000000702',
      licenseKey: 'license-revoked-4',
      onChainLicenseId: `0x${'d4'.repeat(32)}`,
      verifiedByUserKey: 'user-verifier',
      verifierAddress: WALLET_VERIFIER,
      isValid: false,
      effectiveStatus: LicenseStatus.REVOKED,
      verificationChannel: 'PUBLIC_PORTAL',
      txHash: null,
      verifiedAt: new Date('2026-06-20T14:15:00.000Z'),
    },
  ];

  const auditLogs: SeedAuditLogFixture[] = [
    {
      id: '00000000-0000-4000-8000-000000000801',
      actorUserKey: 'user-authority',
      actorRole: OperationalRole.LICENSING_AUTHORITY,
      action: 'LICENSE_ISSUED',
      entityType: 'License',
      entityKey: 'license-active-2',
      fallbackEntityId: '00000000-0000-4000-8000-000000000302',
      metadata: {
        licenseNumber: 'TD-TEST-2026-0002',
        category: 2,
      },
      createdAt: new Date('2026-01-10T10:01:25.000Z'),
    },
    {
      id: '00000000-0000-4000-8000-000000000802',
      actorUserKey: 'user-verifier',
      actorRole: OperationalRole.VERIFIER,
      action: 'LICENSE_VERIFIED',
      entityType: 'License',
      entityKey: 'license-revoked-4',
      fallbackEntityId: '00000000-0000-4000-8000-000000000304',
      metadata: {
        effectiveStatus: LicenseStatus.REVOKED,
        isValid: false,
      },
      createdAt: new Date('2026-06-20T14:15:05.000Z'),
    },
  ];

  return {
    users,
    applicants,
    qualificationCycles,
    licenses,
    blockchainTransactions,
    blockchainEvents,
    blockchainSyncStates,
    verificationRecords,
    auditLogs,
  };
}

function resolveId(result: unknown, fallbackId: string): string {
  if (
    result !== null &&
    typeof result === 'object' &&
    'id' in result &&
    typeof (result as { id?: unknown }).id === 'string' &&
    (result as { id: string }).id.length > 0
  ) {
    return (result as { id: string }).id;
  }
  return fallbackId;
}

async function upsertQualificationCycle(
  client: SeedDbClient,
  cycle: SeedQualificationCycleFixture,
  applicantId: string,
  priorLicenseId: string | null
): Promise<string> {
  const res = await client.qualificationCycle.upsert({
    where: {
      applicantId_category_cycleNumber: {
        applicantId,
        category: cycle.category,
        cycleNumber: cycle.cycleNumber,
      },
    },
    create: {
      id: cycle.id,
      applicantId,
      category: cycle.category,
      cycleNumber: cycle.cycleNumber,
      cycleType: cycle.cycleType,
      status: cycle.status,
      priorLicenseId,
      trainingCompleted: cycle.trainingCompleted,
      trainingSchoolAddress: cycle.trainingSchoolAddress,
      trainingCompletedAt: cycle.trainingCompletedAt,
      examResult: cycle.examResult,
      examinerAddress: cycle.examinerAddress,
      examRecordedAt: cycle.examRecordedAt,
      cancellationReason: cycle.cancellationReason,
      cancelledAt: cycle.cancelledAt,
      startedAt: cycle.startedAt,
    },
    update: {
      cycleType: cycle.cycleType,
      status: cycle.status,
      priorLicenseId,
      trainingCompleted: cycle.trainingCompleted,
      trainingSchoolAddress: cycle.trainingSchoolAddress,
      trainingCompletedAt: cycle.trainingCompletedAt,
      examResult: cycle.examResult,
      examinerAddress: cycle.examinerAddress,
      examRecordedAt: cycle.examRecordedAt,
      cancellationReason: cycle.cancellationReason,
      cancelledAt: cycle.cancelledAt,
      startedAt: cycle.startedAt,
    },
  });
  return resolveId(res, cycle.id);
}

export async function seedDatabase(client: SeedDbClient): Promise<void> {
  const data = buildSeedData();

  const userIdsByKey = new Map<string, string>();
  for (const user of data.users) {
    const res = await client.user.upsert({
      where: { email: user.email },
      create: {
        id: user.id,
        email: user.email,
        passwordHash: user.passwordHash,
        fullName: user.fullName,
        role: user.role,
        walletAddress: user.walletAddress,
        organizationName: user.organizationName,
        isActive: user.isActive,
      },
      update: {
        passwordHash: user.passwordHash,
        fullName: user.fullName,
        role: user.role,
        walletAddress: user.walletAddress,
        organizationName: user.organizationName,
        isActive: user.isActive,
      },
    });
    userIdsByKey.set(user.key, resolveId(res, user.id));
  }

  const applicantIdsByKey = new Map<string, string>();
  for (const applicant of data.applicants) {
    const res = await client.applicant.upsert({
      where: { onChainApplicantId: applicant.onChainApplicantId },
      create: {
        id: applicant.id,
        onChainApplicantId: applicant.onChainApplicantId,
        nationalIdNumber: applicant.nationalIdNumber,
        fullName: applicant.fullName,
        dateOfBirth: applicant.dateOfBirth,
        phoneNumber: applicant.phoneNumber,
        address: applicant.address,
      },
      update: {
        nationalIdNumber: applicant.nationalIdNumber,
        fullName: applicant.fullName,
        dateOfBirth: applicant.dateOfBirth,
        phoneNumber: applicant.phoneNumber,
        address: applicant.address,
      },
    });
    applicantIdsByKey.set(applicant.key, resolveId(res, applicant.id));
  }

  const cycleIdsByKey = new Map<string, string>();
  for (const cycle of data.qualificationCycles) {
    if (cycle.priorLicenseKey !== null) {
      continue;
    }
    const applicantId =
      applicantIdsByKey.get(cycle.applicantKey) ?? cycle.applicantKey;
    const cycleId = await upsertQualificationCycle(
      client,
      cycle,
      applicantId,
      null
    );
    cycleIdsByKey.set(cycle.key, cycleId);
  }

  const licenseIdsByKey = new Map<string, string>();
  for (const license of data.licenses) {
    const applicantId =
      applicantIdsByKey.get(license.applicantKey) ?? license.applicantKey;
    const cycleId = license.cycleKey
      ? (cycleIdsByKey.get(license.cycleKey) ?? null)
      : null;
    const previousLicenseId = license.previousLicenseKey
      ? (licenseIdsByKey.get(license.previousLicenseKey) ?? null)
      : null;
    const issuedByUserId = license.issuedByUserKey
      ? (userIdsByKey.get(license.issuedByUserKey) ?? null)
      : null;

    const res = await client.license.upsert({
      where: { onChainLicenseId: license.onChainLicenseId },
      create: {
        id: license.id,
        onChainLicenseId: license.onChainLicenseId,
        licenseNumber: license.licenseNumber,
        applicantId,
        cycleId,
        previousLicenseId,
        category: license.category,
        status: license.status,
        metadataHash: license.metadataHash,
        verificationHash: license.verificationHash,
        issuerAddress: license.issuerAddress,
        issuedByUserId,
        issuedAt: license.issuedAt,
        expiresAt: license.expiresAt,
        suspendedAt: license.suspendedAt,
        revokedAt: license.revokedAt,
      },
      update: {
        licenseNumber: license.licenseNumber,
        applicantId,
        cycleId,
        previousLicenseId,
        category: license.category,
        status: license.status,
        metadataHash: license.metadataHash,
        verificationHash: license.verificationHash,
        issuerAddress: license.issuerAddress,
        issuedByUserId,
        issuedAt: license.issuedAt,
        expiresAt: license.expiresAt,
        suspendedAt: license.suspendedAt,
        revokedAt: license.revokedAt,
      },
    });
    licenseIdsByKey.set(license.key, resolveId(res, license.id));
  }

  for (const cycle of data.qualificationCycles) {
    if (cycle.priorLicenseKey === null) {
      continue;
    }
    const applicantId =
      applicantIdsByKey.get(cycle.applicantKey) ?? cycle.applicantKey;
    const priorLicenseId = licenseIdsByKey.get(cycle.priorLicenseKey) ?? null;
    const cycleId = await upsertQualificationCycle(
      client,
      cycle,
      applicantId,
      priorLicenseId
    );
    cycleIdsByKey.set(cycle.key, cycleId);
  }

  for (const tx of data.blockchainTransactions) {
    const submittedByUserId = tx.submittedByUserKey
      ? (userIdsByKey.get(tx.submittedByUserKey) ?? null)
      : null;
    const licenseId = tx.licenseKey
      ? (licenseIdsByKey.get(tx.licenseKey) ?? null)
      : null;

    await client.blockchainTransaction.upsert({
      where: { idempotencyKey: tx.idempotencyKey },
      create: {
        id: tx.id,
        idempotencyKey: tx.idempotencyKey,
        signerRole: tx.signerRole,
        signerAddress: tx.signerAddress,
        contractAddress: tx.contractAddress,
        chainId: tx.chainId,
        action: tx.action,
        txHash: tx.txHash,
        nonce: tx.nonce,
        status: tx.status,
        requestPayload: tx.requestPayload,
        blockNumber: tx.blockNumber,
        blockHash: tx.blockHash,
        gasUsed: tx.gasUsed,
        confirmations: tx.confirmations,
        retryCount: tx.retryCount,
        lastErrorCode: tx.lastErrorCode,
        lastErrorMessage: tx.lastErrorMessage,
        submittedByUserId,
        licenseId,
        broadcastAt: tx.broadcastAt,
        minedAt: tx.minedAt,
        confirmedAt: tx.confirmedAt,
      },
      update: {
        signerRole: tx.signerRole,
        signerAddress: tx.signerAddress,
        contractAddress: tx.contractAddress,
        chainId: tx.chainId,
        action: tx.action,
        txHash: tx.txHash,
        nonce: tx.nonce,
        status: tx.status,
        requestPayload: tx.requestPayload,
        blockNumber: tx.blockNumber,
        blockHash: tx.blockHash,
        gasUsed: tx.gasUsed,
        confirmations: tx.confirmations,
        retryCount: tx.retryCount,
        lastErrorCode: tx.lastErrorCode,
        lastErrorMessage: tx.lastErrorMessage,
        submittedByUserId,
        licenseId,
        broadcastAt: tx.broadcastAt,
        minedAt: tx.minedAt,
        confirmedAt: tx.confirmedAt,
      },
    });
  }

  for (const event of data.blockchainEvents) {
    await client.blockchainEvent.upsert({
      where: {
        txHash_logIndex: {
          txHash: event.txHash,
          logIndex: event.logIndex,
        },
      },
      create: {
        id: event.id,
        chainId: event.chainId,
        contractAddress: event.contractAddress,
        txHash: event.txHash,
        logIndex: event.logIndex,
        blockNumber: event.blockNumber,
        blockHash: event.blockHash,
        eventName: event.eventName,
        payload: event.payload,
        processedAt: event.processedAt,
      },
      update: {
        chainId: event.chainId,
        contractAddress: event.contractAddress,
        blockNumber: event.blockNumber,
        blockHash: event.blockHash,
        eventName: event.eventName,
        payload: event.payload,
        processedAt: event.processedAt,
      },
    });
  }

  for (const syncState of data.blockchainSyncStates) {
    await client.blockchainSyncState.upsert({
      where: {
        chainId_contractAddress: {
          chainId: syncState.chainId,
          contractAddress: syncState.contractAddress,
        },
      },
      create: {
        id: syncState.id,
        chainId: syncState.chainId,
        contractAddress: syncState.contractAddress,
        lastProcessedBlock: syncState.lastProcessedBlock,
        lastProcessedBlockHash: syncState.lastProcessedBlockHash,
        lastSyncedAt: syncState.lastSyncedAt,
      },
      update: {
        lastProcessedBlock: syncState.lastProcessedBlock,
        lastProcessedBlockHash: syncState.lastProcessedBlockHash,
        lastSyncedAt: syncState.lastSyncedAt,
      },
    });
  }

  for (const record of data.verificationRecords) {
    const licenseId = record.licenseKey
      ? (licenseIdsByKey.get(record.licenseKey) ?? null)
      : null;
    const verifiedByUserId = record.verifiedByUserKey
      ? (userIdsByKey.get(record.verifiedByUserKey) ?? null)
      : null;

    await client.verificationRecord.upsert({
      where: { id: record.id },
      create: {
        id: record.id,
        licenseId,
        onChainLicenseId: record.onChainLicenseId,
        verifiedByUserId,
        verifierAddress: record.verifierAddress,
        isValid: record.isValid,
        effectiveStatus: record.effectiveStatus,
        verificationChannel: record.verificationChannel,
        txHash: record.txHash,
        verifiedAt: record.verifiedAt,
      },
      update: {
        licenseId,
        onChainLicenseId: record.onChainLicenseId,
        verifiedByUserId,
        verifierAddress: record.verifierAddress,
        isValid: record.isValid,
        effectiveStatus: record.effectiveStatus,
        verificationChannel: record.verificationChannel,
        txHash: record.txHash,
        verifiedAt: record.verifiedAt,
      },
    });
  }

  for (const entry of data.auditLogs) {
    const actorUserId = entry.actorUserKey
      ? (userIdsByKey.get(entry.actorUserKey) ?? null)
      : null;
    const entityId =
      licenseIdsByKey.get(entry.entityKey) ?? entry.fallbackEntityId;

    await client.auditLog.upsert({
      where: { id: entry.id },
      create: {
        id: entry.id,
        actorUserId,
        actorRole: entry.actorRole,
        action: entry.action,
        entityType: entry.entityType,
        entityId,
        metadata: entry.metadata,
        createdAt: entry.createdAt,
      },
      update: {
        actorUserId,
        actorRole: entry.actorRole,
        action: entry.action,
        entityType: entry.entityType,
        entityId,
        metadata: entry.metadata,
        createdAt: entry.createdAt,
      },
    });
  }
}

function isMainModule(): boolean {
  if (!process.argv[1]) {
    return false;
  }
  const entryPath = path.resolve(process.argv[1]);
  const selfPath = path.resolve(fileURLToPath(import.meta.url));
  if (process.platform === 'win32') {
    return entryPath.toLowerCase() === selfPath.toLowerCase();
  }
  return entryPath === selfPath;
}

if (isMainModule()) {
  if (process.env.NODE_ENV === 'production') {
    console.error(
      'Refusing to run development seed in production (NODE_ENV=production). Use `npm run user:provision` to create production institutional accounts.'
    );
    process.exit(1);
  }

  void (async () => {
    await import('dotenv/config');
    const { prisma, connectDatabase, disconnectDatabase } = await import(
      '../src/lib/prisma.js'
    );
    try {
      await connectDatabase();
      await seedDatabase(prisma);
      console.log('TrustDrive database seed completed successfully.');
    } finally {
      await disconnectDatabase();
    }
  })().catch((error: unknown) => {
    const message =
      error instanceof Error ? error.message : 'Unknown seed error';
    console.error(`Database seed failed: ${message}`);
    process.exitCode = 1;
  });
}
