import { randomUUID } from 'node:crypto';
import {
  BlockchainTxStatus,
  ExamResult,
  LicenseStatus,
  OperationalRole,
  QualificationCycleStatus,
  QualificationCycleType,
} from '../../../generated/prisma/enums.js';

export function isLiveIntegrationMode(): boolean {
  return process.env.RUN_LIVE_INTEGRATION === 'true';
}

/**
 * Guards against accidentally running destructive integration cleanup against
 * a non-test PostgreSQL database.
 */
export function assertSafeTestDatabaseUrl(databaseUrl: string): void {
  let parsed: URL;
  try {
    parsed = new URL(databaseUrl);
  } catch {
    throw new Error('Invalid DATABASE_URL provided to integration test harness.');
  }

  if (parsed.protocol !== 'postgres:' && parsed.protocol !== 'postgresql:') {
    throw new Error('DATABASE_URL must use postgres:// or postgresql://.');
  }

  const host = parsed.hostname.toLowerCase();
  if (host !== 'localhost' && host !== '127.0.0.1' && host !== '::1') {
    throw new Error(
      `Refusing to run integration tests against non-local host "${host}".`
    );
  }

  const dbName = parsed.pathname.replace(/^\//, '').toLowerCase();
  if (!dbName.includes('test')) {
    throw new Error(
      `Refusing to run integration tests against non-test database "${dbName}".`
    );
  }
}

export function createPrismaUniqueError(target: string[]): Error & {
  code: string;
  meta: { target: string[] };
} {
  const err = new Error(`Unique constraint failed on the fields: (${target.join(', ')})`) as Error & {
    code: string;
    meta: { target: string[] };
  };
  err.code = 'P2002';
  err.meta = { target };
  return err;
}

export interface InMemoryRow {
  id: string;
  [key: string]: unknown;
}

/**
 * Offline in-memory relational store implementing the Prisma delegate methods
 * used by seedDatabase(), AuthService, LicensingService, and Phase 3 tx modules,
 * while strictly enforcing all schema unique constraints.
 */
export function createInMemoryIntegrationDb() {
  const users: InMemoryRow[] = [];
  const applicants: InMemoryRow[] = [];
  const cycles: InMemoryRow[] = [];
  const licenses: InMemoryRow[] = [];
  const transactions: InMemoryRow[] = [];
  const events: InMemoryRow[] = [];
  const syncStates: InMemoryRow[] = [];
  const verifications: InMemoryRow[] = [];
  const auditLogs: InMemoryRow[] = [];

  const now = () => new Date();

  const matchesWhere = (row: InMemoryRow, where: Record<string, unknown> = {}): boolean => {
    for (const [key, value] of Object.entries(where)) {
      if (value === undefined) continue;
      if (key === 'OR' && Array.isArray(value)) {
        const anyMatch = value.some((sub) => matchesWhere(row, sub as Record<string, unknown>));
        if (!anyMatch) return false;
        continue;
      }
      if (typeof value === 'object' && value !== null && !Array.isArray(value) && !(value instanceof Date)) {
        const cond = value as Record<string, unknown>;
        if ('contains' in cond && typeof cond.contains === 'string') {
          const actual = String(row[key] ?? '');
          if (cond.mode === 'insensitive') {
            if (!actual.toLowerCase().includes(cond.contains.toLowerCase())) return false;
          } else if (!actual.includes(cond.contains)) {
            return false;
          }
          continue;
        }
        if ('lt' in cond && cond.lt instanceof Date) {
          const actual = row[key];
          if (!(actual instanceof Date) || actual.getTime() >= cond.lt.getTime()) return false;
          continue;
        }
        if ('in' in cond && Array.isArray(cond.in)) {
          if (!cond.in.includes(row[key])) return false;
          continue;
        }
        if ('not' in cond) {
          if (row[key] === cond.not) return false;
          continue;
        }
      }
      if (row[key] !== value) return false;
    }
    return true;
  };

  const sortRows = (rows: InMemoryRow[], orderBy?: Record<string, 'asc' | 'desc'>): InMemoryRow[] => {
    if (!orderBy) return rows;
    const entries = Object.entries(orderBy);
    if (entries.length === 0) return rows;
    const [field, dir] = entries[0]!;
    return [...rows].sort((a, b) => {
      const av = a[field];
      const bv = b[field];
      if (av === bv) return 0;
      const cmp =
        av instanceof Date && bv instanceof Date
          ? av.getTime() - bv.getTime()
          : Number(av) < Number(bv) || String(av) < String(bv)
            ? -1
            : 1;
      return dir === 'desc' ? -cmp : cmp;
    });
  };

  const applyUpdateData = (target: InMemoryRow, data: Record<string, unknown>) => {
    for (const [k, v] of Object.entries(data)) {
      if (v === undefined) continue;
      if (typeof v === 'object' && v !== null && 'increment' in v) {
        const inc = (v as { increment: number }).increment;
        target[k] = Number(target[k] ?? 0) + inc;
      } else {
        target[k] = v;
      }
    }
    target.updatedAt = now();
  };

  const db = {
    _stores: {
      users,
      applicants,
      cycles,
      licenses,
      transactions,
      events,
      syncStates,
      verifications,
      auditLogs,
    },
    user: {
      async findUnique({ where }: { where: Record<string, unknown> }) {
        return users.find((u) => matchesWhere(u, where)) ?? null;
      },
      async create({ data }: { data: Record<string, unknown> }) {
        if (users.some((u) => u.email === data.email)) {
          throw createPrismaUniqueError(['email']);
        }
        if (users.some((u) => u.walletAddress === data.walletAddress)) {
          throw createPrismaUniqueError(['walletAddress']);
        }
        const row: InMemoryRow = {
          id: (data.id as string | undefined) ?? randomUUID(),
          isActive: true,
          createdAt: now(),
          updatedAt: now(),
          ...data,
        };
        users.push(row);
        return { ...row };
      },
      async upsert({
        where,
        update,
        create,
      }: {
        where: Record<string, unknown>;
        update: Record<string, unknown>;
        create: Record<string, unknown>;
      }) {
        const existing = users.find((u) => matchesWhere(u, where));
        if (existing) {
          applyUpdateData(existing, update);
          return { ...existing };
        }
        return db.user.create({ data: create });
      },
    },
    applicant: {
      async findUnique({ where }: { where: Record<string, unknown> }) {
        return applicants.find((a) => matchesWhere(a, where)) ?? null;
      },
      async findFirst({ where }: { where: Record<string, unknown> }) {
        return applicants.find((a) => matchesWhere(a, where)) ?? null;
      },
      async findMany({
        where,
        skip = 0,
        take = 20,
      }: {
        where?: Record<string, unknown>;
        skip?: number;
        take?: number;
      } = {}) {
        const filtered = applicants.filter((a) => matchesWhere(a, where));
        return filtered.slice(skip, skip + take).map((a) => ({ ...a }));
      },
      async count({ where }: { where?: Record<string, unknown> } = {}) {
        return applicants.filter((a) => matchesWhere(a, where)).length;
      },
      async create({ data }: { data: Record<string, unknown> }) {
        if (applicants.some((a) => a.onChainApplicantId === data.onChainApplicantId)) {
          throw createPrismaUniqueError(['onChainApplicantId']);
        }
        if (applicants.some((a) => a.nationalIdNumber === data.nationalIdNumber)) {
          throw createPrismaUniqueError(['nationalIdNumber']);
        }
        const row: InMemoryRow = {
          id: (data.id as string | undefined) ?? randomUUID(),
          phoneNumber: null,
          address: null,
          createdAt: now(),
          updatedAt: now(),
          ...data,
        };
        applicants.push(row);
        return { ...row };
      },
      async upsert({
        where,
        update,
        create,
      }: {
        where: Record<string, unknown>;
        update: Record<string, unknown>;
        create: Record<string, unknown>;
      }) {
        const existing = applicants.find((a) => matchesWhere(a, where));
        if (existing) {
          applyUpdateData(existing, update);
          return { ...existing };
        }
        return db.applicant.create({ data: create });
      },
    },
    qualificationCycle: {
      async findUnique({ where }: { where: Record<string, unknown> }) {
        if ('applicantId_category_cycleNumber' in where) {
          const comp = where.applicantId_category_cycleNumber as Record<string, unknown>;
          return cycles.find((c) => matchesWhere(c, comp)) ?? null;
        }
        return cycles.find((c) => matchesWhere(c, where)) ?? null;
      },
      async findFirst({
        where,
        orderBy,
      }: {
        where?: Record<string, unknown>;
        orderBy?: Record<string, 'asc' | 'desc'>;
      }) {
        const filtered = sortRows(
          cycles.filter((c) => matchesWhere(c, where)),
          orderBy
        );
        return filtered[0] ? { ...filtered[0] } : null;
      },
      async findMany({
        where,
        skip = 0,
        take = 20,
        orderBy,
      }: {
        where?: Record<string, unknown>;
        skip?: number;
        take?: number;
        orderBy?: Record<string, 'asc' | 'desc'>;
      } = {}) {
        const filtered = sortRows(
          cycles.filter((c) => matchesWhere(c, where)),
          orderBy
        );
        return filtered.slice(skip, skip + take).map((c) => ({ ...c }));
      },
      async count({ where }: { where?: Record<string, unknown> } = {}) {
        return cycles.filter((c) => matchesWhere(c, where)).length;
      },
      async create({ data }: { data: Record<string, unknown> }) {
        if (
          cycles.some(
            (c) =>
              c.applicantId === data.applicantId &&
              c.category === data.category &&
              c.cycleNumber === data.cycleNumber
          )
        ) {
          throw createPrismaUniqueError(['applicantId', 'category', 'cycleNumber']);
        }
        const row: InMemoryRow = {
          id: (data.id as string | undefined) ?? randomUUID(),
          priorLicenseId: null,
          status: QualificationCycleStatus.IN_PROGRESS,
          trainingCompleted: false,
          trainingSchoolAddress: null,
          trainingCompletedAt: null,
          examResult: ExamResult.NOT_TAKEN,
          examinerAddress: null,
          examRecordedAt: null,
          cancellationReason: null,
          cancelledAt: null,
          createdAt: now(),
          updatedAt: now(),
          ...data,
        };
        cycles.push(row);
        return { ...row };
      },
      async update({
        where,
        data,
      }: {
        where: Record<string, unknown>;
        data: Record<string, unknown>;
      }) {
        const row = cycles.find((c) => matchesWhere(c, where));
        if (!row) throw new Error('QualificationCycle not found');
        applyUpdateData(row, data);
        return { ...row };
      },
      async upsert({
        where,
        update,
        create,
      }: {
        where: Record<string, unknown>;
        update: Record<string, unknown>;
        create: Record<string, unknown>;
      }) {
        const existing = await db.qualificationCycle.findUnique({ where });
        if (existing) {
          applyUpdateData(existing, update);
          return { ...existing };
        }
        return db.qualificationCycle.create({ data: create });
      },
    },
    license: {
      async findUnique({ where }: { where: Record<string, unknown> }) {
        return licenses.find((l) => matchesWhere(l, where)) ?? null;
      },
      async findFirst({
        where,
        orderBy,
      }: {
        where?: Record<string, unknown>;
        orderBy?: Record<string, 'asc' | 'desc'>;
      }) {
        const filtered = sortRows(
          licenses.filter((l) => matchesWhere(l, where)),
          orderBy
        );
        return filtered[0] ? { ...filtered[0] } : null;
      },
      async findMany({
        where,
        skip = 0,
        take = 20,
        orderBy,
      }: {
        where?: Record<string, unknown>;
        skip?: number;
        take?: number;
        orderBy?: Record<string, 'asc' | 'desc'>;
      } = {}) {
        const filtered = sortRows(
          licenses.filter((l) => matchesWhere(l, where)),
          orderBy
        );
        return filtered.slice(skip, skip + take).map((l) => ({ ...l }));
      },
      async count({ where }: { where?: Record<string, unknown> } = {}) {
        return licenses.filter((l) => matchesWhere(l, where)).length;
      },
      async create({ data }: { data: Record<string, unknown> }) {
        if (licenses.some((l) => l.onChainLicenseId === data.onChainLicenseId)) {
          throw createPrismaUniqueError(['onChainLicenseId']);
        }
        if (licenses.some((l) => l.licenseNumber === data.licenseNumber)) {
          throw createPrismaUniqueError(['licenseNumber']);
        }
        if (data.cycleId && licenses.some((l) => l.cycleId === data.cycleId)) {
          throw createPrismaUniqueError(['cycleId']);
        }
        if (licenses.some((l) => l.verificationHash === data.verificationHash)) {
          throw createPrismaUniqueError(['verificationHash']);
        }
        const row: InMemoryRow = {
          id: (data.id as string | undefined) ?? randomUUID(),
          cycleId: null,
          previousLicenseId: null,
          metadataHash: null,
          issuedByUserId: null,
          issuedAt: null,
          suspendedAt: null,
          revokedAt: null,
          createdAt: now(),
          updatedAt: now(),
          ...data,
        };
        licenses.push(row);
        return { ...row };
      },
      async update({
        where,
        data,
      }: {
        where: Record<string, unknown>;
        data: Record<string, unknown>;
      }) {
        const row = licenses.find((l) => matchesWhere(l, where));
        if (!row) throw new Error('License not found');
        applyUpdateData(row, data);
        return { ...row };
      },
      async upsert({
        where,
        update,
        create,
      }: {
        where: Record<string, unknown>;
        update: Record<string, unknown>;
        create: Record<string, unknown>;
      }) {
        const existing = licenses.find((l) => matchesWhere(l, where));
        if (existing) {
          applyUpdateData(existing, update);
          return { ...existing };
        }
        return db.license.create({ data: create });
      },
    },
    blockchainTransaction: {
      async findUnique({ where }: { where: Record<string, unknown> }) {
        return transactions.find((t) => matchesWhere(t, where)) ?? null;
      },
      async findFirst({ where }: { where: Record<string, unknown> }) {
        return transactions.find((t) => matchesWhere(t, where)) ?? null;
      },
      async findMany({ where }: { where?: Record<string, unknown> } = {}) {
        return transactions.filter((t) => matchesWhere(t, where)).map((t) => ({ ...t }));
      },
      async create({ data }: { data: Record<string, unknown> }) {
        if (transactions.some((t) => t.idempotencyKey === data.idempotencyKey)) {
          throw createPrismaUniqueError(['idempotencyKey']);
        }
        if (data.txHash && transactions.some((t) => t.txHash === data.txHash)) {
          throw createPrismaUniqueError(['txHash']);
        }
        const row: InMemoryRow = {
          id: (data.id as string | undefined) ?? randomUUID(),
          txHash: null,
          nonce: null,
          status: BlockchainTxStatus.PENDING,
          requestPayload: null,
          blockNumber: null,
          blockHash: null,
          gasUsed: null,
          confirmations: 0,
          retryCount: 0,
          lastErrorCode: null,
          lastErrorMessage: null,
          submittedByUserId: null,
          licenseId: null,
          broadcastAt: null,
          minedAt: null,
          confirmedAt: null,
          createdAt: now(),
          updatedAt: now(),
          ...data,
        };
        transactions.push(row);
        return { ...row };
      },
      async update({
        where,
        data,
      }: {
        where: Record<string, unknown>;
        data: Record<string, unknown>;
      }) {
        const row = transactions.find((t) => matchesWhere(t, where));
        if (!row) throw new Error('BlockchainTransaction not found');
        if (
          data.txHash &&
          transactions.some((t) => t.id !== row.id && t.txHash === data.txHash)
        ) {
          throw createPrismaUniqueError(['txHash']);
        }
        applyUpdateData(row, data);
        return { ...row };
      },
      async upsert({
        where,
        update,
        create,
      }: {
        where: Record<string, unknown>;
        update: Record<string, unknown>;
        create: Record<string, unknown>;
      }) {
        const existing = transactions.find((t) => matchesWhere(t, where));
        if (existing) {
          applyUpdateData(existing, update);
          return { ...existing };
        }
        return db.blockchainTransaction.create({ data: create });
      },
    },
    blockchainEvent: {
      async findMany({ where }: { where?: Record<string, unknown> } = {}) {
        return events.filter((e) => matchesWhere(e, where)).map((e) => ({ ...e }));
      },
      async findUnique({ where }: { where: Record<string, unknown> }) {
        if ('txHash_logIndex' in where) {
          const comp = where.txHash_logIndex as Record<string, unknown>;
          return events.find((e) => matchesWhere(e, comp)) ?? null;
        }
        return events.find((e) => matchesWhere(e, where)) ?? null;
      },
      async create({ data }: { data: Record<string, unknown> }) {
        if (events.some((e) => e.txHash === data.txHash && e.logIndex === data.logIndex)) {
          throw createPrismaUniqueError(['txHash', 'logIndex']);
        }
        const row: InMemoryRow = {
          id: (data.id as string | undefined) ?? randomUUID(),
          processedAt: now(),
          createdAt: now(),
          ...data,
        };
        events.push(row);
        return { ...row };
      },
      async upsert({
        where,
        update,
        create,
      }: {
        where: Record<string, unknown>;
        update: Record<string, unknown>;
        create: Record<string, unknown>;
      }) {
        const existing = await db.blockchainEvent.findUnique({ where });
        if (existing) {
          applyUpdateData(existing, update);
          return { ...existing };
        }
        return db.blockchainEvent.create({ data: create });
      },
    },
    blockchainSyncState: {
      async findUnique({ where }: { where: Record<string, unknown> }) {
        if ('chainId_contractAddress' in where) {
          const comp = where.chainId_contractAddress as Record<string, unknown>;
          return syncStates.find((s) => matchesWhere(s, comp)) ?? null;
        }
        return syncStates.find((s) => matchesWhere(s, where)) ?? null;
      },
      async upsert({
        where,
        update,
        create,
      }: {
        where: Record<string, unknown>;
        update: Record<string, unknown>;
        create: Record<string, unknown>;
      }) {
        const existing = await db.blockchainSyncState.findUnique({ where });
        if (existing) {
          applyUpdateData(existing, update);
          return { ...existing };
        }
        const row: InMemoryRow = {
          id: randomUUID(),
          lastProcessedBlockHash: null,
          lastSyncedAt: now(),
          createdAt: now(),
          updatedAt: now(),
          ...create,
        };
        syncStates.push(row);
        return { ...row };
      },
    },
    verificationRecord: {
      async findUnique({ where }: { where: Record<string, unknown> }) {
        return verifications.find((v) => matchesWhere(v, where)) ?? null;
      },
      async create({ data }: { data: Record<string, unknown> }) {
        const row: InMemoryRow = {
          id: (data.id as string | undefined) ?? randomUUID(),
          licenseId: null,
          verifiedByUserId: null,
          verifierAddress: null,
          txHash: null,
          verifiedAt: now(),
          ...data,
        };
        verifications.push(row);
        return { ...row };
      },
      async upsert({
        where,
        update,
        create,
      }: {
        where: Record<string, unknown>;
        update: Record<string, unknown>;
        create: Record<string, unknown>;
      }) {
        const existing = verifications.find((v) => matchesWhere(v, where));
        if (existing) {
          applyUpdateData(existing, update);
          return { ...existing };
        }
        return db.verificationRecord.create({ data: create });
      },
    },
    auditLog: {
      async findUnique({ where }: { where: Record<string, unknown> }) {
        return auditLogs.find((a) => matchesWhere(a, where)) ?? null;
      },
      async create({ data }: { data: Record<string, unknown> }) {
        const row: InMemoryRow = {
          id: (data.id as string | undefined) ?? randomUUID(),
          actorUserId: null,
          actorRole: null,
          metadata: null,
          createdAt: now(),
          ...data,
        };
        auditLogs.push(row);
        return { ...row };
      },
      async upsert({
        where,
        update,
        create,
      }: {
        where: Record<string, unknown>;
        update: Record<string, unknown>;
        create: Record<string, unknown>;
      }) {
        const existing = auditLogs.find((a) => matchesWhere(a, where));
        if (existing) {
          applyUpdateData(existing, update);
          return { ...existing };
        }
        return db.auditLog.create({ data: create });
      },
    },
    async $transaction<T>(fn: (tx: typeof db) => Promise<T>): Promise<T> {
      return fn(db);
    },
  };

  return db;
}

export {
  BlockchainTxStatus,
  ExamResult,
  LicenseStatus,
  OperationalRole,
  QualificationCycleStatus,
  QualificationCycleType,
};
