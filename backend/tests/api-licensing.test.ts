import { randomUUID } from 'node:crypto';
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
import { parseEnv, type Env } from '../src/config/env.js';
import { signToken } from '../src/middleware/auth.js';
import {
  createLicensingService,
  type ApplicantRecord,
  type AuditLogRecord,
  type AuthDbClient,
  type BlockchainTransactionRecord,
  type LicenseRecord,
  type LicensingDbClient,
  type QualificationCycleRecord,
  type TransactionDispatcher,
  type VerificationRecordModel,
} from '../src/services/index.js';

const TEST_JWT_SECRET = 'licensing-test-jwt-secret-min-32-chars!!';
const VERIFY_BASE_URL = 'https://verify.trustdrive.test/licenses';

function createTestEnv(verifyBaseUrl: string | undefined = VERIFY_BASE_URL): Env {
  return parseEnv({
    NODE_ENV: 'test',
    JWT_SECRET: TEST_JWT_SECRET,
    JWT_EXPIRES_IN: '1h',
    PUBLIC_VERIFY_BASE_URL: verifyBaseUrl,
  });
}

function createInMemoryLicensingHarness(options?: {
  txStatus?: BlockchainTxStatus;
  env?: Env;
}) {
  const env = options?.env ?? createTestEnv();
  let currentTime = new Date('2026-06-01T12:00:00.000Z');
  const advanceTime = (ms = 1000) => {
    currentTime = new Date(currentTime.getTime() + ms);
    return currentTime;
  };

  const applicants = new Map<string, ApplicantRecord>();
  const cycles = new Map<string, QualificationCycleRecord>();
  const licenses = new Map<string, LicenseRecord>();
  const transactions = new Map<string, BlockchainTransactionRecord>();
  const verificationRecords: VerificationRecordModel[] = [];
  const auditLogs: AuditLogRecord[] = [];
  let txStatusMode: BlockchainTxStatus =
    options?.txStatus ?? BlockchainTxStatus.PENDING;

  const signerAddressByRole: Record<OperationalRole, string> = {
    [OperationalRole.LICENSING_AUTHORITY]: '0x1111111111111111111111111111111111111111',
    [OperationalRole.DRIVING_SCHOOL]: '0x2222222222222222222222222222222222222222',
    [OperationalRole.EXAMINER]: '0x3333333333333333333333333333333333333333',
    [OperationalRole.VERIFIER]: '0x4444444444444444444444444444444444444444',
  };

  const matchCycleWhere = (
    c: QualificationCycleRecord,
    where?: Record<string, unknown>,
  ): boolean => {
    if (!where) return true;
    if (where.applicantId !== undefined && c.applicantId !== where.applicantId) return false;
    if (where.category !== undefined && c.category !== where.category) return false;
    if (where.status !== undefined && c.status !== where.status) return false;
    return true;
  };

  const matchLicenseWhere = (
    l: LicenseRecord,
    where?: Record<string, unknown>,
  ): boolean => {
    if (!where) return true;
    if (where.applicantId !== undefined && l.applicantId !== where.applicantId) return false;
    if (where.category !== undefined && l.category !== where.category) return false;
    if (where.status !== undefined && l.status !== where.status) return false;
    if (where.previousLicenseId !== undefined && l.previousLicenseId !== where.previousLicenseId) {
      return false;
    }
    return true;
  };

  const db: AuthDbClient & LicensingDbClient = {
    user: {
      findUnique: vi.fn(async () => null),
    },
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
      findMany: vi.fn(async (args) => {
        let list = [...applicants.values()];
        const orList = (args?.where as { OR?: Array<Record<string, { contains: string }>> } | undefined)?.OR;
        if (orList && orList.length > 0) {
          const term = Object.values(orList[0])[0]?.contains?.toLowerCase() ?? '';
          list = list.filter(
            (a) =>
              a.fullName.toLowerCase().includes(term) ||
              a.nationalIdNumber.toLowerCase().includes(term) ||
              a.onChainApplicantId.toLowerCase().includes(term),
          );
        }
        list.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
        const skip = args?.skip ?? 0;
        const take = args?.take ?? list.length;
        return list.slice(skip, skip + take);
      }),
      count: vi.fn(async (args) => {
        const list = await db.applicant.findMany({ where: args?.where });
        return list.length;
      }),
      create: vi.fn(async ({ data }) => {
        const now = advanceTime();
        const record: ApplicantRecord = {
          id: data.id ?? randomUUID(),
          onChainApplicantId: data.onChainApplicantId,
          nationalIdNumber: data.nationalIdNumber,
          fullName: data.fullName,
          dateOfBirth: data.dateOfBirth instanceof Date ? data.dateOfBirth : new Date(data.dateOfBirth),
          phoneNumber: data.phoneNumber ?? null,
          address: data.address ?? null,
          createdAt: now,
          updatedAt: now,
        };
        applicants.set(record.id, record);
        return record;
      }),
      update: vi.fn(async ({ where, data }) => {
        const existing = applicants.get(where.id!);
        if (!existing) throw new Error('Applicant not found');
        const updated = { ...existing, ...data, updatedAt: advanceTime() } as ApplicantRecord;
        applicants.set(updated.id, updated);
        return updated;
      }),
    },
    qualificationCycle: {
      findUnique: vi.fn(async ({ where }) => {
        if (where.id) return cycles.get(where.id) ?? null;
        return null;
      }),
      findFirst: vi.fn(async (args) => {
        let list = [...cycles.values()].filter((c) =>
          matchCycleWhere(c, args?.where as Record<string, unknown>),
        );
        const orderBy = Array.isArray(args?.orderBy) ? args.orderBy[0] : args?.orderBy;
        if (orderBy?.cycleNumber === 'desc') {
          list.sort((a, b) => b.cycleNumber - a.cycleNumber);
        }
        return list[0] ?? null;
      }),
      findMany: vi.fn(async (args) => {
        const list = [...cycles.values()]
          .filter((c) => matchCycleWhere(c, args?.where as Record<string, unknown>))
          .sort((a, b) => b.startedAt.getTime() - a.startedAt.getTime());
        const skip = args?.skip ?? 0;
        const take = args?.take ?? list.length;
        return list.slice(skip, skip + take);
      }),
      count: vi.fn(async (args) => {
        return [...cycles.values()].filter((c) =>
          matchCycleWhere(c, args?.where as Record<string, unknown>),
        ).length;
      }),
      create: vi.fn(async ({ data }) => {
        const now = advanceTime();
        const record: QualificationCycleRecord = {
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
        cycles.set(record.id, record);
        return record;
      }),
      update: vi.fn(async ({ where, data }) => {
        const existing = cycles.get(where.id!);
        if (!existing) throw new Error('Cycle not found');
        const updated = { ...existing, ...data, updatedAt: advanceTime() } as QualificationCycleRecord;
        cycles.set(updated.id, updated);
        return updated;
      }),
    },
    license: {
      findUnique: vi.fn(async ({ where }) => {
        for (const l of licenses.values()) {
          if (where.id && l.id === where.id) return l;
          if (where.cycleId && l.cycleId === where.cycleId) return l;
          if (where.onChainLicenseId && l.onChainLicenseId === where.onChainLicenseId) return l;
          if (where.licenseNumber && l.licenseNumber === where.licenseNumber) return l;
        }
        return null;
      }),
      findFirst: vi.fn(async (args) => {
        const list = [...licenses.values()]
          .filter((l) => matchLicenseWhere(l, args?.where as Record<string, unknown>))
          .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
        return list[0] ?? null;
      }),
      findMany: vi.fn(async (args) => {
        const list = [...licenses.values()]
          .filter((l) => matchLicenseWhere(l, args?.where as Record<string, unknown>))
          .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
        const skip = args?.skip ?? 0;
        const take = args?.take ?? list.length;
        return list.slice(skip, skip + take);
      }),
      count: vi.fn(async (args) => {
        return [...licenses.values()].filter((l) =>
          matchLicenseWhere(l, args?.where as Record<string, unknown>),
        ).length;
      }),
      create: vi.fn(async ({ data }) => {
        const now = advanceTime();
        const record: LicenseRecord = {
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
          expiresAt: data.expiresAt instanceof Date ? data.expiresAt : new Date(data.expiresAt),
          suspendedAt: null,
          revokedAt: null,
          createdAt: now,
          updatedAt: now,
        };
        licenses.set(record.id, record);
        return record;
      }),
      update: vi.fn(async ({ where, data }) => {
        const existing = licenses.get(where.id!);
        if (!existing) throw new Error('License not found');
        const updated = { ...existing, ...data, updatedAt: advanceTime() } as LicenseRecord;
        licenses.set(updated.id, updated);
        return updated;
      }),
    },
    blockchainTransaction: {
      findUnique: vi.fn(async ({ where }) => {
        for (const tx of transactions.values()) {
          if (where.id && tx.id === where.id) return tx;
          if (where.idempotencyKey && tx.idempotencyKey === where.idempotencyKey) return tx;
        }
        return null;
      }),
      findMany: vi.fn(async () => [...transactions.values()]),
      create: vi.fn(async ({ data }) => {
        const now = advanceTime();
        const tx: BlockchainTransactionRecord = {
          id: data.id ?? randomUUID(),
          idempotencyKey: data.idempotencyKey,
          action: data.action,
          contractAddress: data.contractAddress,
          signerRole: data.signerRole,
          signerAddress: data.signerAddress,
          txHash: data.txHash ?? null,
          nonce: data.nonce ?? null,
          chainId: data.chainId,
          status: data.status ?? BlockchainTxStatus.PENDING,
          blockNumber:
            data.blockNumber !== undefined && data.blockNumber !== null
              ? BigInt(data.blockNumber as number | bigint)
              : null,
          blockHash: data.blockHash ?? null,
          gasUsed:
            data.gasUsed !== undefined && data.gasUsed !== null
              ? BigInt(data.gasUsed as number | bigint)
              : null,
          confirmations: data.confirmations ?? 0,
          retryCount: data.retryCount ?? 0,
          lastErrorCode: data.lastErrorCode ?? null,
          lastErrorMessage: data.lastErrorMessage ?? null,
          requestPayload: (data.requestPayload ?? null) as BlockchainTransactionRecord['requestPayload'],
          submittedByUserId: data.submittedByUserId ?? null,
          licenseId: data.licenseId ?? null,
          broadcastAt: null,
          minedAt: null,
          confirmedAt: data.confirmedAt ? new Date(data.confirmedAt as string | Date) : null,
          createdAt: now,
          updatedAt: now,
        };
        transactions.set(tx.id, tx);
        return tx;
      }),
      update: vi.fn(async ({ where, data }) => {
        const existing = transactions.get(where.id!);
        if (!existing) throw new Error('Tx not found');
        const updated = { ...existing, ...data, updatedAt: advanceTime() } as BlockchainTransactionRecord;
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
          verifiedAt: data.verifiedAt instanceof Date ? data.verifiedAt : advanceTime(),
        };
        verificationRecords.push(rec);
        return rec;
      }),
    },
    auditLog: {
      create: vi.fn(async ({ data }) => {
        const entry: AuditLogRecord = {
          id: randomUUID(),
          actorUserId: data.actorUserId ?? null,
          actorRole: data.actorRole ?? null,
          action: data.action,
          entityType: data.entityType,
          entityId: data.entityId ?? null,
          metadata: (data.metadata ?? null) as AuditLogRecord['metadata'],
          createdAt: advanceTime(),
        };
        auditLogs.push(entry);
        return entry;
      }),
    },
  };

  const sendTransaction: TransactionDispatcher = vi.fn(async (input) => {
    const existing = await db.blockchainTransaction.findUnique({
      where: { idempotencyKey: input.idempotencyKey },
    });
    if (existing) {
      return {
        transaction: existing,
        txHash: existing.txHash ?? '',
        nonce: existing.nonce ?? 0,
        deduplicated: true,
      };
    }

    const now = advanceTime();
    const isConfirmed = txStatusMode === BlockchainTxStatus.CONFIRMED;
    const tx = await db.blockchainTransaction.create({
      data: {
        idempotencyKey: input.idempotencyKey,
        action: input.action,
        contractAddress: '0x9999999999999999999999999999999999999999',
        signerRole: input.role,
        signerAddress: signerAddressByRole[input.role as OperationalRole],
        txHash: `0x${randomUUID().replace(/-/g, '').padEnd(64, 'a')}`,
        nonce: transactions.size + 1,
        chainId: 31337,
        status: txStatusMode,
        blockNumber: isConfirmed ? BigInt(100) : null,
        gasUsed: isConfirmed ? BigInt(45000) : null,
        requestPayload: input.requestPayload as never,
        submittedByUserId: input.submittedByUserId ?? null,
        licenseId: input.licenseId ?? null,
        confirmedAt: isConfirmed ? now : null,
      },
    });

    return {
      transaction: tx,
      txHash: tx.txHash ?? '',
      nonce: tx.nonce ?? 0,
      deduplicated: false,
    };
  });

  const licensingService = createLicensingService({
    db,
    sendTransaction,
    env,
    now: () => currentTime,
  });

  const app = createApp(env, {
    db,
    licensingService,
    rateLimit: { authMax: 100, writeMax: 500 },
  });

  const tokens = {
    authority: signToken(
      {
        userId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        email: 'la@trustdrive.test',
        role: OperationalRole.LICENSING_AUTHORITY,
      },
      env,
    ),
    school: signToken(
      {
        userId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
        email: 'ds@trustdrive.test',
        role: OperationalRole.DRIVING_SCHOOL,
      },
      env,
    ),
    examiner: signToken(
      {
        userId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
        email: 'ex@trustdrive.test',
        role: OperationalRole.EXAMINER,
      },
      env,
    ),
  };

  return {
    app,
    db,
    env,
    tokens,
    applicants,
    cycles,
    licenses,
    transactions,
    auditLogs,
    sendTransaction,
    setTxStatusMode: (status: BlockchainTxStatus) => {
      txStatusMode = status;
    },
  };
}

