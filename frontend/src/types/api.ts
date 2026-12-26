export type OperationalRole =
  | 'LICENSING_AUTHORITY'
  | 'DRIVING_SCHOOL'
  | 'EXAMINER'
  | 'VERIFIER';

/**
 * UI-level roles include the 4 backend operational roles plus UI-only
 * Administrator and Driver views (without adding DEFAULT_ADMIN_ROLE signing keys).
 */
export type UiRole = OperationalRole | 'ADMINISTRATOR' | 'DRIVER';

export type LicenseStatus =
  | 'PENDING'
  | 'ACTIVE'
  | 'EXPIRED'
  | 'SUSPENDED'
  | 'REVOKED';

export type QualificationCycleType = 'INITIAL' | 'RENEWAL' | 'REAPPLICATION';
export type QualificationCycleStatus = 'IN_PROGRESS' | 'CANCELLED' | 'ISSUED';
export type ExamResult = 'NOT_TAKEN' | 'FAILED' | 'PASSED';
export type BlockchainTxStatus =
  | 'PENDING'
  | 'BROADCAST'
  | 'MINED'
  | 'CONFIRMED'
  | 'FAILED'
  | 'DROPPED';

export interface UserDto {
  id: string;
  email: string;
  fullName: string;
  role: UiRole;
  walletAddress: string;
  organizationName: string;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface LoginResponse {
  token: string;
  user: UserDto;
}

export interface ApplicantDto {
  id: string;
  onChainApplicantId: string;
  nationalIdNumber: string;
  fullName: string;
  dateOfBirth: string;
  phoneNumber: string | null;
  address: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface QualificationCycleDto {
  id: string;
  applicantId: string;
  category: number;
  cycleNumber: number;
  cycleType: QualificationCycleType;
  status: QualificationCycleStatus;
  priorLicenseId: string | null;
  trainingCompleted: boolean;
  trainingSchoolAddress: string | null;
  trainingCompletedAt: string | null;
  examResult: ExamResult;
  examinerAddress: string | null;
  examRecordedAt: string | null;
  cancellationReason: string | null;
  cancelledAt: string | null;
  startedAt: string;
  updatedAt: string;
}

export interface LicenseDto {
  id: string;
  onChainLicenseId: string;
  licenseNumber: string;
  applicantId: string;
  cycleId: string | null;
  previousLicenseId: string | null;
  category: number;
  status: LicenseStatus;
  metadataHash: string | null;
  verificationHash: string;
  issuerAddress: string;
  issuedByUserId: string | null;
  issuedAt: string | null;
  expiresAt: string;
  suspendedAt: string | null;
  revokedAt: string | null;
  verifyUrl?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface BlockchainTransactionDto {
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
  blockNumber: string | null;
  blockHash: string | null;
  gasUsed: string | null;
  confirmations: number;
  retryCount: number;
  lastErrorCode: string | null;
  lastErrorMessage: string | null;
  licenseId: string | null;
  broadcastAt: string | null;
  minedAt: string | null;
  confirmedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface VerifyLicenseDto {
  licenseId: string;
  onChainLicenseId: string;
  licenseNumber: string;
  category: number;
  isValid: boolean;
  effectiveStatus: string;
  issuedAt: string | null;
  expiresAt: string;
  verifyUrl: string | null;
  verificationRecordId: string;
  verifiedAt: string;
}

export interface PaginatedResponse<T> {
  items: T[];
  total: number;
  page: number;
  limit: number;
}

export interface HealthResponse {
  status: string;
  timestamp: string;
}

export interface ApiErrorEnvelope {
  error: {
    code: string;
    message: string;
  };
}
