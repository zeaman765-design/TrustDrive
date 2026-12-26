import {
  Interface,
  getAddress,
  isAddress,
  type FunctionFragment,
  type Provider,
} from 'ethers';
import { env, type Env } from '../config/env.js';
import { prisma } from '../lib/prisma.js';
import {
  BlockchainConfigError,
  BlockchainConnectionError,
  TRUSTDRIVE_LICENSING_ABI,
  assertOperationalRole,
  createJsonRpcProvider,
  createRoleTrustDriveContract,
  resolveContractAddress,
  sanitizeBlockchainError,
  withTimeout,
} from '../blockchain/index.js';
import {
  acquireIdempotentTransaction,
  validateIdempotencyKey,
} from './idempotency.js';
import { NonceManager, createNonceManager } from './nonceManager.js';
import {
  BlockchainTxStatus,
  TransactionBroadcastError,
  TransactionValidationError,
  collectEnvSecrets,
  type BlockchainTransactionRecord,
  type ContractRunnerLike,
  type OperationalBlockchainRole,
  type RoleContractLike,
  type SenderProviderLike,
  type TransactionResponseLike,
  type TransactionsDbClient,
} from './types.js';

const DEFAULT_TIMEOUT_MS = 30_000;
const TX_HASH_REGEX = /^0x[0-9a-fA-F]{64}$/;
const TRUSTDRIVE_INTERFACE = new Interface(TRUSTDRIVE_LICENSING_ABI);
const defaultNonceManager = createNonceManager();

export interface TxCallOverrides {
  gasLimit?: bigint | number;
  maxFeePerGas?: bigint;
  maxPriorityFeePerGas?: bigint;
  gasPrice?: bigint;
  value?: bigint;
}

export interface SendRoleTransactionInput {
  idempotencyKey: string;
  role: OperationalBlockchainRole;
  action: string;
  args?: readonly unknown[];
  overrides?: TxCallOverrides;
  requestPayload?: unknown;
  submittedByUserId?: string | null;
  licenseId?: string | null;
  chainId?: number;
  contractAddress?: string;
}

export interface SendRoleTransactionDeps {
  db?: TransactionsDbClient;
  nonceManager?: NonceManager;
  contract?: RoleContractLike;
  provider?: SenderProviderLike;
  signerAddress?: string;
  chainId?: number;
  env?: Partial<Env>;
  rpcUrl?: string;
  timeoutMs?: number;
  clock?: () => Date;
}

export interface SendRoleTransactionResult {
  transaction: BlockchainTransactionRecord;
  deduplicated: boolean;
  txHash: string | null;
  nonce: number | null;
}

function validateMutatingAction(rawAction: unknown): string {
  if (typeof rawAction !== 'string' || rawAction.trim().length === 0) {
    throw new TransactionValidationError(
      'action must be a non-empty string.',
      'INVALID_ACTION'
    );
  }

  const action = rawAction.trim();
  let fragment: FunctionFragment | null = null;
  try {
    fragment = TRUSTDRIVE_INTERFACE.getFunction(action);
  } catch {
    fragment = null;
  }

  if (
    fragment === null ||
    fragment.stateMutability === 'view' ||
    fragment.stateMutability === 'pure'
  ) {
    throw new TransactionValidationError(
      `Action '${action}' is not a mutating TrustDriveLicensing contract method.`,
      'INVALID_ACTION'
    );
  }

  return action;
}

function isSenderProviderLike(value: unknown): value is SenderProviderLike {
  return (
    value !== null &&
    typeof value === 'object' &&
    typeof (value as SenderProviderLike).getTransactionCount === 'function'
  );
}

async function resolveSignerAddress(
  deps: SendRoleTransactionDeps | undefined,
  contract: RoleContractLike,
  extraSecrets: readonly string[]
): Promise<string> {
  const runner = contract.runner as ContractRunnerLike | null | undefined;
  let candidate: unknown = deps?.signerAddress;

  if (candidate === undefined && runner && typeof runner === 'object') {
    if (typeof runner.address === 'string') {
      candidate = runner.address;
    } else if (typeof runner.getAddress === 'function') {
      try {
        candidate = await runner.getAddress();
      } catch (error) {
        const sanitized = sanitizeBlockchainError(
          error,
          'Failed to resolve signer address from contract runner',
          extraSecrets
        );
        throw new BlockchainConfigError(sanitized.message);
      }
    }
  }

  if (typeof candidate !== 'string' || !isAddress(candidate.trim())) {
    throw new BlockchainConfigError(
      'Signer address could not be resolved from contract runner or deps.signerAddress.'
    );
  }

  return getAddress(candidate.trim());
}

function extractSafeErrorCode(
  error: unknown,
  fallbackCode: string
): string {
  if (error !== null && typeof error === 'object' && 'code' in error) {
    const code = (error as { code?: unknown }).code;
    if (typeof code === 'string' && /^[A-Za-z0-9_]+$/.test(code)) {
      return code;
    }
  }
  return fallbackCode;
}

