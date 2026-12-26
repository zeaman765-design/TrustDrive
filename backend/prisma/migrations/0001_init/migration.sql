-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "OperationalRole" AS ENUM ('LICENSING_AUTHORITY', 'DRIVING_SCHOOL', 'EXAMINER', 'VERIFIER');

-- CreateEnum
CREATE TYPE "LicenseStatus" AS ENUM ('PENDING', 'ACTIVE', 'EXPIRED', 'SUSPENDED', 'REVOKED');

-- CreateEnum
CREATE TYPE "QualificationCycleType" AS ENUM ('INITIAL', 'RENEWAL', 'REAPPLICATION');

-- CreateEnum
CREATE TYPE "QualificationCycleStatus" AS ENUM ('IN_PROGRESS', 'CANCELLED', 'ISSUED');

-- CreateEnum
CREATE TYPE "ExamResult" AS ENUM ('NOT_TAKEN', 'FAILED', 'PASSED');

-- CreateEnum
CREATE TYPE "BlockchainTxStatus" AS ENUM ('PENDING', 'BROADCAST', 'MINED', 'CONFIRMED', 'FAILED', 'DROPPED');

-- CreateTable
CREATE TABLE "users" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "passwordHash" TEXT NOT NULL,
    "fullName" TEXT NOT NULL,
    "role" "OperationalRole" NOT NULL,
    "walletAddress" TEXT,
    "organizationName" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "applicants" (
    "id" TEXT NOT NULL,
    "onChainApplicantId" TEXT NOT NULL,
    "nationalIdNumber" TEXT NOT NULL,
    "fullName" TEXT NOT NULL,
    "dateOfBirth" TIMESTAMP(3) NOT NULL,
    "phoneNumber" TEXT,
    "address" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "applicants_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "qualification_cycles" (
    "id" TEXT NOT NULL,
    "applicantId" TEXT NOT NULL,
    "category" INTEGER NOT NULL,
    "cycleNumber" INTEGER NOT NULL,
    "cycleType" "QualificationCycleType" NOT NULL,
    "status" "QualificationCycleStatus" NOT NULL DEFAULT 'IN_PROGRESS',
    "priorLicenseId" TEXT,
    "trainingCompleted" BOOLEAN NOT NULL DEFAULT false,
    "trainingSchoolAddress" TEXT,
    "trainingCompletedAt" TIMESTAMP(3),
    "examResult" "ExamResult" NOT NULL DEFAULT 'NOT_TAKEN',
    "examinerAddress" TEXT,
    "examRecordedAt" TIMESTAMP(3),
    "cancellationReason" TEXT,
    "cancelledAt" TIMESTAMP(3),
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "qualification_cycles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "licenses" (
    "id" TEXT NOT NULL,
    "onChainLicenseId" TEXT NOT NULL,
    "licenseNumber" TEXT NOT NULL,
    "applicantId" TEXT NOT NULL,
    "cycleId" TEXT,
    "previousLicenseId" TEXT,
    "category" INTEGER NOT NULL,
    "status" "LicenseStatus" NOT NULL DEFAULT 'PENDING',
    "metadataHash" TEXT NOT NULL,
    "verificationHash" TEXT NOT NULL,
    "issuerAddress" TEXT,
    "issuedByUserId" TEXT,
    "issuedAt" TIMESTAMP(3),
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "suspendedAt" TIMESTAMP(3),
    "revokedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "licenses_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "blockchain_transactions" (
    "id" TEXT NOT NULL,
    "idempotencyKey" TEXT NOT NULL,
    "signerRole" "OperationalRole" NOT NULL,
    "signerAddress" TEXT NOT NULL,
    "contractAddress" TEXT NOT NULL,
    "chainId" INTEGER NOT NULL,
    "action" TEXT NOT NULL,
    "txHash" TEXT,
    "nonce" INTEGER,
    "status" "BlockchainTxStatus" NOT NULL DEFAULT 'PENDING',
    "requestPayload" JSONB NOT NULL,
    "blockNumber" BIGINT,
    "blockHash" TEXT,
    "gasUsed" BIGINT,
    "confirmations" INTEGER NOT NULL DEFAULT 0,
    "retryCount" INTEGER NOT NULL DEFAULT 0,
    "lastErrorCode" TEXT,
    "lastErrorMessage" TEXT,
    "submittedByUserId" TEXT,
    "licenseId" TEXT,
    "broadcastAt" TIMESTAMP(3),
    "minedAt" TIMESTAMP(3),
    "confirmedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "blockchain_transactions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "blockchain_events" (
    "id" TEXT NOT NULL,
    "chainId" INTEGER NOT NULL,
    "contractAddress" TEXT NOT NULL,
    "txHash" TEXT NOT NULL,
    "logIndex" INTEGER NOT NULL,
    "blockNumber" BIGINT NOT NULL,
    "blockHash" TEXT NOT NULL,
    "eventName" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "processedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "blockchain_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "blockchain_sync_states" (
    "id" TEXT NOT NULL,
    "chainId" INTEGER NOT NULL,
    "contractAddress" TEXT NOT NULL,
    "lastProcessedBlock" BIGINT NOT NULL DEFAULT 0,
    "lastProcessedBlockHash" TEXT,
    "lastSyncedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "blockchain_sync_states_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "verification_records" (
    "id" TEXT NOT NULL,
    "licenseId" TEXT,
    "onChainLicenseId" TEXT NOT NULL,
    "verifiedByUserId" TEXT,
    "verifierAddress" TEXT,
    "isValid" BOOLEAN NOT NULL,
    "effectiveStatus" TEXT NOT NULL,
    "verificationChannel" TEXT NOT NULL,
    "txHash" TEXT,
    "verifiedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "verification_records_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "audit_logs" (
    "id" TEXT NOT NULL,
    "actorUserId" TEXT,
    "actorRole" "OperationalRole",
    "action" TEXT NOT NULL,
    "entityType" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_logs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "users_email_key" ON "users"("email");

-- CreateIndex
CREATE UNIQUE INDEX "users_walletAddress_key" ON "users"("walletAddress");

-- CreateIndex
CREATE INDEX "users_role_idx" ON "users"("role");

-- CreateIndex
CREATE INDEX "users_isActive_idx" ON "users"("isActive");

-- CreateIndex
CREATE UNIQUE INDEX "applicants_onChainApplicantId_key" ON "applicants"("onChainApplicantId");

-- CreateIndex
CREATE UNIQUE INDEX "applicants_nationalIdNumber_key" ON "applicants"("nationalIdNumber");

-- CreateIndex
CREATE INDEX "qualification_cycles_applicantId_category_status_idx" ON "qualification_cycles"("applicantId", "category", "status");

-- CreateIndex
CREATE INDEX "qualification_cycles_priorLicenseId_idx" ON "qualification_cycles"("priorLicenseId");

-- CreateIndex
CREATE UNIQUE INDEX "qualification_cycles_applicantId_category_cycleNumber_key" ON "qualification_cycles"("applicantId", "category", "cycleNumber");

-- CreateIndex
CREATE UNIQUE INDEX "licenses_onChainLicenseId_key" ON "licenses"("onChainLicenseId");

-- CreateIndex
CREATE UNIQUE INDEX "licenses_licenseNumber_key" ON "licenses"("licenseNumber");

-- CreateIndex
CREATE UNIQUE INDEX "licenses_cycleId_key" ON "licenses"("cycleId");

-- CreateIndex
CREATE UNIQUE INDEX "licenses_verificationHash_key" ON "licenses"("verificationHash");

-- CreateIndex
CREATE INDEX "licenses_applicantId_category_idx" ON "licenses"("applicantId", "category");

-- CreateIndex
CREATE INDEX "licenses_status_idx" ON "licenses"("status");

-- CreateIndex
CREATE INDEX "licenses_expiresAt_idx" ON "licenses"("expiresAt");

-- CreateIndex
CREATE INDEX "licenses_previousLicenseId_idx" ON "licenses"("previousLicenseId");

-- CreateIndex
CREATE INDEX "licenses_issuedByUserId_idx" ON "licenses"("issuedByUserId");

-- CreateIndex
CREATE UNIQUE INDEX "blockchain_transactions_idempotencyKey_key" ON "blockchain_transactions"("idempotencyKey");

-- CreateIndex
CREATE UNIQUE INDEX "blockchain_transactions_txHash_key" ON "blockchain_transactions"("txHash");

-- CreateIndex
CREATE INDEX "blockchain_transactions_status_createdAt_idx" ON "blockchain_transactions"("status", "createdAt");

-- CreateIndex
CREATE INDEX "blockchain_transactions_signerRole_signerAddress_nonce_idx" ON "blockchain_transactions"("signerRole", "signerAddress", "nonce");

-- CreateIndex
CREATE INDEX "blockchain_transactions_blockNumber_idx" ON "blockchain_transactions"("blockNumber");

-- CreateIndex
CREATE INDEX "blockchain_transactions_licenseId_idx" ON "blockchain_transactions"("licenseId");

-- CreateIndex
CREATE INDEX "blockchain_transactions_submittedByUserId_idx" ON "blockchain_transactions"("submittedByUserId");

-- CreateIndex
CREATE INDEX "blockchain_events_blockNumber_idx" ON "blockchain_events"("blockNumber");

-- CreateIndex
CREATE INDEX "blockchain_events_eventName_blockNumber_idx" ON "blockchain_events"("eventName", "blockNumber");

-- CreateIndex
CREATE INDEX "blockchain_events_contractAddress_blockNumber_idx" ON "blockchain_events"("contractAddress", "blockNumber");

-- CreateIndex
CREATE UNIQUE INDEX "blockchain_events_txHash_logIndex_key" ON "blockchain_events"("txHash", "logIndex");

-- CreateIndex
CREATE UNIQUE INDEX "blockchain_sync_states_chainId_contractAddress_key" ON "blockchain_sync_states"("chainId", "contractAddress");

-- CreateIndex
CREATE INDEX "verification_records_licenseId_verifiedAt_idx" ON "verification_records"("licenseId", "verifiedAt");

-- CreateIndex
CREATE INDEX "verification_records_onChainLicenseId_verifiedAt_idx" ON "verification_records"("onChainLicenseId", "verifiedAt");

-- CreateIndex
CREATE INDEX "verification_records_verifiedByUserId_idx" ON "verification_records"("verifiedByUserId");

-- CreateIndex
CREATE INDEX "audit_logs_entityType_entityId_createdAt_idx" ON "audit_logs"("entityType", "entityId", "createdAt");

-- CreateIndex
CREATE INDEX "audit_logs_actorUserId_createdAt_idx" ON "audit_logs"("actorUserId", "createdAt");

-- CreateIndex
CREATE INDEX "audit_logs_action_createdAt_idx" ON "audit_logs"("action", "createdAt");

-- AddForeignKey
ALTER TABLE "qualification_cycles" ADD CONSTRAINT "qualification_cycles_applicantId_fkey" FOREIGN KEY ("applicantId") REFERENCES "applicants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "qualification_cycles" ADD CONSTRAINT "qualification_cycles_priorLicenseId_fkey" FOREIGN KEY ("priorLicenseId") REFERENCES "licenses"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "licenses" ADD CONSTRAINT "licenses_applicantId_fkey" FOREIGN KEY ("applicantId") REFERENCES "applicants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "licenses" ADD CONSTRAINT "licenses_cycleId_fkey" FOREIGN KEY ("cycleId") REFERENCES "qualification_cycles"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "licenses" ADD CONSTRAINT "licenses_previousLicenseId_fkey" FOREIGN KEY ("previousLicenseId") REFERENCES "licenses"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "licenses" ADD CONSTRAINT "licenses_issuedByUserId_fkey" FOREIGN KEY ("issuedByUserId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "blockchain_transactions" ADD CONSTRAINT "blockchain_transactions_submittedByUserId_fkey" FOREIGN KEY ("submittedByUserId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "blockchain_transactions" ADD CONSTRAINT "blockchain_transactions_licenseId_fkey" FOREIGN KEY ("licenseId") REFERENCES "licenses"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "verification_records" ADD CONSTRAINT "verification_records_licenseId_fkey" FOREIGN KEY ("licenseId") REFERENCES "licenses"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "verification_records" ADD CONSTRAINT "verification_records_verifiedByUserId_fkey" FOREIGN KEY ("verifiedByUserId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_actorUserId_fkey" FOREIGN KEY ("actorUserId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
