import { describe, expect, it } from 'vitest';
import { LicenseStatus } from '../generated/prisma/enums.js';
import {
  projectLicenseEvent,
  type LicenseProjectionDbClient,
  type LicenseProjectionRecord,
} from '../src/transactions/licenseEventHandler.js';

function createMockLicenseDb(initial: LicenseProjectionRecord[]) {
  const store = new Map<string, LicenseProjectionRecord>(
    initial.map((r) => [r.id, { ...r }])
  );

  const db: LicenseProjectionDbClient = {
    license: {
      async findUnique({ where }) {
        if (where.id) {
          return store.get(where.id) ?? null;
        }
        if (where.onChainLicenseId) {
          for (const rec of store.values()) {
            if (rec.onChainLicenseId === where.onChainLicenseId) {
              return { ...rec };
            }
          }
        }
        return null;
      },
      async update({ where, data }) {
        const current = store.get(where.id);
        if (!current) {
          throw new Error(`License ${where.id} not found`);
        }
        const updated: LicenseProjectionRecord = {
          ...current,
          ...data,
        };
        store.set(where.id, updated);
        return { ...updated };
      },
    },
  };

  return { db, store };
}

const ON_CHAIN_ID =
  '0x51c5199e60b21d0b395bc01048ba2d73993313e29df7f575aeb3db55478d1912';
const ISSUER_ADDR = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';

function makeLicense(
  overrides: Partial<LicenseProjectionRecord> = {}
): LicenseProjectionRecord {
  return {
    id: '8c7c8f58-4a4e-4c53-9daa-ae613f52991f',
    onChainLicenseId: ON_CHAIN_ID,
    status: LicenseStatus.PENDING,
    issuedAt: null,
    expiresAt: new Date('2028-12-26T20:59:59.000Z'),
    issuerAddress: ISSUER_ADDR,
    suspendedAt: null,
    revokedAt: null,
    ...overrides,
  };
}

