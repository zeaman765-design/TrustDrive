import { getAddress } from 'ethers';
import { describe, expect, it, vi } from 'vitest';
import {
  NonceManager,
  createNonceManager,
} from '../src/transactions/nonceManager.js';
import {
  BlockchainTxStatus,
  NonceSyncError,
  OperationalRole,
  TransactionValidationError,
  type BlockchainTransactionRecord,
  type NonceDbClient,
  type NonceProviderLike,
} from '../src/transactions/types.js';

const RAW_SIGNER_A = '0x5aaeb6053f3e94c9b9a09f33669435e7ef1beaed';
const CHECKSUM_SIGNER_A = getAddress(RAW_SIGNER_A);
const SIGNER_B = getAddress('0xfb6916095ca1df60bb79ce92ce3ea74c37c5d359');
const CONTRACT_ADDR = getAddress('0x1111111111111111111111111111111111111111');

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function makeTxRecord(
  overrides: Partial<BlockchainTransactionRecord> = {}
): BlockchainTransactionRecord {
  const now = new Date('2026-12-26T08:00:00.000Z');
  return {
    id: 'tx-row-1',
    idempotencyKey: 'idem-1',
    signerRole: OperationalRole.LICENSING_AUTHORITY,
    signerAddress: CHECKSUM_SIGNER_A,
    contractAddress: CONTRACT_ADDR,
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

describe('Phase 3 M1: NonceManager per-address FIFO serialization & concurrency', () => {
  it('serializes concurrent executeWithNonce calls for the same address FIFO with monotonic nonces under staggered delays', async () => {
    const manager = createNonceManager();
    expect(manager).toBeInstanceOf(NonceManager);

    let onChainPending = 5;
    const rpcDelays = [25, 5, 15, 2];
    let rpcCallIndex = 0;

    const provider: NonceProviderLike = {
      getTransactionCount: vi.fn(async () => {
        const currentDelay = rpcDelays[rpcCallIndex] ?? 0;
        rpcCallIndex += 1;
        await delay(currentDelay);
        return onChainPending;
      }),
    };

    const executionOrder: number[] = [];
    const assignedNonces: number[] = [];
    let activeInCriticalSection = 0;
    let maxConcurrencyObserved = 0;

    const workDelays = [30, 5, 15, 1];
    const addresses = [
      RAW_SIGNER_A,
      CHECKSUM_SIGNER_A,
      RAW_SIGNER_A.toUpperCase().replace('0X', '0x'),
      CHECKSUM_SIGNER_A,
    ];

    const results = await Promise.all(
      addresses.map((addr, index) =>
        manager.executeWithNonce(
          { signerAddress: addr, provider },
          async (nonce, helpers) => {
            activeInCriticalSection += 1;
            maxConcurrencyObserved = Math.max(
              maxConcurrencyObserved,
              activeInCriticalSection
            );
            executionOrder.push(index);
            assignedNonces.push(nonce);

            await delay(workDelays[index] ?? 0);

            helpers.markSubmitted(nonce);
            // Simulate RPC node lagging behind on some calls, catching up on others
            if (index === 2) {
              onChainPending = 7;
            }
            activeInCriticalSection -= 1;
            return { index, nonce };
          }
        )
      )
    );

    expect(maxConcurrencyObserved).toBe(1);
    expect(executionOrder).toEqual([0, 1, 2, 3]);
    expect(assignedNonces).toEqual([5, 6, 7, 8]);
    expect(results).toEqual([
      { index: 0, nonce: 5 },
      { index: 1, nonce: 6 },
      { index: 2, nonce: 7 },
      { index: 3, nonce: 8 },
    ]);
  });

  it('executes distinct operational role addresses concurrently without blocking each other', async () => {
    const manager = createNonceManager();
    const provider: NonceProviderLike = {
      getTransactionCount: vi.fn(async (address: string) =>
        address === CHECKSUM_SIGNER_A ? 10 : 20
      ),
    };

    let releaseSignerA!: () => void;
    const signerAGate = new Promise<void>((resolve) => {
      releaseSignerA = resolve;
    });
    let markSignerAEntered!: () => void;
    const signerAEntered = new Promise<void>((resolve) => {
      markSignerAEntered = resolve;
    });

    const events: string[] = [];

    const taskA = manager.executeWithNonce(
      { signerAddress: CHECKSUM_SIGNER_A, provider },
      async (nonce, helpers) => {
        events.push(`A:start:${nonce}`);
        markSignerAEntered();
        await signerAGate;
        helpers.markSubmitted(nonce);
        events.push(`A:end:${nonce}`);
        return nonce;
      }
    );

    await signerAEntered;

    const taskB = manager.executeWithNonce(
      { signerAddress: SIGNER_B, provider },
      async (nonce, helpers) => {
        events.push(`B:start:${nonce}`);
        helpers.markSubmitted(nonce);
        events.push(`B:end:${nonce}`);
        return nonce;
      }
    );

    const nonceB = await taskB;
    expect(nonceB).toBe(20);
    expect(events).toEqual(['A:start:10', 'B:start:20', 'B:end:20']);

    releaseSignerA();
    const nonceA = await taskA;
    expect(nonceA).toBe(10);
    expect(events).toEqual([
      'A:start:10',
      'B:start:20',
      'B:end:20',
      'A:end:10',
    ]);
  });
});

describe('Phase 3 M1: NonceManager syncNextNonce & DB/cache reconciliation', () => {
  it('computes Math.max(onChainPending, dbNext, cachedNext) and handles active nonce: 0 -> dbNext: 1', async () => {
    const manager = createNonceManager();

    const providerZero: NonceProviderLike = {
      getTransactionCount: vi.fn(async () => 0),
    };

    // Empty DB + onChainPending 0 => 0
    const emptyDb: NonceDbClient = {
      blockchainTransaction: {
        findMany: vi.fn(async () => []),
      },
    };
    expect(
      await manager.syncNextNonce({
        signerAddress: CHECKSUM_SIGNER_A,
        provider: providerZero,
        db: emptyDb,
        chainId: 31337,
      })
    ).toBe(0);

    // Active nonce: 0 in DB + onChainPending 0 => dbNext 1
    const dbWithNonceZero: NonceDbClient = {
      blockchainTransaction: {
        findMany: vi.fn(async () => [
          makeTxRecord({
            signerAddress: CHECKSUM_SIGNER_A,
            status: BlockchainTxStatus.PENDING,
            nonce: 0,
            chainId: 31337,
          }),
        ]),
      },
    };
    expect(
      await manager.syncNextNonce({
        signerAddress: CHECKSUM_SIGNER_A,
        provider: providerZero,
        db: dbWithNonceZero,
        chainId: 31337,
      })
    ).toBe(1);

    // Active DB max nonce 4 => dbNext 5 beats onChainPending 2
    const dbWithMaxFour: NonceDbClient = {
      blockchainTransaction: {
        findMany: vi.fn(async () => [
          makeTxRecord({
            id: 'tx-2',
            status: BlockchainTxStatus.BROADCAST,
            nonce: 4,
            chainId: 31337,
          }),
        ]),
      },
    };
    expect(
      await manager.syncNextNonce({
        signerAddress: CHECKSUM_SIGNER_A,
        provider: { getTransactionCount: vi.fn(async () => 2) },
        db: dbWithMaxFour,
        chainId: 31337,
      })
    ).toBe(5);

    // onChainPending 9 beats dbNext 5
    expect(
      await manager.syncNextNonce({
        signerAddress: CHECKSUM_SIGNER_A,
        provider: { getTransactionCount: vi.fn(async () => 9) },
        db: dbWithMaxFour,
        chainId: 31337,
      })
    ).toBe(9);

    // cachedNext 11 beats onChainPending 9 and dbNext 5
    await manager.executeWithNonce(
      {
        signerAddress: CHECKSUM_SIGNER_A,
        provider: { getTransactionCount: vi.fn(async () => 10) },
      },
      async (nonce, helpers) => {
        expect(nonce).toBe(10);
        helpers.markSubmitted(nonce);
      }
    );

    expect(
      await manager.syncNextNonce({
        signerAddress: CHECKSUM_SIGNER_A,
        provider: { getTransactionCount: vi.fn(async () => 9) },
        db: dbWithMaxFour,
        chainId: 31337,
      })
    ).toBe(11);
  });

  it('scopes DB query by chainId and signerAddress and ignores non-active statuses', async () => {
    const manager = createNonceManager();
    const findMany = vi.fn(async () => [
      // Wrong chainId (should be filtered out defensively)
      makeTxRecord({
        id: 'other-chain',
        chainId: 11155111,
        nonce: 99,
        status: BlockchainTxStatus.BROADCAST,
      }),
      // Wrong signer (should be filtered out defensively)
      makeTxRecord({
        id: 'other-signer',
        signerAddress: SIGNER_B,
        chainId: 31337,
        nonce: 88,
        status: BlockchainTxStatus.PENDING,
      }),
      // Non-active statuses (should be ignored)
      makeTxRecord({
        id: 'confirmed',
        chainId: 31337,
        nonce: 77,
        status: BlockchainTxStatus.CONFIRMED,
      }),
      makeTxRecord({
        id: 'failed',
        chainId: 31337,
        nonce: 66,
        status: BlockchainTxStatus.FAILED,
      }),
      // Active matching row
      makeTxRecord({
        id: 'active',
        signerAddress: RAW_SIGNER_A,
        chainId: 31337,
        nonce: 3,
        status: BlockchainTxStatus.BROADCAST,
      }),
    ]);

    const db: NonceDbClient = { blockchainTransaction: { findMany } };
    const provider: NonceProviderLike = {
      getTransactionCount: vi.fn(async () => 2),
    };

    const next = await manager.syncNextNonce({
      signerAddress: RAW_SIGNER_A,
      provider,
      db,
      chainId: 31337,
    });

    expect(next).toBe(4);
    expect(findMany).toHaveBeenCalledWith({
      where: {
        signerAddress: CHECKSUM_SIGNER_A,
        chainId: 31337,
        status: {
          in: [BlockchainTxStatus.PENDING, BlockchainTxStatus.BROADCAST],
        },
        nonce: { not: null },
      },
    });
  });

  it('resets cached nonce on pre-broadcast failure so the next caller re-syncs without skipping or colliding', async () => {
    const manager = createNonceManager();
    const provider: NonceProviderLike = {
      getTransactionCount: vi.fn(async () => 7),
    };

    // First call succeeds -> cachedNext becomes 8
    await manager.executeWithNonce(
      { signerAddress: CHECKSUM_SIGNER_A, provider },
      async (nonce, helpers) => {
        expect(nonce).toBe(7);
        helpers.markSubmitted(nonce);
      }
    );

    // Second call fails BEFORE markSubmitted -> cachedNext (8) must be cleared
    await expect(
      manager.executeWithNonce(
        { signerAddress: CHECKSUM_SIGNER_A, provider },
        async (nonce) => {
          expect(nonce).toBe(8);
          throw new Error('RPC broadcast rejected before mempool');
        }
      )
    ).rejects.toThrow('RPC broadcast rejected before mempool');

    // Next call re-syncs cleanly from onChainPending (7) instead of keeping stale cached 8 or 9
    const recoveredNonce = await manager.executeWithNonce(
      { signerAddress: CHECKSUM_SIGNER_A, provider },
      async (nonce, helpers) => {
        helpers.markSubmitted(nonce);
        return nonce;
      }
    );
    expect(recoveredNonce).toBe(7);

    // Failure AFTER markSubmitted retains cachedNext = 8
    await expect(
      manager.executeWithNonce(
        { signerAddress: CHECKSUM_SIGNER_A, provider },
        async (nonce, helpers) => {
          expect(nonce).toBe(8);
          helpers.markSubmitted(nonce);
          throw new Error('Post-broadcast DB persistence error');
        }
      )
    ).rejects.toThrow('Post-broadcast DB persistence error');

    const afterPostSubmitErr = await manager.syncNextNonce({
      signerAddress: CHECKSUM_SIGNER_A,
      provider,
    });
    expect(afterPostSubmitErr).toBe(9);

    manager.resetAddress(RAW_SIGNER_A);
    expect(
      await manager.syncNextNonce({ signerAddress: CHECKSUM_SIGNER_A, provider })
    ).toBe(7);

    await manager.executeWithNonce(
      { signerAddress: SIGNER_B, provider: { getTransactionCount: vi.fn(async () => 3) } },
      async (nonce, helpers) => {
        helpers.markSubmitted(nonce);
      }
    );
    manager.clear();
    expect(
      await manager.syncNextNonce({
        signerAddress: SIGNER_B,
        provider: { getTransactionCount: vi.fn(async () => 1) },
      })
    ).toBe(1);
  });
});

describe('Phase 3 M1: NonceManager validation & secret sanitization', () => {
  it('validates signerAddress, chainId, timeoutMs, and provider nonce response', async () => {
    const manager = createNonceManager();
    const provider: NonceProviderLike = {
      getTransactionCount: vi.fn(async () => 0),
    };

    await expect(
      manager.withAddressLock('not-an-address', async () => 'ok')
    ).rejects.toThrow(TransactionValidationError);

    await expect(
      manager.syncNextNonce({ signerAddress: 'bad', provider })
    ).rejects.toThrow(TransactionValidationError);

    for (const badChainId of [0, -1, 1.5]) {
      await expect(
        manager.syncNextNonce({
          signerAddress: CHECKSUM_SIGNER_A,
          provider,
          chainId: badChainId,
        })
      ).rejects.toThrow(TransactionValidationError);
    }

    for (const badTimeout of [0, -50, 2.5]) {
      await expect(
        manager.syncNextNonce({
          signerAddress: CHECKSUM_SIGNER_A,
          provider,
          timeoutMs: badTimeout,
        })
      ).rejects.toThrow(TransactionValidationError);
    }

    for (const badNonce of [-1, 1.5, Number.NaN]) {
      await expect(
        manager.syncNextNonce({
          signerAddress: CHECKSUM_SIGNER_A,
          provider: { getTransactionCount: vi.fn(async () => badNonce) },
        })
      ).rejects.toMatchObject({
        name: 'NonceSyncError',
        code: 'INVALID_NONCE',
        signerAddress: CHECKSUM_SIGNER_A,
      });
    }
  });

  it('sanitizes RPC URLs, credentials, and extraSecrets in NonceSyncError on RPC failure or timeout', async () => {
    const manager = createNonceManager();
    const secretRpcUrl =
      'https://rpcuser:SUPER_SECRET_PW@rpc.example.com/v2/SECRET_API_KEY?token=SECRET_QUERY';
    const syntheticPrivateKey = `0x${'ab'.repeat(32)}`;
    const strippedPrivateKey = syntheticPrivateKey.slice(2);

    const failingProvider: NonceProviderLike = {
      getTransactionCount: vi.fn(async () => {
        throw Object.assign(
          new Error(
            `RPC call failed at ${secretRpcUrl} with key ${syntheticPrivateKey} (${strippedPrivateKey})`
          ),
          {
            code: 'SERVER_ERROR',
            fetchRequest: { url: secretRpcUrl },
          }
        );
      }),
    };

    let caughtRpcErr: unknown;
    try {
      await manager.syncNextNonce({
        signerAddress: CHECKSUM_SIGNER_A,
        provider: failingProvider,
        rpcUrl: secretRpcUrl,
        extraSecrets: [syntheticPrivateKey],
      });
    } catch (err) {
      caughtRpcErr = err;
    }

    expect(caughtRpcErr).toBeInstanceOf(NonceSyncError);
    const syncErr = caughtRpcErr as NonceSyncError;
    expect(syncErr.code).toBe('SERVER_ERROR');
    expect(syncErr.signerAddress).toBe(CHECKSUM_SIGNER_A);

    const serialized = JSON.stringify(syncErr);
    for (const secret of [
      'rpcuser',
      'SUPER_SECRET_PW',
      'SECRET_API_KEY',
      'SECRET_QUERY',
      syntheticPrivateKey,
      strippedPrivateKey,
    ]) {
      expect(syncErr.message).not.toContain(secret);
      expect(serialized).not.toContain(secret);
    }

    const hangingProvider: NonceProviderLike = {
      getTransactionCount: vi.fn(
        () =>
          new Promise<number>(() => {
            // Never resolves -> triggers timeout
          })
      ),
    };

    await expect(
      manager.syncNextNonce({
        signerAddress: CHECKSUM_SIGNER_A,
        provider: hangingProvider,
        timeoutMs: 20,
      })
    ).rejects.toMatchObject({
      name: 'NonceSyncError',
      code: 'TIMEOUT',
      signerAddress: CHECKSUM_SIGNER_A,
    });
  });
});