export async function sendRoleTransaction(
  input: SendRoleTransactionInput,
  deps?: SendRoleTransactionDeps
): Promise<SendRoleTransactionResult> {
  assertOperationalRole(input.role);
  const idempotencyKey = validateIdempotencyKey(input.idempotencyKey);
  const action = validateMutatingAction(input.action);

  const sourceEnv: Partial<Env> = deps?.env !== undefined ? deps.env : env;
  const rawTimeoutMs =
    deps?.timeoutMs ?? sourceEnv.blockchainTxTimeoutMs ?? DEFAULT_TIMEOUT_MS;
  if (
    typeof rawTimeoutMs !== 'number' ||
    !Number.isSafeInteger(rawTimeoutMs) ||
    rawTimeoutMs <= 0
  ) {
    throw new TransactionValidationError(
      'timeoutMs must be a positive safe integer.',
      'INVALID_TIMEOUT_MS'
    );
  }
  const timeoutMs = rawTimeoutMs;

  const db = deps?.db ?? prisma;
  const nonceManager = deps?.nonceManager ?? defaultNonceManager;
  const clock = deps?.clock ?? (() => new Date());

  let ownedProvider: SenderProviderLike | undefined;
  try {
    let provider: SenderProviderLike;
    let contract: RoleContractLike;
    let contractAddress: string;

    if (deps?.contract !== undefined) {
      contract = deps.contract;
      const runnerProvider = (
        contract.runner as ContractRunnerLike | null | undefined
      )?.provider;
      const resolvedProvider = deps.provider ?? runnerProvider;

      if (!isSenderProviderLike(resolvedProvider)) {
        throw new BlockchainConfigError(
          'A provider implementing getTransactionCount is required to send role transactions.'
        );
      }
      provider = resolvedProvider;

      let rawContractAddr: unknown;
      try {
        rawContractAddr = await withTimeout(
          contract.getAddress(),
          timeoutMs,
          'contract.getAddress'
        );
      } catch (error) {
        if (error instanceof BlockchainConnectionError) {
          throw error;
        }
        const sanitized = sanitizeBlockchainError(
          error,
          'Failed to resolve injected contract address',
          collectEnvSecrets(sourceEnv, deps?.rpcUrl)
        );
        throw new BlockchainConfigError(sanitized.message);
      }

      if (
        typeof rawContractAddr !== 'string' ||
        !isAddress(rawContractAddr.trim())
      ) {
        throw new BlockchainConfigError(
          'Injected contract returned an invalid contract address.'
        );
      }
      contractAddress = getAddress(rawContractAddr.trim());

      if (input.contractAddress !== undefined) {
        if (
          typeof input.contractAddress !== 'string' ||
          !isAddress(input.contractAddress.trim())
        ) {
          throw new TransactionValidationError(
            'contractAddress must be a valid Ethereum address.',
            'INVALID_ADDRESS'
          );
        }
        const expectedAddress = getAddress(input.contractAddress.trim());
        if (expectedAddress.toLowerCase() !== contractAddress.toLowerCase()) {
          throw new TransactionValidationError(
            'Provided contractAddress does not match injected contract address.',
            'CONTRACT_ADDRESS_MISMATCH'
          );
        }
      }
    } else {
      contractAddress = resolveContractAddress(input.contractAddress, sourceEnv);

      if (deps?.provider !== undefined) {
        if (!isSenderProviderLike(deps.provider)) {
          throw new BlockchainConfigError(
            'Provided provider must implement getTransactionCount.'
          );
        }
        provider = deps.provider;
      } else {
        ownedProvider = createJsonRpcProvider({
          rpcUrl: deps?.rpcUrl,
          timeoutMs,
          env: sourceEnv,
        });
        provider = ownedProvider;
      }

      contract = createRoleTrustDriveContract(input.role, {
        contractAddress,
        provider: provider as unknown as Provider,
        env: sourceEnv,
        timeoutMs,
      }) as unknown as RoleContractLike;
    }

    const runnerPrivateKey = (
      contract.runner as ContractRunnerLike | null | undefined
    )?.privateKey;
    const extraSecrets = collectEnvSecrets(sourceEnv, deps?.rpcUrl);
    if (
      typeof runnerPrivateKey === 'string' &&
      runnerPrivateKey.trim().length > 0
    ) {
      extraSecrets.push(runnerPrivateKey.trim());
    }

    const signerAddress = await resolveSignerAddress(
      deps,
      contract,
      extraSecrets
    );

    let chainId = input.chainId ?? deps?.chainId ?? sourceEnv.blockchainChainId;
    if (chainId === undefined && typeof provider.getNetwork === 'function') {
      try {
        const network = await withTimeout(
          provider.getNetwork(),
          timeoutMs,
          'getNetwork'
        );
        chainId = Number(network.chainId);
      } catch (error) {
        if (error instanceof BlockchainConnectionError) {
          throw error;
        }
        const sanitized = sanitizeBlockchainError(
          error,
          'Failed to resolve blockchain chainId from provider',
          extraSecrets
        );
        throw new BlockchainConnectionError(
          sanitized.message,
          (sanitized as Error & { code?: string }).code
        );
      }
    }

    if (
      typeof chainId !== 'number' ||
      !Number.isSafeInteger(chainId) ||
      chainId <= 0
    ) {
      throw new BlockchainConfigError(
        'Blockchain chainId must be a positive safe integer.'
      );
    }

    const acquired = await acquireIdempotentTransaction(db, {
      idempotencyKey,
      signerRole: input.role,
      signerAddress,
      contractAddress,
      chainId,
      action,
      requestPayload: input.requestPayload,
      submittedByUserId: input.submittedByUserId,
      licenseId: input.licenseId,
    });

    if (acquired.status === 'existing') {
      return {
        transaction: acquired.record,
        deduplicated: true,
        txHash: acquired.record.txHash,
        nonce: acquired.record.nonce,
      };
    }

    const reserved = acquired.record;

    return await nonceManager.executeWithNonce(
      {
        signerAddress,
        provider,
        db,
        chainId,
        timeoutMs,
        rpcUrl: deps?.rpcUrl,
        extraSecrets,
      },
      async (assignedNonce, nonceHelpers) => {
        const method = contract[action];
        if (typeof method !== 'function') {
          const message = `Contract does not implement mutating method '${action}'.`;
          try {
            await db.blockchainTransaction.update({
              where: { id: reserved.id },
              data: {
                status: BlockchainTxStatus.FAILED,
                lastErrorCode: 'INVALID_ACTION',
                lastErrorMessage: message,
                retryCount: reserved.retryCount + 1,
              },
            });
          } catch {
            // Preserve validation failure even if DB status recording fails
          }
          throw new TransactionValidationError(message, 'INVALID_ACTION');
        }

        let txResponse: TransactionResponseLike;
        try {
          const callArgs = [
            ...(input.args ?? []),
            { ...(input.overrides ?? {}), nonce: assignedNonce },
          ];
          const response = await withTimeout(
            (
              method as (...args: unknown[]) => Promise<TransactionResponseLike>
            ).apply(contract, callArgs),
            timeoutMs,
            `broadcast:${action}`
          );

          if (
            !response ||
            typeof response.hash !== 'string' ||
            !TX_HASH_REGEX.test(response.hash)
          ) {
            throw Object.assign(
              new Error(
                'Contract broadcast did not return a valid 32-byte transaction hash.'
              ),
              { code: 'INVALID_TX_HASH' }
            );
          }

          txResponse = response;
        } catch (error) {
          const sanitized = sanitizeBlockchainError(
            error,
            `Failed to broadcast transaction '${action}' for role ${input.role}`,
            extraSecrets
          );
          const safeCode = extractSafeErrorCode(sanitized, 'BROADCAST_FAILED');

          try {
            await db.blockchainTransaction.update({
              where: { id: reserved.id },
              data: {
                status: BlockchainTxStatus.FAILED,
                lastErrorCode: safeCode,
                lastErrorMessage: sanitized.message,
                retryCount: reserved.retryCount + 1,
              },
            });
          } catch {
            // Preserve sanitized broadcast error even if failure persistence errors
          }

          throw new TransactionBroadcastError(
            sanitized.message,
            safeCode,
            reserved.id
          );
        }

        nonceHelpers.markSubmitted(assignedNonce);

        const submittedNonce =
          typeof txResponse.nonce === 'number' &&
          Number.isSafeInteger(txResponse.nonce) &&
          txResponse.nonce >= 0
            ? txResponse.nonce
            : assignedNonce;

        try {
          const updated = await db.blockchainTransaction.update({
            where: { id: reserved.id },
            data: {
              status: BlockchainTxStatus.BROADCAST,
              txHash: txResponse.hash,
              nonce: submittedNonce,
              broadcastAt: clock(),
            },
          });

          return {
            transaction: updated,
            deduplicated: false,
            txHash: updated.txHash,
            nonce: updated.nonce,
          };
        } catch (dbError) {
          const sanitizedDbError = sanitizeBlockchainError(
            dbError,
            `Transaction broadcast succeeded (txHash=${txResponse.hash}, nonce=${submittedNonce}) for transaction '${reserved.id}', but failed to persist BROADCAST status`,
            extraSecrets
          );
          const safeCode = extractSafeErrorCode(
            sanitizedDbError,
            'POST_BROADCAST_DB_ERROR'
          );

          throw new TransactionBroadcastError(
            sanitizedDbError.message,
            safeCode,
            reserved.id
          );
        }
      }
    );
  } finally {
    ownedProvider?.destroy?.();
  }
}
