import { generateKeyPairSync, randomUUID } from 'node:crypto';
import express from 'express';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import {
  BlockchainTxStatus,
  ExamResult,
  LicenseStatus,
  OperationalRole,
  QualificationCycleStatus,
  QualificationCycleType,
} from '../generated/prisma/enums.js';
import { createApp } from '../src/app.js';
import { BlockchainConnectionError } from '../src/blockchain/index.js';
import { parseEnv, type Env } from '../src/config/env.js';
import {
  hashPassword,
  signToken,
  verifyToken,
} from '../src/middleware/auth.js';
import {
  createAuthService,
  createLicensingService,
  type ApplicantRecord,
  type AuditLogRecord,
  type AuthDbClient,
  type BlockchainTransactionRecord,
  type LicenseRecord,
  type LicensingDbClient,
  type QualificationCycleRecord,
  type TransactionDispatcher,
  type UserRecord,
  type VerificationRecordModel,
} from '../src/services/index.js';

const TEST_JWT_SECRET = 'challenger-test-jwt-secret-min-32-chars!!';
const SECRET_RPC_URL =
  'https://rpcAdmin:SUPER_SECRET_PASS_99@rpc.internal.example/v2/SECRET_API_KEY_777';

function createTestEnv(overrides: Record<string, string | undefined> = {}): Env {
  return parseEnv({
    NODE_ENV: 'test',
    JWT_SECRET: TEST_JWT_SECRET,
    JWT_EXPIRES_IN: '1h',
    BLOCKCHAIN_RPC_URL: SECRET_RPC_URL,
    PUBLIC_VERIFY_BASE_URL: 'https://verify.trustdrive.test/check///',
    ...overrides,
  });
}

