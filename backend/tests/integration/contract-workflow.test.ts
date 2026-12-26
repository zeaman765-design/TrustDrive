import { randomBytes } from 'node:crypto';
import { ethers } from 'ethers';
import { describe, expect, it } from 'vitest';
import { TRUSTDRIVE_LICENSING_ABI } from '../../src/blockchain/abi/TrustDriveLicensing.js';
import {
  BlockchainTxStatus,
  NonceManager,
  OperationalRole,
  processContractEvents,
  sendRoleTransaction,
  syncTransactionReceipt,
} from '../../src/transactions/index.js';
import { createInMemoryIntegrationDb } from './helpers/dbHarness.js';
import { TEST_CONTRACT_ADDRESS } from './helpers/roleFixtures.js';

describe('Contract Workflow Integration — ABI, Nonces, Reverts & Events', () => {
  it('synced TrustDriveLicensing ABI exposes all required backend functions and events', () => {
    const iface = ethers.Interface.from(TRUSTDRIVE_LICENSING_ABI);

    const requiredFunctions = [
      'startInitialCycle',
      'startRenewalCycle',
      'startReapplicationCycle',
      'cancelQualificationCycle',
      'recordTrainingCompletion',
      'recordExamResult',
      'issueLicense',
      'renewLicense',
      'issueReappliedLicense',
      'suspendLicense',
      'reinstateLicense',
      'revokeLicense',
      'verifyLicense',
      'logVerification',
    ];

    for (const fnName of requiredFunctions) {
      expect(iface.getFunction(fnName)).not.toBeNull();
    }

    const requiredEvents = [
      'CycleStarted',
      'CycleCancelled',
      'TrainingCompleted',
      'ExamResultRecorded',
      'LicenseIssued',
      'LicenseStatusChanged',
      'LicenseVerified',
    ];

    for (const evName of requiredEvents) {
      expect(iface.getEvent(evName)).not.toBeNull();
    }
  });

  it('serializes concurrent submissions for the same role with strictly increasing nonces', async () => {
    const db = createInMemoryIntegrationDb();
    const signerAddress = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
    const observedNonces: number[] = [];

    const mockProvider = {
      async getTransactionCount() {
        return 5;
      },
      async getTransactionReceipt() {
        return null;
      },
    };

    const nonceManager = new NonceManager();

    const makeDeps = () => ({
      db: db as unknown as Parameters<typeof sendRoleTransaction>[0]['db'],
      provider: mockProvider as unknown as Parameters<typeof sendRoleTransaction>[0]['provider'],
      nonceManager,
      contract: {
        target: TEST_CONTRACT_ADDRESS,
        async getAddress() {
          return TEST_CONTRACT_ADDRESS;
        },
        async startInitialCycle(_appId: string, _cat: number, overrides?: { nonce?: number }) {
          const n = overrides?.nonce ?? -1;
          observedNonces.push(n);
          await new Promise((r) => setTimeout(r, 10));
          return {
            hash: `0x${randomBytes(32).toString('hex')}`,
            nonce: n,
          };
        },
      },
    });

    const results = await Promise.all([
      sendRoleTransaction(
        {
          idempotencyKey: 'concurrent-tx-1',
          role: OperationalRole.LICENSING_AUTHORITY,
          action: 'startInitialCycle',
          args: [`0x${randomBytes(32).toString('hex')}`, 2],
        },
        {
          ...makeDeps(),
          signerAddress,
          contractAddress: TEST_CONTRACT_ADDRESS,
          chainId: 31337,
        }
      ),
      sendRoleTransaction(
        {
          idempotencyKey: 'concurrent-tx-2',
          role: OperationalRole.LICENSING_AUTHORITY,
          action: 'startInitialCycle',
          args: [`0x${randomBytes(32).toString('hex')}`, 2],
        },
        {
          ...makeDeps(),
          signerAddress,
          contractAddress: TEST_CONTRACT_ADDRESS,
          chainId: 31337,
        }
      ),
      sendRoleTransaction(
        {
          idempotencyKey: 'concurrent-tx-3',
          role: OperationalRole.LICENSING_AUTHORITY,
          action: 'startInitialCycle',
          args: [`0x${randomBytes(32).toString('hex')}`, 2],
        },
        {
          ...makeDeps(),
          signerAddress,
          contractAddress: TEST_CONTRACT_ADDRESS,
          chainId: 31337,
        }
      ),
    ]);

    expect(observedNonces).toEqual([5, 6, 7]);
    expect(results.every((r) => r.transaction.status === BlockchainTxStatus.BROADCAST)).toBe(
      true
    );
  });

  it('transitions reverted on-chain receipt (status === 0) to FAILED', async () => {
    const db = createInMemoryIntegrationDb();
    const txHash = `0x${randomBytes(32).toString('hex')}`;

    const tx = await db.blockchainTransaction.create({
      data: {
        idempotencyKey: 'reverted-tx-001',
        signerRole: OperationalRole.LICENSING_AUTHORITY,
        signerAddress: '0x70997970C51812dc3A010C7d01b50e0d17dc79C8',
        contractAddress: TEST_CONTRACT_ADDRESS,
        chainId: 31337,
        action: 'issueLicense',
        txHash,
        nonce: 1,
        status: BlockchainTxStatus.BROADCAST,
      },
    });

    const mockProvider = {
      async getTransactionReceipt() {
        return {
          hash: txHash,
          status: 0,
          blockNumber: 42,
          blockHash: `0x${randomBytes(32).toString('hex')}`,
          gasUsed: 55000n,
          logs: [],
        };
      },
      async getBlockNumber() {
        return 45;
      },
    };

    const synced = await syncTransactionReceipt(
      db as unknown as Parameters<typeof syncTransactionReceipt>[0],
      mockProvider as unknown as Parameters<typeof syncTransactionReceipt>[1],
      tx.id,
      { targetConfirmations: 1 }
    );

    expect(synced.transaction.status).toBe(BlockchainTxStatus.FAILED);
    expect(synced.transaction.lastErrorCode).toBe('EXECUTION_REVERTED');
  });

  it('decodes TrustDriveLicensing logs, prevents replay duplicates, and advances BlockchainSyncState', async () => {
    const db = createInMemoryIntegrationDb();
    const iface = ethers.Interface.from(TRUSTDRIVE_LICENSING_ABI);
    const applicantId = `0x${randomBytes(32).toString('hex')}`;
    const authority = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';

    const encoded = iface.encodeEventLog(
      iface.getEvent('CycleStarted')!,
      [applicantId, 2, 1n, 1, ethers.ZeroHash, authority, 1735200000n]
    );

    const txHash = `0x${randomBytes(32).toString('hex')}`;
    const blockHash = `0x${randomBytes(32).toString('hex')}`;

    const mockProvider = {
      async getLogs() {
        return [
          {
            transactionHash: txHash,
            index: 0,
            blockNumber: 15,
            blockHash,
            address: TEST_CONTRACT_ADDRESS,
            topics: [...encoded.topics],
            data: encoded.data,
          },
        ];
      },
      async getBlock() {
        return { number: 15, hash: blockHash };
      },
    };

    const first = await processContractEvents({
      db: db as unknown as NonNullable<Parameters<typeof processContractEvents>[0]['db']>,
      provider: mockProvider as unknown as NonNullable<
        Parameters<typeof processContractEvents>[0]['provider']
      >,
      chainId: 31337,
      contractAddress: TEST_CONTRACT_ADDRESS,
      env: {
        trustDriveContractAddress: TEST_CONTRACT_ADDRESS,
        blockchainChainId: 31337,
      },
      fromBlock: 15,
      toBlock: 15,
    });

    expect(first.insertedCount).toBe(1);
    expect(first.duplicateCount).toBe(0);
    expect(first.lastProcessedBlock).toBe(15n);

    // Replay same block range — must skip duplicate without error
    const replay = await processContractEvents({
      db: db as unknown as NonNullable<Parameters<typeof processContractEvents>[0]['db']>,
      provider: mockProvider as unknown as NonNullable<
        Parameters<typeof processContractEvents>[0]['provider']
      >,
      chainId: 31337,
      contractAddress: TEST_CONTRACT_ADDRESS,
      env: {
        trustDriveContractAddress: TEST_CONTRACT_ADDRESS,
        blockchainChainId: 31337,
      },
      fromBlock: 15,
      toBlock: 15,
    });

    expect(replay.insertedCount).toBe(0);
    expect(replay.duplicateCount).toBe(1);

    const syncState = await db.blockchainSyncState.findUnique({
      where: {
        chainId_contractAddress: {
          chainId: 31337,
          contractAddress: TEST_CONTRACT_ADDRESS,
        },
      },
    });
    expect(syncState?.lastProcessedBlock).toBe(15n);
    expect(syncState?.lastProcessedBlockHash).toBe(blockHash);
  });
});
