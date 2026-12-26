import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { getAddress } from 'ethers';
import { describe, expect, expectTypeOf, it, vi } from 'vitest';
import { PrismaClient } from '../generated/prisma/client.js';
import { BlockchainConfigError } from '../src/blockchain/index.js';
import {
  MAX_IDEMPOTENCY_KEY_LENGTH,
  MIN_IDEMPOTENCY_KEY_LENGTH,
  acquireIdempotentTransaction,
  validateIdempotencyKey,
} from '../src/transactions/idempotency.js';
import {
  BlockchainTxStatus,
  IdempotencyConflictError,
  OperationalRole,
  TransactionValidationError,
  isPrismaUniqueConstraintError,
  toJsonValue,
  type BlockchainTransactionRecord,
  type EventProcessorDbClient,
  type IdempotencyDbClient,
  type LifecycleDbClient,
  type NonceDbClient,
  type OperationalBlockchainRole,
  type RecoveryDbClient,
  type TransactionsDbClient,
} from '../src/transactions/types.js';

const RAW_SIGNER = '0x5aaeb6053f3e94c9b9a09f33669435e7ef1beaed';
const CHECKSUM_SIGNER = getAddress(RAW_SIGNER);
const RAW_CONTRACT = '0xfb6916095ca1df60bb79ce92ce3ea74c37c5d359';
const CHECKSUM_CONTRACT = getAddress(RAW_CONTRACT);
const OTHER_CONTRACT = '0x1111111111111111111111111111111111111111';

function listTsFilesRecursive(dir: string): string[] {
  const entries = readdirSync(dir, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...listTsFilesRecursive(fullPath));
    } else if (entry.isFile() && entry.name.endsWith('.ts')) {
      files.push(fullPath);
    }
  }
  return files;
}

