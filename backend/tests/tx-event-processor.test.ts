import { Interface, JsonRpcProvider, getAddress, id } from 'ethers';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  BlockchainConfigError,
  BlockchainConnectionError,
  TRUSTDRIVE_LICENSING_ABI,
} from '../src/blockchain/index.js';
import {
  parseTrustDriveLogs,
  processContractEvents,
  resolveLogIndex,
  sortEventLogs,
} from '../src/transactions/eventProcessor.js';
import {
  TransactionValidationError,
  type BlockchainEventRecord,
  type BlockchainSyncStateRecord,
  type EventProcessorDbClient,
  type EventProcessorDbModels,
  type EventProviderLike,
  type TransactionLogLike,
} from '../src/transactions/types.js';

const iface = new Interface(TRUSTDRIVE_LICENSING_ABI);

const RAW_CONTRACT = '0x5aaeb6053f3e94c9b9a09f33669435e7ef1beaed';
const CHECKSUM_CONTRACT = getAddress(RAW_CONTRACT);
const FOREIGN_CONTRACT = getAddress('0x2222222222222222222222222222222222222222');
const ACTOR_A = getAddress('0xfb6916095ca1df60bb79ce92ce3ea74c37c5d359');
const ACTOR_B = getAddress('0x3333333333333333333333333333333333333333');

const APPLICANT_ID = id('applicant-001');
const LICENSE_ID = id('license-001');
const PRIOR_LICENSE_ID = id('license-000');

function txHashFor(n: number): string {
  return `0x${n.toString(16).padStart(64, '0')}`;
}

function blockHashFor(n: number | bigint): string {
  return `0x${BigInt(n).toString(16).padStart(64, 'b')}`;
}

function encodeAbiLog(params: {
  eventName: string;
  args: readonly unknown[];
  blockNumber: number | bigint;
  txHash?: string;
  index?: number;
  logIndex?: number;
  address?: string;
  blockHash?: string;
}): TransactionLogLike {
  const fragment = iface.getEvent(params.eventName);
  if (fragment === null) {
    throw new Error(`Unknown event ${params.eventName}`);
  }
  const encoded = iface.encodeEventLog(fragment, [...params.args]);

  const log: TransactionLogLike = {
    address: params.address ?? CHECKSUM_CONTRACT,
    topics: encoded.topics,
    data: encoded.data,
    blockNumber: params.blockNumber,
    blockHash: params.blockHash ?? blockHashFor(params.blockNumber),
    transactionHash: params.txHash ?? txHashFor(1),
  };

  if (params.index !== undefined) {
    log.index = params.index;
  }
  if (params.logIndex !== undefined) {
    log.logIndex = params.logIndex;
  }

  return log;
}

