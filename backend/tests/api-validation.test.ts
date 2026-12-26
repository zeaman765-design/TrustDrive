import express from 'express';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import {
  BlockchainTxStatus,
  OperationalRole,
} from '../generated/prisma/enums.js';
import { createApp } from '../src/app.js';
import { parseEnv, type Env } from '../src/config/env.js';
import { signToken } from '../src/middleware/auth.js';
import { errorHandler } from '../src/middleware/errorHandler.js';
import {
  validateBody,
  validateParams,
  validateQuery,
} from '../src/middleware/validate.js';
import type {
  AuthService,
  LicensingService,
  SerializedBlockchainTransaction,
} from '../src/services/index.js';

const TEST_JWT_SECRET = 'validation-test-jwt-secret-min-32-chars!!';

function createTestEnv(nodeEnv: 'test' | 'development' = 'test'): Env {
  return parseEnv({
    NODE_ENV: nodeEnv,
    JWT_SECRET: TEST_JWT_SECRET,
    JWT_EXPIRES_IN: '1h',
  });
}

function createStubServices(): {
  authService: AuthService;
  licensingService: LicensingService;
} {
  const validUuid = '11111111-1111-4111-8111-111111111111';
  const mockTx: SerializedBlockchainTransaction = {
    id: validUuid,
    idempotencyKey: 'idem-stub',
    action: 'mockAction',
    contractAddress: '0x1111111111111111111111111111111111111111',
    signerRole: OperationalRole.LICENSING_AUTHORITY,
    signerAddress: '0x2222222222222222222222222222222222222222',
    txHash: null,
    nonce: null,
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
    submittedByUserId: validUuid,
    licenseId: null,
    broadcastAt: null,
    minedAt: null,
    confirmedAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  };

  return {
    authService: {
      login: vi.fn(async () => ({
        token: 'stub-token',
        expiresIn: '1h',
        user: {
          id: validUuid,
          email: 'user@trustdrive.test',
          fullName: 'Stub User',
          role: OperationalRole.LICENSING_AUTHORITY,
          walletAddress: null,
          organizationName: null,
          isActive: true,
          createdAt: new Date(),
          updatedAt: new Date(),
        },
      })),
      getCurrentUser: vi.fn(),
    },
    licensingService: {
      createApplicant: vi.fn(),
      listApplicants: vi.fn(async () => ({ items: [], total: 0, page: 1, limit: 20 })),
      getApplicantById: vi.fn(),
      startCycle: vi.fn(async () => ({
        cycle: {} as never,
        transaction: mockTx,
        deduplicated: false,
      })),
      listCycles: vi.fn(async () => ({ items: [], total: 0, page: 1, limit: 20 })),
      getCycleById: vi.fn(),
      cancelCycle: vi.fn(),
      recordTraining: vi.fn(),
      recordExam: vi.fn(),
      issueLicense: vi.fn(),
      renewLicense: vi.fn(),
      suspendLicense: vi.fn(),
      reinstateLicense: vi.fn(),
      revokeLicense: vi.fn(),
      listLicenses: vi.fn(async () => ({ items: [], total: 0, page: 1, limit: 20 })),
      getLicenseById: vi.fn(),
      verifyLicense: vi.fn(async () => ({
        licenseId: validUuid,
        onChainLicenseId: `0x${'1'.repeat(64)}`,
        licenseNumber: 'TD-C1-2026-0001',
        category: 1,
        isValid: true,
        effectiveStatus: 'ACTIVE',
        issuedAt: new Date(),
        expiresAt: new Date(Date.now() + 86_400_000),
        verifyUrl: null,
        verificationRecordId: validUuid,
        verifiedAt: new Date(),
      })),
      getTransactionById: vi.fn(),
      getTransactionByIdempotencyKey: vi.fn(),
    },
  };
}

