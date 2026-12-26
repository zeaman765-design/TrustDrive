import { JsonRpcProvider, Wallet, getAddress, id } from 'ethers';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  BlockchainConfigError,
  type OperationalBlockchainRole,
} from '../src/blockchain/index.js';
import { createNonceManager } from '../src/transactions/nonceManager.js';
import { sendRoleTransaction } from '../src/transactions/sender.js';
import {
  BlockchainTxStatus,
  NonceSyncError,
  OperationalRole,
  TransactionBroadcastError,
  TransactionValidationError,
  type BlockchainTransactionRecord,
  type RoleContractLike,
  type SenderProviderLike,
  type TransactionResponseLike,
  type TransactionsDbClient,
} from '../src/transactions/types.js';

const SYNTHETIC_KEY = `0x${'1'.repeat(64)}`;
const SIGNER_ADDR = new Wallet(SYNTHETIC_KEY).address;
const OTHER_SIGNER_ADDR = new Wallet(`0x${'2'.repeat(64)}`).address;
const RAW_CONTRACT = '0x5aaeb6053f3e94c9b9a09f33669435e7ef1beaed';
const CHECKSUM_CONTRACT = getAddress(RAW_CONTRACT);

function makeTxHash(n: number): string {
  return `0x${n.toString(16).padStart(64, 'a')}`;
}

