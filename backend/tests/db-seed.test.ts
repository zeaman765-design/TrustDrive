import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BlockchainTxStatus,
  LicenseStatus,
  OperationalRole,
  QualificationCycleStatus,
  QualificationCycleType,
} from '../generated/prisma/enums.js';
import { buildSeedData, seedDatabase, type SeedDbClient } from '../prisma/seed.js';

const WELL_KNOWN_HARDHAT_PRIVKEYS = [
  'ac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80',
  '59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d',
  '5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a',
];

type ModelNameKey = keyof SeedDbClient;

function createInMemorySeedClient(options?: { idPrefix?: string }) {
  const stores: Record<ModelNameKey, Map<string, Record<string, unknown>>> = {
    user: new Map(),
    applicant: new Map(),
    qualificationCycle: new Map(),
    license: new Map(),
    blockchainTransaction: new Map(),
    blockchainEvent: new Map(),
    blockchainSyncState: new Map(),
    verificationRecord: new Map(),
    auditLog: new Map(),
  };

  const whereKeysSeen: Record<ModelNameKey, string[]> = {
    user: [],
    applicant: [],
    qualificationCycle: [],
    license: [],
    blockchainTransaction: [],
    blockchainEvent: [],
    blockchainSyncState: [],
    verificationRecord: [],
    auditLog: [],
  };

  const makeUpsert = (model: ModelNameKey) =>
    vi.fn(async (args: { where: Record<string, unknown>; create: Record<string, unknown>; update: Record<string, unknown> }) => {
      const serializedWhere = JSON.stringify(args.where);
      whereKeysSeen[model].push(serializedWhere);

      const store = stores[model];
      const existing = store.get(serializedWhere);
      if (existing) {
        const updated = { ...existing, ...args.update };
        store.set(serializedWhere, updated);
        return { id: String(existing.id) };
      }

      const baseId = String(args.create.id ?? `${model}-${store.size + 1}`);
      const assignedId = options?.idPrefix ? `${options.idPrefix}${baseId}` : baseId;
      const created = { ...args.create, id: assignedId };
      store.set(serializedWhere, created);
      return { id: assignedId };
    });

  const unexpectedCreate = vi.fn(() => {
    throw new Error('seedDatabase must use upsert, never create/createMany');
  });

  const client = {
    user: { upsert: makeUpsert('user'), create: unexpectedCreate, createMany: unexpectedCreate },
    applicant: {
      upsert: makeUpsert('applicant'),
      create: unexpectedCreate,
      createMany: unexpectedCreate,
    },
    qualificationCycle: {
      upsert: makeUpsert('qualificationCycle'),
      create: unexpectedCreate,
      createMany: unexpectedCreate,
    },
    license: { upsert: makeUpsert('license'), create: unexpectedCreate, createMany: unexpectedCreate },
    blockchainTransaction: {
      upsert: makeUpsert('blockchainTransaction'),
      create: unexpectedCreate,
      createMany: unexpectedCreate,
    },
    blockchainEvent: {
      upsert: makeUpsert('blockchainEvent'),
      create: unexpectedCreate,
      createMany: unexpectedCreate,
    },
    blockchainSyncState: {
      upsert: makeUpsert('blockchainSyncState'),
      create: unexpectedCreate,
      createMany: unexpectedCreate,
    },
    verificationRecord: {
      upsert: makeUpsert('verificationRecord'),
      create: unexpectedCreate,
      createMany: unexpectedCreate,
    },
    auditLog: {
      upsert: makeUpsert('auditLog'),
      create: unexpectedCreate,
      createMany: unexpectedCreate,
    },
  } satisfies Record<ModelNameKey, { upsert: ReturnType<typeof makeUpsert>; create: typeof unexpectedCreate; createMany: typeof unexpectedCreate }>;

  return { client: client as SeedDbClient & typeof client, stores, whereKeysSeen, unexpectedCreate };
}