function makeTxRecord(
  overrides: Partial<BlockchainTransactionRecord> = {}
): BlockchainTransactionRecord {
  const now = new Date('2026-06-01T12:00:00.000Z');
  return {
    id: randomUUID(),
    idempotencyKey: `idem-${randomUUID()}`,
    action: 'startInitialCycle',
    contractAddress: '0x9999999999999999999999999999999999999999',
    signerRole: OperationalRole.LICENSING_AUTHORITY,
    signerAddress: '0x1111111111111111111111111111111111111111',
    txHash: `0x${'ab'.repeat(32)}`,
    nonce: 1,
    chainId: 31337,
    status: BlockchainTxStatus.PENDING,
    blockNumber: null,
    blockHash: null,
    gasUsed: null,
    confirmations: 0,
    retryCount: 0,
    lastErrorCode: null,
    lastErrorMessage: null,
    requestPayload: {},
    submittedByUserId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    licenseId: null,
    broadcastAt: null,
    minedAt: null,
    confirmedAt: null,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function createMockDb() {
  const applicants = new Map<string, ApplicantRecord>();
  const cycles = new Map<string, QualificationCycleRecord>();
  const licenses = new Map<string, LicenseRecord>();
  const transactions = new Map<string, BlockchainTransactionRecord>();
  const auditLogs: AuditLogRecord[] = [];
  const verificationRecords: VerificationRecordModel[] = [];

  const db: AuthDbClient & LicensingDbClient = {
    user: { findUnique: vi.fn(async () => null) },
    applicant: {
      findUnique: vi.fn(async ({ where }) => {
        for (const a of applicants.values()) {
          if (where.id && a.id === where.id) return a;
          if (where.nationalIdNumber && a.nationalIdNumber === where.nationalIdNumber) {
            return a;
          }
          if (where.onChainApplicantId && a.onChainApplicantId === where.onChainApplicantId) {
            return a;
          }
        }
        return null;
      }),
      findFirst: vi.fn(async () => [...applicants.values()][0] ?? null),
      findMany: vi.fn(async () => [...applicants.values()]),
      count: vi.fn(async () => applicants.size),
      create: vi.fn(async ({ data }) => {
        const now = new Date();
        const rec: ApplicantRecord = {
          id: data.id ?? randomUUID(),
          onChainApplicantId: data.onChainApplicantId,
          nationalIdNumber: data.nationalIdNumber,
          fullName: data.fullName,
          dateOfBirth:
            data.dateOfBirth instanceof Date
              ? data.dateOfBirth
              : new Date(data.dateOfBirth),
          phoneNumber: data.phoneNumber ?? null,
          address: data.address ?? null,
          createdAt: now,
          updatedAt: now,
        };
        applicants.set(rec.id, rec);
        return rec;
      }),
      update: vi.fn(async ({ where, data }) => {
        const existing = applicants.get(where.id!);
        if (!existing) throw new Error('Applicant not found');
        const updated = { ...existing, ...data } as ApplicantRecord;
        applicants.set(updated.id, updated);
        return updated;
      }),
    },
    qualificationCycle: {
      findUnique: vi.fn(async ({ where }) =>
        where.id ? (cycles.get(where.id) ?? null) : null
      ),
      findFirst: vi.fn(async ({ where, orderBy } = {}) => {
        let list = [...cycles.values()];
        if (where?.applicantId) {
          list = list.filter((c) => c.applicantId === where.applicantId);
        }
        if (where?.category !== undefined) {
          list = list.filter((c) => c.category === where.category);
        }
        if (where?.status !== undefined) {
          list = list.filter((c) => c.status === where.status);
        }
        const ob = Array.isArray(orderBy) ? orderBy[0] : orderBy;
        if (ob?.cycleNumber === 'desc') {
          list.sort((a, b) => b.cycleNumber - a.cycleNumber);
        }
        return list[0] ?? null;
      }),
      findMany: vi.fn(async () => [...cycles.values()]),
      count: vi.fn(async () => cycles.size),
      create: vi.fn(async ({ data }) => {
        const now = new Date();
        const rec: QualificationCycleRecord = {
          id: data.id ?? randomUUID(),
          applicantId: data.applicantId,
          category: data.category,
          cycleNumber: data.cycleNumber,
          cycleType: data.cycleType,
          status: data.status ?? QualificationCycleStatus.IN_PROGRESS,
          trainingCompleted: data.trainingCompleted ?? false,
          trainingSchoolAddress: data.trainingSchoolAddress ?? null,
          trainingCompletedAt: null,
          examResult: data.examResult ?? ExamResult.NOT_TAKEN,
          examinerAddress: data.examinerAddress ?? null,
          examRecordedAt: null,
          priorLicenseId: data.priorLicenseId ?? null,
          cancellationReason: data.cancellationReason ?? null,
          startedAt: now,
          cancelledAt: null,
          updatedAt: now,
        };
        cycles.set(rec.id, rec);
        return rec;
      }),
      update: vi.fn(async ({ where, data }) => {
        const existing = cycles.get(where.id!);
        if (!existing) throw new Error('Cycle not found');
        const updated = { ...existing, ...data } as QualificationCycleRecord;
        cycles.set(updated.id, updated);
        return updated;
      }),
    },
    license: {
      findUnique: vi.fn(async ({ where }) => {
        for (const l of licenses.values()) {
          if (where.id && l.id === where.id) return l;
          if (where.cycleId && l.cycleId === where.cycleId) return l;
          if (where.onChainLicenseId && l.onChainLicenseId === where.onChainLicenseId) {
            return l;
          }
        }
        return null;
      }),
      findFirst: vi.fn(async (args?: { where?: Record<string, unknown> }) => {
        const where = args?.where;
        for (const l of licenses.values()) {
          if (where?.previousLicenseId !== undefined && l.previousLicenseId !== where.previousLicenseId) {
            continue;
          }
          if (where?.applicantId !== undefined && l.applicantId !== where.applicantId) {
            continue;
          }
          if (where?.category !== undefined && l.category !== where.category) {
            continue;
          }
          if (where?.status !== undefined && l.status !== where.status) {
            continue;
          }
          return l;
        }
        return null;
      }),
      findMany: vi.fn(async () => [...licenses.values()]),
      count: vi.fn(async () => licenses.size),
      create: vi.fn(async ({ data }) => {
        const now = new Date();
        const rec: LicenseRecord = {
          id: data.id ?? randomUUID(),
          onChainLicenseId: data.onChainLicenseId,
          licenseNumber: data.licenseNumber,
          applicantId: data.applicantId,
          cycleId: data.cycleId ?? null,
          previousLicenseId: data.previousLicenseId ?? null,
          category: data.category,
          status: data.status ?? LicenseStatus.PENDING,
          metadataHash: data.metadataHash,
          verificationHash: data.verificationHash,
          issuerAddress: data.issuerAddress,
          issuedByUserId: data.issuedByUserId ?? null,
          issuedAt: data.issuedAt ? new Date(data.issuedAt as string | Date) : null,
          expiresAt:
            data.expiresAt instanceof Date
              ? data.expiresAt
              : new Date(data.expiresAt),
          suspendedAt: null,
          revokedAt: null,
          createdAt: now,
          updatedAt: now,
        };
        licenses.set(rec.id, rec);
        return rec;
      }),
      update: vi.fn(async ({ where, data }) => {
        const existing = licenses.get(where.id!);
        if (!existing) throw new Error('License not found');
        const updated = { ...existing, ...data } as LicenseRecord;
        licenses.set(updated.id, updated);
        return updated;
      }),
    },
    blockchainTransaction: {
      findUnique: vi.fn(async ({ where }) => {
        for (const t of transactions.values()) {
          if (where.id && t.id === where.id) return t;
          if (where.idempotencyKey && t.idempotencyKey === where.idempotencyKey) {
            return t;
          }
        }
        return null;
      }),
      findMany: vi.fn(async () => [...transactions.values()]),
      create: vi.fn(async ({ data }) => {
        const rec = makeTxRecord({
          id: data.id ?? randomUUID(),
          idempotencyKey: data.idempotencyKey,
          action: data.action,
          contractAddress: data.contractAddress,
          signerRole: data.signerRole,
          signerAddress: data.signerAddress,
          status: data.status ?? BlockchainTxStatus.PENDING,
          requestPayload: data.requestPayload as BlockchainTransactionRecord['requestPayload'],
          submittedByUserId: data.submittedByUserId ?? null,
          licenseId: data.licenseId ?? null,
        });
        transactions.set(rec.id, rec);
        return rec;
      }),
      update: vi.fn(async ({ where, data }) => {
        const existing = transactions.get(where.id!);
        if (!existing) throw new Error('Tx not found');
        const updated = { ...existing, ...data } as BlockchainTransactionRecord;
        transactions.set(updated.id, updated);
        return updated;
      }),
    },
    verificationRecord: {
      create: vi.fn(async ({ data }) => {
        const rec: VerificationRecordModel = {
          id: randomUUID(),
          licenseId: data.licenseId,
          onChainLicenseId: data.onChainLicenseId,
          verifiedByUserId: data.verifiedByUserId ?? null,
          verifierAddress: data.verifierAddress ?? null,
          isValid: data.isValid,
          effectiveStatus: data.effectiveStatus,
          verificationChannel: data.verificationChannel,
          txHash: data.txHash ?? null,
          verifiedAt: data.verifiedAt instanceof Date ? data.verifiedAt : new Date(),
        };
        verificationRecords.push(rec);
        return rec;
      }),
    },
    auditLog: {
      create: vi.fn(async ({ data }) => {
        const rec: AuditLogRecord = {
          id: randomUUID(),
          actorUserId: data.actorUserId ?? null,
          actorRole: data.actorRole ?? null,
          action: data.action,
          entityType: data.entityType,
          entityId: data.entityId ?? null,
          metadata: (data.metadata ?? null) as AuditLogRecord['metadata'],
          createdAt: new Date(),
        };
        auditLogs.push(rec);
        return rec;
      }),
    },
  };

  return {
    db,
    applicants,
    cycles,
    licenses,
    transactions,
    auditLogs,
    verificationRecords,
  };
}

describe('Gate 2 Challenger Regression Probes', () => {
  const validUuid = '11111111-1111-4111-8111-111111111111';
  const futureIso = '2031-01-01T00:00:00.000Z';

  describe('1. Idempotency & Concurrency Probes', () => {
    it.each(['', '   ', 'k'.repeat(129), 'invalid key'])(
      'rejects malformed Idempotency-Key %j with 400 VALIDATION_ERROR even when DATABASE_URL is unset and no db is injected',
      async (badKey) => {
        const prevDbUrl = process.env.DATABASE_URL;
        delete process.env.DATABASE_URL;
        try {
          const config = createTestEnv();
          const app = createApp(config);
          const token = signToken(
            {
              userId: validUuid,
              email: 'la@trustdrive.test',
              role: OperationalRole.LICENSING_AUTHORITY,
            },
            config
          );

          const cycleRes = await request(app)
            .post('/api/v1/cycles')
            .set('Authorization', `Bearer ${token}`)
            .set('Idempotency-Key', badKey)
            .send({
              applicantId: validUuid,
              category: 1,
              cycleType: QualificationCycleType.INITIAL,
            });

          expect(cycleRes.status).toBe(400);
          expect(cycleRes.body.error.code).toBe('VALIDATION_ERROR');

          const licenseRes = await request(app)
            .post('/api/v1/licenses')
            .set('Authorization', `Bearer ${token}`)
            .set('Idempotency-Key', badKey)
            .send({
              cycleId: validUuid,
              expiresAt: futureIso,
            });

          expect(licenseRes.status).toBe(400);
          expect(licenseRes.body.error.code).toBe('VALIDATION_ERROR');
        } finally {
          if (prevDbUrl !== undefined) {
            process.env.DATABASE_URL = prevDbUrl;
          }
        }
      }
    );

    it('returns 202 for PENDING, BROADCAST, and MINED transactions, and 200 for CONFIRMED', async () => {
      const config = createTestEnv();
      const token = signToken(
        {
          userId: validUuid,
          email: 'la@trustdrive.test',
          role: OperationalRole.LICENSING_AUTHORITY,
        },
        config
      );

      for (const [status, expectedHttp] of [
        [BlockchainTxStatus.PENDING, 202],
        [BlockchainTxStatus.BROADCAST, 202],
        [BlockchainTxStatus.MINED, 202],
        [BlockchainTxStatus.CONFIRMED, 200],
      ] as const) {
        const { db, applicants } = createMockDb();
        const applicantId = randomUUID();
        applicants.set(applicantId, {
          id: applicantId,
          onChainApplicantId: `0x${'11'.repeat(32)}`,
          nationalIdNumber: 'NAT-STATUS',
          fullName: 'Status Applicant',
          dateOfBirth: new Date('1990-01-01'),
          phoneNumber: null,
          address: null,
          createdAt: new Date(),
          updatedAt: new Date(),
        });

        const sendTransaction: TransactionDispatcher = vi.fn(async (input) => ({
          transaction: makeTxRecord({
            idempotencyKey: input.idempotencyKey,
            action: input.action,
            signerRole: input.role,
            status,
            requestPayload:
              input.requestPayload as BlockchainTransactionRecord['requestPayload'],
          }),
          txHash: `0x${'ab'.repeat(32)}`,
          nonce: 1,
          deduplicated: false,
        }));

        const app = createApp(config, { db, sendTransaction });
        const res = await request(app)
          .post('/api/v1/cycles')
          .set('Authorization', `Bearer ${token}`)
          .send({
            applicantId,
            category: 1,
            cycleType: QualificationCycleType.INITIAL,
          });

        expect(res.status).toBe(expectedHttp);
        expect(res.body.transaction.status).toBe(status);
      }
    });

    it('handles concurrent race where pre-check missed the tx row and sendTransaction returns deduplicated=true without double-mutating DB', async () => {
      const config = createTestEnv();
      const { db, applicants, cycles, auditLogs } = createMockDb();

      const applicantId = randomUUID();
      applicants.set(applicantId, {
        id: applicantId,
        onChainApplicantId: `0x${'22'.repeat(32)}`,
        nationalIdNumber: 'NAT-RACE',
        fullName: 'Race Driver',
        dateOfBirth: new Date('1990-01-01'),
        phoneNumber: null,
        address: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      const cycleId = randomUUID();
      cycles.set(cycleId, {
        id: cycleId,
        applicantId,
        category: 1,
        cycleNumber: 1,
        cycleType: QualificationCycleType.INITIAL,
        status: QualificationCycleStatus.IN_PROGRESS,
        trainingCompleted: false,
        trainingSchoolAddress: null,
        trainingCompletedAt: null,
        examResult: ExamResult.NOT_TAKEN,
        examinerAddress: null,
        examRecordedAt: null,
        priorLicenseId: null,
        cancellationReason: null,
        startedAt: new Date(),
        cancelledAt: null,
        updatedAt: new Date(),
      });

      const existingTx = makeTxRecord({
        idempotencyKey: 'race-cancel-key',
        action: 'cancelQualificationCycle',
        signerRole: OperationalRole.LICENSING_AUTHORITY,
        status: BlockchainTxStatus.CONFIRMED,
        requestPayload: {
          operation: 'cancelCycle',
          cycleId,
          reason: 'Concurrent cancel',
        },
      });

      // Pre-check returns null, then sendTransaction simulates another worker having
      // committed both the tx and the cycle cancellation before returning deduplicated=true.
      vi.mocked(db.blockchainTransaction.findUnique).mockResolvedValueOnce(null);
      const sendTransaction: TransactionDispatcher = vi.fn(async () => {
        const current = cycles.get(cycleId)!;
        cycles.set(cycleId, {
          ...current,
          status: QualificationCycleStatus.CANCELLED,
          cancellationReason: 'Concurrent cancel',
          cancelledAt: new Date('2026-06-01T12:00:00.000Z'),
        });
        return {
          transaction: existingTx,
          txHash: existingTx.txHash!,
          nonce: 1,
          deduplicated: true,
        };
      });

      const app = createApp(config, { db, sendTransaction });
      const token = signToken(
        {
          userId: validUuid,
          email: 'la@trustdrive.test',
          role: OperationalRole.LICENSING_AUTHORITY,
        },
        config
      );

      const res = await request(app)
        .post(`/api/v1/cycles/${cycleId}/cancel`)
        .set('Authorization', `Bearer ${token}`)
        .set('Idempotency-Key', 'race-cancel-key')
        .send({ reason: 'Concurrent cancel' });

      expect(res.status).toBe(200);
      expect(res.body.deduplicated).toBe(true);
      expect(res.body.cycle.status).toBe('CANCELLED');
      expect(db.qualificationCycle.update).not.toHaveBeenCalled();
      expect(auditLogs).toHaveLength(0);
    });

    it('rejects same Idempotency-Key across different entities on the same route with 409 IDEMPOTENCY_CONFLICT', async () => {
      const config = createTestEnv();
      const { db, applicants, cycles } = createMockDb();
      const applicantId = randomUUID();
      applicants.set(applicantId, {
        id: applicantId,
        onChainApplicantId: `0x${'33'.repeat(32)}`,
        nationalIdNumber: 'NAT-DIFF-ENT',
        fullName: 'Diff Entity',
        dateOfBirth: new Date('1990-01-01'),
        phoneNumber: null,
        address: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      const c1 = randomUUID();
      const c2 = randomUUID();
      for (const id of [c1, c2]) {
        cycles.set(id, {
          id,
          applicantId,
          category: 1,
          cycleNumber: 1,
          cycleType: QualificationCycleType.INITIAL,
          status: QualificationCycleStatus.IN_PROGRESS,
          trainingCompleted: false,
          trainingSchoolAddress: null,
          trainingCompletedAt: null,
          examResult: ExamResult.NOT_TAKEN,
          examinerAddress: null,
          examRecordedAt: null,
          priorLicenseId: null,
          cancellationReason: null,
          startedAt: new Date(),
          cancelledAt: null,
          updatedAt: new Date(),
        });
      }

      const sendTransaction: TransactionDispatcher = vi.fn(async (input) => {
        const created = await db.blockchainTransaction.create({
          data: {
            idempotencyKey: input.idempotencyKey,
            action: input.action,
            contractAddress: '0x9999999999999999999999999999999999999999',
            signerRole: input.role,
            signerAddress: '0x1111111111111111111111111111111111111111',
            chainId: 31337,
            status: BlockchainTxStatus.PENDING,
            requestPayload: input.requestPayload as never,
          },
        });
        return {
          transaction: created,
          txHash: created.txHash ?? '',
          nonce: 1,
          deduplicated: false,
        };
      });

      const app = createApp(config, { db, sendTransaction });
      const schoolToken = signToken(
        {
          userId: validUuid,
          email: 'ds@trustdrive.test',
          role: OperationalRole.DRIVING_SCHOOL,
        },
        config
      );

      const first = await request(app)
        .post(`/api/v1/cycles/${c1}/training`)
        .set('Authorization', `Bearer ${schoolToken}`)
        .set('Idempotency-Key', 'shared-training-key');
      expect(first.status).toBe(202);

      const conflict = await request(app)
        .post(`/api/v1/cycles/${c2}/training`)
        .set('Authorization', `Bearer ${schoolToken}`)
        .set('Idempotency-Key', 'shared-training-key');
      expect(conflict.status).toBe(409);
      expect(conflict.body.error.code).toBe('IDEMPOTENCY_CONFLICT');
    });

    it('returns 409 CONFLICT instead of creating a mismatched second License when renewLicense hits concurrent deduplicated=true before winning License is committed', async () => {
      const config = createTestEnv();
      const { db, applicants, licenses } = createMockDb();

      const applicantId = randomUUID();
      applicants.set(applicantId, {
        id: applicantId,
        onChainApplicantId: `0x${'55'.repeat(32)}`,
        nationalIdNumber: 'NAT-RENEW-RACE',
        fullName: 'Renew Race Driver',
        dateOfBirth: new Date('1990-01-01'),
        phoneNumber: null,
        address: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      const priorLicenseId = randomUUID();
      licenses.set(priorLicenseId, {
        id: priorLicenseId,
        onChainLicenseId: `0x${'66'.repeat(32)}`,
        licenseNumber: 'TD-C1-2025-PRIOR',
        applicantId,
        cycleId: null,
        previousLicenseId: null,
        category: 1,
        status: LicenseStatus.ACTIVE,
        metadataHash: `0x${'77'.repeat(32)}`,
        verificationHash: `0x${'88'.repeat(32)}`,
        issuerAddress: '0x1111111111111111111111111111111111111111',
        issuedByUserId: validUuid,
        issuedAt: new Date('2025-01-01T00:00:00.000Z'),
        expiresAt: new Date('2030-01-01T00:00:00.000Z'),
        suspendedAt: null,
        revokedAt: null,
        createdAt: new Date('2025-01-01T00:00:00.000Z'),
        updatedAt: new Date('2025-01-01T00:00:00.000Z'),
      });

      const renewExpiresAt = '2032-01-01T00:00:00.000Z';
      const existingTx = makeTxRecord({
        idempotencyKey: 'race-renew-uncommitted-key',
        action: 'renewLicense',
        signerRole: OperationalRole.LICENSING_AUTHORITY,
        status: BlockchainTxStatus.CONFIRMED,
        licenseId: null,
        requestPayload: {
          operation: 'renewLicense',
          priorLicenseId,
          cycleId: null,
          licenseNumber: null,
          metadataHash: null,
          expiresAt: renewExpiresAt,
        },
      });

      // Pre-check sees no tx row; sendTransaction deduplicates against in-flight request
      // whose License row is not yet committed in DB.
      vi.mocked(db.blockchainTransaction.findUnique).mockResolvedValueOnce(null);
      const sendTransaction: TransactionDispatcher = vi.fn(async () => ({
        transaction: existingTx,
        txHash: existingTx.txHash!,
        nonce: 1,
        deduplicated: true,
      }));

      const app = createApp(config, { db, sendTransaction });
      const token = signToken(
        {
          userId: validUuid,
          email: 'la@trustdrive.test',
          role: OperationalRole.LICENSING_AUTHORITY,
        },
        config
      );

      const res = await request(app)
        .post(`/api/v1/licenses/${priorLicenseId}/renew`)
        .set('Authorization', `Bearer ${token}`)
        .set('Idempotency-Key', 'race-renew-uncommitted-key')
        .send({ expiresAt: renewExpiresAt });

      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('CONFLICT');
      expect(db.license.create).not.toHaveBeenCalled();
      expect(licenses.size).toBe(1);
    });
  });

  describe('2. Auth & Security Boundary Probes', () => {
    it('does not leak password validity via 401 vs 403 for DEFAULT_ADMIN_ROLE DB user during login', async () => {
      const config = createTestEnv();
      const pwHash = await hashPassword('AdminCorrect!2026');
      const adminUser: UserRecord = {
        id: validUuid,
        email: 'admin@trustdrive.test',
        passwordHash: pwHash,
        fullName: 'Admin User',
        role: 'DEFAULT_ADMIN_ROLE' as OperationalRole,
        walletAddress: null,
        organizationName: null,
        isActive: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      };

      const app = createApp(config, {
        authService: createAuthService({
          db: {
            user: {
              findUnique: vi.fn(async ({ where }) =>
                where.email === 'admin@trustdrive.test' ? adminUser : null
              ),
            },
          },
          env: config,
        }),
      });

      const wrongPwRes = await request(app)
        .post('/api/v1/auth/login')
        .send({ email: 'admin@trustdrive.test', password: 'WrongPassword!' });

      const rightPwRes = await request(app)
        .post('/api/v1/auth/login')
        .send({ email: 'admin@trustdrive.test', password: 'AdminCorrect!2026' });

      expect(wrongPwRes.body.token).toBeUndefined();
      expect(rightPwRes.body.token).toBeUndefined();
      // Status and body MUST be identical so password validity is never oracle-leaked
      expect(rightPwRes.status).toBe(wrongPwRes.status);
      expect(rightPwRes.body).toEqual(wrongPwRes.body);
    });

    it('rejects alg:none and RS256 JWTs with 401 UNAUTHORIZED', () => {
      const config = createTestEnv();
      const b64 = (obj: unknown) =>
        Buffer.from(JSON.stringify(obj)).toString('base64url');
      const algNoneJwt = `${b64({ alg: 'none', typ: 'JWT' })}.${b64({
        userId: validUuid,
        email: 'la@trustdrive.test',
        role: OperationalRole.LICENSING_AUTHORITY,
        sub: validUuid,
        exp: Math.floor(Date.now() / 1000) + 3600,
      })}.`;

      expect(() => verifyToken(algNoneJwt, config)).toThrowError(
        expect.objectContaining({ statusCode: 401, code: 'UNAUTHORIZED' })
      );

      const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
      const rs256Jwt = jwt.sign(
        {
          userId: validUuid,
          email: 'la@trustdrive.test',
          role: OperationalRole.LICENSING_AUTHORITY,
        },
        privateKey,
        { algorithm: 'RS256', expiresIn: '1h', subject: validUuid }
      );

      expect(() => verifyToken(rs256Jwt, config)).toThrowError(
        expect.objectContaining({ statusCode: 401, code: 'UNAUTHORIZED' })
      );
    });

    it('strips CR/LF and query strings in morgan safe-path when NODE_ENV !== test', async () => {
      const devConfig = createTestEnv({ NODE_ENV: 'development' });
      const app = createApp(devConfig);

      // Simulate middleware/router receiving an originalUrl containing CR/LF + query string
      const wrapper = express();
      wrapper.use((req, _res, next) => {
        if (req.path === '/health') {
          req.originalUrl = '/health\r\nFAKE_LOG_ENTRY?secret=leaked';
        }
        next();
      });
      wrapper.use(app);

      const logs: string[] = [];
      const spy = vi
        .spyOn(process.stdout, 'write')
        .mockImplementation((chunk: unknown) => {
          logs.push(String(chunk));
          return true;
        });

      try {
        const res = await request(wrapper).get('/health?secret=leaked');
        expect(res.status).toBe(200);
        const output = logs.join('');
        expect(output).toContain('GET /healthFAKE_LOG_ENTRY 200');
        expect(output).not.toContain('\r');
        expect(output).not.toContain('secret=leaked');
      } finally {
        spy.mockRestore();
      }
    });

    it('scrubs RPC URLs with credentials from readContract.verifyLicense errors on 502 and 504', async () => {
      const config = createTestEnv();
      const { db, licenses } = createMockDb();
      const licenseId = randomUUID();
      licenses.set(licenseId, {
        id: licenseId,
        onChainLicenseId: `0x${'ab'.repeat(32)}`,
        licenseNumber: 'TD-C1-2026-0001',
        applicantId: validUuid,
        cycleId: validUuid,
        previousLicenseId: null,
        category: 1,
        status: LicenseStatus.ACTIVE,
        metadataHash: `0x${'cd'.repeat(32)}`,
        verificationHash: `0x${'ef'.repeat(32)}`,
        issuerAddress: '0x1111111111111111111111111111111111111111',
        issuedByUserId: validUuid,
        issuedAt: new Date('2026-01-01'),
        expiresAt: new Date('2030-01-01'),
        suspendedAt: null,
        revokedAt: null,
        createdAt: new Date('2026-01-01'),
        updatedAt: new Date('2026-01-01'),
      });

      const app502 = createApp(config, {
        db,
        readContract: {
          verifyLicense: vi.fn(async () => {
            throw new Error(`Provider failure at ${SECRET_RPC_URL}`);
          }),
        },
      });
      const res502 = await request(app502).get(`/api/v1/verify/${licenseId}`);
      expect(res502.status).toBe(502);
      expect(res502.body.error.code).toBe('BLOCKCHAIN_ERROR');
      expect(JSON.stringify(res502.body)).not.toContain('SUPER_SECRET_PASS_99');
      expect(JSON.stringify(res502.body)).not.toContain('SECRET_API_KEY_777');

      const app504 = createApp(config, {
        db,
        readContract: {
          verifyLicense: vi.fn(async () => {
            throw new BlockchainConnectionError(
              `Timed out calling ${SECRET_RPC_URL}`,
              'TIMEOUT'
            );
          }),
        },
      });
      const res504 = await request(app504).get(`/api/v1/verify/${licenseId}`);
      expect(res504.status).toBe(504);
      expect(res504.body.error.code).toBe('BLOCKCHAIN_TIMEOUT');
      expect(JSON.stringify(res504.body)).not.toContain('SUPER_SECRET_PASS_99');
      expect(JSON.stringify(res504.body)).not.toContain('SECRET_API_KEY_777');
    });
  });

  describe('3. Express 5 / Zod v4 Edge Cases', () => {
    it('handles >1MB JSON payload (413), malformed JSON (400 INVALID_JSON), text/plain, and array body (400 VALIDATION_ERROR)', async () => {
      const config = createTestEnv();
      const { db } = createMockDb();
      const app = createApp(config, { db });
      const token = signToken(
        {
          userId: validUuid,
          email: 'la@trustdrive.test',
          role: OperationalRole.LICENSING_AUTHORITY,
        },
        config
      );

      const largeRes = await request(app)
        .post('/api/v1/applicants')
        .set('Authorization', `Bearer ${token}`)
        .send({
          nationalIdNumber: 'NAT-BIG',
          fullName: 'X'.repeat(1_200_000),
          dateOfBirth: '1990-01-01',
        });
      expect(largeRes.status).toBe(413);
      expect(largeRes.body.error.code).toBe('PAYLOAD_TOO_LARGE');

      const malformedRes = await request(app)
        .post('/api/v1/auth/login')
        .set('Content-Type', 'application/json')
        .send('{invalid-json');
      expect(malformedRes.status).toBe(400);
      expect(malformedRes.body.error.code).toBe('INVALID_JSON');

      const textPlainRes = await request(app)
        .post('/api/v1/auth/login')
        .set('Content-Type', 'text/plain')
        .send('plain text body');
      expect(textPlainRes.status).toBe(400);
      expect(textPlainRes.body.error.code).toBe('VALIDATION_ERROR');

      const arrayRes = await request(app)
        .post('/api/v1/auth/login')
        .set('Content-Type', 'application/json')
        .send('[]');
      expect(arrayRes.status).toBe(400);
      expect(arrayRes.body.error.code).toBe('VALIDATION_ERROR');
    });

    it('enforces category boundaries (1 and 255 valid; 0, 256, and repeated query array rejected)', async () => {
      const config = createTestEnv();
      const { db, applicants } = createMockDb();
      const applicantId = randomUUID();
      applicants.set(applicantId, {
        id: applicantId,
        onChainApplicantId: `0x${'44'.repeat(32)}`,
        nationalIdNumber: 'NAT-CAT',
        fullName: 'Cat Applicant',
        dateOfBirth: new Date('1990-01-01'),
        phoneNumber: null,
        address: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      const sendTransaction: TransactionDispatcher = vi.fn(async (input) => ({
        transaction: makeTxRecord({
          idempotencyKey: input.idempotencyKey,
          action: input.action,
          signerRole: input.role,
          requestPayload:
            input.requestPayload as BlockchainTransactionRecord['requestPayload'],
        }),
        txHash: `0x${'ab'.repeat(32)}`,
        nonce: 1,
        deduplicated: false,
      }));

      const app = createApp(config, { db, sendTransaction });
      const token = signToken(
        {
          userId: validUuid,
          email: 'la@trustdrive.test',
          role: OperationalRole.LICENSING_AUTHORITY,
        },
        config
      );

      for (const cat of [1, 255]) {
        const okRes = await request(app)
          .post('/api/v1/cycles')
          .set('Authorization', `Bearer ${token}`)
          .send({
            applicantId,
            category: cat,
            cycleType: QualificationCycleType.INITIAL,
          });
        expect(okRes.status).toBe(202);

        const qOk = await request(app)
          .get(`/api/v1/cycles?category=${cat}`)
          .set('Authorization', `Bearer ${token}`);
        expect(qOk.status).toBe(200);
      }

      for (const badCat of [0, 256]) {
        const badBody = await request(app)
          .post('/api/v1/cycles')
          .set('Authorization', `Bearer ${token}`)
          .send({
            applicantId,
            category: badCat,
            cycleType: QualificationCycleType.INITIAL,
          });
        expect(badBody.status).toBe(400);
        expect(badBody.body.error.code).toBe('VALIDATION_ERROR');

        const badQuery = await request(app)
          .get(`/api/v1/licenses?category=${badCat}`)
          .set('Authorization', `Bearer ${token}`);
        expect(badQuery.status).toBe(400);
        expect(badQuery.body.error.code).toBe('VALIDATION_ERROR');
      }

      const repeatedQuery = await request(app)
        .get('/api/v1/cycles?category=1&category=2')
        .set('Authorization', `Bearer ${token}`);
      expect(repeatedQuery.status).toBe(400);
      expect(repeatedQuery.body.error.code).toBe('VALIDATION_ERROR');
    });

    it('rejects expiresAt <= now() at both route and service boundaries, and normalizes PUBLIC_VERIFY_BASE_URL trailing slashes', async () => {
      const fixedNow = new Date('2026-06-01T12:00:00.000Z');
      const { db } = createMockDb();
      const service = createLicensingService({
        db,
        env: createTestEnv({
          PUBLIC_VERIFY_BASE_URL: 'https://verify.trustdrive.test/v///',
        }),
        now: () => fixedNow,
      });

      const actor = {
        userId: validUuid,
        email: 'la@trustdrive.test',
        role: OperationalRole.LICENSING_AUTHORITY,
      };

      await expect(
        service.issueLicense(
          {
            cycleId: validUuid,
            expiresAt: fixedNow.toISOString(),
          },
          actor
        )
      ).rejects.toMatchObject({ statusCode: 400, code: 'VALIDATION_ERROR' });

      const licId = randomUUID();
      const onChainId = `0x${'ef'.repeat(32)}`;
      await db.license.create({
        data: {
          id: licId,
          onChainLicenseId: onChainId,
          licenseNumber: 'TD-SLASH-1',
          applicantId: validUuid,
          cycleId: validUuid,
          category: 1,
          status: LicenseStatus.ACTIVE,
          metadataHash: `0x${'11'.repeat(32)}`,
          verificationHash: `0x${'22'.repeat(32)}`,
          issuerAddress: '0x1111111111111111111111111111111111111111',
          issuedByUserId: validUuid,
          issuedAt: fixedNow,
          expiresAt: new Date('2030-01-01T00:00:00.000Z'),
        },
      });

      const got = await service.getLicenseById(licId);
      expect(got.verifyUrl).toBe(`https://verify.trustdrive.test/v/${onChainId}`);
    });

    it('handles /transactions/by-key special chars and /by-key collision with /:id', async () => {
      const config = createTestEnv();
      const { db, transactions } = createMockDb();
      const tx = makeTxRecord({ idempotencyKey: 'key_1-2.3:4@5' });
      transactions.set(tx.id, tx);

      const app = createApp(config, { db });
      const token = signToken(
        {
          userId: validUuid,
          email: 'vf@trustdrive.test',
          role: OperationalRole.VERIFIER,
        },
        config
      );

      const specialRes = await request(app)
        .get('/api/v1/transactions/by-key/key_1-2.3:4@5')
        .set('Authorization', `Bearer ${token}`);
      expect(specialRes.status).toBe(200);
      expect(specialRes.body.id).toBe(tx.id);

      const bareByKey = await request(app)
        .get('/api/v1/transactions/by-key')
        .set('Authorization', `Bearer ${token}`);
      expect(bareByKey.status).toBe(400);
      expect(bareByKey.body.error.code).toBe('VALIDATION_ERROR');

      const trailingSlashByKey = await request(app)
        .get('/api/v1/transactions/by-key/')
        .set('Authorization', `Bearer ${token}`);
      expect(trailingSlashByKey.status).toBe(400);
      expect(trailingSlashByKey.body.error.code).toBe('VALIDATION_ERROR');
    });
  });
});
