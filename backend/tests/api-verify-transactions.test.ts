import { randomUUID } from 'node:crypto';
import express from 'express';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import {
  BlockchainTxStatus,
  LicenseStatus,
  OperationalRole,
} from '../generated/prisma/enums.js';
import { createApp } from '../src/app.js';
import { parseEnv, type Env } from '../src/config/env.js';
import { signToken } from '../src/middleware/auth.js';
import { errorHandler } from '../src/middleware/errorHandler.js';
import { createVerifyRouter } from '../src/routes/verify.js';
import {
  createLicensingService,
  type AuditLogRecord,
  type AuthDbClient,
  type BlockchainTransactionRecord,
  type LicenseRecord,
  type LicensingDbClient,
  type ReadOnlyVerifierContract,
  type VerificationRecordModel,
} from '../src/services/index.js';

const TEST_JWT_SECRET = 'verify-tx-test-jwt-secret-min-32-chars!!';
const SECRET_RPC_URL = 'https://user:SUPER_SECRET_RPC_PASS@rpc.internal.example/v1/SECRET_KEY_123';

function createTestEnv(overrides: Record<string, string | undefined> = {}): Env {
  return parseEnv({
    NODE_ENV: 'test',
    JWT_SECRET: TEST_JWT_SECRET,
    JWT_EXPIRES_IN: '1h',
    BLOCKCHAIN_RPC_URL: SECRET_RPC_URL,
    PUBLIC_VERIFY_BASE_URL: 'https://verify.trustdrive.test/check/',
    ...overrides,
  });
}

function makeLicense(overrides: Partial<LicenseRecord> = {}): LicenseRecord {
  const issuedAt = new Date('2026-01-01T00:00:00.000Z');
  const expiresAt = new Date('2030-01-01T00:00:00.000Z');
  return {
    id: '11111111-1111-4111-8111-111111111111',
    onChainLicenseId: `0x${'ab'.repeat(32)}`,
    licenseNumber: 'TD-C1-2026-ABCD1234',
    applicantId: '22222222-2222-4222-8222-222222222222',
    cycleId: '33333333-3333-4333-8333-333333333333',
    previousLicenseId: null,
    category: 1,
    status: LicenseStatus.ACTIVE,
    metadataHash: `0x${'cd'.repeat(32)}`,
    verificationHash: `0x${'ef'.repeat(32)}`,
    issuerAddress: '0x1111111111111111111111111111111111111111',
    issuedByUserId: '44444444-4444-4444-8444-444444444444',
    issuedAt,
    expiresAt,
    suspendedAt: null,
    revokedAt: null,
    createdAt: issuedAt,
    updatedAt: issuedAt,
    ...overrides,
  };
}

