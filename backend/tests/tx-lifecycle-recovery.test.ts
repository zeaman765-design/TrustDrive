import { JsonRpcProvider, getAddress } from 'ethers';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  BlockchainConfigError,
  BlockchainConnectionError,
} from '../src/blockchain/index.js';
import {
  TERMINAL_TX_STATUSES,
  VALID_TX_STATUS_TRANSITIONS,
  assertValidTxTransition,
  canTransitionTxStatus,
  syncTransactionReceipt,
  trackTransactionConfirmation,
  transitionTransactionStatus,
} from '../src/transactions/lifecycle.js';
import { recoverStaleTransactions } from '../src/transactions/recovery.js';
import {
  BlockchainTxStatus,
  InvalidTxTransitionError,
  OperationalRole,
  TransactionNotFoundError,
  TransactionValidationError,
  type BlockchainTransactionRecord,
  type LifecycleDbClient,
  type LifecycleProviderLike,
  type RecoveryDbClient,
  type RecoveryProviderLike,
  type TransactionReceiptLike,
} from '../src/transactions/types.js';

const SIGNER_ADDR = getAddress('0x5aaeb6053f3e94c9b9a09f33669435e7ef1beaed');
const CONTRACT_ADDR = getAddress('0xfb6916095ca1df60bb79ce92ce3ea74c37c5d359');

function makeTxHash(n: number): string {
  return `0x${n.toString(16).padStart(64, 'c')}`;
}

function makeBlockHash(n: number): string {
  return `0x${n.toString(16).padStart(64, 'd')}`;
}

