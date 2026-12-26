import { getAddress, isAddress } from 'ethers';
import {
  BlockchainConnectionError,
  sanitizeBlockchainError,
  withTimeout,
} from '../blockchain/index.js';
import {
  BlockchainTxStatus,
  NonceSyncError,
  TransactionValidationError,
  type NonceDbClient,
  type NonceProviderLike,
} from './types.js';

const DEFAULT_TIMEOUT_MS = 30_000;

export interface SyncNonceParams {
  signerAddress: string;
  provider: NonceProviderLike;
  db?: NonceDbClient;
  chainId?: number;
  timeoutMs?: number;
  rpcUrl?: string;
  extraSecrets?: readonly (string | undefined)[];
}

export type ExecuteWithNonceParams = SyncNonceParams;

export interface NonceExecutionHelpers {
  markSubmitted: (usedNonce: number) => void;
}

function normalizeSignerAddress(signerAddress: unknown): string {
  if (typeof signerAddress !== 'string' || !isAddress(signerAddress.trim())) {
    throw new TransactionValidationError(
      'signerAddress must be a valid Ethereum address.',
      'INVALID_SIGNER_ADDRESS'
    );
  }

  return getAddress(signerAddress.trim());
}

function buildRpcSecrets(
  rpcUrl: string | undefined,
  extraSecrets: readonly (string | undefined)[] | undefined
): string[] {
  const secrets = new Set<string>();

  if (typeof rpcUrl === 'string' && rpcUrl.trim().length > 0) {
    const trimmed = rpcUrl.trim();
    secrets.add(trimmed);
    try {
      const parsed = new URL(trimmed);
      if (parsed.username.length > 0) {
        secrets.add(parsed.username);
      }
      if (parsed.password.length > 0) {
        secrets.add(parsed.password);
      }
    } catch {
      // Keep raw string secret even if URL parsing fails
    }
  }

  if (extraSecrets) {
    for (const secret of extraSecrets) {
      if (typeof secret === 'string' && secret.trim().length > 0) {
        secrets.add(secret.trim());
      }
    }
  }

  return Array.from(secrets);
}

export class NonceManager {
  private readonly queues = new Map<string, Promise<void>>();
  private readonly nextNonceByAddress = new Map<string, number>();

  async withAddressLock<T>(
    signerAddress: string,
    fn: () => Promise<T>
  ): Promise<T> {
    const address = normalizeSignerAddress(signerAddress);

    const previous = this.queues.get(address) ?? Promise.resolve();
    let releaseCurrent!: () => void;
    const current = new Promise<void>((resolve) => {
      releaseCurrent = resolve;
    });

    const tail = previous.then(
      () => current,
      () => current
    );
    this.queues.set(address, tail);

    await previous;
    try {
      return await fn();
    } finally {
      releaseCurrent();
      if (this.queues.get(address) === tail) {
        this.queues.delete(address);
      }
    }
  }

  async syncNextNonce(params: SyncNonceParams): Promise<number> {
    const address = normalizeSignerAddress(params.signerAddress);

    if (
      params.chainId !== undefined &&
      (typeof params.chainId !== 'number' ||
        !Number.isSafeInteger(params.chainId) ||
        params.chainId <= 0)
    ) {
      throw new TransactionValidationError(
        'chainId must be a positive safe integer.',
        'INVALID_CHAIN_ID'
      );
    }

    const timeoutMs = params.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    if (
      typeof timeoutMs !== 'number' ||
      !Number.isSafeInteger(timeoutMs) ||
      timeoutMs <= 0
    ) {
      throw new TransactionValidationError(
        'timeoutMs must be a positive safe integer.',
        'INVALID_TIMEOUT_MS'
      );
    }

    const secrets = buildRpcSecrets(params.rpcUrl, params.extraSecrets);

    let onChainPending: number;
    try {
      onChainPending = await withTimeout(
        params.provider.getTransactionCount(address, 'pending'),
        timeoutMs,
        'getTransactionCount'
      );
    } catch (error) {
      const sanitized = sanitizeBlockchainError(
        error,
        `Failed to query pending nonce for ${address}`,
        secrets
      );
      const code =
        error instanceof BlockchainConnectionError
          ? error.code
          : (sanitized as Error & { code?: string }).code;
      throw new NonceSyncError(sanitized.message, code, address);
    }

    if (
      typeof onChainPending !== 'number' ||
      !Number.isSafeInteger(onChainPending) ||
      onChainPending < 0
    ) {
      throw new NonceSyncError(
        `Provider returned an invalid pending nonce for ${address}.`,
        'INVALID_NONCE',
        address
      );
    }

    let dbNext = 0;
    if (params.db !== undefined) {
      const activeRows = await params.db.blockchainTransaction.findMany({
        where: {
          signerAddress: address,
          ...(params.chainId !== undefined ? { chainId: params.chainId } : {}),
          status: {
            in: [BlockchainTxStatus.PENDING, BlockchainTxStatus.BROADCAST],
          },
          nonce: { not: null },
        },
      });

      let maxActiveNonce = -1;
      for (const row of activeRows) {
        if (row.signerAddress.toLowerCase() !== address.toLowerCase()) {
          continue;
        }
        if (params.chainId !== undefined && row.chainId !== params.chainId) {
          continue;
        }
        if (
          row.status !== BlockchainTxStatus.PENDING &&
          row.status !== BlockchainTxStatus.BROADCAST
        ) {
          continue;
        }
        if (
          typeof row.nonce === 'number' &&
          Number.isSafeInteger(row.nonce) &&
          row.nonce >= 0 &&
          row.nonce > maxActiveNonce
        ) {
          maxActiveNonce = row.nonce;
        }
      }

      dbNext = maxActiveNonce + 1;
    }

    const cachedNext = this.nextNonceByAddress.get(address) ?? 0;
    return Math.max(onChainPending, dbNext, cachedNext);
  }

  async executeWithNonce<T>(
    params: ExecuteWithNonceParams,
    fn: (nonce: number, helpers: NonceExecutionHelpers) => Promise<T>
  ): Promise<T> {
    const address = normalizeSignerAddress(params.signerAddress);

    return this.withAddressLock(address, async () => {
      const nonce = await this.syncNextNonce({
        ...params,
        signerAddress: address,
      });

      let submitted = false;
      const helpers: NonceExecutionHelpers = {
        markSubmitted: (usedNonce: number) => {
          submitted = true;
          const validUsed =
            typeof usedNonce === 'number' &&
            Number.isSafeInteger(usedNonce) &&
            usedNonce >= 0
              ? usedNonce
              : nonce;
          this.nextNonceByAddress.set(address, validUsed + 1);
        },
      };

      try {
        return await fn(nonce, helpers);
      } catch (error) {
        if (!submitted) {
          this.nextNonceByAddress.delete(address);
        }
        throw error;
      }
    });
  }

  resetAddress(signerAddress: string): void {
    const address = normalizeSignerAddress(signerAddress);
    this.nextNonceByAddress.delete(address);
  }

  clear(): void {
    this.nextNonceByAddress.clear();
  }
}

export function createNonceManager(): NonceManager {
  return new NonceManager();
}