function createInMemoryEventDb(options?: {
  withTransaction?: boolean;
  initialEvents?: BlockchainEventRecord[];
  initialSyncState?: BlockchainSyncStateRecord | null;
}) {
  const events = new Map<string, BlockchainEventRecord>();
  for (const ev of options?.initialEvents ?? []) {
    events.set(`${ev.txHash.toLowerCase()}:${ev.logIndex}`, ev);
  }

  let syncState: BlockchainSyncStateRecord | null =
    options?.initialSyncState ?? null;
  let seq = events.size;

  const makeModels = (
    targetEvents: Map<string, BlockchainEventRecord>,
    getSync: () => BlockchainSyncStateRecord | null,
    setSync: (next: BlockchainSyncStateRecord) => void
  ): EventProcessorDbModels => ({
    blockchainEvent: {
      findMany: vi.fn(async (args?: { where?: { txHash?: { in?: string[] } } }) => {
        const hashes = args?.where?.txHash?.in;
        const all = Array.from(targetEvents.values());
        if (!hashes) {
          return all;
        }
        const hashSet = new Set(hashes.map((h) => h.toLowerCase()));
        return all.filter((row) => hashSet.has(row.txHash.toLowerCase()));
      }),
      create: vi.fn(async (args) => {
        const key = `${args.data.txHash.toLowerCase()}:${args.data.logIndex}`;
        if (targetEvents.has(key)) {
          throw Object.assign(new Error('Unique constraint failed'), {
            code: 'P2002',
          });
        }
        seq += 1;
        const now = new Date('2026-12-26T09:00:00.000Z');
        const created: BlockchainEventRecord = {
          id: `ev-${seq}`,
          chainId: args.data.chainId,
          contractAddress: args.data.contractAddress,
          txHash: args.data.txHash,
          logIndex: args.data.logIndex,
          blockNumber: BigInt(args.data.blockNumber),
          blockHash: args.data.blockHash,
          eventName: args.data.eventName,
          payload: args.data.payload as BlockchainEventRecord['payload'],
          processedAt:
            args.data.processedAt instanceof Date
              ? args.data.processedAt
              : now,
          createdAt: now,
        };
        targetEvents.set(key, created);
        return created;
      }),
    },
    blockchainSyncState: {
      findUnique: vi.fn(async () => getSync()),
      upsert: vi.fn(async (args) => {
        const now = new Date('2026-12-26T09:00:00.000Z');
        const current = getSync();
        if (current === null) {
          const created: BlockchainSyncStateRecord = {
            id: 'sync-1',
            chainId: args.create.chainId,
            contractAddress: args.create.contractAddress,
            lastProcessedBlock: BigInt(args.create.lastProcessedBlock ?? 0),
            lastProcessedBlockHash: args.create.lastProcessedBlockHash ?? null,
            lastSyncedAt:
              args.create.lastSyncedAt instanceof Date
                ? args.create.lastSyncedAt
                : null,
            createdAt: now,
            updatedAt: now,
          };
          setSync(created);
          return created;
        }
        const updated: BlockchainSyncStateRecord = {
          ...current,
          lastProcessedBlock:
            args.update.lastProcessedBlock !== undefined
              ? BigInt(args.update.lastProcessedBlock as bigint | number)
              : current.lastProcessedBlock,
          lastProcessedBlockHash:
            args.update.lastProcessedBlockHash !== undefined
              ? (args.update.lastProcessedBlockHash as string | null)
              : current.lastProcessedBlockHash,
          lastSyncedAt:
            args.update.lastSyncedAt instanceof Date
              ? args.update.lastSyncedAt
              : current.lastSyncedAt,
          updatedAt: now,
        };
        setSync(updated);
        return updated;
      }),
    },
  });

  const rootModels = makeModels(
    events,
    () => syncState,
    (next) => {
      syncState = next;
    }
  );

  const db: EventProcessorDbClient = {
    ...rootModels,
  };

  if (options?.withTransaction) {
    db.$transaction = vi.fn(async (fn) => {
      // Simulate real transactional commit/rollback isolation
      const stagedEvents = new Map(events);
      let stagedSync = syncState ? { ...syncState } : null;
      const txModels = makeModels(
        stagedEvents,
        () => stagedSync,
        (next) => {
          stagedSync = next;
        }
      );
      const result = await fn(txModels);
      events.clear();
      for (const [k, v] of stagedEvents.entries()) {
        events.set(k, v);
      }
      syncState = stagedSync;
      return result;
    });
  }

  return {
    db,
    events,
    getSyncState: () => syncState,
  };
}