describe('Request validation middleware, Express 5 query safety, rate limiting, and morgan', () => {
  describe('validateBody, validateParams, validateQuery middleware', () => {
    it('stores parsed query on req.validatedQuery without mutating Express 5 getter-only req.query', async () => {
      const miniApp = express();
      miniApp.use(express.json());

      const querySchema = z.object({
        page: z.coerce.number().int().min(1).default(1),
        search: z.string().trim().optional(),
      });
      const paramsSchema = z.object({
        id: z.uuid(),
      });
      const bodySchema = z.object({
        name: z.string().trim().min(1),
      });

      miniApp.post(
        '/items/:id',
        validateParams(paramsSchema),
        validateQuery(querySchema),
        validateBody(bodySchema),
        (req, res) => {
          const expressReqProto = Object.getOwnPropertyDescriptor(
            express.request,
            'query',
          );
          res.json({
            params: req.params,
            validatedQuery: req.validatedQuery,
            rawQuery: req.query,
            body: req.body,
            queryHasGetterOnly:
              Boolean(expressReqProto?.get) && expressReqProto?.set === undefined,
          });
        },
      );
      miniApp.use(errorHandler);

      const validId = '11111111-1111-4111-8111-111111111111';
      const okRes = await request(miniApp)
        .post(`/items/${validId}?page=3&search=%20hello%20`)
        .send({ name: '  Alice  ' });

      expect(okRes.status).toBe(200);
      expect(okRes.body.params).toEqual({ id: validId });
      expect(okRes.body.validatedQuery).toEqual({ page: 3, search: 'hello' });
      expect(okRes.body.rawQuery).toEqual({ page: '3', search: ' hello ' });
      expect(okRes.body.body).toEqual({ name: 'Alice' });
      expect(okRes.body.queryHasGetterOnly).toBe(true);

      const badQueryRes = await request(miniApp)
        .post(`/items/${validId}?page=0`)
        .send({ name: 'Alice' });
      expect(badQueryRes.status).toBe(400);
      expect(badQueryRes.body.error.code).toBe('VALIDATION_ERROR');
    });

    it('validateQuery does not throw if req.query has a getter without setter', () => {
      const req = {
        get query() {
          return { page: '2' };
        },
      } as unknown as express.Request;
      const res = {} as express.Response;
      const next = vi.fn();

      const middleware = validateQuery(
        z.object({ page: z.coerce.number().int().min(1) }),
      );
      middleware(req, res, next);

      expect(next).toHaveBeenCalledWith();
      expect(req.validatedQuery).toEqual({ page: 2 });
    });
  });

  describe('HTTP 400 validation & 404 envelopes across API routes', () => {
    const config = createTestEnv('test');
    const app = createApp(config, {
      ...createStubServices(),
      rateLimit: { authMax: 500, writeMax: 500 },
    });

    const authorityToken = signToken(
      {
        userId: '11111111-1111-4111-8111-111111111111',
        email: 'la@trustdrive.test',
        role: OperationalRole.LICENSING_AUTHORITY,
      },
      config,
    );
    const examinerToken = signToken(
      {
        userId: '22222222-2222-4222-8222-222222222222',
        email: 'ex@trustdrive.test',
        role: OperationalRole.EXAMINER,
      },
      config,
    );

    const validUuid = '11111111-1111-4111-8111-111111111111';
    const pastIso = '2020-01-01T00:00:00.000Z';
    const futureIso = new Date(Date.now() + 86_400_000).toISOString();

    it.each([
      [
        'login with invalid email',
        'post' as const,
        '/api/v1/auth/login',
        undefined,
        { email: 'not-an-email', password: 'secret' },
      ],
      [
        'login with empty password',
        'post' as const,
        '/api/v1/auth/login',
        undefined,
        { email: 'user@trustdrive.test', password: '' },
      ],
      [
        'create applicant with empty nationalIdNumber',
        'post' as const,
        '/api/v1/applicants',
        authorityToken,
        { nationalIdNumber: '   ', fullName: 'Jane', dateOfBirth: '1990-01-01' },
      ],
      [
        'create applicant with future dateOfBirth',
        'post' as const,
        '/api/v1/applicants',
        authorityToken,
        { nationalIdNumber: 'NAT-1', fullName: 'Jane', dateOfBirth: futureIso },
      ],
      [
        'create applicant with invalid onChainApplicantId',
        'post' as const,
        '/api/v1/applicants',
        authorityToken,
        {
          nationalIdNumber: 'NAT-1',
          fullName: 'Jane',
          dateOfBirth: '1990-01-01',
          onChainApplicantId: '0x1234',
        },
      ],
      [
        'startCycle with invalid applicantId UUID',
        'post' as const,
        '/api/v1/cycles',
        authorityToken,
        { applicantId: 'not-a-uuid', category: 1, cycleType: 'INITIAL' },
      ],
      [
        'startCycle with category = 0',
        'post' as const,
        '/api/v1/cycles',
        authorityToken,
        { applicantId: validUuid, category: 0, cycleType: 'INITIAL' },
      ],
      [
        'startCycle with category = 256',
        'post' as const,
        '/api/v1/cycles',
        authorityToken,
        { applicantId: validUuid, category: 256, cycleType: 'INITIAL' },
      ],
      [
        'startCycle with float category = 1.5',
        'post' as const,
        '/api/v1/cycles',
        authorityToken,
        { applicantId: validUuid, category: 1.5, cycleType: 'INITIAL' },
      ],
      [
        'startCycle with invalid cycleType',
        'post' as const,
        '/api/v1/cycles',
        authorityToken,
        { applicantId: validUuid, category: 1, cycleType: 'INVALID_TYPE' },
      ],
      [
        'cancelCycle with empty reason',
        'post' as const,
        `/api/v1/cycles/${validUuid}/cancel`,
        authorityToken,
        { reason: '' },
      ],
      [
        'cancelCycle with whitespace-only reason',
        'post' as const,
        `/api/v1/cycles/${validUuid}/cancel`,
        authorityToken,
        { reason: '    ' },
      ],
      [
        'cancelCycle with >500 char reason',
        'post' as const,
        `/api/v1/cycles/${validUuid}/cancel`,
        authorityToken,
        { reason: 'x'.repeat(501) },
      ],
      [
        'recordExam with invalid result',
        'post' as const,
        `/api/v1/cycles/${validUuid}/exam`,
        examinerToken,
        { result: 'PENDING' },
      ],
      [
        'issueLicense with past expiresAt',
        'post' as const,
        '/api/v1/licenses',
        authorityToken,
        { cycleId: validUuid, expiresAt: pastIso },
      ],
      [
        'issueLicense with invalid expiresAt string',
        'post' as const,
        '/api/v1/licenses',
        authorityToken,
        { cycleId: validUuid, expiresAt: 'not-a-date' },
      ],
      [
        'renewLicense with past expiresAt',
        'post' as const,
        `/api/v1/licenses/${validUuid}/renew`,
        authorityToken,
        { expiresAt: pastIso },
      ],
      [
        'suspendLicense with empty reason',
        'post' as const,
        `/api/v1/licenses/${validUuid}/suspend`,
        authorityToken,
        { reason: '   ' },
      ],
      [
        'revokeLicense with >500 char reason',
        'post' as const,
        `/api/v1/licenses/${validUuid}/revoke`,
        authorityToken,
        { reason: 'r'.repeat(501) },
      ],
    ])(
      'returns 400 VALIDATION_ERROR envelope for %s',
      async (_label, method, path, token, body) => {
        const req = request(app)[method](path);
        if (token) {
          req.set('Authorization', `Bearer ${token}`);
        }
        const res = await req.send(body);

        expect(res.status).toBe(400);
        expect(res.body).toEqual({
          error: {
            code: 'VALIDATION_ERROR',
            message: expect.any(String),
          },
        });
      },
    );

    it.each([
      ['GET /api/v1/applicants/bad-id', 'get' as const, '/api/v1/applicants/bad-id'],
      ['GET /api/v1/cycles/bad-id', 'get' as const, '/api/v1/cycles/bad-id'],
      ['POST /api/v1/cycles/bad-id/cancel', 'post' as const, '/api/v1/cycles/bad-id/cancel'],
      ['GET /api/v1/licenses/bad-id', 'get' as const, '/api/v1/licenses/bad-id'],
      ['POST /api/v1/licenses/bad-id/reinstate', 'post' as const, '/api/v1/licenses/bad-id/reinstate'],
      ['GET /api/v1/transactions/bad-id', 'get' as const, '/api/v1/transactions/bad-id'],
      ['GET /api/v1/verify/not-uuid-or-bytes32', 'get' as const, '/api/v1/verify/not-uuid-or-bytes32'],
    ])('returns 400 VALIDATION_ERROR for invalid param on %s', async (_label, method, path) => {
      const req = request(app)[method](path).set('Authorization', `Bearer ${authorityToken}`);
      const res = method === 'post' ? await req.send({ reason: 'ok' }) : await req;

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    });

    it.each([
      '/api/v1/applicants?page=0',
      '/api/v1/applicants?page=-1',
      '/api/v1/applicants?page=1.5',
      '/api/v1/applicants?limit=0',
      '/api/v1/applicants?limit=101',
      '/api/v1/applicants?limit=abc',
      '/api/v1/cycles?category=0',
      '/api/v1/cycles?category=256',
      '/api/v1/cycles?status=INVALID',
      '/api/v1/licenses?status=UNKNOWN',
    ])('returns 400 VALIDATION_ERROR for invalid query %s', async (path) => {
      const res = await request(app)
        .get(path)
        .set('Authorization', `Bearer ${authorityToken}`);

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    });

    it.each(['', '   ', 'k'.repeat(129), 'invalid key with spaces'])(
      'returns 400 VALIDATION_ERROR for malformed Idempotency-Key %j',
      async (badKey) => {
        const stubDb = {
          user: { findUnique: vi.fn() },
          applicant: {
            findUnique: vi.fn(),
            findFirst: vi.fn(),
            findMany: vi.fn(),
            count: vi.fn(),
            create: vi.fn(),
            update: vi.fn(),
          },
          qualificationCycle: {
            findUnique: vi.fn(),
            findFirst: vi.fn(),
            findMany: vi.fn(),
            count: vi.fn(),
            create: vi.fn(),
            update: vi.fn(),
          },
          license: {
            findUnique: vi.fn(),
            findFirst: vi.fn(),
            findMany: vi.fn(),
            count: vi.fn(),
            create: vi.fn(),
            update: vi.fn(),
          },
          blockchainTransaction: {
            findUnique: vi.fn(),
            findMany: vi.fn(),
            create: vi.fn(),
            update: vi.fn(),
          },
          verificationRecord: { create: vi.fn() },
          auditLog: { create: vi.fn() },
        };
        const realLicensingApp = createApp(config, {
          db: stubDb,
          authService: createStubServices().authService,
          rateLimit: { authMax: 500, writeMax: 500 },
        });

        const res = await request(realLicensingApp)
          .post('/api/v1/cycles')
          .set('Authorization', `Bearer ${authorityToken}`)
          .set('Idempotency-Key', badKey)
          .send({
            applicantId: validUuid,
            category: 1,
            cycleType: 'INITIAL',
          });

        expect(res.status).toBe(400);
        expect(res.body.error.code).toBe('VALIDATION_ERROR');
      },
    );

    it('returns consistent 404 NOT_FOUND envelope for unknown /api/v1 and root routes', async () => {
      for (const path of ['/api/v1/does-not-exist', '/does-not-exist']) {
        const res = await request(app).get(path);
        expect(res.status).toBe(404);
        expect(res.body).toEqual({
          error: {
            code: 'NOT_FOUND',
            message: expect.any(String),
          },
        });
      }
    });
  });

  describe('Rate limiting (draft-8 headers & per-app isolation) and Morgan test-mode gating', () => {
    it('enforces authLimiter 429 RATE_LIMIT_EXCEEDED with draft-8 headers and isolates counters per createApp()', async () => {
      const config = createTestEnv('test');
      const appA = createApp(config, {
        ...createStubServices(),
        rateLimit: { authMax: 2, writeMax: 2, windowMs: 60_000 },
      });
      const appB = createApp(config, {
        ...createStubServices(),
        rateLimit: { authMax: 2, writeMax: 2, windowMs: 60_000 },
      });

      const res1 = await request(appA)
        .post('/api/v1/auth/login')
        .send({ email: 'a@trustdrive.test', password: 'pw' });
      expect(res1.status).toBe(200);
      expect(res1.headers['ratelimit']).toBeDefined();
      expect(res1.headers['ratelimit-policy']).toBeDefined();
      expect(res1.headers['x-ratelimit-limit']).toBeUndefined();

      const res2 = await request(appA)
        .post('/api/v1/auth/login')
        .send({ email: 'a@trustdrive.test', password: 'pw' });
      expect(res2.status).toBe(200);

      const res3 = await request(appA)
        .post('/api/v1/auth/login')
        .send({ email: 'a@trustdrive.test', password: 'pw' });
      expect(res3.status).toBe(429);
      expect(res3.body).toEqual({
        error: {
          code: 'RATE_LIMIT_EXCEEDED',
          message: expect.any(String),
        },
      });

      // Separate app instance MUST NOT share rate-limit counters with appA
      const appBRes = await request(appB)
        .post('/api/v1/auth/login')
        .send({ email: 'a@trustdrive.test', password: 'pw' });
      expect(appBRes.status).toBe(200);
    });

    it('enforces writeLimiter on GET /api/v1/verify/:licenseId and write routes', async () => {
      const config = createTestEnv('test');
      const app = createApp(config, {
        ...createStubServices(),
        rateLimit: { authMax: 10, writeMax: 1, windowMs: 60_000 },
      });

      const first = await request(app).get(
        '/api/v1/verify/11111111-1111-4111-8111-111111111111',
      );
      expect(first.status).toBe(200);
      expect(first.headers['ratelimit']).toBeDefined();

      const second = await request(app).get(
        '/api/v1/verify/11111111-1111-4111-8111-111111111111',
      );
      expect(second.status).toBe(429);
      expect(second.body.error.code).toBe('RATE_LIMIT_EXCEEDED');
    });

    it('disables morgan HTTP request logging when nodeEnv is test and enables sanitized logging otherwise', async () => {
      const stdoutSpy = vi
        .spyOn(process.stdout, 'write')
        .mockImplementation(() => true);

      try {
        const testApp = createApp(createTestEnv('test'), createStubServices());
        await request(testApp).get('/health?secretToken=shouldNotAppear');

        const testLogs = stdoutSpy.mock.calls.map((c) => String(c[0])).join('');
        expect(testLogs).not.toContain('GET /health');

        stdoutSpy.mockClear();

        const devApp = createApp(createTestEnv('development'), createStubServices());
        await request(devApp).get('/health?secretToken=shouldNotAppear');

        const devLogs = stdoutSpy.mock.calls.map((c) => String(c[0])).join('');
        expect(devLogs).toContain('GET /health 200');
        expect(devLogs).not.toContain('shouldNotAppear');
      } finally {
        stdoutSpy.mockRestore();
      }
    });
  });
});