describe('projectLicenseEvent', () => {
  it('promotes PENDING license to ACTIVE with exact on-chain issuedAt and expiresAt on LicenseIssued', async () => {
    const { db, store } = createMockLicenseDb([makeLicense()]);
    const issuedSec = 1798307016;
    const expiresSec = 1861487999;

    const result = await projectLicenseEvent(db, {
      eventName: 'LicenseIssued',
      args: {
        licenseId: ON_CHAIN_ID.toUpperCase().replace(/^0X/, '0x'),
        issuer: ISSUER_ADDR.toLowerCase(),
        issuedAt: String(issuedSec),
        expiresAt: String(expiresSec),
      },
    });

    expect(result.outcome).toBe('applied');
    expect(result.previousStatus).toBe(LicenseStatus.PENDING);
    expect(result.newStatus).toBe(LicenseStatus.ACTIVE);

    const saved = store.get('8c7c8f58-4a4e-4c53-9daa-ae613f52991f')!;
    expect(saved.status).toBe(LicenseStatus.ACTIVE);
    expect(saved.issuedAt?.getTime()).toBe(issuedSec * 1000);
    expect(saved.expiresAt.getTime()).toBe(expiresSec * 1000);
    expect(saved.issuerAddress).toBe(ISSUER_ADDR);
  });

  it('handles duplicate LicenseIssued idempotently without modifying state', async () => {
    const issuedAt = new Date(1798307016 * 1000);
    const expiresAt = new Date(1861487999 * 1000);
    const { db } = createMockLicenseDb([
      makeLicense({ status: LicenseStatus.ACTIVE, issuedAt, expiresAt }),
    ]);

    const result = await projectLicenseEvent(db, {
      eventName: 'LicenseIssued',
      args: {
        licenseId: ON_CHAIN_ID,
        issuer: ISSUER_ADDR,
        issuedAt: 1798307016,
        expiresAt: 1861487999,
      },
    });

    expect(result.outcome).toBe('skipped_duplicate_or_noop');
  });

  it('prevents stale LicenseIssued replay from overwriting SUSPENDED or REVOKED status', async () => {
    const { db: dbSuspended, store: storeSuspended } = createMockLicenseDb([
      makeLicense({
        status: LicenseStatus.SUSPENDED,
        suspendedAt: new Date('2026-12-26T21:00:00.000Z'),
      }),
    ]);

    const res1 = await projectLicenseEvent(dbSuspended, {
      eventName: 'LicenseIssued',
      args: {
        licenseId: ON_CHAIN_ID,
        issuedAt: 1798307016,
        expiresAt: 1861487999,
      },
    });
    expect(res1.outcome).toBe('skipped_stale_or_terminal');
    expect(storeSuspended.get('8c7c8f58-4a4e-4c53-9daa-ae613f52991f')?.status).toBe(
      LicenseStatus.SUSPENDED
    );

    const { db: dbRevoked, store: storeRevoked } = createMockLicenseDb([
      makeLicense({
        status: LicenseStatus.REVOKED,
        revokedAt: new Date('2026-12-26T21:05:00.000Z'),
      }),
    ]);

    const res2 = await projectLicenseEvent(dbRevoked, {
      eventName: 'LicenseIssued',
      args: {
        licenseId: ON_CHAIN_ID,
        issuedAt: 1798307016,
        expiresAt: 1861487999,
      },
    });
    expect(res2.outcome).toBe('skipped_stale_or_terminal');
    expect(storeRevoked.get('8c7c8f58-4a4e-4c53-9daa-ae613f52991f')?.status).toBe(
      LicenseStatus.REVOKED
    );
  });

  it('transitions ACTIVE -> SUSPENDED -> ACTIVE -> REVOKED via LicenseStatusChanged and blocks un-revocation', async () => {
    const { db, store } = createMockLicenseDb([
      makeLicense({
        status: LicenseStatus.ACTIVE,
        issuedAt: new Date(1798307016 * 1000),
      }),
    ]);

    const suspendRes = await projectLicenseEvent(db, {
      eventName: 'LicenseStatusChanged',
      args: { licenseId: ON_CHAIN_ID, previousStatus: 1, newStatus: 2, updatedAt: 1798308000 },
    });
    expect(suspendRes.outcome).toBe('applied');
    expect(store.get('8c7c8f58-4a4e-4c53-9daa-ae613f52991f')?.status).toBe(
      LicenseStatus.SUSPENDED
    );
    expect(
      store.get('8c7c8f58-4a4e-4c53-9daa-ae613f52991f')?.suspendedAt?.getTime()
    ).toBe(1798308000 * 1000);

    const reinstateRes = await projectLicenseEvent(db, {
      eventName: 'LicenseStatusChanged',
      args: { licenseId: ON_CHAIN_ID, previousStatus: 2, newStatus: 1, updatedAt: 1798309000 },
    });
    expect(reinstateRes.outcome).toBe('applied');
    expect(store.get('8c7c8f58-4a4e-4c53-9daa-ae613f52991f')?.status).toBe(
      LicenseStatus.ACTIVE
    );
    expect(store.get('8c7c8f58-4a4e-4c53-9daa-ae613f52991f')?.suspendedAt).toBeNull();

    const revokeRes = await projectLicenseEvent(db, {
      eventName: 'LicenseStatusChanged',
      args: { licenseId: ON_CHAIN_ID, previousStatus: 1, newStatus: 3, updatedAt: 1798310000 },
    });
    expect(revokeRes.outcome).toBe('applied');
    expect(store.get('8c7c8f58-4a4e-4c53-9daa-ae613f52991f')?.status).toBe(
      LicenseStatus.REVOKED
    );

    const reactivateAttempt = await projectLicenseEvent(db, {
      eventName: 'LicenseStatusChanged',
      args: { licenseId: ON_CHAIN_ID, previousStatus: 2, newStatus: 1, updatedAt: 1798311000 },
    });
    expect(reactivateAttempt.outcome).toBe('skipped_stale_or_terminal');
    expect(store.get('8c7c8f58-4a4e-4c53-9daa-ae613f52991f')?.status).toBe(
      LicenseStatus.REVOKED
    );
  });

  it('supports replaying indexed BlockchainEventRecord payload and returns unknown_license safely', async () => {
    const { db } = createMockLicenseDb([makeLicense()]);

    const indexedReplay = await projectLicenseEvent(db, {
      eventName: 'LicenseIssued',
      payload: {
        args: {
          licenseId: ON_CHAIN_ID,
          issuedAt: '1798307016',
          expiresAt: '1861487999',
          issuer: ISSUER_ADDR,
        },
      },
    });
    expect(indexedReplay.outcome).toBe('applied');

    const unknownRes = await projectLicenseEvent(db, {
      eventName: 'LicenseIssued',
      args: {
        licenseId: '0x' + '99'.repeat(32),
        issuedAt: 1798307016,
        expiresAt: 1861487999,
      },
    });
    expect(unknownRes.outcome).toBe('unknown_license');
  });
});