describe('Phase 3 M3: ABI log parsing, bigint serialization & ordering helpers', () => {
  it('parses all 7 TrustDriveLicensing events with lossless bigint -> decimal string payloads', () => {
    const hugeCycle = 900719925474099312345n; // > Number.MAX_SAFE_INTEGER

    const logs: TransactionLogLike[] = [
      encodeAbiLog({
        eventName: 'CycleStarted',
        args: [APPLICANT_ID, 1, hugeCycle, 0, PRIOR_LICENSE_ID, ACTOR_A, 1700000001n],
        blockNumber: 100,
        index: 0,
        txHash: txHashFor(1),
      }),
      encodeAbiLog({
        eventName: 'TrainingCompleted',
        args: [APPLICANT_ID, 1, hugeCycle, ACTOR_B, 1700000002n],
        blockNumber: 100,
        index: 1,
        txHash: txHashFor(2),
      }),
      encodeAbiLog({
        eventName: 'ExamResultRecorded',
        args: [APPLICANT_ID, 1, hugeCycle, 2, ACTOR_A, 1700000003n],
        blockNumber: 100,
        index: 2,
        txHash: txHashFor(3),
      }),
      encodeAbiLog({
        eventName: 'LicenseIssued',
        args: [
          LICENSE_ID,
          APPLICANT_ID,
          1,
          hugeCycle,
          PRIOR_LICENSE_ID,
          ACTOR_A,
          1700000004n,
          1800000004n,
        ],
        blockNumber: 101,
        logIndex: 0,
        txHash: txHashFor(4),
      }),
      encodeAbiLog({
        eventName: 'LicenseStatusChanged',
        args: [LICENSE_ID, 1, 2, ACTOR_A, 1700000005n],
        blockNumber: 101,
        logIndex: 1,
        txHash: txHashFor(5),
      }),
      encodeAbiLog({
        eventName: 'LicenseVerified',
        args: [LICENSE_ID, ACTOR_B, true, 1, 1700000006n],
        blockNumber: 101,
        logIndex: 2,
        txHash: txHashFor(6),
      }),
      encodeAbiLog({
        eventName: 'CycleCancelled',
        args: [
          APPLICANT_ID,
          1,
          hugeCycle,
          0,
          'Applicant requested withdrawal',
          ACTOR_A,
          1700000007n,
        ],
        blockNumber: 102,
        index: 0,
        txHash: txHashFor(7),
      }),
    ];

    const { parsed, ignoredCount } = parseTrustDriveLogs(
      logs,
      RAW_CONTRACT.toLowerCase()
    );

    expect(ignoredCount).toBe(0);
    expect(parsed.map((p) => p.eventName)).toEqual([
      'CycleStarted',
      'TrainingCompleted',
      'ExamResultRecorded',
      'LicenseIssued',
      'LicenseStatusChanged',
      'LicenseVerified',
      'CycleCancelled',
    ]);

    expect(parsed[0].payload).toEqual({
      applicantId: APPLICANT_ID,
      category: '1',
      cycle: hugeCycle.toString(),
      cycleType: '0',
      priorLicenseId: PRIOR_LICENSE_ID,
      startedBy: ACTOR_A,
      startedAt: '1700000001',
    });
    expect(parsed[3].payload).toMatchObject({
      licenseId: LICENSE_ID,
      cycle: '900719925474099312345',
      issuedAt: '1700000004',
      expiresAt: '1800000004',
    });
    expect(parsed[5].payload).toMatchObject({
      licenseId: LICENSE_ID,
      verifier: ACTOR_B,
      isValid: true,
      effectiveStatus: '1',
      verifiedAt: '1700000006',
    });
    expect(parsed[6].payload).toMatchObject({
      reason: 'Applicant requested withdrawal',
      cancelledBy: ACTOR_A,
      cancelledAt: '1700000007',
    });
  });

  it('ignores unknown topics and foreign contract logs (case-insensitive filter)', () => {
    const validLog = encodeAbiLog({
      eventName: 'LicenseVerified',
      args: [LICENSE_ID, ACTOR_B, true, 1, 1700000006n],
      blockNumber: 10,
      index: 0,
      address: RAW_CONTRACT.toLowerCase(),
    });
    const foreignLog = encodeAbiLog({
      eventName: 'LicenseVerified',
      args: [LICENSE_ID, ACTOR_B, true, 1, 1700000006n],
      blockNumber: 10,
      index: 1,
      address: FOREIGN_CONTRACT,
    });
    const unknownTopicLog: TransactionLogLike = {
      address: CHECKSUM_CONTRACT,
      topics: [id('UnknownEvent(uint256)')],
      data: '0x',
      blockNumber: 10,
      blockHash: blockHashFor(10),
      transactionHash: txHashFor(99),
      index: 2,
    };

    const { parsed, ignoredCount } = parseTrustDriveLogs(
      [foreignLog, unknownTopicLog, validLog],
      CHECKSUM_CONTRACT
    );

    expect(parsed).toHaveLength(1);
    expect(parsed[0].eventName).toBe('LicenseVerified');
    expect(ignoredCount).toBe(2);
  });

  it('resolveLogIndex reads index ?? logIndex and rejects missing/negative/float values', () => {
    const base = {
      address: CHECKSUM_CONTRACT,
      topics: [],
      data: '0x',
      blockNumber: 1,
      blockHash: blockHashFor(1),
      transactionHash: txHashFor(1),
    };

    expect(resolveLogIndex({ ...base, index: 0, logIndex: 9 })).toBe(0);
    expect(resolveLogIndex({ ...base, logIndex: 4 })).toBe(4);

    for (const bad of [
      base,
      { ...base, index: -1 },
      { ...base, logIndex: 1.5 },
    ]) {
      expect(() => resolveLogIndex(bad)).toThrow(TransactionValidationError);
    }
  });

  it('sortEventLogs sorts out-of-order logs strictly by (blockNumber, logIndex) without mutating input', () => {
    const l1 = encodeAbiLog({
      eventName: 'CycleStarted',
      args: [APPLICANT_ID, 1, 1n, 0, PRIOR_LICENSE_ID, ACTOR_A, 100n],
      blockNumber: 12n,
      index: 3,
      txHash: txHashFor(1),
    });
    const l2 = encodeAbiLog({
      eventName: 'CycleStarted',
      args: [APPLICANT_ID, 1, 2n, 0, PRIOR_LICENSE_ID, ACTOR_A, 101n],
      blockNumber: 10,
      logIndex: 5,
      txHash: txHashFor(2),
    });
    const l3 = encodeAbiLog({
      eventName: 'CycleStarted',
      args: [APPLICANT_ID, 1, 3n, 0, PRIOR_LICENSE_ID, ACTOR_A, 102n],
      blockNumber: 12,
      logIndex: 1,
      txHash: txHashFor(3),
    });
    const l4 = encodeAbiLog({
      eventName: 'CycleStarted',
      args: [APPLICANT_ID, 1, 4n, 0, PRIOR_LICENSE_ID, ACTOR_A, 103n],
      blockNumber: 10n,
      index: 0,
      txHash: txHashFor(4),
    });

    const input = [l1, l2, l3, l4];
    const sorted = sortEventLogs(input);

    expect(input).toEqual([l1, l2, l3, l4]);
    expect(sorted).toEqual([l4, l2, l3, l1]);
  });
});