function makeTxRecord(
  overrides: Partial<BlockchainTransactionRecord> = {}
): BlockchainTransactionRecord {
  const now = new Date('2026-12-26T08:00:00.000Z');
  return {
    id: 'tx-1',
    idempotencyKey: 'idem-1',
    signerRole: OperationalRole.LICENSING_AUTHORITY,
    signerAddress: SIGNER_ADDR,
    contractAddress: CONTRACT_ADDR,
    chainId: 31337,
    action: 'startInitialCycle',
    txHash: makeTxHash(1),
    nonce: 0,
    status: BlockchainTxStatus.BROADCAST,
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
    broadcastAt: now,
    minedAt: null,
    confirmedAt: null,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function createInMemoryRecoveryDb(initial: BlockchainTransactionRecord[] = []) {
  const store = new Map<string, BlockchainTransactionRecord>();
  for (const rec of initial) {
    store.set(rec.id, rec);
  }

  const findUnique = vi.fn(async (args: { where: { id?: string } }) =>
    args.where.id ? (store.get(args.where.id) ?? null) : null
  );

  const findMany = vi.fn(async () => Array.from(store.values()));

  const update = vi.fn(
    async (args: { where: { id?: string }; data: Record<string, unknown> }) => {
      const existing = args.where.id ? store.get(args.where.id) : undefined;
      if (!existing) {
        throw new Error(`Missing record ${String(args.where.id)}`);
      }
      const next: BlockchainTransactionRecord = {
        ...existing,
        ...(args.data as Partial<BlockchainTransactionRecord>),
        updatedAt: new Date('2026-12-26T12:00:00.000Z'),
      };
      store.set(next.id, next);
      return next;
    }
  );

  const db: RecoveryDbClient & LifecycleDbClient = {
    blockchainTransaction: {
      findUnique,
      findMany,
      update,
    },
  };

  return { db, store, findUnique, findMany, update };
}

describe('Phase 3 M2: Transaction state machine & transitions (lifecycle.ts)', () => {
  const allStatuses = Object.values(BlockchainTxStatus);

  const expectedAllowed: Record<BlockchainTxStatus, BlockchainTxStatus[]> = {
    [BlockchainTxStatus.PENDING]: [
      BlockchainTxStatus.BROADCAST,
      BlockchainTxStatus.FAILED,
      BlockchainTxStatus.DROPPED,
    ],
    [BlockchainTxStatus.BROADCAST]: [
      BlockchainTxStatus.MINED,
      BlockchainTxStatus.CONFIRMED,
      BlockchainTxStatus.FAILED,
      BlockchainTxStatus.DROPPED,
    ],
    [BlockchainTxStatus.MINED]: [
      BlockchainTxStatus.CONFIRMED,
      BlockchainTxStatus.FAILED,
      BlockchainTxStatus.DROPPED,
    ],
    [BlockchainTxStatus.CONFIRMED]: [],
    [BlockchainTxStatus.FAILED]: [],
    [BlockchainTxStatus.DROPPED]: [],
  };

  it('defines terminal statuses and transition table accurately', () => {
    expect(Array.from(TERMINAL_TX_STATUSES).sort()).toEqual([
      BlockchainTxStatus.CONFIRMED,
      BlockchainTxStatus.DROPPED,
      BlockchainTxStatus.FAILED,
    ]);
    for (const status of allStatuses) {
      expect([...VALID_TX_STATUS_TRANSITIONS[status]]).toEqual(
        expectedAllowed[status]
      );
    }
  });

  const matrixCases: Array<[BlockchainTxStatus, BlockchainTxStatus, boolean]> =
    allStatuses.flatMap((from) =>
      allStatuses.map(
        (to): [BlockchainTxStatus, BlockchainTxStatus, boolean] => [
          from,
          to,
          expectedAllowed[from].includes(to),
        ]
      )
    );

  it.each(matrixCases)(
    'canTransitionTxStatus(%s -> %s) === %s',
    (from, to, allowed) => {
      expect(canTransitionTxStatus(from, to)).toBe(allowed);
      if (allowed) {
        expect(() => assertValidTxTransition(from, to)).not.toThrow();
      } else {
        let caught: unknown;
        try {
          assertValidTxTransition(from, to);
        } catch (err) {
          caught = err;
        }
        expect(caught).toBeInstanceOf(InvalidTxTransitionError);
        expect((caught as InvalidTxTransitionError).fromStatus).toBe(from);
        expect((caught as InvalidTxTransitionError).toStatus).toBe(to);
      }
    }
  );

  it('transitionTransactionStatus updates valid transitions and throws on missing ID or invalid transition', async () => {
    const pending = makeTxRecord({
      id: 'tx-pending',
      status: BlockchainTxStatus.PENDING,
      txHash: null,
      nonce: null,
    });
    const { db, update } = createInMemoryRecoveryDb([pending]);

    const transitioned = await transitionTransactionStatus(
      db,
      'tx-pending',
      BlockchainTxStatus.BROADCAST,
      {
        txHash: makeTxHash(5),
        nonce: 2,
      }
    );
    expect(transitioned.status).toBe(BlockchainTxStatus.BROADCAST);
    expect(transitioned.txHash).toBe(makeTxHash(5));
    expect(transitioned.nonce).toBe(2);

    // Invalid transition BROADCAST -> PENDING
    await expect(
      transitionTransactionStatus(db, 'tx-pending', BlockchainTxStatus.PENDING)
    ).rejects.toBeInstanceOf(InvalidTxTransitionError);
    expect(update).toHaveBeenCalledTimes(1);

    await expect(
      transitionTransactionStatus(db, 'missing-id', BlockchainTxStatus.FAILED)
    ).rejects.toBeInstanceOf(TransactionNotFoundError);

    await expect(
      transitionTransactionStatus(db, '   ', BlockchainTxStatus.FAILED)
    ).rejects.toThrow(TransactionValidationError);
  });
});

describe('Phase 3 M2: syncTransactionReceipt & trackTransactionConfirmation', () => {
  it('returns early without RPC or DB calls for terminal statuses or missing txHash', async () => {
    const provider: LifecycleProviderLike = {
      getTransactionReceipt: vi.fn(),
      getBlockNumber: vi.fn(),
    };

    for (const terminal of [
      BlockchainTxStatus.CONFIRMED,
      BlockchainTxStatus.FAILED,
      BlockchainTxStatus.DROPPED,
    ]) {
      const rec = makeTxRecord({ status: terminal, confirmations: 6 });
      const { db } = createInMemoryRecoveryDb([rec]);
      const res = await syncTransactionReceipt(db, provider, rec);
      expect(res).toEqual({
        transaction: rec,
        updated: false,
        confirmations: 6,
      });
    }

    const noHash = makeTxRecord({
      status: BlockchainTxStatus.PENDING,
      txHash: null,
    });
    const { db } = createInMemoryRecoveryDb([noHash]);
    const noHashRes = await syncTransactionReceipt(db, provider, noHash);
    expect(noHashRes).toEqual({
      transaction: noHash,
      updated: false,
      confirmations: 0,
    });

    expect(provider.getTransactionReceipt).not.toHaveBeenCalled();
    expect(provider.getBlockNumber).not.toHaveBeenCalled();
  });

  it('leaves BROADCAST unchanged on null receipt and rejects receipt.status === null without DB mutation', async () => {
    const rec = makeTxRecord({ status: BlockchainTxStatus.BROADCAST });
    const { db, update } = createInMemoryRecoveryDb([rec]);

    const nullReceiptProvider: LifecycleProviderLike = {
      getTransactionReceipt: vi.fn(async () => null),
      getBlockNumber: vi.fn(async () => 100),
    };
    const nullRes = await syncTransactionReceipt(
      db,
      nullReceiptProvider,
      rec.id
    );
    expect(nullRes).toEqual({
      transaction: rec,
      updated: false,
      confirmations: 0,
    });
    expect(update).not.toHaveBeenCalled();

    const nullStatusProvider: LifecycleProviderLike = {
      getTransactionReceipt: vi.fn(async () => ({
        hash: rec.txHash!,
        blockNumber: 50,
        blockHash: makeBlockHash(50),
        status: null,
      })),
      getBlockNumber: vi.fn(async () => 55),
    };

    await expect(
      syncTransactionReceipt(db, nullStatusProvider, rec.id)
    ).rejects.toMatchObject({
      name: 'TransactionValidationError',
      code: 'INVALID_RECEIPT_STATUS',
    });
    expect(update).not.toHaveBeenCalled();
  });

  it('transitions BROADCAST -> MINED -> updates confirmations -> CONFIRMED and handles reverted status === 0', async () => {
    const rec = makeTxRecord({ status: BlockchainTxStatus.BROADCAST });
    const { db, store } = createInMemoryRecoveryDb([rec]);
    const fixedNow = new Date('2026-12-26T12:10:00.000Z');

    let head = 100; // receipt block 100 -> 1 confirmation
    const receipt: TransactionReceiptLike = {
      hash: rec.txHash!,
      blockNumber: 100,
      blockHash: makeBlockHash(100),
      status: 1,
      gasUsed: 21_500n,
    };

    const provider: LifecycleProviderLike = {
      getTransactionReceipt: vi.fn(async () => receipt),
      getBlockNumber: vi.fn(async () => head),
    };

    // 1 confirmation < 3 required -> MINED
    const res1 = await syncTransactionReceipt(db, provider, rec.id, {
      confirmations: 3,
      now: () => fixedNow,
    });
    expect(res1.updated).toBe(true);
    expect(res1.confirmations).toBe(1);
    expect(res1.transaction.status).toBe(BlockchainTxStatus.MINED);
    expect(res1.transaction.blockNumber).toBe(100n);
    expect(res1.transaction.gasUsed).toBe(21_500n);
    expect(res1.transaction.minedAt).toEqual(fixedNow);

    // Same head -> no-op
    const resSame = await syncTransactionReceipt(db, provider, rec.id, {
      confirmations: 3,
    });
    expect(resSame.updated).toBe(false);

    // head 101 -> 2 confirmations < 3 -> stays MINED with updated confirmations
    head = 101;
    const res2 = await syncTransactionReceipt(db, provider, rec.id, {
      confirmations: 3,
    });
    expect(res2.updated).toBe(true);
    expect(res2.confirmations).toBe(2);
    expect(res2.transaction.status).toBe(BlockchainTxStatus.MINED);

    // head 102 -> 3 confirmations >= 3 -> CONFIRMED
    head = 102;
    const confirmNow = new Date('2026-12-26T12:12:00.000Z');
    const res3 = await syncTransactionReceipt(db, provider, rec.id, {
      confirmations: 3,
      now: () => confirmNow,
    });
    expect(res3.updated).toBe(true);
    expect(res3.confirmations).toBe(3);
    expect(res3.transaction.status).toBe(BlockchainTxStatus.CONFIRMED);
    expect(res3.transaction.minedAt).toEqual(fixedNow);
    expect(res3.transaction.confirmedAt).toEqual(confirmNow);

    // Reverted tx (status === 0) -> FAILED with EXECUTION_REVERTED
    const revertRec = makeTxRecord({
      id: 'tx-revert',
      status: BlockchainTxStatus.BROADCAST,
      txHash: makeTxHash(99),
    });
    store.set(revertRec.id, revertRec);
    const revertProvider: LifecycleProviderLike = {
      getTransactionReceipt: vi.fn(async () => ({
        hash: revertRec.txHash!,
        blockNumber: 200,
        blockHash: makeBlockHash(200),
        status: 0,
        gasUsed: 45_000n,
      })),
      getBlockNumber: vi.fn(async () => 200),
    };

    const revRes = await syncTransactionReceipt(
      db,
      revertProvider,
      'tx-revert',
      { now: () => fixedNow }
    );
    expect(revRes.updated).toBe(true);
    expect(revRes.transaction.status).toBe(BlockchainTxStatus.FAILED);
    expect(revRes.transaction.lastErrorCode).toBe('EXECUTION_REVERTED');
  });

  it('sanitizes RPC errors in syncTransactionReceipt', async () => {
    const rec = makeTxRecord({ status: BlockchainTxStatus.BROADCAST });
    const { db } = createInMemoryRecoveryDb([rec]);
    const secretRpcUrl =
      'https://u:SECRET_PASS@rpc.example.com/v2/SECRET_KEY?auth=SECRET_Q';

    const provider: LifecycleProviderLike = {
      getTransactionReceipt: vi.fn(async () => {
        throw Object.assign(new Error(`timeout contacting ${secretRpcUrl}`), {
          code: 'SERVER_ERROR',
          fetchRequest: { url: secretRpcUrl },
        });
      }),
      getBlockNumber: vi.fn(),
    };

    let caught: unknown;
    try {
      await syncTransactionReceipt(db, provider, rec.id, {
        rpcUrl: secretRpcUrl,
      });
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(BlockchainConnectionError);
    expect((caught as BlockchainConnectionError).code).toBe('SERVER_ERROR');
    expect((caught as Error).message).not.toContain('SECRET_PASS');
    expect((caught as Error).message).not.toContain('SECRET_KEY');
    expect((caught as Error).message).not.toContain('SECRET_Q');
  });

  it('trackTransactionConfirmation polls via injectable now/sleep until CONFIRMED and rejects with TIMEOUT on deadline', async () => {
    const rec = makeTxRecord({ status: BlockchainTxStatus.BROADCAST });
    const { db } = createInMemoryRecoveryDb([rec]);

    let currentTimeMs = 1_000_000;
    let pollCount = 0;

    const provider: LifecycleProviderLike = {
      getTransactionReceipt: vi.fn(async () => {
        pollCount += 1;
        if (pollCount === 1) {
          return null;
        }
        return {
          hash: rec.txHash!,
          blockNumber: 10,
          blockHash: makeBlockHash(10),
          status: 1,
        };
      }),
      getBlockNumber: vi.fn(async () => (pollCount === 2 ? 10 : 11)),
    };

    const sleepCalls: number[] = [];
    const confirmed = await trackTransactionConfirmation(db, provider, rec.id, {
      confirmations: 2,
      pollIntervalMs: 500,
      timeoutMs: 2_000,
      now: () => new Date(currentTimeMs),
      sleep: async (ms) => {
        sleepCalls.push(ms);
        currentTimeMs += ms;
      },
    });

    expect(confirmed.status).toBe(BlockchainTxStatus.CONFIRMED);
    expect(pollCount).toBe(3);
    expect(sleepCalls).toEqual([500, 500]);

    // Timeout case
    const hangingRec = makeTxRecord({
      id: 'tx-hang',
      status: BlockchainTxStatus.BROADCAST,
    });
    const { db: hangDb } = createInMemoryRecoveryDb([hangingRec]);
    let hangTime = 2_000_000;

    const hangProvider: LifecycleProviderLike = {
      getTransactionReceipt: vi.fn(async () => null),
      getBlockNumber: vi.fn(async () => 10),
    };

    await expect(
      trackTransactionConfirmation(hangDb, hangProvider, 'tx-hang', {
        pollIntervalMs: 300,
        timeoutMs: 500,
        now: () => new Date(hangTime),
        sleep: async (ms) => {
          hangTime += ms;
        },
      })
    ).rejects.toMatchObject({
      name: 'BlockchainConnectionError',
      code: 'TIMEOUT',
    });

    // Validation of pollIntervalMs & timeoutMs
    await expect(
      trackTransactionConfirmation(hangDb, hangProvider, 'tx-hang', {
        pollIntervalMs: 0,
      })
    ).rejects.toThrow(TransactionValidationError);
    await expect(
      trackTransactionConfirmation(hangDb, hangProvider, 'tx-hang', {
        timeoutMs: -1,
      })
    ).rejects.toThrow(TransactionValidationError);
  });
});

describe('Phase 3 M2: recoverStaleTransactions reconciliation & error isolation', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('reconciles stale PENDING & BROADCAST rows across all recovery outcomes without re-broadcasting', async () => {
    const staleAt = new Date('2026-12-26T08:00:00.000Z');
    const nowAt = new Date('2026-12-26T08:05:00.000Z');

    const rows: BlockchainTransactionRecord[] = [
      // 1. Stale PENDING without txHash -> DROPPED (STALE_PENDING_TIMEOUT)
      makeTxRecord({
        id: 'pending-no-hash',
        status: BlockchainTxStatus.PENDING,
        txHash: null,
        nonce: null,
        createdAt: staleAt,
      }),
      // 2. Stale PENDING with txHash, in mempool -> PENDING -> BROADCAST (stillPending)
      makeTxRecord({
        id: 'pending-in-mempool',
        status: BlockchainTxStatus.PENDING,
        txHash: makeTxHash(2),
        nonce: 2,
        broadcastAt: null,
        createdAt: staleAt,
      }),
      // 3. Stale PENDING with txHash, already mined/confirmed -> BROADCAST -> CONFIRMED
      makeTxRecord({
        id: 'pending-mined-onchain',
        status: BlockchainTxStatus.PENDING,
        txHash: makeTxHash(3),
        nonce: 3,
        broadcastAt: null,
        createdAt: staleAt,
      }),
      // 4. Stale BROADCAST, mined with < required confirmations -> MINED
      makeTxRecord({
        id: 'broadcast-mined',
        status: BlockchainTxStatus.BROADCAST,
        txHash: makeTxHash(4),
        nonce: 4,
        broadcastAt: staleAt,
      }),
      // 5. Stale BROADCAST, reverted receipt status 0 -> FAILED
      makeTxRecord({
        id: 'broadcast-reverted',
        status: BlockchainTxStatus.BROADCAST,
        txHash: makeTxHash(5),
        nonce: 5,
        broadcastAt: staleAt,
      }),
      // 6. Stale BROADCAST, still in mempool -> stays BROADCAST (stillPending)
      makeTxRecord({
        id: 'broadcast-mempool',
        status: BlockchainTxStatus.BROADCAST,
        txHash: makeTxHash(6),
        nonce: 6,
        broadcastAt: staleAt,
      }),
      // 7. Stale BROADCAST, missing on-chain & latestNonce > nonce -> DROPPED (NONCE_EXPIRED)
      makeTxRecord({
        id: 'broadcast-nonce-expired',
        status: BlockchainTxStatus.BROADCAST,
        txHash: makeTxHash(7),
        nonce: 7,
        broadcastAt: staleAt,
      }),
      // 8. Stale BROADCAST, missing on-chain & latestNonce <= nonce -> DROPPED (TX_DROPPED)
      makeTxRecord({
        id: 'broadcast-tx-dropped',
        status: BlockchainTxStatus.BROADCAST,
        txHash: makeTxHash(8),
        nonce: 20,
        broadcastAt: staleAt,
      }),
    ];

    const { db, store } = createInMemoryRecoveryDb(rows);

    const provider: RecoveryProviderLike = {
      getBlockNumber: vi.fn(async () => 100),
      getTransactionCount: vi.fn(async () => 10),
      getTransactionReceipt: vi.fn(async (hash) => {
        if (hash === makeTxHash(3)) {
          return {
            hash,
            blockNumber: 90, // 11 confirmations >= 2
            blockHash: makeBlockHash(90),
            status: 1,
          };
        }
        if (hash === makeTxHash(4)) {
          return {
            hash,
            blockNumber: 100, // 1 confirmation < 2
            blockHash: makeBlockHash(100),
            status: 1,
          };
        }
        if (hash === makeTxHash(5)) {
          return {
            hash,
            blockNumber: 95,
            blockHash: makeBlockHash(95),
            status: 0,
          };
        }
        return null;
      }),
      getTransaction: vi.fn(async (hash) => {
        if (hash === makeTxHash(2)) {
          return { hash, nonce: 2 };
        }
        if (hash === makeTxHash(6)) {
          return { hash, nonce: 6 };
        }
        return null;
      }),
    };

    const report = await recoverStaleTransactions({
      db,
      provider,
      staleAfterMs: 30_000,
      confirmations: 2,
      now: () => nowAt,
    });

    expect(report).toEqual({
      scanned: 8,
      mined: 1,
      confirmed: 1,
      failed: 1,
      dropped: 3,
      stillPending: 2,
      errors: [],
    });

    expect(store.get('pending-no-hash')).toMatchObject({
      status: BlockchainTxStatus.DROPPED,
      lastErrorCode: 'STALE_PENDING_TIMEOUT',
    });
    expect(store.get('pending-in-mempool')).toMatchObject({
      status: BlockchainTxStatus.BROADCAST,
      nonce: 2,
      broadcastAt: nowAt,
    });
    expect(store.get('pending-mined-onchain')).toMatchObject({
      status: BlockchainTxStatus.CONFIRMED,
    });
    expect(store.get('broadcast-mined')).toMatchObject({
      status: BlockchainTxStatus.MINED,
    });
    expect(store.get('broadcast-reverted')).toMatchObject({
      status: BlockchainTxStatus.FAILED,
      lastErrorCode: 'EXECUTION_REVERTED',
    });
    expect(store.get('broadcast-mempool')?.status).toBe(
      BlockchainTxStatus.BROADCAST
    );
    expect(store.get('broadcast-nonce-expired')).toMatchObject({
      status: BlockchainTxStatus.DROPPED,
      lastErrorCode: 'NONCE_EXPIRED',
    });
    expect(store.get('broadcast-tx-dropped')).toMatchObject({
      status: BlockchainTxStatus.DROPPED,
      lastErrorCode: 'TX_DROPPED',
    });
  });

  it('isolates per-record RPC errors with secret sanitization without aborting remaining rows', async () => {
    const staleAt = new Date('2026-12-26T08:00:00.000Z');
    const secretRpcUrl =
      'https://u:REC_PASS@rpc.example.com/v2/REC_KEY?token=REC_QUERY';

    const r1 = makeTxRecord({
      id: 'tx-rpc-err',
      status: BlockchainTxStatus.BROADCAST,
      txHash: makeTxHash(10),
      createdAt: staleAt,
    });
    const r2 = makeTxRecord({
      id: 'tx-ok-after-err',
      status: BlockchainTxStatus.PENDING,
      txHash: null,
      createdAt: staleAt,
    });

    const { db, store } = createInMemoryRecoveryDb([r1, r2]);
    const provider: RecoveryProviderLike = {
      getBlockNumber: vi.fn(async () => 100),
      getTransactionCount: vi.fn(async () => 0),
      getTransaction: vi.fn(async () => null),
      getTransactionReceipt: vi.fn(async () => {
        throw new Error(`RPC error against ${secretRpcUrl}`);
      }),
    };

    const report = await recoverStaleTransactions({
      db,
      provider,
      rpcUrl: secretRpcUrl,
      staleAfterMs: 1_000,
    });

    expect(report.scanned).toBe(2);
    expect(report.dropped).toBe(1);
    expect(report.errors).toHaveLength(1);
    expect(report.errors[0]?.transactionId).toBe('tx-rpc-err');
    expect(report.errors[0]?.error).not.toContain('REC_PASS');
    expect(report.errors[0]?.error).not.toContain('REC_KEY');
    expect(report.errors[0]?.error).not.toContain('REC_QUERY');
    expect(store.get('tx-ok-after-err')?.status).toBe(
      BlockchainTxStatus.DROPPED
    );
  });

  it('validates config options, enforces options.env isolation, and destroys internally-created providers', async () => {
    const { db } = createInMemoryRecoveryDb([]);

    await expect(
      recoverStaleTransactions({ db, env: {} })
    ).rejects.toThrow(BlockchainConfigError);

    for (const bad of [0, -1, 1.5]) {
      await expect(
        recoverStaleTransactions({
          db,
          provider: {
            getTransactionReceipt: vi.fn(),
            getBlockNumber: vi.fn(),
            getTransactionCount: vi.fn(),
            getTransaction: vi.fn(),
          },
          staleAfterMs: bad,
        })
      ).rejects.toThrow(TransactionValidationError);
    }

    await expect(
      recoverStaleTransactions({
        db,
        provider: {} as RecoveryProviderLike,
      })
    ).rejects.toThrow(BlockchainConfigError);

    const destroySpy = vi.spyOn(JsonRpcProvider.prototype, 'destroy');
    const report = await recoverStaleTransactions({
      db,
      env: {
        blockchainRpcUrl: 'http://127.0.0.1:8545',
        blockchainTxTimeoutMs: 5_000,
        blockchainTxConfirmations: 1,
      },
    });
    expect(report.scanned).toBe(0);
    expect(destroySpy).toHaveBeenCalledTimes(1);
  });
});