function makeTxRecord(
  overrides: Partial<BlockchainTransactionRecord> = {}
): BlockchainTransactionRecord {
  const now = new Date('2026-12-26T10:00:00.000Z');
  return {
    id: 'tx-row-1',
    idempotencyKey: 'idem-1',
    signerRole: OperationalRole.LICENSING_AUTHORITY,
    signerAddress: SIGNER_ADDR,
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

function createMockSenderDb(
  initialRecords: BlockchainTransactionRecord[] = []
) {
  const byId = new Map<string, BlockchainTransactionRecord>();
  const byKey = new Map<string, BlockchainTransactionRecord>();
  for (const r of initialRecords) {
    byId.set(r.id, r);
    byKey.set(r.idempotencyKey, r);
  }
  let seq = initialRecords.length;

  const findUnique = vi.fn(
    async (args: { where: { id?: string; idempotencyKey?: string } }) => {
      if (args.where.id !== undefined) {
        return byId.get(args.where.id) ?? null;
      }
      if (args.where.idempotencyKey !== undefined) {
        return byKey.get(args.where.idempotencyKey) ?? null;
      }
      return null;
    }
  );

  const findMany = vi.fn(async () => Array.from(byId.values()));

  const create = vi.fn(async (args: { data: Record<string, unknown> }) => {
    const key = String(args.data.idempotencyKey);
    if (byKey.has(key)) {
      throw Object.assign(new Error('Unique constraint failed'), {
        code: 'P2002',
      });
    }
    seq += 1;
    const record = makeTxRecord({
      id: `tx-row-${seq}`,
      idempotencyKey: key,
      signerRole: args.data.signerRole as OperationalRole,
      signerAddress: String(args.data.signerAddress),
      contractAddress: String(args.data.contractAddress),
      chainId: Number(args.data.chainId),
      action: String(args.data.action),
      status:
        (args.data.status as BlockchainTxStatus | undefined) ??
        BlockchainTxStatus.PENDING,
      requestPayload:
        (args.data.requestPayload as BlockchainTransactionRecord['requestPayload']) ??
        {},
      submittedByUserId:
        (args.data.submittedByUserId as string | null | undefined) ?? null,
      licenseId: (args.data.licenseId as string | null | undefined) ?? null,
    });
    byId.set(record.id, record);
    byKey.set(record.idempotencyKey, record);
    return record;
  });

  const update = vi.fn(
    async (args: { where: { id?: string }; data: Record<string, unknown> }) => {
      const existing = args.where.id ? byId.get(args.where.id) : undefined;
      if (!existing) {
        throw new Error('Record not found');
      }
      const updated: BlockchainTransactionRecord = {
        ...existing,
        ...(args.data as Partial<BlockchainTransactionRecord>),
        updatedAt: new Date('2026-12-26T10:01:00.000Z'),
      };
      byId.set(updated.id, updated);
      byKey.set(updated.idempotencyKey, updated);
      return updated;
    }
  );

  const db: TransactionsDbClient = {
    blockchainTransaction: {
      findUnique,
      findMany,
      create,
      update,
    },
    blockchainEvent: {
      findUnique: vi.fn(async () => null),
      findMany: vi.fn(async () => []),
      create: vi.fn(),
    },
    blockchainSyncState: {
      findUnique: vi.fn(async () => null),
      upsert: vi.fn(),
    },
  };

  return { db, byId, byKey, findUnique, findMany, create, update };
}

function createStubProvider(
  overrides: Partial<SenderProviderLike> = {}
): SenderProviderLike {
  return {
    getTransactionCount: vi.fn(async () => 4),
    getNetwork: vi.fn(async () => ({ chainId: 31337n })),
    destroy: vi.fn(),
    ...overrides,
  };
}

describe('Phase 3 M2: sendRoleTransaction happy path, address/chainId resolution & provider lifecycle', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('reserves PENDING, locks nonce, broadcasts mutating ABI method with { nonce }, and persists BROADCAST', async () => {
    const { db, update } = createMockSenderDb();
    const nonceManager = createNonceManager();
    const provider = createStubProvider({
      getTransactionCount: vi.fn(async () => 12),
    });
    const txHash = makeTxHash(1);
    const fixedClock = new Date('2026-12-26T11:00:00.000Z');

    const startInitialCycle = vi.fn(
      async (): Promise<TransactionResponseLike> => ({
        hash: txHash,
        nonce: 12,
      })
    );
    const contract: RoleContractLike = {
      getAddress: vi.fn(async () => CHECKSUM_CONTRACT),
      runner: {
        address: SIGNER_ADDR,
        provider,
      },
      startInitialCycle,
    };

    const applicantId = id('applicant-1');
    const result = await sendRoleTransaction(
      {
        idempotencyKey: 'start-cycle-001',
        role: 'LICENSING_AUTHORITY',
        action: 'startInitialCycle',
        args: [applicantId, 1],
        overrides: { gasLimit: 250_000n },
        requestPayload: { applicantId, category: 1 },
        submittedByUserId: 'user-1',
      },
      {
        db,
        nonceManager,
        contract,
        chainId: 31337,
        clock: () => fixedClock,
      }
    );

    expect(result.deduplicated).toBe(false);
    expect(result.txHash).toBe(txHash);
    expect(result.nonce).toBe(12);
    expect(result.transaction.status).toBe(BlockchainTxStatus.BROADCAST);
    expect(result.transaction.signerAddress).toBe(SIGNER_ADDR);
    expect(result.transaction.contractAddress).toBe(CHECKSUM_CONTRACT);
    expect(result.transaction.broadcastAt).toEqual(fixedClock);

    expect(startInitialCycle).toHaveBeenCalledWith(applicantId, 1, {
      gasLimit: 250_000n,
      nonce: 12,
    });
    expect(update).toHaveBeenCalledTimes(1);
    expect(provider.destroy).not.toHaveBeenCalled();
  });

  it('resolves signerAddress from runner (never contract.getAddress()) and chainId via provider.getNetwork()', async () => {
    const { db } = createMockSenderDb();
    const nonceManager = createNonceManager();
    const provider = createStubProvider({
      getTransactionCount: vi.fn(async () => 0),
      getNetwork: vi.fn(async () => ({ chainId: 11155111n })),
    });
    const txHash = makeTxHash(2);

    const contract: RoleContractLike = {
      // Contract address intentionally differs from runner address
      getAddress: vi.fn(async () => CHECKSUM_CONTRACT),
      runner: {
        getAddress: vi.fn(async () => OTHER_SIGNER_ADDR.toLowerCase()),
        provider,
      },
      recordTrainingCompletion: vi.fn(async () => ({
        hash: txHash,
        nonce: 0,
      })),
    };

    const result = await sendRoleTransaction(
      {
        idempotencyKey: 'train-001',
        role: 'DRIVING_SCHOOL',
        action: 'recordTrainingCompletion',
        args: [id('applicant-2'), 2],
      },
      { db, nonceManager, contract }
    );

    expect(result.transaction.signerAddress).toBe(OTHER_SIGNER_ADDR);
    expect(result.transaction.contractAddress).toBe(CHECKSUM_CONTRACT);
    expect(result.transaction.chainId).toBe(11155111);
    expect(provider.getTransactionCount).toHaveBeenCalledWith(
      OTHER_SIGNER_ADDR,
      'pending'
    );
  });

  it('destroys internally-created JsonRpcProvider in finally when contract & provider are omitted', async () => {
    const { db } = createMockSenderDb();
    const nonceManager = createNonceManager();
    const destroySpy = vi.spyOn(JsonRpcProvider.prototype, 'destroy');
    vi.spyOn(JsonRpcProvider.prototype, 'getTransactionCount').mockRejectedValue(
      new Error('offline rpc')
    );

    await expect(
      sendRoleTransaction(
        {
          idempotencyKey: 'owned-provider-cleanup',
          role: 'LICENSING_AUTHORITY',
          action: 'startInitialCycle',
          args: [id('app-1'), 1],
        },
        {
          db,
          nonceManager,
          env: {
            blockchainRpcUrl: 'http://127.0.0.1:8545',
            blockchainChainId: 31337,
            trustdriveContractAddress: CHECKSUM_CONTRACT,
            licensingAuthorityPrivateKey: SYNTHETIC_KEY,
          },
        }
      )
    ).rejects.toThrow(NonceSyncError);

    expect(destroySpy).toHaveBeenCalledTimes(1);
  });

  it('enforces strict options.env isolation without falling back to global env', async () => {
    const { db } = createMockSenderDb();
    await expect(
      sendRoleTransaction(
        {
          idempotencyKey: 'env-isolation',
          role: 'LICENSING_AUTHORITY',
          action: 'startInitialCycle',
        },
        {
          db,
          env: {},
        }
      )
    ).rejects.toThrow(BlockchainConfigError);
  });
});

describe('Phase 3 M2: Idempotency deduplication & concurrent race protection', () => {
  it.each([
    [BlockchainTxStatus.PENDING, null, null],
    [BlockchainTxStatus.BROADCAST, makeTxHash(10), 3],
    [BlockchainTxStatus.MINED, makeTxHash(11), 4],
    [BlockchainTxStatus.CONFIRMED, makeTxHash(12), 5],
  ])(
    'returns deduplicated: true for existing %s record without calling getTransactionCount or contract write',
    async (status, txHash, nonce) => {
      const existing = makeTxRecord({
        idempotencyKey: `dup-${status}`,
        status,
        txHash,
        nonce,
      });
      const { db, create, update } = createMockSenderDb([existing]);
      const provider = createStubProvider();
      const startInitialCycle = vi.fn();

      const contract: RoleContractLike = {
        getAddress: vi.fn(async () => CHECKSUM_CONTRACT),
        runner: { address: SIGNER_ADDR, provider },
        startInitialCycle,
      };

      const res = await sendRoleTransaction(
        {
          idempotencyKey: `dup-${status}`,
          role: 'LICENSING_AUTHORITY',
          action: 'startInitialCycle',
        },
        { db, contract, chainId: 31337 }
      );

      expect(res).toEqual({
        transaction: existing,
        deduplicated: true,
        txHash,
        nonce,
      });
      expect(create).not.toHaveBeenCalled();
      expect(update).not.toHaveBeenCalled();
      expect(provider.getTransactionCount).not.toHaveBeenCalled();
      expect(startInitialCycle).not.toHaveBeenCalled();
    }
  );

  it('concurrent duplicate idempotencyKey calls (P2002 race) produce at most one contract broadcast', async () => {
    const nonceManager = createNonceManager();
    const provider = createStubProvider({
      getTransactionCount: vi.fn(async () => 1),
    });

    const recordsById = new Map<string, BlockchainTransactionRecord>();
    const recordsByKey = new Map<string, BlockchainTransactionRecord>();
    let broadcastCount = 0;

    let releaseCreate!: () => void;
    const createGate = new Promise<void>((resolve) => {
      releaseCreate = resolve;
    });

    // Simulate two concurrent requests arriving before either commits create()
    let findCalls = 0;
    const db: TransactionsDbClient = {
      blockchainTransaction: {
        findUnique: vi.fn(async (args) => {
          findCalls += 1;
          if (args.where.idempotencyKey !== undefined) {
            return recordsByKey.get(args.where.idempotencyKey) ?? null;
          }
          if (args.where.id !== undefined) {
            return recordsById.get(args.where.id) ?? null;
          }
          return null;
        }),
        findMany: vi.fn(async () => Array.from(recordsById.values())),
        create: vi.fn(async (args) => {
          // Wait until both callers pass initial findUnique
          if (findCalls >= 2) {
            releaseCreate();
          } else {
            await createGate;
          }

          if (recordsByKey.has(args.data.idempotencyKey)) {
            throw Object.assign(new Error('Unique constraint failed'), {
              code: 'P2002',
            });
          }

          const rec = makeTxRecord({
            id: 'tx-race-winner',
            idempotencyKey: args.data.idempotencyKey,
            status: BlockchainTxStatus.PENDING,
          });
          recordsById.set(rec.id, rec);
          recordsByKey.set(rec.idempotencyKey, rec);
          return rec;
        }),
        update: vi.fn(async (args) => {
          const existing = recordsById.get(args.where.id!)!;
          const updated: BlockchainTransactionRecord = {
            ...existing,
            ...(args.data as Partial<BlockchainTransactionRecord>),
          };
          recordsById.set(updated.id, updated);
          recordsByKey.set(updated.idempotencyKey, updated);
          return updated;
        }),
      },
      blockchainEvent: {
        findUnique: vi.fn(async () => null),
        findMany: vi.fn(async () => []),
        create: vi.fn(),
      },
      blockchainSyncState: {
        findUnique: vi.fn(async () => null),
        upsert: vi.fn(),
      },
    };

    const contract: RoleContractLike = {
      getAddress: vi.fn(async () => CHECKSUM_CONTRACT),
      runner: { address: SIGNER_ADDR, provider },
      startInitialCycle: vi.fn(async () => {
        broadcastCount += 1;
        return { hash: makeTxHash(77), nonce: 1 };
      }),
    };

    const input = {
      idempotencyKey: 'concurrent-dup-key',
      role: 'LICENSING_AUTHORITY' as const,
      action: 'startInitialCycle',
      args: [id('app-concurrent'), 1],
    };

    const [r1, r2] = await Promise.all([
      sendRoleTransaction(input, { db, nonceManager, contract, chainId: 31337 }),
      sendRoleTransaction(input, { db, nonceManager, contract, chainId: 31337 }),
    ]);

    expect(broadcastCount).toBe(1);
    expect([r1.deduplicated, r2.deduplicated].sort()).toEqual([false, true]);
  });
});

describe('Phase 3 M2: Validation, pre-broadcast failure, secret scrubbing & post-broadcast DB errors', () => {
  it('rejects DEFAULT_ADMIN_ROLE, view/pure ABI functions, and non-ABI contract helpers', async () => {
    const { db, create } = createMockSenderDb();
    const provider = createStubProvider();
    const contract: RoleContractLike = {
      getAddress: vi.fn(async () => CHECKSUM_CONTRACT),
      runner: { address: SIGNER_ADDR, provider },
      verifyLicense: vi.fn(),
      hasRole: vi.fn(),
      getLatestLicenseId: vi.fn(),
      connect: vi.fn(),
    };

    await expect(
      sendRoleTransaction(
        {
          idempotencyKey: 'bad-role',
          role: 'DEFAULT_ADMIN_ROLE' as OperationalBlockchainRole,
          action: 'startInitialCycle',
        },
        { db, contract, chainId: 31337 }
      )
    ).rejects.toThrow(BlockchainConfigError);

    for (const invalidAction of [
      'verifyLicense',
      'hasRole',
      'getLatestLicenseId',
      'getAddress',
      'connect',
      'nonExistentMethod',
      '   ',
    ]) {
      await expect(
        sendRoleTransaction(
          {
            idempotencyKey: `bad-action-${invalidAction.trim() || 'blank'}`,
            role: 'LICENSING_AUTHORITY',
            action: invalidAction,
          },
          { db, contract, chainId: 31337 }
        )
      ).rejects.toThrow(TransactionValidationError);
    }

    expect(create).not.toHaveBeenCalled();
  });

  it('transitions PENDING -> FAILED with scrubbed error on pre-broadcast failure and releases nonce', async () => {
    const { db, byId } = createMockSenderDb();
    const nonceManager = createNonceManager();
    const secretRpcUrl =
      'https://rpcuser:SUPER_PASS@rpc.example.com/v2/API_SECRET?token=Q_SECRET';
    const provider = createStubProvider({
      getTransactionCount: vi.fn(async () => 6),
    });

    let shouldFail = true;
    const startInitialCycle = vi.fn(async () => {
      if (shouldFail) {
        throw Object.assign(
          new Error(
            `tx rejected at ${secretRpcUrl} using key ${SYNTHETIC_KEY} (${SYNTHETIC_KEY.slice(2)})`
          ),
          { code: 'CALL_EXCEPTION', fetchRequest: { url: secretRpcUrl } }
        );
      }
      return { hash: makeTxHash(99), nonce: 6 };
    });

    const contract: RoleContractLike = {
      getAddress: vi.fn(async () => CHECKSUM_CONTRACT),
      runner: {
        address: SIGNER_ADDR,
        privateKey: SYNTHETIC_KEY,
        provider,
      },
      startInitialCycle,
    };

    let caught: unknown;
    try {
      await sendRoleTransaction(
        {
          idempotencyKey: 'fail-then-retry-1',
          role: 'LICENSING_AUTHORITY',
          action: 'startInitialCycle',
          args: [id('app-fail'), 1],
        },
        { db, nonceManager, contract, chainId: 31337, rpcUrl: secretRpcUrl }
      );
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(TransactionBroadcastError);
    const broadcastErr = caught as TransactionBroadcastError;
    expect(broadcastErr.code).toBe('CALL_EXCEPTION');
    expect(broadcastErr.transactionId).toBe('tx-row-1');

    const persisted = byId.get('tx-row-1')!;
    expect(persisted.status).toBe(BlockchainTxStatus.FAILED);
    expect(persisted.retryCount).toBe(1);
    expect(persisted.lastErrorCode).toBe('CALL_EXCEPTION');

    const combinedText = `${broadcastErr.message} ${persisted.lastErrorMessage ?? ''}`;
    for (const secret of [
      'SUPER_PASS',
      'API_SECRET',
      'Q_SECRET',
      SYNTHETIC_KEY,
      SYNTHETIC_KEY.slice(2),
    ]) {
      expect(combinedText).not.toContain(secret);
    }

    // Nonce must be released so the next transaction with a new key gets nonce 6 (not 7)
    shouldFail = false;
    const retryRes = await sendRoleTransaction(
      {
        idempotencyKey: 'fail-then-retry-2',
        role: 'LICENSING_AUTHORITY',
        action: 'startInitialCycle',
        args: [id('app-fail'), 1],
      },
      { db, nonceManager, contract, chainId: 31337 }
    );
    expect(retryRes.nonce).toBe(6);
    expect(retryRes.transaction.status).toBe(BlockchainTxStatus.BROADCAST);
  });

  it('treats invalid txResponse.hash as pre-broadcast failure and marks PENDING -> FAILED', async () => {
    const { db, byId } = createMockSenderDb();
    const provider = createStubProvider({
      getTransactionCount: vi.fn(async () => 2),
    });

    const contract: RoleContractLike = {
      getAddress: vi.fn(async () => CHECKSUM_CONTRACT),
      runner: { address: SIGNER_ADDR, provider },
      startInitialCycle: vi.fn(async () => ({
        hash: '0x1234',
        nonce: 2,
      })),
    };

    await expect(
      sendRoleTransaction(
        {
          idempotencyKey: 'invalid-hash-1',
          role: 'LICENSING_AUTHORITY',
          action: 'startInitialCycle',
        },
        { db, contract, chainId: 31337 }
      )
    ).rejects.toMatchObject({
      name: 'TransactionBroadcastError',
      code: 'INVALID_TX_HASH',
    });

    expect(byId.get('tx-row-1')?.status).toBe(BlockchainTxStatus.FAILED);
  });

  it('does NOT mark live tx FAILED if post-broadcast DB update fails; throws sanitized TransactionBroadcastError with txHash/nonce context', async () => {
    const { db, byId, update } = createMockSenderDb();
    const nonceManager = createNonceManager();
    const provider = createStubProvider({
      getTransactionCount: vi.fn(async () => 15),
    });
    const txHash = makeTxHash(555);
    const secretRpcUrl = 'https://u:DB_SECRET@rpc.example.com/v2/KEY_99';

    update.mockRejectedValueOnce(
      new Error(`DB write failed near ${secretRpcUrl} and ${SYNTHETIC_KEY}`)
    );

    const contract: RoleContractLike = {
      getAddress: vi.fn(async () => CHECKSUM_CONTRACT),
      runner: {
        address: SIGNER_ADDR,
        privateKey: SYNTHETIC_KEY,
        provider,
      },
      startInitialCycle: vi.fn(async () => ({
        hash: txHash,
        nonce: 15,
      })),
    };

    let caught: unknown;
    try {
      await sendRoleTransaction(
        {
          idempotencyKey: 'post-broadcast-db-fail',
          role: 'LICENSING_AUTHORITY',
          action: 'startInitialCycle',
        },
        { db, nonceManager, contract, chainId: 31337, rpcUrl: secretRpcUrl }
      );
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(TransactionBroadcastError);
    const err = caught as TransactionBroadcastError;
    expect(err.transactionId).toBe('tx-row-1');
    expect(err.code).toBe('POST_BROADCAST_DB_ERROR');
    expect(err.message).toContain(txHash);
    expect(err.message).toContain('nonce=15');
    expect(err.message).not.toContain('DB_SECRET');
    expect(err.message).not.toContain('KEY_99');
    expect(err.message).not.toContain(SYNTHETIC_KEY);

    // Only one update attempted (the BROADCAST update that failed); never transitioned to FAILED
    expect(update).toHaveBeenCalledTimes(1);
    expect(byId.get('tx-row-1')?.status).toBe(BlockchainTxStatus.PENDING);

    // NonceManager retained nonce 16 so subsequent tx does not collide with live nonce 15
    expect(
      await nonceManager.syncNextNonce({
        signerAddress: SIGNER_ADDR,
        provider,
      })
    ).toBe(16);
  });
});