describe('Phase 3 M3: processContractEvents orchestration, replay safety & cursor', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('performs a clean no-op when fromBlock > toBlock without calling getLogs or touching syncState', async () => {
    const existingSync: BlockchainSyncStateRecord = {
      id: 'sync-1',
      chainId: 31337,
      contractAddress: CHECKSUM_CONTRACT,
      lastProcessedBlock: 50n,
      lastProcessedBlockHash: blockHashFor(50),
      lastSyncedAt: new Date('2026-12-26T08:00:00.000Z'),
      createdAt: new Date('2026-12-26T08:00:00.000Z'),
      updatedAt: new Date('2026-12-26T08:00:00.000Z'),
    };
    const { db } = createInMemoryEventDb({ initialSyncState: existingSync });

    const provider: EventProviderLike = {
      getBlockNumber: vi.fn(async () => 52),
      getLogs: vi.fn(async () => []),
    };

    const result = await processContractEvents({
      db,
      provider,
      chainId: 31337,
      contractAddress: CHECKSUM_CONTRACT,
      confirmationLag: 3, // head 52 - 3 = 49 < fromBlock (51)
    });

    expect(result).toEqual({
      chainId: 31337,
      contractAddress: CHECKSUM_CONTRACT,
      fromBlock: 51n,
      toBlock: 49n,
      fetchedLogs: 0,
      insertedCount: 0,
      duplicateCount: 0,
      ignoredCount: 0,
      lastProcessedBlock: 50n,
    });
    expect(provider.getLogs).not.toHaveBeenCalled();
    expect(db.blockchainSyncState.upsert).not.toHaveBeenCalled();
  });

  it('chunks by maxBlockRange, respects confirmationLag, sorts logs, and advances syncState per chunk', async () => {
    const { db, events, getSyncState } = createInMemoryEventDb({
      withTransaction: true,
    });

    const logB11Idx2 = encodeAbiLog({
      eventName: 'LicenseVerified',
      args: [LICENSE_ID, ACTOR_B, true, 1, 200n],
      blockNumber: 11,
      index: 2,
      txHash: txHashFor(11),
      blockHash: blockHashFor(11),
    });
    const logB10Idx1 = encodeAbiLog({
      eventName: 'CycleStarted',
      args: [APPLICANT_ID, 1, 1n, 0, PRIOR_LICENSE_ID, ACTOR_A, 100n],
      blockNumber: 10,
      logIndex: 1,
      txHash: txHashFor(10),
      blockHash: blockHashFor(10),
    });
    const logB12Idx0 = encodeAbiLog({
      eventName: 'TrainingCompleted',
      args: [APPLICANT_ID, 1, 1n, ACTOR_B, 300n],
      blockNumber: 12,
      index: 0,
      txHash: txHashFor(12),
      blockHash: blockHashFor(12),
    });

    const provider: EventProviderLike = {
      getBlockNumber: vi.fn(async () => 15),
      getLogs: vi.fn(async (filter) => {
        if (filter.fromBlock === 10 && filter.toBlock === 11) {
          // Intentionally return out of order
          return [logB11Idx2, logB10Idx1];
        }
        if (filter.fromBlock === 12 && filter.toBlock === 12) {
          return [logB12Idx0];
        }
        return [];
      }),
    };

    const delivered: Array<{ eventName: string; logIndex: number; blockNumber: bigint }> = [];
    const fixedNow = new Date('2026-12-26T10:00:00.000Z');

    const result = await processContractEvents({
      db,
      provider,
      chainId: 31337,
      contractAddress: RAW_CONTRACT,
      initialFromBlock: 10n,
      confirmationLag: 3, // head 15 -> effectiveToBlock 12
      maxBlockRange: 2,
      now: () => fixedNow,
      onEvent: (record) => {
        delivered.push({
          eventName: record.eventName,
          logIndex: record.logIndex,
          blockNumber: record.blockNumber,
        });
      },
    });

    expect(provider.getLogs).toHaveBeenCalledTimes(2);
    expect(result).toEqual({
      chainId: 31337,
      contractAddress: CHECKSUM_CONTRACT,
      fromBlock: 10n,
      toBlock: 12n,
      fetchedLogs: 3,
      insertedCount: 3,
      duplicateCount: 0,
      ignoredCount: 0,
      lastProcessedBlock: 12n,
    });
    expect(delivered).toEqual([
      { eventName: 'CycleStarted', logIndex: 1, blockNumber: 10n },
      { eventName: 'LicenseVerified', logIndex: 2, blockNumber: 11n },
      { eventName: 'TrainingCompleted', logIndex: 0, blockNumber: 12n },
    ]);
    expect(events.size).toBe(3);
    expect(getSyncState()).toMatchObject({
      chainId: 31337,
      contractAddress: CHECKSUM_CONTRACT,
      lastProcessedBlock: 12n,
      lastProcessedBlockHash: blockHashFor(12),
      lastSyncedAt: fixedNow,
    });
  });

  it('resolves chunkEndBlockHash via provider.getBlock when chunkEnd has no logs', async () => {
    const { db, getSyncState } = createInMemoryEventDb();
    const provider: EventProviderLike = {
      getBlockNumber: vi.fn(async () => 25),
      getLogs: vi.fn(async () => []),
      getBlock: vi.fn(async (blockNum) => ({
        number: Number(blockNum),
        hash: blockHashFor(Number(blockNum)),
      })),
    };

    const result = await processContractEvents({
      db,
      provider,
      chainId: 31337,
      contractAddress: CHECKSUM_CONTRACT,
      fromBlock: 25,
      toBlock: 25,
    });

    expect(result.lastProcessedBlock).toBe(25n);
    expect(provider.getBlock).toHaveBeenCalledWith(25);
    expect(getSyncState()?.lastProcessedBlockHash).toBe(blockHashFor(25));
  });

  it('handles idempotent replays and concurrent P2002 races cleanly inside $transaction without double-invoking onEvent', async () => {
    const log1 = encodeAbiLog({
      eventName: 'CycleStarted',
      args: [APPLICANT_ID, 1, 1n, 0, PRIOR_LICENSE_ID, ACTOR_A, 100n],
      blockNumber: 5,
      index: 0,
      txHash: txHashFor(50),
    });
    const log2 = encodeAbiLog({
      eventName: 'LicenseVerified',
      args: [LICENSE_ID, ACTOR_B, true, 1, 200n],
      blockNumber: 5,
      index: 1,
      txHash: txHashFor(51),
    });

    const { db, events } = createInMemoryEventDb({ withTransaction: true });
    const provider: EventProviderLike = {
      getBlockNumber: vi.fn(async () => 5),
      getLogs: vi.fn(async () => [log1, log2]),
    };

    const onEvent = vi.fn();

    // First run inserts both events
    const first = await processContractEvents({
      db,
      provider,
      chainId: 31337,
      contractAddress: CHECKSUM_CONTRACT,
      fromBlock: 5,
      toBlock: 5,
      onEvent,
    });
    expect(first.insertedCount).toBe(2);
    expect(first.duplicateCount).toBe(0);
    expect(onEvent).toHaveBeenCalledTimes(2);

    // Replay over the same block range skips via findMany pre-check without invoking onEvent
    const replay = await processContractEvents({
      db,
      provider,
      chainId: 31337,
      contractAddress: CHECKSUM_CONTRACT,
      fromBlock: 5,
      toBlock: 5,
      onEvent,
    });
    expect(replay.insertedCount).toBe(0);
    expect(replay.duplicateCount).toBe(2);
    expect(onEvent).toHaveBeenCalledTimes(2);

    // Simulate concurrent P2002 race inside $transaction on attempt 1 -> retry attempt 2 succeeds cleanly
    const log3 = encodeAbiLog({
      eventName: 'TrainingCompleted',
      args: [APPLICANT_ID, 1, 1n, ACTOR_B, 300n],
      blockNumber: 6,
      index: 0,
      txHash: txHashFor(52),
    });

    let txAttempt = 0;
    const baseTx = db.$transaction!;
    db.$transaction = vi.fn(async (fn) => {
      txAttempt += 1;
      if (txAttempt === 1) {
        // Concurrent worker committed log3 just before our create() ran
        events.set(`${txHashFor(52).toLowerCase()}:0`, {
          id: 'ev-concurrent',
          chainId: 31337,
          contractAddress: CHECKSUM_CONTRACT,
          txHash: txHashFor(52),
          logIndex: 0,
          blockNumber: 6n,
          blockHash: blockHashFor(6),
          eventName: 'TrainingCompleted',
          payload: {},
          processedAt: new Date(),
          createdAt: new Date(),
        });
        throw Object.assign(new Error('23505 unique_violation'), {
          code: 'P2002',
        });
      }
      return baseTx(fn);
    });

    const raceProvider: EventProviderLike = {
      getBlockNumber: vi.fn(async () => 6),
      getLogs: vi.fn(async () => [log3]),
    };

    const raceResult = await processContractEvents({
      db,
      provider: raceProvider,
      chainId: 31337,
      contractAddress: CHECKSUM_CONTRACT,
      fromBlock: 6,
      toBlock: 6,
      onEvent,
    });

    expect(txAttempt).toBe(2);
    expect(raceResult.insertedCount).toBe(0);
    expect(raceResult.duplicateCount).toBe(1);
    expect(raceResult.lastProcessedBlock).toBe(6n);
    expect(onEvent).toHaveBeenCalledTimes(2);
  });

  it('handles P2002 duplicate skips cleanly in non-$transaction sequential mode', async () => {
    const log1 = encodeAbiLog({
      eventName: 'CycleStarted',
      args: [APPLICANT_ID, 1, 1n, 0, PRIOR_LICENSE_ID, ACTOR_A, 100n],
      blockNumber: 8,
      index: 0,
      txHash: txHashFor(80),
    });
    const log2 = encodeAbiLog({
      eventName: 'LicenseVerified',
      args: [LICENSE_ID, ACTOR_B, true, 1, 200n],
      blockNumber: 8,
      index: 1,
      txHash: txHashFor(81),
    });

    const existingLog1: BlockchainEventRecord = {
      id: 'existing-1',
      chainId: 31337,
      contractAddress: CHECKSUM_CONTRACT,
      txHash: txHashFor(80),
      logIndex: 0,
      blockNumber: 8n,
      blockHash: blockHashFor(8),
      eventName: 'CycleStarted',
      payload: {},
      processedAt: new Date(),
      createdAt: new Date(),
    };

    const { db, getSyncState } = createInMemoryEventDb({
      withTransaction: false,
      initialEvents: [existingLog1],
    });

    const provider: EventProviderLike = {
      getBlockNumber: vi.fn(async () => 8),
      getLogs: vi.fn(async () => [log1, log2]),
    };

    const onEvent = vi.fn();

    const result = await processContractEvents({
      db,
      provider,
      chainId: 31337,
      contractAddress: CHECKSUM_CONTRACT,
      fromBlock: 8,
      toBlock: 8,
      onEvent,
    });

    expect(result.insertedCount).toBe(1);
    expect(result.duplicateCount).toBe(1);
    expect(result.lastProcessedBlock).toBe(8n);
    expect(onEvent).toHaveBeenCalledTimes(1);
    expect(onEvent.mock.calls[0]?.[0].txHash).toBe(txHashFor(81));
    expect(getSyncState()?.lastProcessedBlock).toBe(8n);
  });

  it('does NOT advance BlockchainSyncState when mid-chunk persistence or onEvent throws', async () => {
    const { db, getSyncState } = createInMemoryEventDb({ withTransaction: false });

    const logChunk1 = encodeAbiLog({
      eventName: 'CycleStarted',
      args: [APPLICANT_ID, 1, 1n, 0, PRIOR_LICENSE_ID, ACTOR_A, 100n],
      blockNumber: 1,
      index: 0,
      txHash: txHashFor(101),
    });
    const logChunk2 = encodeAbiLog({
      eventName: 'LicenseVerified',
      args: [LICENSE_ID, ACTOR_B, true, 1, 200n],
      blockNumber: 2,
      index: 0,
      txHash: txHashFor(102),
    });

    const provider: EventProviderLike = {
      getBlockNumber: vi.fn(async () => 2),
      getLogs: vi.fn(async (filter) =>
        filter.fromBlock === 1 ? [logChunk1] : [logChunk2]
      ),
    };

    await expect(
      processContractEvents({
        db,
        provider,
        chainId: 31337,
        contractAddress: CHECKSUM_CONTRACT,
        fromBlock: 1,
        toBlock: 2,
        maxBlockRange: 1,
        onEvent: (_rec, parsed) => {
          if (parsed.blockNumber === 2n) {
            throw new Error('downstream projection failed');
          }
        },
      })
    ).rejects.toThrow('downstream projection failed');

    // Chunk 1 succeeded (block 1), chunk 2 failed so cursor stays at block 1
    expect(getSyncState()?.lastProcessedBlock).toBe(1n);
    expect(db.blockchainSyncState.upsert).toHaveBeenCalledTimes(1);
  });

  it('enforces options.env isolation, destroys internally-created providers, and sanitizes RPC errors', async () => {
    const { db } = createInMemoryEventDb();

    // options.env isolation: missing RPC URL throws BlockchainConfigError without falling back to global env
    await expect(
      processContractEvents({
        db,
        contractAddress: CHECKSUM_CONTRACT,
        chainId: 31337,
        env: {},
      })
    ).rejects.toThrow(BlockchainConfigError);

    // Internally-created provider is destroyed in finally
    const getBlockNumberSpy = vi
      .spyOn(JsonRpcProvider.prototype, 'getBlockNumber')
      .mockResolvedValue(0);
    const destroySpy = vi.spyOn(JsonRpcProvider.prototype, 'destroy');

    const res = await processContractEvents({
      db,
      contractAddress: CHECKSUM_CONTRACT,
      chainId: 31337,
      initialFromBlock: 1,
      env: {
        blockchainRpcUrl: 'http://127.0.0.1:8545',
      },
    });
    expect(res.fromBlock).toBe(1n);
    expect(res.toBlock).toBe(0n);
    expect(getBlockNumberSpy).toHaveBeenCalledTimes(1);
    expect(destroySpy).toHaveBeenCalledTimes(1);

    // Caller-supplied provider is NOT destroyed, and RPC errors sanitize secrets
    const secretRpcUrl =
      'https://rpcuser:TOP_SECRET_PW@rpc.example.com/v2/SECRET_API_KEY?auth=SECRET_TOKEN';
    const callerProvider: EventProviderLike & { destroy: ReturnType<typeof vi.fn> } = {
      getBlockNumber: vi.fn(async () => 10),
      getLogs: vi.fn(async () => {
        throw Object.assign(
          new Error(`getLogs failed at ${secretRpcUrl}`),
          { code: 'SERVER_ERROR', fetchRequest: { url: secretRpcUrl } }
        );
      }),
      destroy: vi.fn(),
    };

    let rpcErr: unknown;
    try {
      await processContractEvents({
        db,
        provider: callerProvider,
        chainId: 31337,
        contractAddress: CHECKSUM_CONTRACT,
        fromBlock: 10,
        toBlock: 10,
        rpcUrl: secretRpcUrl,
      });
    } catch (err) {
      rpcErr = err;
    }

    expect(rpcErr).toBeInstanceOf(BlockchainConnectionError);
    expect((rpcErr as BlockchainConnectionError).code).toBe('SERVER_ERROR');
    const serialized = JSON.stringify(rpcErr);
    for (const secret of [
      'rpcuser',
      'TOP_SECRET_PW',
      'SECRET_API_KEY',
      'SECRET_TOKEN',
    ]) {
      expect((rpcErr as Error).message).not.toContain(secret);
      expect(serialized).not.toContain(secret);
    }
    expect(callerProvider.destroy).not.toHaveBeenCalled();
  });

  it('passes transactional db client to onEvent inside $transaction and skips onEvent on duplicate replay', async () => {
    const txDb = {
      blockchainEvent: {
        findMany: vi.fn(async () => []),
        create: vi.fn(async ({ data }) => ({
          id: 'evt-1',
          createdAt: new Date(),
          ...data,
        })),
      },
      blockchainSyncState: {
        findUnique: vi.fn(async () => null),
        upsert: vi.fn(async ({ create }) => ({
          id: 'sync-1',
          createdAt: new Date(),
          updatedAt: new Date(),
          ...create,
        })),
      },
    };

    let duplicateChecked = false;
    const outerDb = {
      ...txDb,
      $transaction: vi.fn(async (fn: (tx: typeof txDb) => Promise<unknown>) => {
        if (duplicateChecked) {
          txDb.blockchainEvent.findMany = vi.fn(async () => [
            {
              id: 'evt-1',
              chainId: 31337,
              contractAddress: CHECKSUM_CONTRACT,
              txHash: '0x' + 'aa'.repeat(32),
              logIndex: 0,
              blockNumber: 5n,
              blockHash: '0x' + 'bb'.repeat(32),
              eventName: 'LicenseIssued',
              payload: {},
              processedAt: new Date(),
              createdAt: new Date(),
            },
          ]);
        }
        return fn(txDb);
      }),
    };

    const iface = (await import('ethers')).Interface.from(
      (await import('../src/blockchain/index.js')).TRUSTDRIVE_LICENSING_ABI
    );
    const encoded = iface.encodeEventLog('LicenseIssued', [
      '0x' + '51'.repeat(32),
      '0x' + 'a1'.repeat(32),
      2,
      1n,
      '0x' + '00'.repeat(32),
      '0x70997970C51812dc3A010C7d01b50e0d17dc79C8',
      1798307016n,
      1861487999n,
    ]);

    const provider = {
      getBlockNumber: vi.fn(async () => 5),
      getLogs: vi.fn(async () => [
        {
          address: CHECKSUM_CONTRACT,
          topics: encoded.topics,
          data: encoded.data,
          blockNumber: 5,
          transactionHash: '0x' + 'aa'.repeat(32),
          transactionIndex: 0,
          blockHash: '0x' + 'bb'.repeat(32),
          index: 0,
          removed: false,
        },
      ]),
      destroy: vi.fn(),
    };

    const onEvent = vi.fn(async (_created, _parsed, passedTx) => {
      expect(passedTx).toBe(txDb);
    });

    const first = await processContractEvents({
      db: outerDb as never,
      provider,
      chainId: 31337,
      contractAddress: CHECKSUM_CONTRACT,
      fromBlock: 5,
      toBlock: 5,
      onEvent,
    });
    expect(first.insertedCount).toBe(1);
    expect(onEvent).toHaveBeenCalledTimes(1);

    duplicateChecked = true;
    const second = await processContractEvents({
      db: outerDb as never,
      provider,
      chainId: 31337,
      contractAddress: CHECKSUM_CONTRACT,
      fromBlock: 5,
      toBlock: 5,
      onEvent,
    });
    expect(second.duplicateCount).toBe(1);
    expect(onEvent).toHaveBeenCalledTimes(1);
  });

  it('passes { maxWait: 15_000, timeout: 15_000 } to $transaction in runChunkTransaction()', async () => {
    const { db } = createInMemoryEventDb({ withTransaction: true });

    const provider: EventProviderLike = {
      getBlockNumber: vi.fn(async () => 1),
      getLogs: vi.fn(async () => []),
    };

    await processContractEvents({
      db,
      provider,
      chainId: 11155111,
      contractAddress: CHECKSUM_CONTRACT,
      fromBlock: 1,
      toBlock: 1,
    });

    expect(db.$transaction).toHaveBeenCalledTimes(1);
    expect(db.$transaction).toHaveBeenCalledWith(expect.any(Function), {
      maxWait: 15_000,
      timeout: 15_000,
    });
  });
});