function makeTxRecord(
  overrides: Partial<BlockchainTransactionRecord> = {}
): BlockchainTransactionRecord {
  const now = new Date('2026-12-26T08:00:00.000Z');
  return {
    id: 'tx-row-1',
    idempotencyKey: 'idem-key-1',
    signerRole: OperationalRole.LICENSING_AUTHORITY,
    signerAddress: CHECKSUM_SIGNER,
    contractAddress: CHECKSUM_CONTRACT,
    chainId: 31337,
    action: 'startInitialCycle',
    txHash: null,
    nonce: null,
    status: BlockchainTxStatus.PENDING,
    requestPayload: {},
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
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function createMockIdempotencyDb(
  initialRecords: BlockchainTransactionRecord[] = []
) {
  const store = new Map<string, BlockchainTransactionRecord>();
  for (const rec of initialRecords) {
    store.set(rec.idempotencyKey, rec);
  }

  let seq = initialRecords.length;

  const findUnique = vi.fn(
    async (args: { where: { idempotencyKey?: string } }) => {
      const key = args.where.idempotencyKey;
      if (key === undefined) {
        return null;
      }
      return store.get(key) ?? null;
    }
  );

  const create = vi.fn(
    async (args: {
      data: {
        idempotencyKey: string;
        signerRole: OperationalRole;
        signerAddress: string;
        contractAddress: string;
        chainId: number;
        action: string;
        status?: BlockchainTxStatus;
        requestPayload: BlockchainTransactionRecord['requestPayload'];
        submittedByUserId?: string | null;
        licenseId?: string | null;
      };
    }) => {
      if (store.has(args.data.idempotencyKey)) {
        throw Object.assign(new Error('Unique constraint failed'), {
          code: 'P2002',
        });
      }
      seq += 1;
      const record = makeTxRecord({
        id: `tx-row-${seq}`,
        idempotencyKey: args.data.idempotencyKey,
        signerRole: args.data.signerRole,
        signerAddress: args.data.signerAddress,
        contractAddress: args.data.contractAddress,
        chainId: args.data.chainId,
        action: args.data.action,
        status: args.data.status ?? BlockchainTxStatus.PENDING,
        requestPayload: args.data.requestPayload,
        submittedByUserId: args.data.submittedByUserId ?? null,
        licenseId: args.data.licenseId ?? null,
      });
      store.set(record.idempotencyKey, record);
      return record;
    }
  );

  const db: IdempotencyDbClient = {
    blockchainTransaction: {
      findUnique,
      create,
    },
  };

  return { db, store, findUnique, create };
}

describe('Phase 3 M1: Architecture & Prisma compatibility invariants', () => {
  it('never imports express, dotenv, or dotenv/config in any src/transactions/** module', () => {
    const txDir = path.resolve(process.cwd(), 'src', 'transactions');
    const tsFiles = listTsFilesRecursive(txDir);
    expect(tsFiles.length).toBeGreaterThan(0);

    for (const filePath of tsFiles) {
      const source = readFileSync(filePath, 'utf8');
      expect(source, `${filePath} must not import dotenv`).not.toMatch(
        /['"]dotenv(?:\/config)?['"]/
      );
      expect(source, `${filePath} must not import express`).not.toMatch(
        /['"]express['"]/
      );
    }
  });

  it('verifies PrismaClient satisfies TransactionsDbClient and all module DB slices', () => {
    expectTypeOf<PrismaClient>().toExtend<TransactionsDbClient>();
    expectTypeOf<PrismaClient>().toExtend<IdempotencyDbClient>();
    expectTypeOf<PrismaClient>().toExtend<NonceDbClient>();
    expectTypeOf<PrismaClient>().toExtend<LifecycleDbClient>();
    expectTypeOf<PrismaClient>().toExtend<RecoveryDbClient>();
    expectTypeOf<PrismaClient>().toExtend<EventProcessorDbClient>();

    const acceptTransactionsDb = (client: PrismaClient): TransactionsDbClient =>
      client;
    const { db } = createMockIdempotencyDb();

    expect(typeof PrismaClient).toBe('function');
    expect(acceptTransactionsDb(db as unknown as PrismaClient)).toBe(db);
  });
});

describe('Phase 3 M1: validateIdempotencyKey', () => {
  it('exposes expected length constants and trims valid keys', () => {
    expect(MIN_IDEMPOTENCY_KEY_LENGTH).toBe(1);
    expect(MAX_IDEMPOTENCY_KEY_LENGTH).toBe(128);

    expect(validateIdempotencyKey('  tx-cycle-001  ')).toBe('tx-cycle-001');
    expect(validateIdempotencyKey('x')).toBe('x');

    const maxKey = 'k'.repeat(128);
    expect(validateIdempotencyKey(maxKey)).toBe(maxKey);
    expect(validateIdempotencyKey('abcd', 4)).toBe('abcd');
  });

  it.each([
    ['null', null],
    ['undefined', undefined],
    ['number', 42],
    ['object', { key: 'abc' }],
    ['empty string', ''],
    ['whitespace only', '   \t\n  '],
    ['exceeds 128 chars', 'a'.repeat(129)],
    ['internal space', 'key with space'],
    ['internal tab', 'key\twith\ttab'],
    ['internal newline', 'key\nwith\nnewline'],
    ['NUL control char', 'key\u0000value'],
    ['US control char', 'key\u001fvalue'],
    ['DEL control char', 'key\u007fvalue'],
  ])('rejects invalid key (%s)', (_label, badKey) => {
    expect(() => validateIdempotencyKey(badKey)).toThrow(
      TransactionValidationError
    );
  });

  it('respects custom maxLength and rejects invalid maxLength config', () => {
    expect(() => validateIdempotencyKey('abcde', 4)).toThrow(
      TransactionValidationError
    );
    for (const badMax of [0, -1, 1.5, Number.NaN]) {
      expect(() => validateIdempotencyKey('abc', badMax)).toThrow(
        TransactionValidationError
      );
    }
  });
});

describe('Phase 3 M1: acquireIdempotentTransaction', () => {
  it('creates a PENDING transaction with checksummed addresses and normalized JSON payload', async () => {
    const { db, create } = createMockIdempotencyDb();

    const result = await acquireIdempotentTransaction(db, {
      idempotencyKey: '  issue-license-001  ',
      signerRole: 'LICENSING_AUTHORITY',
      signerAddress: RAW_SIGNER,
      contractAddress: RAW_CONTRACT,
      chainId: 31337,
      action: '  issueLicense  ',
      requestPayload: {
        applicantId: 123n,
        issuedAt: new Date('2026-12-26T00:00:00.000Z'),
        optionalField: undefined,
      },
      submittedByUserId: 'user-1',
      licenseId: 'lic-1',
    });

    expect(result.status).toBe('created');
    expect(result.record.idempotencyKey).toBe('issue-license-001');
    expect(result.record.signerAddress).toBe(CHECKSUM_SIGNER);
    expect(result.record.contractAddress).toBe(CHECKSUM_CONTRACT);
    expect(result.record.action).toBe('issueLicense');
    expect(result.record.status).toBe(BlockchainTxStatus.PENDING);
    expect(result.record.requestPayload).toEqual({
      applicantId: '123',
      issuedAt: '2026-12-26T00:00:00.000Z',
    });
    expect(result.record.submittedByUserId).toBe('user-1');
    expect(result.record.licenseId).toBe('lic-1');
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('returns existing record without calling create on duplicate key (even with different contract casing)', async () => {
    const existing = makeTxRecord({
      idempotencyKey: 'dup-key-1',
      status: BlockchainTxStatus.BROADCAST,
      txHash: `0x${'a'.repeat(64)}`,
      nonce: 7,
      contractAddress: CHECKSUM_CONTRACT.toLowerCase(),
    });
    const { db, create } = createMockIdempotencyDb([existing]);

    const result = await acquireIdempotentTransaction(db, {
      idempotencyKey: '  dup-key-1  ',
      signerRole: 'LICENSING_AUTHORITY',
      signerAddress: RAW_SIGNER,
      contractAddress: CHECKSUM_CONTRACT,
      chainId: 31337,
      action: 'startInitialCycle',
    });

    expect(result.status).toBe('existing');
    expect(result.record).toBe(existing);
    expect(create).not.toHaveBeenCalled();
  });

  it('handles concurrent P2002 unique constraint race by re-fetching and returning existing record', async () => {
    const racedRecord = makeTxRecord({
      idempotencyKey: 'race-key-1',
      action: 'recordExamResult',
      signerRole: OperationalRole.EXAMINER,
    });

    let findCount = 0;
    const db: IdempotencyDbClient = {
      blockchainTransaction: {
        findUnique: vi.fn(async () => {
          findCount += 1;
          return findCount === 1 ? null : racedRecord;
        }),
        create: vi.fn(async () => {
          throw Object.assign(new Error('Unique constraint failed on idempotencyKey'), {
            code: 'P2002',
          });
        }),
      },
    };

    const result = await acquireIdempotentTransaction(db, {
      idempotencyKey: 'race-key-1',
      signerRole: 'EXAMINER',
      signerAddress: RAW_SIGNER,
      contractAddress: RAW_CONTRACT,
      chainId: 31337,
      action: 'recordExamResult',
    });

    expect(result.status).toBe('existing');
    expect(result.record).toBe(racedRecord);
    expect(db.blockchainTransaction.findUnique).toHaveBeenCalledTimes(2);
    expect(db.blockchainTransaction.create).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['action mismatch', { action: 'otherAction' }],
    ['signerRole mismatch', { signerRole: OperationalRole.DRIVING_SCHOOL }],
    ['chainId mismatch', { chainId: 11155111 }],
    ['contractAddress mismatch', { contractAddress: OTHER_CONTRACT }],
  ])(
    'throws IdempotencyConflictError on existing record %s (both pre-check and P2002 race)',
    async (_label, mismatchOverrides) => {
      const existing = makeTxRecord({
        idempotencyKey: 'conflict-key',
        ...mismatchOverrides,
      });

      const { db } = createMockIdempotencyDb([existing]);

      let preCheckErr: unknown;
      try {
        await acquireIdempotentTransaction(db, {
          idempotencyKey: 'conflict-key',
          signerRole: 'LICENSING_AUTHORITY',
          signerAddress: RAW_SIGNER,
          contractAddress: CHECKSUM_CONTRACT,
          chainId: 31337,
          action: 'startInitialCycle',
        });
      } catch (err) {
        preCheckErr = err;
      }

      expect(preCheckErr).toBeInstanceOf(IdempotencyConflictError);
      expect((preCheckErr as IdempotencyConflictError).idempotencyKey).toBe(
        'conflict-key'
      );

      let findCount = 0;
      const raceDb: IdempotencyDbClient = {
        blockchainTransaction: {
          findUnique: vi.fn(async () => {
            findCount += 1;
            return findCount === 1 ? null : existing;
          }),
          create: vi.fn(async () => {
            throw { code: 'P2002' };
          }),
        },
      };

      await expect(
        acquireIdempotentTransaction(raceDb, {
          idempotencyKey: 'conflict-key',
          signerRole: 'LICENSING_AUTHORITY',
          signerAddress: RAW_SIGNER,
          contractAddress: CHECKSUM_CONTRACT,
          chainId: 31337,
          action: 'startInitialCycle',
        })
      ).rejects.toBeInstanceOf(IdempotencyConflictError);
    }
  );

  it('rethrows P2002 when re-fetch returns null (non-idempotencyKey unique violation) and rethrows non-P2002 errors', async () => {
    const p2002Other = Object.assign(new Error('Unique constraint on txHash'), {
      code: 'P2002',
    });

    const dbNullRefetch: IdempotencyDbClient = {
      blockchainTransaction: {
        findUnique: vi.fn(async () => null),
        create: vi.fn(async () => {
          throw p2002Other;
        }),
      },
    };

    await expect(
      acquireIdempotentTransaction(dbNullRefetch, {
        idempotencyKey: 'other-p2002',
        signerRole: 'LICENSING_AUTHORITY',
        signerAddress: RAW_SIGNER,
        contractAddress: CHECKSUM_CONTRACT,
        chainId: 31337,
        action: 'startInitialCycle',
      })
    ).rejects.toBe(p2002Other);

    const dbOtherErr = new Error('connection lost');
    const dbFailure: IdempotencyDbClient = {
      blockchainTransaction: {
        findUnique: vi.fn(async () => null),
        create: vi.fn(async () => {
          throw dbOtherErr;
        }),
      },
    };

    await expect(
      acquireIdempotentTransaction(dbFailure, {
        idempotencyKey: 'other-err',
        signerRole: 'LICENSING_AUTHORITY',
        signerAddress: RAW_SIGNER,
        contractAddress: CHECKSUM_CONTRACT,
        chainId: 31337,
        action: 'startInitialCycle',
      })
    ).rejects.toBe(dbOtherErr);
  });

  it('validates role, addresses, chainId, and action before touching DB', async () => {
    const { db, findUnique } = createMockIdempotencyDb();

    await expect(
      acquireIdempotentTransaction(db, {
        idempotencyKey: 'bad-role',
        signerRole: 'DEFAULT_ADMIN_ROLE' as OperationalBlockchainRole,
        signerAddress: RAW_SIGNER,
        contractAddress: CHECKSUM_CONTRACT,
        chainId: 31337,
        action: 'startInitialCycle',
      })
    ).rejects.toThrow(BlockchainConfigError);

    await expect(
      acquireIdempotentTransaction(db, {
        idempotencyKey: 'bad-signer',
        signerRole: 'LICENSING_AUTHORITY',
        signerAddress: 'not-an-address',
        contractAddress: CHECKSUM_CONTRACT,
        chainId: 31337,
        action: 'startInitialCycle',
      })
    ).rejects.toThrow(TransactionValidationError);

    await expect(
      acquireIdempotentTransaction(db, {
        idempotencyKey: 'bad-contract',
        signerRole: 'LICENSING_AUTHORITY',
        signerAddress: RAW_SIGNER,
        contractAddress: 'bad',
        chainId: 31337,
        action: 'startInitialCycle',
      })
    ).rejects.toThrow(TransactionValidationError);

    for (const badChainId of [0, -5, 1.5]) {
      await expect(
        acquireIdempotentTransaction(db, {
          idempotencyKey: 'bad-chain',
          signerRole: 'LICENSING_AUTHORITY',
          signerAddress: RAW_SIGNER,
          contractAddress: CHECKSUM_CONTRACT,
          chainId: badChainId,
          action: 'startInitialCycle',
        })
      ).rejects.toThrow(TransactionValidationError);
    }

    await expect(
      acquireIdempotentTransaction(db, {
        idempotencyKey: 'bad-action',
        signerRole: 'LICENSING_AUTHORITY',
        signerAddress: RAW_SIGNER,
        contractAddress: CHECKSUM_CONTRACT,
        chainId: 31337,
        action: '   ',
      })
    ).rejects.toThrow(TransactionValidationError);

    expect(findUnique).not.toHaveBeenCalled();
  });
});

describe('Phase 3 M1: toJsonValue & isPrismaUniqueConstraintError', () => {
  it('normalizes bigint, Date, undefined, and null values cleanly', () => {
    expect(toJsonValue(null)).toEqual({});
    expect(toJsonValue(undefined)).toEqual({});
    expect(toJsonValue(99n)).toBe('99');
    expect(
      toJsonValue({
        id: 123456789012345678901234567890n,
        at: new Date('2026-12-26T08:30:00.000Z'),
        nullable: null,
        omitted: undefined,
        items: [1, undefined, null, 2n],
        ok: true,
      })
    ).toEqual({
      id: '123456789012345678901234567890',
      at: '2026-12-26T08:30:00.000Z',
      nullable: null,
      items: [1, null, null, '2'],
      ok: true,
    });
  });

  it('rejects non-finite numbers, invalid Dates, functions, symbols, and circular references', () => {
    for (const invalid of [
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      new Date('not-a-date'),
      () => undefined,
      Symbol('sym'),
      { nested: Number.NaN },
      [Number.POSITIVE_INFINITY],
    ]) {
      expect(() => toJsonValue(invalid)).toThrow(TransactionValidationError);
    }

    const circularObj: Record<string, unknown> = {};
    circularObj.self = circularObj;
    expect(() => toJsonValue(circularObj)).toThrow(TransactionValidationError);

    const circularArr: unknown[] = [];
    circularArr.push(circularArr);
    expect(() => toJsonValue(circularArr)).toThrow(TransactionValidationError);
  });

  it('detects P2002 unique constraint errors across Error subclasses and mock objects', () => {
    class MockPrismaKnownError extends Error {
      code: string;
      constructor(code: string) {
        super(`Prisma error ${code}`);
        this.code = code;
      }
    }

    expect(isPrismaUniqueConstraintError({ code: 'P2002' })).toBe(true);
    expect(isPrismaUniqueConstraintError(new MockPrismaKnownError('P2002'))).toBe(
      true
    );

    expect(isPrismaUniqueConstraintError(new MockPrismaKnownError('P2003'))).toBe(
      false
    );
    expect(isPrismaUniqueConstraintError({ code: 'P2025' })).toBe(false);
    expect(isPrismaUniqueConstraintError(new Error('P2002'))).toBe(false);
    expect(isPrismaUniqueConstraintError(null)).toBe(false);
    expect(isPrismaUniqueConstraintError(undefined)).toBe(false);
    expect(isPrismaUniqueConstraintError('P2002')).toBe(false);
  });
});
