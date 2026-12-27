import { env as defaultEnv, type Env } from '../config/env.js';
import {
  createJsonRpcProvider,
  resolveContractAddress,
  sanitizeBlockchainError,
} from '../blockchain/index.js';
import { LicenseStatus } from '../../generated/prisma/enums.js';
import {
  processContractEvents,
  type ProcessEventsResult,
} from './eventProcessor.js';
import {
  projectLicenseEvent,
  type LicenseProjectionDbClient,
  type LicenseProjectionRecord,
} from './licenseEventHandler.js';
import {
  recoverStaleTransactions,
  type RecoveryReport,
} from './recovery.js';
import {
  collectEnvSecrets,
  type BlockchainEventRecord,
  type EventProcessorDbClient,
  type EventProviderLike,
  type RecoveryDbClient,
  type RecoveryProviderLike,
} from './types.js';

export interface SyncWorkerDbClient
  extends RecoveryDbClient,
    EventProcessorDbClient,
    LicenseProjectionDbClient {
  license: LicenseProjectionDbClient['license'] & {
    findMany(args: {
      where: { status: LicenseStatus };
      take?: number;
    }): Promise<LicenseProjectionRecord[]>;
  };
  blockchainEvent: EventProcessorDbClient['blockchainEvent'] & {
    findMany(args: {
      where?: {
        eventName?: { in: string[] };
      };
      orderBy?: Array<{
        blockNumber?: 'asc' | 'desc';
        logIndex?: 'asc' | 'desc';
        id?: 'asc' | 'desc';
      }>;
      skip?: number;
      take?: number;
    }): Promise<BlockchainEventRecord[]>;
  };
}

export interface SyncCycleResult {
  recovery: RecoveryReport;
  events: ProcessEventsResult;
  reconciledPendingCount: number;
}

export interface RunSyncCycleOptions {
  db: SyncWorkerDbClient;
  provider?: RecoveryProviderLike & EventProviderLike;
  env?: Partial<Env>;
  rpcUrl?: string;
}

export interface SyncWorkerOptions {
  db: SyncWorkerDbClient;
  env?: Partial<Env>;
  intervalMs?: number;
  provider?: RecoveryProviderLike & EventProviderLike;
  onError?: (message: string) => void;
}

export interface BlockchainSyncWorker {
  runOnce: () => Promise<SyncCycleResult | null>;
  stop: () => Promise<void>;
}

const DEFAULT_SYNC_INTERVAL_MS = 10_000;
const RECONCILE_EVENT_PAGE_SIZE = 200;

export async function reconcilePendingLicensesFromEvents(
  db: SyncWorkerDbClient
): Promise<number> {
  const pendingLicenses = await db.license.findMany({
    where: { status: LicenseStatus.PENDING },
    take: 100,
  });

  if (pendingLicenses.length === 0) {
    return 0;
  }

  let appliedCount = 0;
  let skip = 0;

  while (true) {
    const batch = await db.blockchainEvent.findMany({
      where: { eventName: { in: ['LicenseIssued', 'LicenseStatusChanged'] } },
      orderBy: [{ blockNumber: 'asc' }, { logIndex: 'asc' }, { id: 'asc' }],
      skip,
      take: RECONCILE_EVENT_PAGE_SIZE,
    });

    for (const event of batch) {
      const res = await projectLicenseEvent(db, event);
      if (res.outcome === 'applied') {
        appliedCount += 1;
      }
    }

    if (batch.length < RECONCILE_EVENT_PAGE_SIZE) {
      break;
    }
    skip += batch.length;
  }

  return appliedCount;
}

export async function runSyncCycle(
  options: RunSyncCycleOptions
): Promise<SyncCycleResult> {
  const sourceEnv = options.env ?? defaultEnv;
  const ownsProvider = options.provider === undefined;
  const provider =
    options.provider ??
    createJsonRpcProvider({
      env: sourceEnv,
      rpcUrl: options.rpcUrl,
    });

  try {
    const recovery = await recoverStaleTransactions({
      db: options.db,
      provider,
      env: sourceEnv,
      rpcUrl: options.rpcUrl,
    });

    const contractAddress = resolveContractAddress(undefined, sourceEnv);
    const chainId = sourceEnv.blockchainChainId ?? 31337;
    const rawStartBlock = sourceEnv.blockchainStartBlock ?? 0;
    const startBlock = BigInt(Math.max(0, rawStartBlock));
    const syncState = await options.db.blockchainSyncState.findUnique({
      where: {
        chainId_contractAddress: {
          chainId,
          contractAddress,
        },
      },
    });

    let fromBlockOverride: bigint | undefined;
    if (syncState) {
      const currentBlock = BigInt(await provider.getBlockNumber());
      if (syncState.lastProcessedBlock < startBlock) {
        fromBlockOverride = startBlock;
      } else if (syncState.lastProcessedBlock > currentBlock) {
        fromBlockOverride = startBlock;
      } else if (
        syncState.lastProcessedBlockHash &&
        typeof provider.getBlock === 'function'
      ) {
        const blockAtCursor = await provider.getBlock(
          Number(syncState.lastProcessedBlock)
        );
        if (
          !blockAtCursor?.hash ||
          blockAtCursor.hash.toLowerCase() !==
            syncState.lastProcessedBlockHash.toLowerCase()
        ) {
          fromBlockOverride = startBlock;
        }
      }
    }

    const events = await processContractEvents({
      db: options.db,
      provider,
      env: sourceEnv,
      rpcUrl: options.rpcUrl,
      contractAddress,
      chainId,
      fromBlock: fromBlockOverride,
      initialFromBlock: startBlock,
      onEvent: async (_created, parsed, tx) => {
        const projectionDb = tx.license ? (tx as unknown as LicenseProjectionDbClient) : options.db;
        await projectLicenseEvent(projectionDb, parsed);
      },
    });

    const reconciledPendingCount = await reconcilePendingLicensesFromEvents(
      options.db
    );

    return {
      recovery,
      events,
      reconciledPendingCount,
    };
  } finally {
    if (ownsProvider && typeof (provider as { destroy?: () => void }).destroy === 'function') {
      (provider as { destroy: () => void }).destroy();
    }
  }
}

export function startBlockchainSyncWorker(
  options: SyncWorkerOptions
): BlockchainSyncWorker {
  const intervalMs = options.intervalMs ?? DEFAULT_SYNC_INTERVAL_MS;
  const sourceEnv = options.env ?? defaultEnv;
  const extraSecrets = collectEnvSecrets(sourceEnv);
  let stopped = false;
  let inFlight: Promise<SyncCycleResult | null> | null = null;

  const runOnce = async (): Promise<SyncCycleResult | null> => {
    if (stopped) {
      return null;
    }
    if (inFlight) {
      return inFlight;
    }

    inFlight = (async () => {
      try {
        return await runSyncCycle({
          db: options.db,
          provider: options.provider,
          env: sourceEnv,
        });
      } catch (error) {
        const sanitized = sanitizeBlockchainError(
          error,
          'Background blockchain sync cycle failed',
          extraSecrets
        );
        options.onError?.(sanitized.message);
        return null;
      } finally {
        inFlight = null;
      }
    })();

    return inFlight;
  };

  void runOnce();

  const timer = setInterval(() => {
    void runOnce();
  }, intervalMs);
  timer.unref();

  return {
    runOnce,
    stop: async () => {
      stopped = true;
      clearInterval(timer);
      if (inFlight) {
        await inFlight;
      }
    },
  };
}
