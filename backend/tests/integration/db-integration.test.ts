import { randomBytes, randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { seedDatabase } from '../../prisma/seed.js';
import {
  BlockchainTxStatus,
  LicenseStatus,
  OperationalRole,
  QualificationCycleType,
  assertSafeTestDatabaseUrl,
  createInMemoryIntegrationDb,
} from './helpers/dbHarness.js';

describe('DB Integration — Unique Constraints & Seed Idempotency', () => {
  it('assertSafeTestDatabaseUrl accepts local test DBs and rejects non-test or remote DBs', () => {
    expect(() =>
      assertSafeTestDatabaseUrl('postgresql://postgres:pass@localhost:5432/trustdrive_test')
    ).not.toThrow();
    expect(() =>
      assertSafeTestDatabaseUrl('postgresql://postgres:pass@127.0.0.1:5432/trustdrive_test_ci')
    ).not.toThrow();

    expect(() =>
      assertSafeTestDatabaseUrl('postgresql://postgres:pass@localhost:5432/trustdrive_db')
    ).toThrow(/non-test database/);
    expect(() =>
      assertSafeTestDatabaseUrl('postgresql://postgres:pass@prod.db.internal:5432/trustdrive_test')
    ).toThrow(/non-local host/);
  });

  it('enforces unique constraints on email, walletAddress, cycle tuple, onChainLicenseId, idempotencyKey, and [txHash, logIndex]', async () => {
    const db = createInMemoryIntegrationDb();

    // 1. User.email and User.walletAddress
    await db.user.create({
      data: {
        email: 'officer1@trustdrive.local',
        passwordHash: 'hash1',
        fullName: 'Officer One',
        role: OperationalRole.LICENSING_AUTHORITY,
        walletAddress: '0x70997970C51812dc3A010C7d01b50e0d17dc79C8',
        organizationName: 'Authority',
      },
    });

    await expect(
      db.user.create({
        data: {
          email: 'officer1@trustdrive.local',
          passwordHash: 'hash2',
          fullName: 'Officer Dup Email',
          role: OperationalRole.EXAMINER,
          walletAddress: '0x90F79bf6EB2c4f870365E785982E1f101E93b906',
          organizationName: 'Board',
        },
      })
    ).rejects.toMatchObject({ code: 'P2002' });

    await expect(
      db.user.create({
        data: {
          email: 'officer2@trustdrive.local',
          passwordHash: 'hash2',
          fullName: 'Officer Dup Wallet',
          role: OperationalRole.EXAMINER,
          walletAddress: '0x70997970C51812dc3A010C7d01b50e0d17dc79C8',
          organizationName: 'Board',
        },
      })
    ).rejects.toMatchObject({ code: 'P2002' });

    // 2. QualificationCycle [applicantId, category, cycleNumber]
    const applicant = await db.applicant.create({
      data: {
        onChainApplicantId: `0x${randomBytes(32).toString('hex')}`,
        nationalIdNumber: 'ETH-TEST-0001',
        fullName: 'Abebe Bikila Sim',
        dateOfBirth: new Date('1995-01-15'),
      },
    });

    const cycle = await db.qualificationCycle.create({
      data: {
        applicantId: applicant.id,
        category: 2,
        cycleNumber: 1,
        cycleType: QualificationCycleType.INITIAL,
      },
    });

    await expect(
      db.qualificationCycle.create({
        data: {
          applicantId: applicant.id,
          category: 2,
          cycleNumber: 1,
          cycleType: QualificationCycleType.INITIAL,
        },
      })
    ).rejects.toMatchObject({ code: 'P2002' });

    // 3. License.onChainLicenseId
    const sharedOnChainLicenseId = `0x${randomBytes(32).toString('hex')}`;
    await db.license.create({
      data: {
        onChainLicenseId: sharedOnChainLicenseId,
        licenseNumber: 'ETH-OR-2026-1001',
        applicantId: applicant.id,
        cycleId: cycle.id,
        category: 2,
        status: LicenseStatus.ACTIVE,
        verificationHash: `0x${randomBytes(32).toString('hex')}`,
        issuerAddress: '0x70997970C51812dc3A010C7d01b50e0d17dc79C8',
        expiresAt: new Date(Date.now() + 86_400_000),
      },
    });

    await expect(
      db.license.create({
        data: {
          onChainLicenseId: sharedOnChainLicenseId,
          licenseNumber: 'ETH-OR-2026-1002',
          applicantId: applicant.id,
          category: 2,
          status: LicenseStatus.ACTIVE,
          verificationHash: `0x${randomBytes(32).toString('hex')}`,
          issuerAddress: '0x70997970C51812dc3A010C7d01b50e0d17dc79C8',
          expiresAt: new Date(Date.now() + 86_400_000),
        },
      })
    ).rejects.toMatchObject({ code: 'P2002' });

    // 4. BlockchainTransaction.idempotencyKey
    await db.blockchainTransaction.create({
      data: {
        idempotencyKey: 'idem-key-unique-001',
        signerRole: OperationalRole.LICENSING_AUTHORITY,
        signerAddress: '0x70997970C51812dc3A010C7d01b50e0d17dc79C8',
        contractAddress: '0x5FbDB2315678afecb367f032d93F642f64180aa3',
        chainId: 31337,
        action: 'startInitialCycle',
        status: BlockchainTxStatus.PENDING,
      },
    });

    await expect(
      db.blockchainTransaction.create({
        data: {
          idempotencyKey: 'idem-key-unique-001',
          signerRole: OperationalRole.LICENSING_AUTHORITY,
          signerAddress: '0x70997970C51812dc3A010C7d01b50e0d17dc79C8',
          contractAddress: '0x5FbDB2315678afecb367f032d93F642f64180aa3',
          chainId: 31337,
          action: 'startInitialCycle',
          status: BlockchainTxStatus.PENDING,
        },
      })
    ).rejects.toMatchObject({ code: 'P2002' });

    // 5. BlockchainEvent [txHash, logIndex]
    const evTxHash = `0x${randomBytes(32).toString('hex')}`;
    await db.blockchainEvent.create({
      data: {
        chainId: 31337,
        contractAddress: '0x5FbDB2315678afecb367f032d93F642f64180aa3',
        txHash: evTxHash,
        logIndex: 0,
        blockNumber: 12n,
        blockHash: `0x${randomBytes(32).toString('hex')}`,
        eventName: 'CycleStarted',
        payload: { cycle: '1', id: randomUUID() },
      },
    });

    await expect(
      db.blockchainEvent.create({
        data: {
          chainId: 31337,
          contractAddress: '0x5FbDB2315678afecb367f032d93F642f64180aa3',
          txHash: evTxHash,
          logIndex: 0,
          blockNumber: 12n,
          blockHash: `0x${randomBytes(32).toString('hex')}`,
          eventName: 'CycleStarted',
          payload: { cycle: '1' },
        },
      })
    ).rejects.toMatchObject({ code: 'P2002' });
  });

  it('seedDatabase() is idempotent across repeated executions', async () => {
    const db = createInMemoryIntegrationDb();

    await seedDatabase(db as unknown as Parameters<typeof seedDatabase>[0]);
    const countsAfterFirst = {
      users: db._stores.users.length,
      applicants: db._stores.applicants.length,
      cycles: db._stores.cycles.length,
      licenses: db._stores.licenses.length,
      transactions: db._stores.transactions.length,
      events: db._stores.events.length,
      syncStates: db._stores.syncStates.length,
      verifications: db._stores.verifications.length,
      auditLogs: db._stores.auditLogs.length,
    };

    expect(countsAfterFirst.users).toBe(4);
    expect(countsAfterFirst.applicants).toBe(3);
    expect(countsAfterFirst.licenses).toBe(5);

    await seedDatabase(db as unknown as Parameters<typeof seedDatabase>[0]);
    const countsAfterSecond = {
      users: db._stores.users.length,
      applicants: db._stores.applicants.length,
      cycles: db._stores.cycles.length,
      licenses: db._stores.licenses.length,
      transactions: db._stores.transactions.length,
      events: db._stores.events.length,
      syncStates: db._stores.syncStates.length,
      verifications: db._stores.verifications.length,
      auditLogs: db._stores.auditLogs.length,
    };

    expect(countsAfterSecond).toEqual(countsAfterFirst);
  });
});