function makeTx(
  overrides: Partial<BlockchainTransactionRecord> = {},
): BlockchainTransactionRecord {
  const now = new Date('2026-02-01T12:00:00.000Z');
  return {
    id: '55555555-5555-4555-8555-555555555555',
    idempotencyKey: 'tx-idem-key-001',
    action: 'issueLicense',
    contractAddress: '0x9999999999999999999999999999999999999999',
    signerRole: OperationalRole.LICENSING_AUTHORITY,
    signerAddress: '0x1111111111111111111111111111111111111111',
    txHash: `0x${'12'.repeat(32)}`,
    nonce: 7,
    chainId: 31337,
    status: BlockchainTxStatus.CONFIRMED,
    blockNumber: BigInt('9876543210123456'),
    blockHash: null,
    gasUsed: BigInt('125432'),
    confirmations: 1,
    retryCount: 0,
    lastErrorCode: null,
    lastErrorMessage: null,
    requestPayload: { operation: 'issueLicense' },
    submittedByUserId: '44444444-4444-4444-8444-444444444444',
    licenseId: '11111111-1111-4111-8111-111111111111',
    broadcastAt: now,
    minedAt: now,
    confirmedAt: now,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function createVerifyTxHarness(options?: {
  licenses?: LicenseRecord[];
  transactions?: BlockchainTransactionRecord[];
  readContract?: ReadOnlyVerifierContract;
  env?: Env;
  now?: Date;
}) {
  const env = options?.env ?? createTestEnv();
  const fixedNow = options?.now ?? new Date('2026-06-01T00:00:00.000Z');
  const licenseList = options?.licenses ?? [];
  const txList = options?.transactions ?? [];
  const verificationRecords: VerificationRecordModel[] = [];
  const auditLogs: AuditLogRecord[] = [];

  const db: AuthDbClient & LicensingDbClient = {
    user: { findUnique: vi.fn(async () => null) },
    applicant: {
      findUnique: vi.fn(async () => null),
      findFirst: vi.fn(async () => null),
      findMany: vi.fn(async () => []),
      count: vi.fn(async () => 0),
      create: vi.fn(),
      update: vi.fn(),
    },
    qualificationCycle: {
      findUnique: vi.fn(async () => null),
      findFirst: vi.fn(async () => null),
      findMany: vi.fn(async () => []),
      count: vi.fn(async () => 0),
      create: vi.fn(),
      update: vi.fn(),
    },
    license: {
      findUnique: vi.fn(async ({ where }) => {
        for (const l of licenseList) {
          if (where.id && l.id === where.id) return l;
          if (where.onChainLicenseId && l.onChainLicenseId === where.onChainLicenseId) {
            return l;
          }
        }
        return null;
      }),
      findFirst: vi.fn(async () => null),
      findMany: vi.fn(async () => []),
      count: vi.fn(async () => 0),
      create: vi.fn(),
      update: vi.fn(),
    },
    blockchainTransaction: {
      findUnique: vi.fn(async ({ where }) => {
        for (const tx of txList) {
          if (where.id && tx.id === where.id) return tx;
          if (where.idempotencyKey && tx.idempotencyKey === where.idempotencyKey) {
            return tx;
          }
        }
        return null;
      }),
      findMany: vi.fn(async () => txList),
      create: vi.fn(),
      update: vi.fn(),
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
          verifiedAt: data.verifiedAt instanceof Date ? data.verifiedAt : fixedNow,
        };
        verificationRecords.push(rec);
        return rec;
      }),
    },
    auditLog: {
      create: vi.fn(async ({ data }) => {
        const log: AuditLogRecord = {
          id: randomUUID(),
          actorUserId: data.actorUserId ?? null,
          actorRole: data.actorRole ?? null,
          action: data.action,
          entityType: data.entityType,
          entityId: data.entityId ?? null,
          metadata: (data.metadata ?? null) as AuditLogRecord['metadata'],
          createdAt: fixedNow,
        };
        auditLogs.push(log);
        return log;
      }),
    },
  };

  const licensingService = createLicensingService({
    db,
    readContract: options?.readContract,
    env,
    now: () => fixedNow,
  });

  const app = createApp(env, {
    db,
    licensingService,
    readContract: options?.readContract,
    rateLimit: { authMax: 100, writeMax: 500 },
  });

  return {
    app,
    env,
    db,
    licensingService,
    verificationRecords,
    auditLogs,
  };
}