describe('Licensing domain workflows, state transitions, idempotency, and audit logging', () => {
  const futureExpiry = '2030-12-31T23:59:59.000Z';

  describe('Applicants creation & lookup', () => {
    it('creates an applicant (201), searches/paginates, and rejects duplicates or P2002 with 409', async () => {
      const h = createInMemoryLicensingHarness();

      const createRes = await request(h.app)
        .post('/api/v1/applicants')
        .set('Authorization', `Bearer ${h.tokens.authority}`)
        .send({
          nationalIdNumber: 'NAT-1001',
          fullName: 'Alice Driver',
          dateOfBirth: '1994-03-10T00:00:00.000Z',
          phoneNumber: '+1-555-0100',
        });

      expect(createRes.status).toBe(201);
      expect(createRes.body.nationalIdNumber).toBe('NAT-1001');
      expect(createRes.body.onChainApplicantId).toMatch(/^0x[0-9a-f]{64}$/);
      expect(h.auditLogs.some((a) => a.action === 'APPLICANT_CREATED')).toBe(true);

      const dupNationalIdRes = await request(h.app)
        .post('/api/v1/applicants')
        .set('Authorization', `Bearer ${h.tokens.authority}`)
        .send({
          nationalIdNumber: 'NAT-1001',
          fullName: 'Alice Clone',
          dateOfBirth: '1994-03-10T00:00:00.000Z',
        });
      expect(dupNationalIdRes.status).toBe(409);
      expect(dupNationalIdRes.body.error.code).toBe('CONFLICT');

      const dupOnChainRes = await request(h.app)
        .post('/api/v1/applicants')
        .set('Authorization', `Bearer ${h.tokens.authority}`)
        .send({
          nationalIdNumber: 'NAT-1002',
          fullName: 'Bob Driver',
          dateOfBirth: '1994-03-10T00:00:00.000Z',
          onChainApplicantId: createRes.body.onChainApplicantId,
        });
      expect(dupOnChainRes.status).toBe(409);

      // Simulate Prisma P2002 race condition
      vi.mocked(h.db.applicant.create).mockRejectedValueOnce({ code: 'P2002' });
      const p2002Res = await request(h.app)
        .post('/api/v1/applicants')
        .set('Authorization', `Bearer ${h.tokens.authority}`)
        .send({
          nationalIdNumber: 'NAT-1003',
          fullName: 'Race Driver',
          dateOfBirth: '1994-03-10T00:00:00.000Z',
        });
      expect(p2002Res.status).toBe(409);
      expect(p2002Res.body.error.code).toBe('CONFLICT');

      const listRes = await request(h.app)
        .get('/api/v1/applicants?search=Alice&page=1&limit=10')
        .set('Authorization', `Bearer ${h.tokens.school}`);
      expect(listRes.status).toBe(200);
      expect(listRes.body.total).toBe(1);
      expect(listRes.body.items[0].id).toBe(createRes.body.id);

      const getRes = await request(h.app)
        .get(`/api/v1/applicants/${createRes.body.id}`)
        .set('Authorization', `Bearer ${h.tokens.examiner}`);
      expect(getRes.status).toBe(200);
      expect(getRes.body.id).toBe(createRes.body.id);

      const missingRes = await request(h.app)
        .get('/api/v1/applicants/99999999-9999-4999-8999-999999999999')
        .set('Authorization', `Bearer ${h.tokens.authority}`);
      expect(missingRes.status).toBe(404);
    });
  });

  describe('Qualification cycle & license issuance across all cycleType mappings', () => {
    it('executes INITIAL cycle -> training -> FAILED/PASSED exam -> CONFIRMED license issuance (200, ACTIVE)', async () => {
      const h = createInMemoryLicensingHarness({
        txStatus: BlockchainTxStatus.CONFIRMED,
      });

      const appRes = await request(h.app)
        .post('/api/v1/applicants')
        .set('Authorization', `Bearer ${h.tokens.authority}`)
        .send({
          nationalIdNumber: 'NAT-2001',
          fullName: 'Confirmed Applicant',
          dateOfBirth: '1992-07-15T00:00:00.000Z',
        });
      const applicantId = appRes.body.id;

      const startRes = await request(h.app)
        .post('/api/v1/cycles')
        .set('Authorization', `Bearer ${h.tokens.authority}`)
        .set('Idempotency-Key', 'cycle-init-1')
        .send({ applicantId, category: 2, cycleType: QualificationCycleType.INITIAL });

      expect(startRes.status).toBe(200);
      expect(startRes.body.cycle.cycleNumber).toBe(1);
      expect(startRes.body.cycle.status).toBe('IN_PROGRESS');
      expect(startRes.body.transaction.action).toBe('startInitialCycle');
      expect(startRes.body.transaction.blockNumber).toBe('100');
      expect(startRes.body.transaction.gasUsed).toBe('45000');

      const cycleId = startRes.body.cycle.id;

      // Exam before training -> 409
      const earlyExamRes = await request(h.app)
        .post(`/api/v1/cycles/${cycleId}/exam`)
        .set('Authorization', `Bearer ${h.tokens.examiner}`)
        .send({ result: 'PASSED' });
      expect(earlyExamRes.status).toBe(409);

      // Duplicate active cycle for same applicant & category -> 409
      const dupCycleRes = await request(h.app)
        .post('/api/v1/cycles')
        .set('Authorization', `Bearer ${h.tokens.authority}`)
        .send({ applicantId, category: 2, cycleType: QualificationCycleType.INITIAL });
      expect(dupCycleRes.status).toBe(409);

      // Record training
      const trainingRes = await request(h.app)
        .post(`/api/v1/cycles/${cycleId}/training`)
        .set('Authorization', `Bearer ${h.tokens.school}`)
        .set('Idempotency-Key', 'training-1');
      expect(trainingRes.status).toBe(200);
      expect(trainingRes.body.cycle.trainingCompleted).toBe(true);
      expect(trainingRes.body.transaction.action).toBe('recordTrainingCompletion');

      // Duplicate training -> 409
      const dupTrainingRes = await request(h.app)
        .post(`/api/v1/cycles/${cycleId}/training`)
        .set('Authorization', `Bearer ${h.tokens.school}`);
      expect(dupTrainingRes.status).toBe(409);

      // Record FAILED exam -> allowed, maps to uint8 1, does NOT allow issuance
      const failExamRes = await request(h.app)
        .post(`/api/v1/cycles/${cycleId}/exam`)
        .set('Authorization', `Bearer ${h.tokens.examiner}`)
        .send({ result: 'FAILED' });
      expect(failExamRes.status).toBe(200);
      expect(failExamRes.body.cycle.examResult).toBe('FAILED');
      expect(h.sendTransaction).toHaveBeenLastCalledWith(
        expect.objectContaining({
          action: 'recordExamResult',
          args: [appRes.body.onChainApplicantId, 2, 1],
        }),
        expect.anything(),
      );

      const failIssueRes = await request(h.app)
        .post('/api/v1/licenses')
        .set('Authorization', `Bearer ${h.tokens.authority}`)
        .send({ cycleId, expiresAt: futureExpiry });
      expect(failIssueRes.status).toBe(409);

      // Retake & PASS exam -> maps to uint8 2
      const passExamRes = await request(h.app)
        .post(`/api/v1/cycles/${cycleId}/exam`)
        .set('Authorization', `Bearer ${h.tokens.examiner}`)
        .send({ result: 'PASSED' });
      expect(passExamRes.status).toBe(200);
      expect(passExamRes.body.cycle.examResult).toBe('PASSED');
      expect(h.sendTransaction).toHaveBeenLastCalledWith(
        expect.objectContaining({
          action: 'recordExamResult',
          args: [appRes.body.onChainApplicantId, 2, 2],
        }),
        expect.anything(),
      );

      // Cannot re-record exam after PASSED
      const reExamRes = await request(h.app)
        .post(`/api/v1/cycles/${cycleId}/exam`)
        .set('Authorization', `Bearer ${h.tokens.examiner}`)
        .send({ result: 'FAILED' });
      expect(reExamRes.status).toBe(409);

      // Issue license -> ACTIVE since tx is CONFIRMED
      const issueRes = await request(h.app)
        .post('/api/v1/licenses')
        .set('Authorization', `Bearer ${h.tokens.authority}`)
        .set('Idempotency-Key', 'issue-1')
        .send({ cycleId, expiresAt: futureExpiry });

      expect(issueRes.status).toBe(200);
      expect(issueRes.body.license.status).toBe('ACTIVE');
      expect(issueRes.body.license.issuedAt).not.toBeNull();
      expect(issueRes.body.transaction.action).toBe('issueLicense');
      expect(issueRes.body.transaction.licenseId).toBe(issueRes.body.license.id);
      expect(issueRes.body.verifyUrl).toBe(
        `${VERIFY_BASE_URL}/${issueRes.body.license.onChainLicenseId}`,
      );

      // Cycle is now ISSUED -> cannot cancel or re-issue
      const cancelIssuedRes = await request(h.app)
        .post(`/api/v1/cycles/${cycleId}/cancel`)
        .set('Authorization', `Bearer ${h.tokens.authority}`)
        .send({ reason: 'Too late' });
      expect(cancelIssuedRes.status).toBe(409);

      const getCycleRes = await request(h.app)
        .get(`/api/v1/cycles/${cycleId}`)
        .set('Authorization', `Bearer ${h.tokens.authority}`);
      expect(getCycleRes.status).toBe(200);
      expect(getCycleRes.body.status).toBe('ISSUED');

      expect(h.auditLogs.map((a) => a.action)).toEqual([
        'APPLICANT_CREATED',
        'CYCLE_STARTED',
        'TRAINING_RECORDED',
        'EXAM_RECORDED',
        'EXAM_RECORDED',
        'LICENSE_ISSUED',
      ]);
    });

    it('returns 202 and PENDING license when tx is PENDING, and maps RENEWAL / REAPPLICATION cycleTypes + priorLicenseId checks', async () => {
      const h = createInMemoryLicensingHarness({
        txStatus: BlockchainTxStatus.PENDING,
      });

      const app1Res = await request(h.app)
        .post('/api/v1/applicants')
        .set('Authorization', `Bearer ${h.tokens.authority}`)
        .send({
          nationalIdNumber: 'NAT-3001',
          fullName: 'Pending Applicant',
          dateOfBirth: '1990-01-01T00:00:00.000Z',
        });
      const applicantId = app1Res.body.id;

      const app2Res = await request(h.app)
        .post('/api/v1/applicants')
        .set('Authorization', `Bearer ${h.tokens.authority}`)
        .send({
          nationalIdNumber: 'NAT-3002',
          fullName: 'Other Applicant',
          dateOfBirth: '1990-01-01T00:00:00.000Z',
        });

      // Helper to complete a cycle and issue
      const completeAndIssue = async (
        cycleType: QualificationCycleType,
        priorLicenseId?: string,
      ) => {
        const start = await request(h.app)
          .post('/api/v1/cycles')
          .set('Authorization', `Bearer ${h.tokens.authority}`)
          .send({ applicantId, category: 1, cycleType, priorLicenseId });
        expect(start.status).toBe(202);
        const cId = start.body.cycle.id;

        const tr = await request(h.app)
          .post(`/api/v1/cycles/${cId}/training`)
          .set('Authorization', `Bearer ${h.tokens.school}`);
        expect(tr.status).toBe(202);

        const ex = await request(h.app)
          .post(`/api/v1/cycles/${cId}/exam`)
          .set('Authorization', `Bearer ${h.tokens.examiner}`)
          .send({ result: 'PASSED' });
        expect(ex.status).toBe(202);

        const iss = await request(h.app)
          .post('/api/v1/licenses')
          .set('Authorization', `Bearer ${h.tokens.authority}`)
          .send({ cycleId: cId, expiresAt: futureExpiry });
        expect(iss.status).toBe(202);
        return { start, iss };
      };

      const initial = await completeAndIssue(QualificationCycleType.INITIAL);
      expect(initial.iss.body.license.status).toBe('PENDING');
      expect(initial.iss.body.license.issuedAt).toBeNull();
      const firstLicenseId = initial.iss.body.license.id;

      // priorLicenseId checks: missing -> 404, mismatched applicant/category -> 409
      const missingPriorRes = await request(h.app)
        .post('/api/v1/cycles')
        .set('Authorization', `Bearer ${h.tokens.authority}`)
        .send({
          applicantId,
          category: 1,
          cycleType: QualificationCycleType.RENEWAL,
          priorLicenseId: '99999999-9999-4999-8999-999999999999',
        });
      expect(missingPriorRes.status).toBe(404);

      const wrongApplicantPriorRes = await request(h.app)
        .post('/api/v1/cycles')
        .set('Authorization', `Bearer ${h.tokens.authority}`)
        .send({
          applicantId: app2Res.body.id,
          category: 1,
          cycleType: QualificationCycleType.RENEWAL,
          priorLicenseId: firstLicenseId,
        });
      expect(wrongApplicantPriorRes.status).toBe(409);

      const wrongCategoryPriorRes = await request(h.app)
        .post('/api/v1/cycles')
        .set('Authorization', `Bearer ${h.tokens.authority}`)
        .send({
          applicantId,
          category: 3,
          cycleType: QualificationCycleType.RENEWAL,
          priorLicenseId: firstLicenseId,
        });
      expect(wrongCategoryPriorRes.status).toBe(409);

      // RENEWAL cycle -> startRenewalCycle & renewLicense
      const renewal = await completeAndIssue(
        QualificationCycleType.RENEWAL,
        firstLicenseId,
      );
      expect(renewal.start.body.transaction.action).toBe('startRenewalCycle');
      expect(renewal.start.body.cycle.cycleNumber).toBe(2);
      expect(renewal.iss.body.transaction.action).toBe('renewLicense');
      expect(renewal.iss.body.license.previousLicenseId).toBe(firstLicenseId);

      // REAPPLICATION cycle -> startReapplicationCycle & issueReappliedLicense
      const reapp = await completeAndIssue(
        QualificationCycleType.REAPPLICATION,
        firstLicenseId,
      );
      expect(reapp.start.body.transaction.action).toBe('startReapplicationCycle');
      expect(reapp.start.body.cycle.cycleNumber).toBe(3);
      expect(reapp.iss.body.transaction.action).toBe('issueReappliedLicense');
    });

    it('cancels an IN_PROGRESS cycle and allows starting a new cycle afterward', async () => {
      const h = createInMemoryLicensingHarness({
        txStatus: BlockchainTxStatus.CONFIRMED,
      });

      const appRes = await request(h.app)
        .post('/api/v1/applicants')
        .set('Authorization', `Bearer ${h.tokens.authority}`)
        .send({
          nationalIdNumber: 'NAT-4001',
          fullName: 'Cancel Applicant',
          dateOfBirth: '1991-01-01T00:00:00.000Z',
        });
      const applicantId = appRes.body.id;

      const start1 = await request(h.app)
        .post('/api/v1/cycles')
        .set('Authorization', `Bearer ${h.tokens.authority}`)
        .send({ applicantId, category: 1, cycleType: QualificationCycleType.INITIAL });
      const cycleId = start1.body.cycle.id;

      const cancelRes = await request(h.app)
        .post(`/api/v1/cycles/${cycleId}/cancel`)
        .set('Authorization', `Bearer ${h.tokens.authority}`)
        .send({ reason: 'Medical disqualification' });

      expect(cancelRes.status).toBe(200);
      expect(cancelRes.body.cycle.status).toBe('CANCELLED');
      expect(cancelRes.body.cycle.cancellationReason).toBe('Medical disqualification');
      expect(cancelRes.body.transaction.action).toBe('cancelQualificationCycle');

      // Cancelling again -> 409
      const cancelAgainRes = await request(h.app)
        .post(`/api/v1/cycles/${cycleId}/cancel`)
        .set('Authorization', `Bearer ${h.tokens.authority}`)
        .send({ reason: 'Duplicate cancel' });
      expect(cancelAgainRes.status).toBe(409);

      // New cycle increments cycleNumber to 2
      const start2 = await request(h.app)
        .post('/api/v1/cycles')
        .set('Authorization', `Bearer ${h.tokens.authority}`)
        .send({ applicantId, category: 1, cycleType: QualificationCycleType.REAPPLICATION });
      expect(start2.status).toBe(200);
      expect(start2.body.cycle.cycleNumber).toBe(2);
    });
  });

  describe('License renewal, suspension, reinstatement, revocation & invalid transitions', () => {
    it('supports renew (with and without cycleId), suspend, reinstate, revoke, and rejects invalid state transitions', async () => {
      const h = createInMemoryLicensingHarness({
        txStatus: BlockchainTxStatus.CONFIRMED,
      });

      const appRes = await request(h.app)
        .post('/api/v1/applicants')
        .set('Authorization', `Bearer ${h.tokens.authority}`)
        .send({
          nationalIdNumber: 'NAT-5001',
          fullName: 'Lifecycle Driver',
          dateOfBirth: '1989-02-02T00:00:00.000Z',
        });
      const applicantId = appRes.body.id;

      const c1 = await request(h.app)
        .post('/api/v1/cycles')
        .set('Authorization', `Bearer ${h.tokens.authority}`)
        .send({ applicantId, category: 1, cycleType: QualificationCycleType.INITIAL });
      await request(h.app)
        .post(`/api/v1/cycles/${c1.body.cycle.id}/training`)
        .set('Authorization', `Bearer ${h.tokens.school}`);
      await request(h.app)
        .post(`/api/v1/cycles/${c1.body.cycle.id}/exam`)
        .set('Authorization', `Bearer ${h.tokens.examiner}`)
        .send({ result: 'PASSED' });
      const lic1Res = await request(h.app)
        .post('/api/v1/licenses')
        .set('Authorization', `Bearer ${h.tokens.authority}`)
        .send({ cycleId: c1.body.cycle.id, expiresAt: futureExpiry });
      const lic1Id = lic1Res.body.license.id;

      // Reinstate ACTIVE -> 409
      const badReinstate = await request(h.app)
        .post(`/api/v1/licenses/${lic1Id}/reinstate`)
        .set('Authorization', `Bearer ${h.tokens.authority}`);
      expect(badReinstate.status).toBe(409);

      // Suspend ACTIVE -> SUSPENDED
      const suspendRes = await request(h.app)
        .post(`/api/v1/licenses/${lic1Id}/suspend`)
        .set('Authorization', `Bearer ${h.tokens.authority}`)
        .send({ reason: 'Unpaid fines' });
      expect(suspendRes.status).toBe(200);
      expect(suspendRes.body.license.status).toBe('SUSPENDED');
      expect(suspendRes.body.transaction.action).toBe('suspendLicense');

      // Suspend SUSPENDED -> 409; Renew SUSPENDED -> 409
      expect(
        (
          await request(h.app)
            .post(`/api/v1/licenses/${lic1Id}/suspend`)
            .set('Authorization', `Bearer ${h.tokens.authority}`)
            .send({})
        ).status,
      ).toBe(409);
      expect(
        (
          await request(h.app)
            .post(`/api/v1/licenses/${lic1Id}/renew`)
            .set('Authorization', `Bearer ${h.tokens.authority}`)
            .send({ expiresAt: futureExpiry })
        ).status,
      ).toBe(409);

      // Reinstate SUSPENDED -> ACTIVE
      const reinstateRes = await request(h.app)
        .post(`/api/v1/licenses/${lic1Id}/reinstate`)
        .set('Authorization', `Bearer ${h.tokens.authority}`);
      expect(reinstateRes.status).toBe(200);
      expect(reinstateRes.body.license.status).toBe('ACTIVE');
      expect(reinstateRes.body.license.suspendedAt).toBeNull();
      expect(reinstateRes.body.transaction.action).toBe('reinstateLicense');

      // Renew without cycleId -> creates new ACTIVE license linked to previousLicenseId
      const renewNoCycleRes = await request(h.app)
        .post(`/api/v1/licenses/${lic1Id}/renew`)
        .set('Authorization', `Bearer ${h.tokens.authority}`)
        .send({ expiresAt: '2032-01-01T00:00:00.000Z' });
      expect(renewNoCycleRes.status).toBe(200);
      expect(renewNoCycleRes.body.license.previousLicenseId).toBe(lic1Id);
      expect(renewNoCycleRes.body.license.cycleId).toBeNull();
      expect(renewNoCycleRes.body.transaction.action).toBe('renewLicense');

      // Renew with optional cycleId (completed renewal cycle)
      const c2 = await request(h.app)
        .post('/api/v1/cycles')
        .set('Authorization', `Bearer ${h.tokens.authority}`)
        .send({
          applicantId,
          category: 1,
          cycleType: QualificationCycleType.RENEWAL,
          priorLicenseId: renewNoCycleRes.body.license.id,
        });
      await request(h.app)
        .post(`/api/v1/cycles/${c2.body.cycle.id}/training`)
        .set('Authorization', `Bearer ${h.tokens.school}`);
      await request(h.app)
        .post(`/api/v1/cycles/${c2.body.cycle.id}/exam`)
        .set('Authorization', `Bearer ${h.tokens.examiner}`)
        .send({ result: 'PASSED' });

      const renewWithCycleRes = await request(h.app)
        .post(`/api/v1/licenses/${renewNoCycleRes.body.license.id}/renew`)
        .set('Authorization', `Bearer ${h.tokens.authority}`)
        .send({
          expiresAt: '2034-01-01T00:00:00.000Z',
          cycleId: c2.body.cycle.id,
        });
      expect(renewWithCycleRes.status).toBe(200);
      expect(renewWithCycleRes.body.license.cycleId).toBe(c2.body.cycle.id);
      expect((await h.db.qualificationCycle.findUnique({ where: { id: c2.body.cycle.id } }))?.status).toBe(
        'ISSUED',
      );

      // Revoke ACTIVE -> REVOKED
      const revokeRes = await request(h.app)
        .post(`/api/v1/licenses/${lic1Id}/revoke`)
        .set('Authorization', `Bearer ${h.tokens.authority}`)
        .send({ reason: 'Permanent disqualification' });
      expect(revokeRes.status).toBe(200);
      expect(revokeRes.body.license.status).toBe('REVOKED');
      expect(revokeRes.body.transaction.action).toBe('revokeLicense');

      // Revoked license cannot be revoked again, suspended, reinstated, or renewed
      expect(
        (
          await request(h.app)
            .post(`/api/v1/licenses/${lic1Id}/revoke`)
            .set('Authorization', `Bearer ${h.tokens.authority}`)
            .send({})
        ).status,
      ).toBe(409);
      expect(
        (
          await request(h.app)
            .post(`/api/v1/licenses/${lic1Id}/suspend`)
            .set('Authorization', `Bearer ${h.tokens.authority}`)
            .send({})
        ).status,
      ).toBe(409);
      expect(
        (
          await request(h.app)
            .post(`/api/v1/licenses/${lic1Id}/renew`)
            .set('Authorization', `Bearer ${h.tokens.authority}`)
            .send({ expiresAt: futureExpiry })
        ).status,
      ).toBe(409);

      // Reject renewing a PENDING license
      h.setTxStatusMode(BlockchainTxStatus.PENDING);
      const c3 = await request(h.app)
        .post('/api/v1/cycles')
        .set('Authorization', `Bearer ${h.tokens.authority}`)
        .send({ applicantId, category: 2, cycleType: QualificationCycleType.INITIAL });
      await request(h.app)
        .post(`/api/v1/cycles/${c3.body.cycle.id}/training`)
        .set('Authorization', `Bearer ${h.tokens.school}`);
      await request(h.app)
        .post(`/api/v1/cycles/${c3.body.cycle.id}/exam`)
        .set('Authorization', `Bearer ${h.tokens.examiner}`)
        .send({ result: 'PASSED' });
      const pendingLicRes = await request(h.app)
        .post('/api/v1/licenses')
        .set('Authorization', `Bearer ${h.tokens.authority}`)
        .send({ cycleId: c3.body.cycle.id, expiresAt: futureExpiry });
      expect(pendingLicRes.body.license.status).toBe('PENDING');

      const renewPendingRes = await request(h.app)
        .post(`/api/v1/licenses/${pendingLicRes.body.license.id}/renew`)
        .set('Authorization', `Bearer ${h.tokens.authority}`)
        .send({ expiresAt: futureExpiry });
      expect(renewPendingRes.status).toBe(409);
    });
  });

  describe('Idempotency-Key propagation, matching retry deduplication, and 409 IDEMPOTENCY_CONFLICT', () => {
    it('propagates explicit Idempotency-Key, deduplicates matching retries bypassing state preconditions, and rejects conflicts with 409', async () => {
      const h = createInMemoryLicensingHarness({
        txStatus: BlockchainTxStatus.CONFIRMED,
      });

      const appRes = await request(h.app)
        .post('/api/v1/applicants')
        .set('Authorization', `Bearer ${h.tokens.authority}`)
        .send({
          nationalIdNumber: 'NAT-6001',
          fullName: 'Idem Driver',
          dateOfBirth: '1993-04-04T00:00:00.000Z',
        });
      const applicantId = appRes.body.id;

      // 1. startCycle with Idempotency-Key
      const start1 = await request(h.app)
        .post('/api/v1/cycles')
        .set('Authorization', `Bearer ${h.tokens.authority}`)
        .set('Idempotency-Key', 'idem-start-cycle-1')
        .send({ applicantId, category: 1, cycleType: QualificationCycleType.INITIAL });
      expect(start1.status).toBe(200);
      expect(start1.body.deduplicated).toBe(false);
      expect(h.sendTransaction).toHaveBeenCalledTimes(1);

      // Matching retry: even though IN_PROGRESS cycle now exists, deduplicated=true bypasses 409 and avoids duplicate DB/tx
      const startRetry = await request(h.app)
        .post('/api/v1/cycles')
        .set('Authorization', `Bearer ${h.tokens.authority}`)
        .set('Idempotency-Key', 'idem-start-cycle-1')
        .send({ applicantId, category: 1, cycleType: QualificationCycleType.INITIAL });
      expect(startRetry.status).toBe(200);
      expect(startRetry.body.deduplicated).toBe(true);
      expect(startRetry.body.cycle.id).toBe(start1.body.cycle.id);
      expect(h.cycles.size).toBe(1);
      expect(h.sendTransaction).toHaveBeenCalledTimes(1);

      // Conflicting payload (different category) reusing same Idempotency-Key -> 409 IDEMPOTENCY_CONFLICT
      const conflictPayload = await request(h.app)
        .post('/api/v1/cycles')
        .set('Authorization', `Bearer ${h.tokens.authority}`)
        .set('Idempotency-Key', 'idem-start-cycle-1')
        .send({ applicantId, category: 2, cycleType: QualificationCycleType.INITIAL });
      expect(conflictPayload.status).toBe(409);
      expect(conflictPayload.body.error.code).toBe('IDEMPOTENCY_CONFLICT');

      // Conflicting action (different endpoint) reusing same Idempotency-Key -> 409 IDEMPOTENCY_CONFLICT
      const conflictAction = await request(h.app)
        .post(`/api/v1/cycles/${start1.body.cycle.id}/cancel`)
        .set('Authorization', `Bearer ${h.tokens.authority}`)
        .set('Idempotency-Key', 'idem-start-cycle-1')
        .send({ reason: 'Changed my mind' });
      expect(conflictAction.status).toBe(409);
      expect(conflictAction.body.error.code).toBe('IDEMPOTENCY_CONFLICT');

      // Complete training/exam and issue license with Idempotency-Key, then retry issueLicense
      await request(h.app)
        .post(`/api/v1/cycles/${start1.body.cycle.id}/training`)
        .set('Authorization', `Bearer ${h.tokens.school}`);
      await request(h.app)
        .post(`/api/v1/cycles/${start1.body.cycle.id}/exam`)
        .set('Authorization', `Bearer ${h.tokens.examiner}`)
        .send({ result: 'PASSED' });

      const issue1 = await request(h.app)
        .post('/api/v1/licenses')
        .set('Authorization', `Bearer ${h.tokens.authority}`)
        .set('Idempotency-Key', 'idem-issue-1')
        .send({ cycleId: start1.body.cycle.id, expiresAt: futureExpiry });
      expect(issue1.status).toBe(200);
      expect(issue1.body.deduplicated).toBe(false);

      // Retry issueLicense: cycle is now ISSUED, yet retry returns 200 deduplicated=true with same license
      const issueRetry = await request(h.app)
        .post('/api/v1/licenses')
        .set('Authorization', `Bearer ${h.tokens.authority}`)
        .set('Idempotency-Key', 'idem-issue-1')
        .send({ cycleId: start1.body.cycle.id, expiresAt: futureExpiry });
      expect(issueRetry.status).toBe(200);
      expect(issueRetry.body.deduplicated).toBe(true);
      expect(issueRetry.body.license.id).toBe(issue1.body.license.id);
      expect(h.licenses.size).toBe(1);

      // Suspend & retry suspend with same Idempotency-Key (license is already SUSPENDED)
      const suspend1 = await request(h.app)
        .post(`/api/v1/licenses/${issue1.body.license.id}/suspend`)
        .set('Authorization', `Bearer ${h.tokens.authority}`)
        .set('Idempotency-Key', 'idem-suspend-1')
        .send({ reason: 'Audit hold' });
      expect(suspend1.status).toBe(200);
      expect(suspend1.body.deduplicated).toBe(false);

      const suspendRetry = await request(h.app)
        .post(`/api/v1/licenses/${issue1.body.license.id}/suspend`)
        .set('Authorization', `Bearer ${h.tokens.authority}`)
        .set('Idempotency-Key', 'idem-suspend-1')
        .send({ reason: 'Audit hold' });
      expect(suspendRetry.status).toBe(200);
      expect(suspendRetry.body.deduplicated).toBe(true);
      expect(suspendRetry.body.license.status).toBe('SUSPENDED');
    });
  });
});
