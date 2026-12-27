import { Interface } from 'ethers';
import { describe, expect, it, vi } from 'vitest';
import { BlockchainTxStatus, LicenseStatus, OperationalRole } from '../generated/prisma/enums.js';
import { TRUSTDRIVE_LICENSING_ABI } from '../src/blockchain/index.js';
import {
  reconcilePendingLicensesFromEvents,
  runSyncCycle,
  startBlockchainSyncWorker,
  type SyncWorkerDbClient,
} from '../src/transactions/syncWorker.js';
import type {
  BlockchainEventRecord,
  BlockchainSyncStateRecord,
  BlockchainTransactionRecord,
} from '../src/transactions/types.js';
import type { LicenseProjectionRecord } from '../src/transactions/licenseEventHandler.js';

const CONTRACT_ADDR = '0x5FbDB2315678afecb367f032d93F642f64180aa3';
const ISSUER_ADDR = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
const ON_CHAIN_ID =
  '0x51c5199e60b21d0b395bc01048ba2d73993313e29df7f575aeb3db55478d1912';
const TX_HASH =
  '0xe0a97a37ccbb4ffd3fdf0ec76f6e574baa0ae30ad5392cfd77fbb8758faa2314';

const iface = new Interface(TRUSTDRIVE_LICENSING_ABI);

function createSyncHarness(options?: {
  txs?: BlockchainTransactionRecord[];
  licenses?: LicenseProjectionRecord[];
  events?: BlockchainEventRecord[];
  syncState?: BlockchainSyncStateRecord | null;
}) {
  const txs = new Map((options?.txs ?? []).map((t) => [t.id, { ...t }]));
  const licenses = new Map((options?.licenses ?? []).map((l) => [l.id, { ...l }]));
  const events: BlockchainEventRecord[] = [...(options?.events ?? [])];
  let syncState: BlockchainSyncStateRecord | null = options?.syncState ?? null;

  const db: SyncWorkerDbClient = {
    blockchainTransaction: {
      findUnique: vi.fn(async ({ where }) => txs.get(where.id ?? '') ?? null),
      findMany: vi.fn(async () =>
        Array.from(txs.values()).filter(
          (t) =>
            t.status === BlockchainTxStatus.PENDING ||
            t.status === BlockchainTxStatus.BROADCAST ||
            t.status === BlockchainTxStatus.MINED
        )
      ),
      update: vi.fn(async ({ where, data }) => {
        const cur = txs.get(where.id)!;
        const next = { ...cur, ...data, updatedAt: new Date() };
        txs.set(where.id, next);
        return next;
      }),
    },
    blockchainEvent: {
      findMany: vi.fn(
        async (args?: {
          where?: { txHash?: { in: string[] }; eventName?: { in: string[] } };
          skip?: number;
          take?: number;
        }) => {
          let filtered = [...events];
          if (args?.where?.txHash?.in) {
            const set = new Set(args.where.txHash.in);
            filtered = filtered.filter((e) => set.has(e.txHash));
          } else if (args?.where?.eventName?.in) {
            const set = new Set(args.where.eventName.in);
            filtered = filtered.filter((e) => set.has(e.eventName));
          }
          const start = args?.skip ?? 0;
          const end =
            args?.take !== undefined ? start + args.take : filtered.length;
          return filtered.slice(start, end);
        }
      ),
      create: vi.fn(async ({ data }) => {
        const rec: BlockchainEventRecord = {
          id: `evt-${events.length + 1}`,
          createdAt: new Date(),
          ...data,
        };
        events.push(rec);
        return rec;
      }),
    },
    blockchainSyncState: {
      findUnique: vi.fn(async () => syncState),
      upsert: vi.fn(async ({ create, update }) => {
        syncState = syncState
          ? { ...syncState, ...update, updatedAt: new Date() }
          : {
              id: 'sync-1',
              createdAt: new Date(),
              updatedAt: new Date(),
              ...create,
            };
        return syncState;
      }),
    },
    license: {
      findUnique: vi.fn(async ({ where }) => {
        if (where.id) return licenses.get(where.id) ?? null;
        if (where.onChainLicenseId) {
          for (const l of licenses.values()) {
            if (l.onChainLicenseId === where.onChainLicenseId) return { ...l };
          }
        }
        return null;
      }),
      findMany: vi.fn(async ({ where }) =>
        Array.from(licenses.values()).filter((l) => l.status === where.status)
      ),
      update: vi.fn(async ({ where, data }) => {
        const cur = licenses.get(where.id)!;
        const next = { ...cur, ...data };
        licenses.set(where.id, next);
        return { ...next };
      }),
    },
  };

  return { db, txs, licenses, events, getSyncState: () => syncState };
}

