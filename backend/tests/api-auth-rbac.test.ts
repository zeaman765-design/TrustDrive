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
import { parseEnv, type Env } from '../src/config/env.js';
import {
  createOptionalAuth,
  createRequireAuth,
  hashPassword,
  signToken,
  verifyPassword,
  verifyToken,
} from '../src/middleware/auth.js';
import { AppError, errorHandler } from '../src/middleware/errorHandler.js';
import { requireRoles } from '../src/middleware/rbac.js';
import {
  createAuthService,
  type AuditLogRecord,
  type AuthDbClient,
  type LicensingService,
  type SerializedBlockchainTransaction,
  type UserRecord,
} from '../src/services/index.js';

const TEST_JWT_SECRET = 'test-jwt-secret-minimum-32-characters-long';
const OTHER_JWT_SECRET = 'other-jwt-secret-minimum-32-characters-long';

function createTestEnv(overrides: Record<string, string | undefined> = {}): Env {
  return parseEnv({
    NODE_ENV: 'test',
    JWT_SECRET: TEST_JWT_SECRET,
    JWT_EXPIRES_IN: '1h',
    ...overrides,
  });
}

function makeUserRecord(overrides: Partial<UserRecord> = {}): UserRecord {
  const now = new Date('2026-01-15T10:00:00.000Z');
  return {
    id: '11111111-1111-4111-8111-111111111111',
    email: 'authority@trustdrive.test',
    passwordHash: '$2b$10$dummyhashvalueplaceholderthatisneverleaked00000000000',
    fullName: 'Licensing Authority Officer',
    role: OperationalRole.LICENSING_AUTHORITY,
    walletAddress: '0x1111111111111111111111111111111111111111',
    organizationName: 'TrustDrive Authority',
    isActive: true,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

describe('Auth utilities, JWT verification, RBAC, and Auth HTTP endpoints', () => {
  describe('password hashing & verification', () => {
    it('hashes a password and verifies matching vs non-matching passwords', async () => {
      const hash = await hashPassword('StrongPass!2026');

      expect(hash).not.toBe('StrongPass!2026');
      expect(hash.startsWith('$2')).toBe(true);
      await expect(verifyPassword('StrongPass!2026', hash)).resolves.toBe(true);
      await expect(verifyPassword('WrongPass!2026', hash)).resolves.toBe(false);
    });

    it('rejects empty password on hashPassword and returns false on empty/invalid inputs in verifyPassword', async () => {
      await expect(hashPassword('')).rejects.toMatchObject({
        statusCode: 400,
        code: 'VALIDATION_ERROR',
      });

      await expect(verifyPassword('', '$2b$10$abc')).resolves.toBe(false);
      await expect(verifyPassword('secret', '')).resolves.toBe(false);
      await expect(verifyPassword('secret', 'not-a-bcrypt-hash')).resolves.toBe(false);
    });
  });

  describe('JWT signing & verification', () => {
    const config = createTestEnv();

    it('signs and verifies an HS256 JWT with userId, email, role, and sub', () => {
      const token = signToken(
        {
          userId: '11111111-1111-4111-8111-111111111111',
          email: 'examiner@trustdrive.test',
          role: OperationalRole.EXAMINER,
        },
        config,
      );

      const decodedHeader = jwt.decode(token, { complete: true })?.header;
      expect(decodedHeader?.alg).toBe('HS256');

      const payload = verifyToken(token, config);
      expect(payload).toMatchObject({
        userId: '11111111-1111-4111-8111-111111111111',
        email: 'examiner@trustdrive.test',
        role: OperationalRole.EXAMINER,
      });
      expect(typeof payload.iat).toBe('number');
      expect(typeof payload.exp).toBe('number');
    });

    it('throws 500 AUTH_CONFIG_ERROR (non-exposed) when jwtSecret is missing', () => {
      const missingSecretConfig = { jwtSecret: undefined, jwtExpiresIn: '1h' };

      let signErr: unknown;
      try {
        signToken(
          {
            userId: '11111111-1111-4111-8111-111111111111',
            email: 'user@trustdrive.test',
            role: OperationalRole.VERIFIER,
          },
          missingSecretConfig,
        );
      } catch (err) {
        signErr = err;
      }

      expect(signErr).toBeInstanceOf(AppError);
      expect(signErr).toMatchObject({
        statusCode: 500,
        code: 'AUTH_CONFIG_ERROR',
        expose: false,
      });

      let verifyErr: unknown;
      try {
        verifyToken('some.jwt.token', missingSecretConfig);
      } catch (err) {
        verifyErr = err;
      }

      expect(verifyErr).toBeInstanceOf(AppError);
      expect(verifyErr).toMatchObject({
        statusCode: 500,
        code: 'AUTH_CONFIG_ERROR',
        expose: false,
      });
    });

    it('rejects signing or verifying DEFAULT_ADMIN_ROLE or unknown roles', () => {
      expect(() =>
        signToken(
          {
            userId: '11111111-1111-4111-8111-111111111111',
            email: 'admin@trustdrive.test',
            role: 'DEFAULT_ADMIN_ROLE' as OperationalRole,
          },
          config,
        ),
      ).toThrowError(AppError);

      const forgedAdminToken = jwt.sign(
        {
          userId: '11111111-1111-4111-8111-111111111111',
          email: 'admin@trustdrive.test',
          role: 'DEFAULT_ADMIN_ROLE',
        },
        TEST_JWT_SECRET,
        { algorithm: 'HS256', expiresIn: '1h', subject: '11111111-1111-4111-8111-111111111111' },
      );

      expect(() => verifyToken(forgedAdminToken, config)).toThrowError(
        expect.objectContaining({ statusCode: 401, code: 'UNAUTHORIZED' }),
      );
    });

    it('rejects tokens signed with wrong secret, non-HS256 algorithm, mismatched sub, or expired', () => {
      const wrongSecretToken = jwt.sign(
        {
          userId: '11111111-1111-4111-8111-111111111111',
          email: 'user@trustdrive.test',
          role: OperationalRole.VERIFIER,
        },
        OTHER_JWT_SECRET,
        { algorithm: 'HS256', expiresIn: '1h', subject: '11111111-1111-4111-8111-111111111111' },
      );
      expect(() => verifyToken(wrongSecretToken, config)).toThrowError(
        expect.objectContaining({ statusCode: 401, code: 'UNAUTHORIZED' }),
      );

      const hs384Token = jwt.sign(
        {
          userId: '11111111-1111-4111-8111-111111111111',
          email: 'user@trustdrive.test',
          role: OperationalRole.VERIFIER,
        },
        TEST_JWT_SECRET,
        { algorithm: 'HS384', expiresIn: '1h', subject: '11111111-1111-4111-8111-111111111111' },
      );
      expect(() => verifyToken(hs384Token, config)).toThrowError(
        expect.objectContaining({ statusCode: 401, code: 'UNAUTHORIZED' }),
      );

      const expiredToken = jwt.sign(
        {
          userId: '11111111-1111-4111-8111-111111111111',
          email: 'user@trustdrive.test',
          role: OperationalRole.VERIFIER,
        },
        TEST_JWT_SECRET,
        { algorithm: 'HS256', expiresIn: -10, subject: '11111111-1111-4111-8111-111111111111' },
      );
      expect(() => verifyToken(expiredToken, config)).toThrowError(
        expect.objectContaining({ statusCode: 401, code: 'UNAUTHORIZED' }),
      );

      const mismatchedSubToken = jwt.sign(
        {
          userId: '11111111-1111-4111-8111-111111111111',
          email: 'user@trustdrive.test',
          role: OperationalRole.VERIFIER,
        },
        TEST_JWT_SECRET,
        { algorithm: 'HS256', expiresIn: '1h', subject: '22222222-2222-4222-8222-222222222222' },
      );
      expect(() => verifyToken(mismatchedSubToken, config)).toThrowError(
        expect.objectContaining({ statusCode: 401, code: 'UNAUTHORIZED' }),
      );
    });
  });

  describe('requireRoles setup & middleware behavior', () => {
    it('throws Error at setup time when roles list is empty or includes DEFAULT_ADMIN_ROLE', () => {
      expect(() => requireRoles()).toThrowError(Error);
      expect(() => requireRoles('DEFAULT_ADMIN_ROLE' as OperationalRole)).toThrowError(Error);
      expect(() =>
        requireRoles(OperationalRole.VERIFIER, 'UNKNOWN_ROLE' as OperationalRole),
      ).toThrowError(Error);
    });

    it('rejects unauthenticated requests with 401 and DEFAULT_ADMIN_ROLE req.user with 403 at request time', async () => {
      const miniApp = express();
      miniApp.get(
        '/unauth',
        requireRoles(OperationalRole.LICENSING_AUTHORITY),
        (_req, res) => res.json({ ok: true }),
      );
      miniApp.get(
        '/admin-injected',
        (req, _res, next) => {
          req.user = {
            userId: '99999999-9999-4999-8999-999999999999',
            email: 'admin@trustdrive.test',
            role: 'DEFAULT_ADMIN_ROLE' as OperationalRole,
          };
          next();
        },
        requireRoles(OperationalRole.LICENSING_AUTHORITY),
        (_req, res) => res.json({ ok: true }),
      );
      miniApp.use(errorHandler);

      const unauthRes = await request(miniApp).get('/unauth');
      expect(unauthRes.status).toBe(401);
      expect(unauthRes.body).toEqual({
        error: { code: 'UNAUTHORIZED', message: 'Authentication required' },
      });

      const adminRes = await request(miniApp).get('/admin-injected');
      expect(adminRes.status).toBe(403);
      expect(adminRes.body).toEqual({
        error: { code: 'FORBIDDEN', message: 'Insufficient role permissions' },
      });
    });

    it('supports createRequireAuth and createOptionalAuth header handling', async () => {
      const config = createTestEnv();
      const miniApp = express();
      miniApp.get('/req-auth', createRequireAuth(config), (req, res) => {
        res.json({ user: req.user ?? null });
      });
      miniApp.get('/opt-auth', createOptionalAuth(config), (req, res) => {
        res.json({ user: req.user ?? null });
      });
      miniApp.use(errorHandler);

      const noHeaderOpt = await request(miniApp).get('/opt-auth');
      expect(noHeaderOpt.status).toBe(200);
      expect(noHeaderOpt.body).toEqual({ user: null });

      const badHeaderOpt = await request(miniApp)
        .get('/opt-auth')
        .set('Authorization', 'Basic abc123');
      expect(badHeaderOpt.status).toBe(401);

      const badHeaderReq = await request(miniApp)
        .get('/req-auth')
        .set('Authorization', 'Bearer ');
      expect(badHeaderReq.status).toBe(401);
    });
  });

  describe('POST /api/v1/auth/login and GET /api/v1/auth/me', () => {
    it('logs in with normalized email, returns JWT + public DTO without passwordHash, and logs audit', async () => {
      const config = createTestEnv();
      const passwordHash = await hashPassword('CorrectHorseBattery!1');
      const user = makeUserRecord({
        email: 'authority@trustdrive.test',
        passwordHash,
      });

      const usersByEmail = new Map<string, UserRecord>([[user.email, user]]);
      const usersById = new Map<string, UserRecord>([[user.id, user]]);
      const auditLogs: unknown[] = [];

      const db: AuthDbClient = {
        user: {
          findUnique: vi.fn(async ({ where }) => {
            if (where.email) return usersByEmail.get(where.email) ?? null;
            if (where.id) return usersById.get(where.id) ?? null;
            return null;
          }),
        },
        auditLog: {
          create: vi.fn(async ({ data }) => {
            auditLogs.push(data);
            return {
              id: 'audit-1',
              actorUserId: data.actorUserId ?? null,
              actorRole: data.actorRole ?? null,
              action: data.action,
              entityType: data.entityType,
              entityId: data.entityId ?? null,
              metadata: (data.metadata ?? null) as AuditLogRecord['metadata'],
              createdAt: new Date(),
            };
          }),
        },
      };

      const app = createApp(config, {
        authService: createAuthService({ db, env: config }),
      });

      const loginRes = await request(app)
        .post('/api/v1/auth/login')
        .send({
          email: '  AUTHORITY@TrustDrive.TEST ',
          password: 'CorrectHorseBattery!1',
        });

      expect(loginRes.status).toBe(200);
      expect(typeof loginRes.body.token).toBe('string');
      expect(loginRes.body.expiresIn).toBe('1h');
      expect(loginRes.body.user).toMatchObject({
        id: user.id,
        email: 'authority@trustdrive.test',
        fullName: user.fullName,
        role: OperationalRole.LICENSING_AUTHORITY,
        isActive: true,
      });
      expect(loginRes.body.user.passwordHash).toBeUndefined();
      expect(JSON.stringify(loginRes.body)).not.toContain(passwordHash);
      expect(auditLogs).toHaveLength(1);

      const meRes = await request(app)
        .get('/api/v1/auth/me')
        .set('Authorization', `Bearer ${loginRes.body.token}`);

      expect(meRes.status).toBe(200);
      expect(meRes.body).toMatchObject({
        id: user.id,
        email: 'authority@trustdrive.test',
        role: OperationalRole.LICENSING_AUTHORITY,
      });
      expect(meRes.body.passwordHash).toBeUndefined();
      expect(JSON.stringify(meRes.body)).not.toContain(passwordHash);
    });

    it('returns uniform 401 generic error for wrong password, unknown email, and inactive user, and rejects DEFAULT_ADMIN_ROLE', async () => {
      const config = createTestEnv();
      const passwordHash = await hashPassword('CorrectPass!123');
      const activeUser = makeUserRecord({
        id: '11111111-1111-4111-8111-111111111111',
        email: 'active@trustdrive.test',
        passwordHash,
      });
      const inactiveUser = makeUserRecord({
        id: '22222222-2222-4222-8222-222222222222',
        email: 'inactive@trustdrive.test',
        passwordHash,
        isActive: false,
      });
      const adminUser = makeUserRecord({
        id: '33333333-3333-4333-8333-333333333333',
        email: 'admin@trustdrive.test',
        passwordHash,
        role: 'DEFAULT_ADMIN_ROLE' as OperationalRole,
      });

      const usersByEmail = new Map<string, UserRecord>([
        [activeUser.email, activeUser],
        [inactiveUser.email, inactiveUser],
        [adminUser.email, adminUser],
      ]);

      const db: AuthDbClient = {
        user: {
          findUnique: vi.fn(async ({ where }) => {
            if (where.email) return usersByEmail.get(where.email) ?? null;
            return null;
          }),
        },
      };

      const app = createApp(config, {
        authService: createAuthService({ db, env: config }),
      });

      const wrongPassRes = await request(app)
        .post('/api/v1/auth/login')
        .send({ email: 'active@trustdrive.test', password: 'WrongPassword!' });
      const unknownEmailRes = await request(app)
        .post('/api/v1/auth/login')
        .send({ email: 'nobody@trustdrive.test', password: 'CorrectPass!123' });
      const inactiveRes = await request(app)
        .post('/api/v1/auth/login')
        .send({ email: 'inactive@trustdrive.test', password: 'CorrectPass!123' });

      expect(wrongPassRes.status).toBe(401);
      expect(unknownEmailRes.status).toBe(401);
      expect(inactiveRes.status).toBe(401);
      expect(wrongPassRes.body).toEqual({
        error: { code: 'UNAUTHORIZED', message: 'Invalid email or password' },
      });
      expect(unknownEmailRes.body).toEqual(wrongPassRes.body);
      expect(inactiveRes.body).toEqual(wrongPassRes.body);

      const adminLoginRes = await request(app)
        .post('/api/v1/auth/login')
        .send({ email: 'admin@trustdrive.test', password: 'CorrectPass!123' });
      expect(adminLoginRes.status).toBe(401);
      expect(adminLoginRes.body.token).toBeUndefined();
      expect(adminLoginRes.body).toEqual(wrongPassRes.body);

      const adminWrongPassRes = await request(app)
        .post('/api/v1/auth/login')
        .send({ email: 'admin@trustdrive.test', password: 'WrongPassword!' });
      expect(adminWrongPassRes.status).toBe(401);
      expect(adminWrongPassRes.body.token).toBeUndefined();
      expect(adminWrongPassRes.body).toEqual(wrongPassRes.body);
    });

    it('rejects /api/v1/auth/me with missing/malformed/invalid/expired JWT and deleted/inactive DB user', async () => {
      const config = createTestEnv();
      const deletedUserId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
      const inactiveUserId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

      const db: AuthDbClient = {
        user: {
          findUnique: vi.fn(async ({ where }) => {
            if (where.id === inactiveUserId) {
              return makeUserRecord({ id: inactiveUserId, isActive: false });
            }
            return null;
          }),
        },
      };

      const app = createApp(config, {
        authService: createAuthService({ db, env: config }),
      });

      const deletedToken = signToken(
        {
          userId: deletedUserId,
          email: 'deleted@trustdrive.test',
          role: OperationalRole.VERIFIER,
        },
        config,
      );
      const inactiveToken = signToken(
        {
          userId: inactiveUserId,
          email: 'inactive@trustdrive.test',
          role: OperationalRole.VERIFIER,
        },
        config,
      );
      const expiredToken = jwt.sign(
        {
          userId: deletedUserId,
          email: 'expired@trustdrive.test',
          role: OperationalRole.VERIFIER,
        },
        TEST_JWT_SECRET,
        { algorithm: 'HS256', expiresIn: -5, subject: deletedUserId },
      );

      for (const res of [
        await request(app).get('/api/v1/auth/me'),
        await request(app).get('/api/v1/auth/me').set('Authorization', 'Token abc'),
        await request(app).get('/api/v1/auth/me').set('Authorization', 'Bearer invalid.jwt.value'),
        await request(app).get('/api/v1/auth/me').set('Authorization', `Bearer ${expiredToken}`),
        await request(app).get('/api/v1/auth/me').set('Authorization', `Bearer ${deletedToken}`),
        await request(app).get('/api/v1/auth/me').set('Authorization', `Bearer ${inactiveToken}`),
      ]) {
        expect(res.status).toBe(401);
        expect(res.body.error.code).toBe('UNAUTHORIZED');
      }
    });
  });

  describe('RBAC matrix across all protected REST endpoints', () => {
    const config = createTestEnv();
    const validUuid = '11111111-1111-4111-8111-111111111111';
    const futureIso = new Date(Date.now() + 86_400_000).toISOString();
    const pastIso = '1995-05-01T00:00:00.000Z';

    const mockTx: SerializedBlockchainTransaction = {
      id: validUuid,
      idempotencyKey: 'idem-1',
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

    const mockLicensingService: LicensingService = {
      createApplicant: vi.fn(async () => ({
        id: validUuid,
        onChainApplicantId: `0x${'1'.repeat(64)}`,
        nationalIdNumber: 'NAT-001',
        fullName: 'Jane Doe',
        dateOfBirth: new Date(pastIso),
        phoneNumber: null,
        address: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      })),
      listApplicants: vi.fn(async () => ({ items: [], total: 0, page: 1, limit: 20 })),
      getApplicantById: vi.fn(async () => ({
        id: validUuid,
        onChainApplicantId: `0x${'1'.repeat(64)}`,
        nationalIdNumber: 'NAT-001',
        fullName: 'Jane Doe',
        dateOfBirth: new Date(pastIso),
        phoneNumber: null,
        address: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      })),
      startCycle: vi.fn(async () => ({
        cycle: {
          id: validUuid,
          applicantId: validUuid,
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
        },
        transaction: mockTx,
        deduplicated: false,
      })),
      listCycles: vi.fn(async () => ({ items: [], total: 0, page: 1, limit: 20 })),
      getCycleById: vi.fn(async () => ({
        id: validUuid,
        applicantId: validUuid,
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
      })),
      cancelCycle: vi.fn(async () => ({
        cycle: {} as never,
        transaction: mockTx,
        deduplicated: false,
      })),
      recordTraining: vi.fn(async () => ({
        cycle: {} as never,
        transaction: mockTx,
        deduplicated: false,
      })),
      recordExam: vi.fn(async () => ({
        cycle: {} as never,
        transaction: mockTx,
        deduplicated: false,
      })),
      issueLicense: vi.fn(async () => ({
        license: {} as never,
        verifyUrl: null,
        transaction: mockTx,
        deduplicated: false,
      })),
      renewLicense: vi.fn(async () => ({
        license: {} as never,
        verifyUrl: null,
        transaction: mockTx,
        deduplicated: false,
      })),
      suspendLicense: vi.fn(async () => ({
        license: {} as never,
        verifyUrl: null,
        transaction: mockTx,
        deduplicated: false,
      })),
      reinstateLicense: vi.fn(async () => ({
        license: {} as never,
        verifyUrl: null,
        transaction: mockTx,
        deduplicated: false,
      })),
      revokeLicense: vi.fn(async () => ({
        license: {} as never,
        verifyUrl: null,
        transaction: mockTx,
        deduplicated: false,
      })),
      listLicenses: vi.fn(async () => ({ items: [], total: 0, page: 1, limit: 20 })),
      getLicenseById: vi.fn(async () => ({
        id: validUuid,
        onChainLicenseId: `0x${'2'.repeat(64)}`,
        licenseNumber: 'TD-C1-2026-0001',
        applicantId: validUuid,
        cycleId: validUuid,
        previousLicenseId: null,
        category: 1,
        status: LicenseStatus.ACTIVE,
        metadataHash: `0x${'3'.repeat(64)}`,
        verificationHash: `0x${'4'.repeat(64)}`,
        issuerAddress: '0x2222222222222222222222222222222222222222',
        issuedByUserId: validUuid,
        issuedAt: new Date(),
        expiresAt: new Date(futureIso),
        suspendedAt: null,
        revokedAt: null,
        createdAt: new Date(),
        updatedAt: new Date(),
        verifyUrl: null,
      })),
      verifyLicense: vi.fn(async () => ({} as never)),
      getTransactionById: vi.fn(async () => mockTx),
      getTransactionByIdempotencyKey: vi.fn(async () => mockTx),
    };

    const mockAuthService = {
      login: vi.fn(),
      getCurrentUser: vi.fn(async (userId: string) => ({
        id: userId,
        email: 'user@trustdrive.test',
        fullName: 'Test User',
        role: OperationalRole.LICENSING_AUTHORITY,
        walletAddress: null,
        organizationName: null,
        isActive: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      })),
    };

    const app = createApp(config, {
      authService: mockAuthService,
      licensingService: mockLicensingService,
      rateLimit: { authMax: 100, writeMax: 500 },
    });

    const tokens: Record<OperationalRole, string> = {
      [OperationalRole.LICENSING_AUTHORITY]: signToken(
        {
          userId: validUuid,
          email: 'la@trustdrive.test',
          role: OperationalRole.LICENSING_AUTHORITY,
        },
        config,
      ),
      [OperationalRole.DRIVING_SCHOOL]: signToken(
        {
          userId: validUuid,
          email: 'ds@trustdrive.test',
          role: OperationalRole.DRIVING_SCHOOL,
        },
        config,
      ),
      [OperationalRole.EXAMINER]: signToken(
        {
          userId: validUuid,
          email: 'ex@trustdrive.test',
          role: OperationalRole.EXAMINER,
        },
        config,
      ),
      [OperationalRole.VERIFIER]: signToken(
        {
          userId: validUuid,
          email: 'vf@trustdrive.test',
          role: OperationalRole.VERIFIER,
        },
        config,
      ),
    };

    const ALL_ROLES = [
      OperationalRole.LICENSING_AUTHORITY,
      OperationalRole.DRIVING_SCHOOL,
      OperationalRole.EXAMINER,
      OperationalRole.VERIFIER,
    ];

    const routeMatrix: Array<{
      label: string;
      method: 'get' | 'post';
      path: string;
      body?: Record<string, unknown>;
      allowed: OperationalRole[];
      expectedSuccessStatus: number;
    }> = [
      {
        label: 'GET /api/v1/auth/me',
        method: 'get',
        path: '/api/v1/auth/me',
        allowed: ALL_ROLES,
        expectedSuccessStatus: 200,
      },
      {
        label: 'POST /api/v1/applicants',
        method: 'post',
        path: '/api/v1/applicants',
        body: { nationalIdNumber: 'NAT-1', fullName: 'Jane', dateOfBirth: pastIso },
        allowed: [OperationalRole.LICENSING_AUTHORITY],
        expectedSuccessStatus: 201,
      },
      {
        label: 'GET /api/v1/applicants',
        method: 'get',
        path: '/api/v1/applicants',
        allowed: [
          OperationalRole.LICENSING_AUTHORITY,
          OperationalRole.DRIVING_SCHOOL,
          OperationalRole.EXAMINER,
        ],
        expectedSuccessStatus: 200,
      },
      {
        label: 'GET /api/v1/applicants/:id',
        method: 'get',
        path: `/api/v1/applicants/${validUuid}`,
        allowed: [
          OperationalRole.LICENSING_AUTHORITY,
          OperationalRole.DRIVING_SCHOOL,
          OperationalRole.EXAMINER,
        ],
        expectedSuccessStatus: 200,
      },
      {
        label: 'POST /api/v1/cycles',
        method: 'post',
        path: '/api/v1/cycles',
        body: { applicantId: validUuid, category: 1, cycleType: 'INITIAL' },
        allowed: [OperationalRole.LICENSING_AUTHORITY],
        expectedSuccessStatus: 202,
      },
      {
        label: 'GET /api/v1/cycles',
        method: 'get',
        path: '/api/v1/cycles',
        allowed: [
          OperationalRole.LICENSING_AUTHORITY,
          OperationalRole.DRIVING_SCHOOL,
          OperationalRole.EXAMINER,
        ],
        expectedSuccessStatus: 200,
      },
      {
        label: 'GET /api/v1/cycles/:id',
        method: 'get',
        path: `/api/v1/cycles/${validUuid}`,
        allowed: [
          OperationalRole.LICENSING_AUTHORITY,
          OperationalRole.DRIVING_SCHOOL,
          OperationalRole.EXAMINER,
        ],
        expectedSuccessStatus: 200,
      },
      {
        label: 'POST /api/v1/cycles/:id/cancel',
        method: 'post',
        path: `/api/v1/cycles/${validUuid}/cancel`,
        body: { reason: 'Applicant withdrew' },
        allowed: [OperationalRole.LICENSING_AUTHORITY],
        expectedSuccessStatus: 202,
      },
      {
        label: 'POST /api/v1/cycles/:id/training',
        method: 'post',
        path: `/api/v1/cycles/${validUuid}/training`,
        allowed: [OperationalRole.DRIVING_SCHOOL],
        expectedSuccessStatus: 202,
      },
      {
        label: 'POST /api/v1/cycles/:id/exam',
        method: 'post',
        path: `/api/v1/cycles/${validUuid}/exam`,
        body: { result: 'PASSED' },
        allowed: [OperationalRole.EXAMINER],
        expectedSuccessStatus: 202,
      },
      {
        label: 'POST /api/v1/licenses',
        method: 'post',
        path: '/api/v1/licenses',
        body: { cycleId: validUuid, expiresAt: futureIso },
        allowed: [OperationalRole.LICENSING_AUTHORITY],
        expectedSuccessStatus: 202,
      },
      {
        label: 'GET /api/v1/licenses',
        method: 'get',
        path: '/api/v1/licenses',
        allowed: ALL_ROLES,
        expectedSuccessStatus: 200,
      },
      {
        label: 'GET /api/v1/licenses/:id',
        method: 'get',
        path: `/api/v1/licenses/${validUuid}`,
        allowed: ALL_ROLES,
        expectedSuccessStatus: 200,
      },
      {
        label: 'POST /api/v1/licenses/:id/renew',
        method: 'post',
        path: `/api/v1/licenses/${validUuid}/renew`,
        body: { expiresAt: futureIso },
        allowed: [OperationalRole.LICENSING_AUTHORITY],
        expectedSuccessStatus: 202,
      },
      {
        label: 'POST /api/v1/licenses/:id/suspend',
        method: 'post',
        path: `/api/v1/licenses/${validUuid}/suspend`,
        body: { reason: 'Traffic violation' },
        allowed: [OperationalRole.LICENSING_AUTHORITY],
        expectedSuccessStatus: 202,
      },
      {
        label: 'POST /api/v1/licenses/:id/reinstate',
        method: 'post',
        path: `/api/v1/licenses/${validUuid}/reinstate`,
        allowed: [OperationalRole.LICENSING_AUTHORITY],
        expectedSuccessStatus: 202,
      },
      {
        label: 'POST /api/v1/licenses/:id/revoke',
        method: 'post',
        path: `/api/v1/licenses/${validUuid}/revoke`,
        body: { reason: 'Fraud detected' },
        allowed: [OperationalRole.LICENSING_AUTHORITY],
        expectedSuccessStatus: 202,
      },
      {
        label: 'GET /api/v1/transactions/by-key/:idempotencyKey',
        method: 'get',
        path: '/api/v1/transactions/by-key/idem-key-123',
        allowed: ALL_ROLES,
        expectedSuccessStatus: 200,
      },
      {
        label: 'GET /api/v1/transactions/:id',
        method: 'get',
        path: `/api/v1/transactions/${validUuid}`,
        allowed: ALL_ROLES,
        expectedSuccessStatus: 200,
      },
    ];

    it.each(routeMatrix)(
      'enforces 401/403/success matrix on $label',
      async ({ method, path, body, allowed, expectedSuccessStatus }) => {
        const unauthReq = request(app)[method](path);
        const unauthRes = body ? await unauthReq.send(body) : await unauthReq;
        expect(unauthRes.status).toBe(401);
        expect(unauthRes.body.error.code).toBe('UNAUTHORIZED');

        for (const role of ALL_ROLES) {
          const reqBuilder = request(app)
            [method](path)
            .set('Authorization', `Bearer ${tokens[role]}`);
          const res = body ? await reqBuilder.send(body) : await reqBuilder;

          if (allowed.includes(role)) {
            expect(res.status).toBe(expectedSuccessStatus);
          } else {
            expect(res.status).toBe(403);
            expect(res.body).toEqual({
              error: {
                code: 'FORBIDDEN',
                message: 'Insufficient role permissions',
              },
            });
          }
        }
      },
    );
  });
});