describe('Database seed helpers and idempotency (prisma/seed.ts)', () => {
  const originalDatabaseUrl = process.env.DATABASE_URL;

  beforeEach(() => {
    vi.resetModules();
    vi.restoreAllMocks();
    delete process.env.DATABASE_URL;
  });

  afterEach(() => {
    vi.doUnmock('dotenv/config');
    vi.doUnmock('../src/lib/prisma.js');
    vi.restoreAllMocks();

    if (originalDatabaseUrl === undefined) {
      delete process.env.DATABASE_URL;
    } else {
      process.env.DATABASE_URL = originalDatabaseUrl;
    }
  });

  it('has zero import side effects and does not statically import dotenv or src/lib/prisma.js', async () => {
    const seedSource = readFileSync(new URL('../prisma/seed.ts', import.meta.url), 'utf8');
    const [topLevelSection] = seedSource.split('function isMainModule');

    expect(topLevelSection).not.toMatch(/^\s*import\s+.*['"]dotenv(?:\/config)?['"]/m);
    expect(topLevelSection).not.toMatch(/^\s*import\s+.*['"]\.\.\/src\/lib\/prisma\.js['"]/m);
    expect(seedSource).toContain('if (isMainModule())');

    const dotenvMock = vi.fn(() => {
      throw new Error('dotenv/config must not be imported on module load');
    });
    const prismaModuleError = new Error('src/lib/prisma.js must not be imported on module load');

    vi.doMock('dotenv/config', () => {
      dotenvMock();
      return {};
    });
    vi.doMock('../src/lib/prisma.js', () => {
      throw prismaModuleError;
    });

    const importedSeed = await import('../prisma/seed.js');
    expect(typeof importedSeed.buildSeedData).toBe('function');
    expect(typeof importedSeed.seedDatabase).toBe('function');
    expect(dotenvMock).not.toHaveBeenCalled();
  });

  describe('buildSeedData() determinism and domain coverage', () => {
    it('is deterministic across repeated calls and JSON-serializable', () => {
      const first = buildSeedData();
      const second = buildSeedData();

      expect(first).toEqual(second);
      expect(() => JSON.stringify(first)).not.toThrow();
      expect(JSON.stringify(first)).toBe(JSON.stringify(second));
    });

    it('seeds exact 4 operational roles as clearly test-only accounts with no DEFAULT_ADMIN_ROLE or real secrets', () => {
      const data = buildSeedData();
      const roles = data.users.map((u) => u.role);

      expect(roles.sort()).toEqual([
        OperationalRole.DRIVING_SCHOOL,
        OperationalRole.EXAMINER,
        OperationalRole.LICENSING_AUTHORITY,
        OperationalRole.VERIFIER,
      ]);
      expect(roles).not.toContain('DEFAULT_ADMIN_ROLE');

      for (const user of data.users) {
        expect(user.email).toMatch(/@trustdrive\.local$/);
        expect(user.passwordHash).toContain('test-only');
        expect(user.walletAddress).toMatch(/^0x[0-9a-fA-F]{40}$/);
      }

      const serializedLower = JSON.stringify(data).toLowerCase();
      expect(serializedLower).not.toContain('default_admin_role');
      expect(serializedLower).not.toContain('privatekey');
      for (const hardhatKey of WELL_KNOWN_HARDHAT_PRIVKEYS) {
        expect(serializedLower).not.toContain(hardhatKey);
      }
    });

    it('covers synthetic applicants, qualification cycles, and all 5 LicenseStatus values with lineage', () => {
      const data = buildSeedData();

      expect(data.applicants.length).toBeGreaterThanOrEqual(2);
      for (const applicant of data.applicants) {
        expect(applicant.onChainApplicantId).toMatch(/^0x[0-9a-fA-F]{64}$/);
      }

      const cycleStatuses = new Set(data.qualificationCycles.map((c) => c.status));
      const cycleTypes = new Set(data.qualificationCycles.map((c) => c.cycleType));
      expect(cycleStatuses).toEqual(
        new Set([
          QualificationCycleStatus.ISSUED,
          QualificationCycleStatus.IN_PROGRESS,
          QualificationCycleStatus.CANCELLED,
        ]),
      );
      expect(cycleTypes).toEqual(
        new Set([
          QualificationCycleType.INITIAL,
          QualificationCycleType.RENEWAL,
          QualificationCycleType.REAPPLICATION,
        ]),
      );

      const licenseStatuses = new Set(data.licenses.map((l) => l.status));
      expect(licenseStatuses).toEqual(
        new Set([
          LicenseStatus.PENDING,
          LicenseStatus.ACTIVE,
          LicenseStatus.EXPIRED,
          LicenseStatus.SUSPENDED,
          LicenseStatus.REVOKED,
        ]),
      );

      expect(data.licenses.some((l) => l.previousLicenseKey !== null)).toBe(true);
      expect(new Set(data.licenses.map((l) => l.onChainLicenseId)).size).toBe(
        data.licenses.length,
      );
      expect(new Set(data.licenses.map((l) => l.verificationHash)).size).toBe(
        data.licenses.length,
      );
    });

    it('covers all 6 BlockchainTxStatus values, unique idempotencyKeys, nullable unique txHash, events, syncState, verifications, and auditLogs', () => {
      const data = buildSeedData();

      const txStatuses = new Set(data.blockchainTransactions.map((t) => t.status));
      expect(txStatuses).toEqual(
        new Set([
          BlockchainTxStatus.PENDING,
          BlockchainTxStatus.BROADCAST,
          BlockchainTxStatus.MINED,
          BlockchainTxStatus.CONFIRMED,
          BlockchainTxStatus.FAILED,
          BlockchainTxStatus.DROPPED,
        ]),
      );

      const idempotencyKeys = data.blockchainTransactions.map((t) => t.idempotencyKey);
      expect(new Set(idempotencyKeys).size).toBe(idempotencyKeys.length);

      const nonNullTxHashes = data.blockchainTransactions
        .filter((t) => t.txHash !== null)
        .map((t) => t.txHash);
      expect(new Set(nonNullTxHashes).size).toBe(nonNullTxHashes.length);

      for (const tx of data.blockchainTransactions) {
        if (
          tx.status === BlockchainTxStatus.PENDING ||
          tx.status === BlockchainTxStatus.DROPPED
        ) {
          expect(tx.txHash).toBeNull();
        } else {
          expect(tx.txHash).toMatch(/^0x[0-9a-fA-F]{64}$/);
        }
      }

      const eventPairs = data.blockchainEvents.map((e) => `${e.txHash}:${e.logIndex}`);
      expect(new Set(eventPairs).size).toBe(eventPairs.length);
      expect(data.blockchainSyncStates.length).toBeGreaterThanOrEqual(1);
      expect(data.verificationRecords.length).toBeGreaterThanOrEqual(1);
      expect(data.auditLogs.length).toBeGreaterThanOrEqual(1);
    });
  });

  describe('seedDatabase(client) upsert behavior, FK resolution, and idempotency', () => {
    it('uses upsert (never create/createMany) for all records and creates zero duplicates across repeated runs', async () => {
      const data = buildSeedData();
      const { client, stores, whereKeysSeen, unexpectedCreate } = createInMemorySeedClient();

      await seedDatabase(client);

      const expectedCounts: Record<ModelNameKey, number> = {
        user: data.users.length,
        applicant: data.applicants.length,
        qualificationCycle: data.qualificationCycles.length,
        license: data.licenses.length,
        blockchainTransaction: data.blockchainTransactions.length,
        blockchainEvent: data.blockchainEvents.length,
        blockchainSyncState: data.blockchainSyncStates.length,
        verificationRecord: data.verificationRecords.length,
        auditLog: data.auditLogs.length,
      };

      for (const [model, count] of Object.entries(expectedCounts) as Array<[ModelNameKey, number]>) {
        expect(client[model].upsert).toHaveBeenCalledTimes(count);
        expect(stores[model].size).toBe(count);
      }

      const firstRunKeys = structuredClone(whereKeysSeen);

      await seedDatabase(client);

      for (const [model, count] of Object.entries(expectedCounts) as Array<[ModelNameKey, number]>) {
        expect(client[model].upsert).toHaveBeenCalledTimes(count * 2);
        expect(stores[model].size).toBe(count);
        expect(whereKeysSeen[model].slice(count)).toEqual(firstRunKeys[model]);
      }

      expect(unexpectedCreate).not.toHaveBeenCalled();
    });

    it('falls back to deterministic fixture IDs when upsert returns void/empty objects', async () => {
      const data = buildSeedData();
      const voidUpsert = vi.fn(async () => undefined);
      const minimalClient: SeedDbClient = {
        user: { upsert: voidUpsert },
        applicant: { upsert: voidUpsert },
        qualificationCycle: { upsert: voidUpsert },
        license: { upsert: voidUpsert },
        blockchainTransaction: { upsert: voidUpsert },
        blockchainEvent: { upsert: voidUpsert },
        blockchainSyncState: { upsert: voidUpsert },
        verificationRecord: { upsert: voidUpsert },
        auditLog: { upsert: voidUpsert },
      };

      await expect(seedDatabase(minimalClient)).resolves.toBeUndefined();

      const totalExpectedCalls =
        data.users.length +
        data.applicants.length +
        data.qualificationCycles.length +
        data.licenses.length +
        data.blockchainTransactions.length +
        data.blockchainEvents.length +
        data.blockchainSyncStates.length +
        data.verificationRecords.length +
        data.auditLogs.length;

      expect(voidUpsert).toHaveBeenCalledTimes(totalExpectedCalls);
    });

    it('resolves downstream foreign keys from returned database .id values', async () => {
      const data = buildSeedData();
      const { client } = createInMemorySeedClient({ idPrefix: 'db-' });

      await seedDatabase(client);

      const expectedApplicantId = `db-${data.applicants[0]!.id}`;
      const expectedAuthorityId = `db-${data.users[0]!.id}`;
      const expectedVerifierId = `db-${data.users[3]!.id}`;
      const expectedFirstCycleId = `db-${data.qualificationCycles[0]!.id}`;
      const expectedExpiredLicenseId = `db-${data.licenses[0]!.id}`;
      const expectedActiveLicenseId = `db-${data.licenses[1]!.id}`;

      const firstLicenseCall = client.license.upsert.mock.calls[0]?.[0];
      expect(firstLicenseCall?.create.applicantId).toBe(expectedApplicantId);
      expect(firstLicenseCall?.create.cycleId).toBe(expectedFirstCycleId);
      expect(firstLicenseCall?.create.issuedByUserId).toBe(expectedAuthorityId);

      const secondLicenseCall = client.license.upsert.mock.calls[1]?.[0];
      expect(secondLicenseCall?.create.previousLicenseId).toBe(expectedExpiredLicenseId);

      const renewalCycleCall = client.qualificationCycle.upsert.mock.calls.find(
        (call) => call[0].create.cycleType === QualificationCycleType.RENEWAL,
      )?.[0];
      expect(renewalCycleCall?.create.priorLicenseId).toBe(expectedActiveLicenseId);

      const confirmedTxCall = client.blockchainTransaction.upsert.mock.calls.find(
        (call) => call[0].create.status === BlockchainTxStatus.CONFIRMED,
      )?.[0];
      expect(confirmedTxCall?.create.submittedByUserId).toBe(expectedAuthorityId);
      expect(confirmedTxCall?.create.licenseId).toBe(expectedActiveLicenseId);

      const firstVerificationCall = client.verificationRecord.upsert.mock.calls[0]?.[0];
      expect(firstVerificationCall?.create.licenseId).toBe(expectedActiveLicenseId);
      expect(firstVerificationCall?.create.verifiedByUserId).toBe(expectedVerifierId);

      const firstAuditCall = client.auditLog.upsert.mock.calls[0]?.[0];
      expect(firstAuditCall?.create.actorUserId).toBe(expectedAuthorityId);
      expect(firstAuditCall?.create.entityId).toBe(expectedActiveLicenseId);
    });
  });
});