describe('syncWorker & recovery', () => {
  it('reconciles BROADCAST tx -> CONFIRMED and PENDING license -> ACTIVE with on-chain issuedAt', async () => {
    const staleDate = new Date(Date.now() - 120_000);
    const h = createSyncHarness({
      txs: [
        {
          id: 'tx-1',
          idempotencyKey: 'idem-1',
          signerRole: OperationalRole.LICENSING_AUTHORITY,
          signerAddress: ISSUER_ADDR,
          contractAddress: CONTRACT_ADDR,
          chainId: 31337,
          action: 'issueLicense',
          txHash: TX_HASH,
          nonce: 1,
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
          licenseId: 'lic-1',
          broadcastAt: staleDate,
          minedAt: null,
          confirmedAt: null,
          createdAt: staleDate,
          updatedAt: staleDate,
        },
      ],
      licenses: [
        {
          id: 'lic-1',
          onChainLicenseId: ON_CHAIN_ID,
          status: LicenseStatus.PENDING,
          issuedAt: null,
          expiresAt: new Date('2028-12-26T20:59:59.000Z'),
          issuerAddress: ISSUER_ADDR,
          suspendedAt: null,
          revokedAt: null,
        },
      ],
    });

    const encoded = iface.encodeEventLog('LicenseIssued', [
      ON_CHAIN_ID,
      '0x' + 'a1'.repeat(32),
      2,
      1n,
      '0x' + '00'.repeat(32),
      ISSUER_ADDR,
      1798307016n,
      1861487999n,
    ]);

    const provider = {
      getBlockNumber: vi.fn(async () => 9),
      getTransactionReceipt: vi.fn(async () => ({
        hash: TX_HASH,
        status: 1,
        blockNumber: 9,
        blockHash: '0x' + 'bb'.repeat(32),
        gasUsed: 120000n,
      })),
      getTransactionCount: vi.fn(async () => 2),
      getTransaction: vi.fn(async () => ({ hash: TX_HASH })),
      getLogs: vi.fn(async () => [
        {
          address: CONTRACT_ADDR,
          topics: encoded.topics,
          data: encoded.data,
          blockNumber: 9,
          transactionHash: TX_HASH,
          transactionIndex: 0,
          blockHash: '0x' + 'bb'.repeat(32),
          index: 0,
          removed: false,
        },
      ]),
      destroy: vi.fn(),
    };

    const result = await runSyncCycle({
      db: h.db,
      provider,
      env: {
        blockchainChainId: 31337,
        trustdriveContractAddress: CONTRACT_ADDR,
        blockchainTxConfirmations: 1,
        blockchainTxTimeoutMs: 30_000,
      },
    });

    expect(result.recovery.confirmed).toBe(1);
    expect(result.events.insertedCount).toBe(1);
    expect(h.txs.get('tx-1')?.status).toBe(BlockchainTxStatus.CONFIRMED);
    expect(h.licenses.get('lic-1')?.status).toBe(LicenseStatus.ACTIVE);
    expect(h.licenses.get('lic-1')?.issuedAt?.getTime()).toBe(1798307016 * 1000);
  });

  it('marks reverted tx (receipt.status === 0) as FAILED and keeps PENDING license unactivated', async () => {
    const staleDate = new Date(Date.now() - 120_000);
    const h = createSyncHarness({
      txs: [
        {
          id: 'tx-fail',
          idempotencyKey: 'idem-fail',
          signerRole: OperationalRole.LICENSING_AUTHORITY,
          signerAddress: ISSUER_ADDR,
          contractAddress: CONTRACT_ADDR,
          chainId: 31337,
          action: 'issueLicense',
          txHash: TX_HASH,
          nonce: 1,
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
          licenseId: 'lic-fail',
          broadcastAt: staleDate,
          minedAt: null,
          confirmedAt: null,
          createdAt: staleDate,
          updatedAt: staleDate,
        },
      ],
      licenses: [
        {
          id: 'lic-fail',
          onChainLicenseId: ON_CHAIN_ID,
          status: LicenseStatus.PENDING,
          issuedAt: null,
          expiresAt: new Date('2028-12-26T20:59:59.000Z'),
          issuerAddress: ISSUER_ADDR,
          suspendedAt: null,
          revokedAt: null,
        },
      ],
    });

    const provider = {
      getBlockNumber: vi.fn(async () => 9),
      getTransactionReceipt: vi.fn(async () => ({
        hash: TX_HASH,
        status: 0,
        blockNumber: 9,
        blockHash: '0x' + 'bb'.repeat(32),
        gasUsed: 50000n,
      })),
      getTransactionCount: vi.fn(async () => 2),
      getTransaction: vi.fn(async () => ({ hash: TX_HASH })),
      getLogs: vi.fn(async () => []),
      destroy: vi.fn(),
    };

    const result = await runSyncCycle({
      db: h.db,
      provider,
      env: {
        blockchainChainId: 31337,
        trustdriveContractAddress: CONTRACT_ADDR,
        blockchainTxConfirmations: 1,
        blockchainTxTimeoutMs: 30_000,
      },
    });

    expect(result.recovery.failed).toBe(1);
    expect(h.txs.get('tx-fail')?.status).toBe(BlockchainTxStatus.FAILED);
    expect(h.licenses.get('lic-fail')?.status).toBe(LicenseStatus.PENDING);
  });

  it('recovers after Hardhat chain restart (lastProcessedBlock > currentBlock) and reconciles already-indexed events', async () => {
    const h = createSyncHarness({
      licenses: [
        {
          id: 'lic-late',
          onChainLicenseId: ON_CHAIN_ID,
          status: LicenseStatus.PENDING,
          issuedAt: null,
          expiresAt: new Date('2028-12-26T20:59:59.000Z'),
          issuerAddress: ISSUER_ADDR,
          suspendedAt: null,
          revokedAt: null,
        },
      ],
      events: [
        {
          id: 'evt-preindexed',
          chainId: 31337,
          contractAddress: CONTRACT_ADDR,
          txHash: TX_HASH,
          logIndex: 0,
          blockNumber: 2n,
          blockHash: '0x' + 'cc'.repeat(32),
          eventName: 'LicenseIssued',
          payload: {
            args: {
              licenseId: ON_CHAIN_ID,
              issuer: ISSUER_ADDR,
              issuedAt: '1798307016',
              expiresAt: '1861487999',
            },
          },
          processedAt: new Date(),
          createdAt: new Date(),
        },
      ],
      syncState: {
        id: 'sync-1',
        chainId: 31337,
        contractAddress: CONTRACT_ADDR,
        lastProcessedBlock: 500n,
        lastProcessedBlockHash: '0x' + 'dd'.repeat(32),
        lastSyncedAt: new Date(),
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    });

    const provider = {
      getBlockNumber: vi.fn(async () => 3),
      getTransactionReceipt: vi.fn(async () => null),
      getTransactionCount: vi.fn(async () => 0),
      getTransaction: vi.fn(async () => null),
      getLogs: vi.fn(async () => []),
      destroy: vi.fn(),
    };

    const result = await runSyncCycle({
      db: h.db,
      provider,
      env: {
        blockchainChainId: 31337,
        trustdriveContractAddress: CONTRACT_ADDR,
        blockchainTxConfirmations: 1,
        blockchainTxTimeoutMs: 30_000,
      },
    });

    expect(result.events.fromBlock).toBe(0n);
    expect(result.events.toBlock).toBe(3n);
    expect(result.reconciledPendingCount).toBe(1);
    expect(h.licenses.get('lic-late')?.status).toBe(LicenseStatus.ACTIVE);

    // Second reconciliation pass is a safe no-op
    const secondCount = await reconcilePendingLicensesFromEvents(h.db);
    expect(secondCount).toBe(0);
  });

  it('prevents overlapping worker runs and stops cleanly', async () => {
    const h = createSyncHarness();
    const provider = {
      getBlockNumber: vi.fn(async () => {
        await new Promise((r) => setTimeout(r, 25));
        return 0;
      }),
      getTransactionReceipt: vi.fn(async () => null),
      getTransactionCount: vi.fn(async () => 0),
      getTransaction: vi.fn(async () => null),
      getLogs: vi.fn(async () => []),
      destroy: vi.fn(),
    };

    const worker = startBlockchainSyncWorker({
      db: h.db,
      provider,
      intervalMs: 60_000,
      env: {
        blockchainChainId: 31337,
        trustdriveContractAddress: CONTRACT_ADDR,
        blockchainTxConfirmations: 1,
        blockchainTxTimeoutMs: 30_000,
      },
    });

    await Promise.all([worker.runOnce(), worker.runOnce()]);
    await worker.stop();
    expect(provider.getBlockNumber).toHaveBeenCalledTimes(1);
  });

  it('detects restarted chain even when currentBlock >= lastProcessedBlock via block hash fingerprint, and skips rescan on same chain', async () => {
    const oldCursorHash = '0x' + '11'.repeat(32);
    const freshBlockHash = '0x' + '22'.repeat(32);

    const h = createSyncHarness({
      syncState: {
        id: 'sync-1',
        chainId: 31337,
        contractAddress: CONTRACT_ADDR,
        lastProcessedBlock: 5n,
        lastProcessedBlockHash: oldCursorHash,
        lastSyncedAt: new Date(),
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    });

    // Case 1: Same chain (block 5 hash matches) -> resumes from block 6 without full rescan
    const sameChainProvider = {
      getBlockNumber: vi.fn(async () => 8),
      getBlock: vi.fn(async () => ({ hash: oldCursorHash, number: 5 })),
      getTransactionReceipt: vi.fn(async () => null),
      getTransactionCount: vi.fn(async () => 0),
      getTransaction: vi.fn(async () => null),
      getLogs: vi.fn(async () => []),
      destroy: vi.fn(),
    };

    const sameRes = await runSyncCycle({
      db: h.db,
      provider: sameChainProvider,
      env: {
        blockchainChainId: 31337,
        trustdriveContractAddress: CONTRACT_ADDR,
        blockchainTxConfirmations: 1,
        blockchainTxTimeoutMs: 30_000,
      },
    });
    expect(sameRes.events.fromBlock).toBe(6n);
    expect(sameRes.events.toBlock).toBe(8n);

    // Case 2: Restarted chain with higher block height (12 >= 8) and different block hash -> resets to block 0
    const restartedProvider = {
      getBlockNumber: vi.fn(async () => 12),
      getBlock: vi.fn(async () => ({ hash: freshBlockHash, number: 8 })),
      getTransactionReceipt: vi.fn(async () => null),
      getTransactionCount: vi.fn(async () => 0),
      getTransaction: vi.fn(async () => null),
      getLogs: vi.fn(async () => []),
      destroy: vi.fn(),
    };

    const restartRes = await runSyncCycle({
      db: h.db,
      provider: restartedProvider,
      env: {
        blockchainChainId: 31337,
        trustdriveContractAddress: CONTRACT_ADDR,
        blockchainTxConfirmations: 1,
        blockchainTxTimeoutMs: 30_000,
      },
    });
    expect(restartRes.events.fromBlock).toBe(0n);
    expect(restartRes.events.toBlock).toBe(12n);
  });

  it('paginates reconcilePendingLicensesFromEvents beyond 500 events', async () => {
    const fillerEvents: BlockchainEventRecord[] = Array.from(
      { length: 550 },
      (_, idx) => ({
        id: `evt-filler-${idx}`,
        chainId: 31337,
        contractAddress: CONTRACT_ADDR,
        txHash: `0x${idx.toString(16).padStart(64, '0')}`,
        logIndex: 0,
        blockNumber: BigInt(idx + 1),
        blockHash: '0x' + 'aa'.repeat(32),
        eventName: 'LicenseIssued',
        payload: {
          args: {
            licenseId: '0x' + '99'.repeat(32),
            issuedAt: '1798307016',
            expiresAt: '1861487999',
          },
        },
        processedAt: new Date(),
        createdAt: new Date(),
      })
    );

    const targetEvent: BlockchainEventRecord = {
      id: 'evt-target-551',
      chainId: 31337,
      contractAddress: CONTRACT_ADDR,
      txHash: TX_HASH,
      logIndex: 0,
      blockNumber: 551n,
      blockHash: '0x' + 'bb'.repeat(32),
      eventName: 'LicenseIssued',
      payload: {
        args: {
          licenseId: ON_CHAIN_ID,
          issuer: ISSUER_ADDR,
          issuedAt: '1798307016',
          expiresAt: '1861487999',
        },
      },
      processedAt: new Date(),
      createdAt: new Date(),
    };

    const h = createSyncHarness({
      licenses: [
        {
          id: 'lic-551',
          onChainLicenseId: ON_CHAIN_ID,
          status: LicenseStatus.PENDING,
          issuedAt: null,
          expiresAt: new Date('2028-12-26T20:59:59.000Z'),
          issuerAddress: ISSUER_ADDR,
          suspendedAt: null,
          revokedAt: null,
        },
      ],
      events: [...fillerEvents, targetEvent],
    });

    const applied = await reconcilePendingLicensesFromEvents(h.db);
    expect(applied).toBe(1);
    expect(h.licenses.get('lic-551')?.status).toBe(LicenseStatus.ACTIVE);
  });

  it('starts initial sync and chain-reset/reorg recovery at configured blockchainStartBlock', async () => {
    const startBlock = 7_500_000;
    const h = createSyncHarness();
    const initialProvider = {
      getBlockNumber: vi.fn(async () => 7_500_005),
      getBlock: vi.fn(async () => ({ hash: '0x' + 'aa'.repeat(32), number: 7_500_005 })),
      getTransactionReceipt: vi.fn(async () => null),
      getTransactionCount: vi.fn(async () => 0),
      getTransaction: vi.fn(async () => null),
      getLogs: vi.fn(async () => []),
      destroy: vi.fn(),
    };

    const initialRes = await runSyncCycle({
      db: h.db,
      provider: initialProvider,
      env: {
        blockchainChainId: 11155111,
        blockchainStartBlock: startBlock,
        trustdriveContractAddress: CONTRACT_ADDR,
        blockchainTxConfirmations: 1,
        blockchainTxTimeoutMs: 30_000,
      },
    });
    expect(initialRes.events.fromBlock).toBe(BigInt(startBlock));
    expect(initialRes.events.toBlock).toBe(7_500_005n);

    // Chain-reset / reorg with block hash mismatch must reset to startBlock, never 0n
    const reorgProvider = {
      getBlockNumber: vi.fn(async () => 7_500_010),
      getBlock: vi.fn(async () => ({ hash: '0x' + 'ff'.repeat(32), number: 7_500_005 })),
      getTransactionReceipt: vi.fn(async () => null),
      getTransactionCount: vi.fn(async () => 0),
      getTransaction: vi.fn(async () => null),
      getLogs: vi.fn(async () => []),
      destroy: vi.fn(),
    };

    const reorgRes = await runSyncCycle({
      db: h.db,
      provider: reorgProvider,
      env: {
        blockchainChainId: 11155111,
        blockchainStartBlock: startBlock,
        trustdriveContractAddress: CONTRACT_ADDR,
        blockchainTxConfirmations: 1,
        blockchainTxTimeoutMs: 30_000,
      },
    });
    expect(reorgRes.events.fromBlock).toBe(BigInt(startBlock));
    expect(reorgRes.events.toBlock).toBe(7_500_010n);
  });
});