describe('License Verification & Transaction Status Endpoints', () => {
  describe('GET /api/v1/verify/:licenseId', () => {
    it('allows public unauthenticated lookup by UUID and uppercase/lowercase 0x bytes32 onChainLicenseId, persisting VerificationRecord + AuditLog', async () => {
      const license = makeLicense();
      const h = createVerifyTxHarness({ licenses: [license] });

      // Lookup by UUID (unauthenticated)
      const uuidRes = await request(h.app).get(`/api/v1/verify/${license.id}`);
      expect(uuidRes.status).toBe(200);
      expect(uuidRes.body).toMatchObject({
        licenseId: license.id,
        onChainLicenseId: license.onChainLicenseId,
        licenseNumber: license.licenseNumber,
        category: 1,
        isValid: true,
        effectiveStatus: 'ACTIVE',
        verifyUrl: `https://verify.trustdrive.test/check/${license.onChainLicenseId}`,
      });
      expect(uuidRes.body.verificationRecordId).toBeDefined();

      // Lookup by uppercase 0x+64 hex onChainLicenseId
      const hexRes = await request(h.app).get(
        `/api/v1/verify/${license.onChainLicenseId.toUpperCase().replace(/^0X/, '0x')}`,
      );
      expect(hexRes.status).toBe(200);
      expect(hexRes.body.licenseId).toBe(license.id);

      expect(h.verificationRecords).toHaveLength(2);
      expect(h.verificationRecords[0]).toMatchObject({
        verifiedByUserId: null,
        verificationChannel: 'PUBLIC_API',
        isValid: true,
        effectiveStatus: 'ACTIVE',
      });
      expect(h.auditLogs).toHaveLength(2);
      expect(h.auditLogs[0]).toMatchObject({
        actorUserId: null,
        actorRole: null,
        action: 'LICENSE_VERIFIED',
        entityType: 'License',
        entityId: license.id,
      });
    });

    it('records VERIFIER user & VERIFIER_API channel when authenticated, and omits verifyUrl when PUBLIC_VERIFY_BASE_URL is unset', async () => {
      const env = createTestEnv({ PUBLIC_VERIFY_BASE_URL: undefined });
      const license = makeLicense();
      const h = createVerifyTxHarness({ env, licenses: [license] });

      const verifierId = '77777777-7777-4777-8777-777777777777';
      const verifierToken = signToken(
        {
          userId: verifierId,
          email: 'verifier@trustdrive.test',
          role: OperationalRole.VERIFIER,
        },
        env,
      );

      const res = await request(h.app)
        .get(`/api/v1/verify/${license.id}`)
        .set('Authorization', `Bearer ${verifierToken}`);

      expect(res.status).toBe(200);
      expect(res.body.verifyUrl).toBeNull();
      expect(h.verificationRecords[0]).toMatchObject({
        verifiedByUserId: verifierId,
        verificationChannel: 'VERIFIER_API',
      });
      expect(h.auditLogs[0]).toMatchObject({
        actorUserId: verifierId,
        actorRole: OperationalRole.VERIFIER,
        action: 'LICENSE_VERIFIED',
      });
    });

    it('detects EXPIRED when ACTIVE and expiresAt <= now(), and marks SUSPENDED/REVOKED/PENDING invalid', async () => {
      const now = new Date('2026-06-01T00:00:00.000Z');
      const expiredActive = makeLicense({
        id: '11111111-1111-4111-8111-111111111111',
        onChainLicenseId: `0x${'11'.repeat(32)}`,
        status: LicenseStatus.ACTIVE,
        expiresAt: new Date('2026-06-01T00:00:00.000Z'), // <= now()
      });
      const suspended = makeLicense({
        id: '22222222-2222-4222-8222-222222222222',
        onChainLicenseId: `0x${'22'.repeat(32)}`,
        status: LicenseStatus.SUSPENDED,
      });
      const revoked = makeLicense({
        id: '33333333-3333-4333-8333-333333333333',
        onChainLicenseId: `0x${'33'.repeat(32)}`,
        status: LicenseStatus.REVOKED,
      });
      const pending = makeLicense({
        id: '44444444-4444-4444-8444-444444444444',
        onChainLicenseId: `0x${'44'.repeat(32)}`,
        status: LicenseStatus.PENDING,
      });

      const h = createVerifyTxHarness({
        licenses: [expiredActive, suspended, revoked, pending],
        now,
      });

      const expiredRes = await request(h.app).get(`/api/v1/verify/${expiredActive.id}`);
      expect(expiredRes.status).toBe(200);
      expect(expiredRes.body.isValid).toBe(false);
      expect(expiredRes.body.effectiveStatus).toBe('EXPIRED');

      for (const [lic, expectedStatus] of [
        [suspended, 'SUSPENDED'],
        [revoked, 'REVOKED'],
        [pending, 'PENDING'],
      ] as const) {
        const res = await request(h.app).get(`/api/v1/verify/${lic.id}`);
        expect(res.status).toBe(200);
        expect(res.body.isValid).toBe(false);
        expect(res.body.effectiveStatus).toBe(expectedStatus);
      }

      const missingRes = await request(h.app).get(
        '/api/v1/verify/99999999-9999-4999-8999-999999999999',
      );
      expect(missingRes.status).toBe(404);
      expect(missingRes.body.error.code).toBe('NOT_FOUND');
    });

    it('integrates with readContract.verifyLicense (tuple & object) and sanitizes RPC errors into 502/504 without leaking secrets', async () => {
      const license = makeLicense();

      // 1. Tuple result from contract (e.g. on-chain REVOKED = 4)
      const hTuple = createVerifyTxHarness({
        licenses: [license],
        readContract: {
          verifyLicense: vi.fn(async () => [
            false,
            4,
            BigInt(1700000000),
            BigInt(1800000000),
            '0x1111111111111111111111111111111111111111',
            1,
          ] as const),
        },
      });
      const tupleRes = await request(hTuple.app).get(`/api/v1/verify/${license.id}`);
      expect(tupleRes.status).toBe(200);
      expect(tupleRes.body.isValid).toBe(false);
      expect(tupleRes.body.effectiveStatus).toBe('REVOKED');

      // 2. Object result from contract (e.g. on-chain ACTIVE = 1)
      const hObj = createVerifyTxHarness({
        licenses: [license],
        readContract: {
          verifyLicense: vi.fn(async () => ({
            isValid: true,
            effectiveStatus: 1,
          })),
        },
      });
      const objRes = await request(hObj.app).get(`/api/v1/verify/${license.id}`);
      expect(objRes.status).toBe(200);
      expect(objRes.body.isValid).toBe(true);
      expect(objRes.body.effectiveStatus).toBe('ACTIVE');

      // 3. Raw RPC error containing secret & URL -> 502 BLOCKCHAIN_ERROR scrubbed
      const hFail = createVerifyTxHarness({
        licenses: [license],
        readContract: {
          verifyLicense: vi.fn(async () => {
            throw new Error(
              `CALL_EXCEPTION against ${SECRET_RPC_URL} with key 0x${'a'.repeat(64)}`,
            );
          }),
        },
      });
      const failRes = await request(hFail.app).get(`/api/v1/verify/${license.id}`);
      expect(failRes.status).toBe(502);
      expect(failRes.body.error.code).toBe('BLOCKCHAIN_ERROR');
      const serialized = JSON.stringify(failRes.body);
      expect(serialized).not.toContain('SUPER_SECRET_RPC_PASS');
      expect(serialized).not.toContain('SECRET_KEY_123');
      expect(serialized).not.toContain('rpc.internal.example');
      expect(serialized).not.toContain('0x' + 'a'.repeat(64));
    });

    it('rejects invalid Bearer JWT (401) and DEFAULT_ADMIN_ROLE (403) on /api/v1/verify/:licenseId', async () => {
      const license = makeLicense();
      const h = createVerifyTxHarness({ licenses: [license] });

      const invalidAuthRes = await request(h.app)
        .get(`/api/v1/verify/${license.id}`)
        .set('Authorization', 'Bearer malformed.jwt.token');
      expect(invalidAuthRes.status).toBe(401);
      expect(invalidAuthRes.body.error.code).toBe('UNAUTHORIZED');

      // Direct router check where req.user has DEFAULT_ADMIN_ROLE -> 403 FORBIDDEN
      const isolated = express();
      isolated.use(
        '/verify',
        createVerifyRouter({
          licensingService: h.licensingService,
          optionalAuth: (req, _res, next) => {
            req.user = {
              userId: '99999999-9999-4999-8999-999999999999',
              email: 'admin@trustdrive.test',
              role: 'DEFAULT_ADMIN_ROLE' as OperationalRole,
            };
            next();
          },
          writeLimiter: (_req, _res, next) => next(),
        }),
      );
      isolated.use(errorHandler);

      const adminRes = await request(isolated).get(`/verify/${license.id}`);
      expect(adminRes.status).toBe(403);
      expect(adminRes.body.error.code).toBe('FORBIDDEN');
    });
  });

  describe('GET /api/v1/transactions/by-key/:idempotencyKey & GET /api/v1/transactions/:id', () => {
    it('resolves by-key/:idempotencyKey before /:id, serializes BigInt fields to string|null, and handles 400/404', async () => {
      const confirmedTx = makeTx({
        id: '55555555-5555-4555-8555-555555555555',
        idempotencyKey: 'my-custom-idem-key-01',
        blockNumber: BigInt('1234567890123456789'),
        gasUsed: BigInt('210000'),
      });
      const pendingTx = makeTx({
        id: '66666666-6666-4666-8666-666666666666',
        idempotencyKey: 'my-pending-idem-key-02',
        status: BlockchainTxStatus.PENDING,
        blockNumber: null,
        gasUsed: null,
        confirmedAt: null,
      });

      const h = createVerifyTxHarness({ transactions: [confirmedTx, pendingTx] });
      const token = signToken(
        {
          userId: '77777777-7777-4777-8777-777777777777',
          email: 'verifier@trustdrive.test',
          role: OperationalRole.VERIFIER,
        },
        h.env,
      );

      // Route ordering check: non-UUID idempotencyKey works via /by-key/:idempotencyKey
      const byKeyRes = await request(h.app)
        .get('/api/v1/transactions/by-key/my-custom-idem-key-01')
        .set('Authorization', `Bearer ${token}`);
      expect(byKeyRes.status).toBe(200);
      expect(byKeyRes.body.id).toBe(confirmedTx.id);
      expect(byKeyRes.body.blockNumber).toBe('1234567890123456789');
      expect(byKeyRes.body.gasUsed).toBe('210000');

      // Lookup by UUID /:id with null BigInt fields
      const byIdRes = await request(h.app)
        .get(`/api/v1/transactions/${pendingTx.id}`)
        .set('Authorization', `Bearer ${token}`);
      expect(byIdRes.status).toBe(200);
      expect(byIdRes.body.idempotencyKey).toBe('my-pending-idem-key-02');
      expect(byIdRes.body.blockNumber).toBeNull();
      expect(byIdRes.body.gasUsed).toBeNull();

      // Invalid idempotencyKey -> 400 VALIDATION_ERROR
      const badKeySpaces = await request(h.app)
        .get('/api/v1/transactions/by-key/bad%20key%20spaces')
        .set('Authorization', `Bearer ${token}`);
      expect(badKeySpaces.status).toBe(400);
      expect(badKeySpaces.body.error.code).toBe('VALIDATION_ERROR');

      const tooLongKey = await request(h.app)
        .get(`/api/v1/transactions/by-key/${'k'.repeat(129)}`)
        .set('Authorization', `Bearer ${token}`);
      expect(tooLongKey.status).toBe(400);
      expect(tooLongKey.body.error.code).toBe('VALIDATION_ERROR');

      // Missing key -> 404 NOT_FOUND
      const missingKeyRes = await request(h.app)
        .get('/api/v1/transactions/by-key/nonexistent-key-99')
        .set('Authorization', `Bearer ${token}`);
      expect(missingKeyRes.status).toBe(404);
      expect(missingKeyRes.body.error.code).toBe('NOT_FOUND');

      // Missing UUID -> 404 NOT_FOUND
      const missingIdRes = await request(h.app)
        .get('/api/v1/transactions/99999999-9999-4999-8999-999999999999')
        .set('Authorization', `Bearer ${token}`);
      expect(missingIdRes.status).toBe(404);
      expect(missingIdRes.body.error.code).toBe('NOT_FOUND');
    });
  });
});
