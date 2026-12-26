import {
  FetchRequest,
  JsonRpcProvider,
  getAddress,
  isAddress,
  type Network,
  type Provider,
} from 'ethers';
import { env, type Env } from '../config/env.js';
import { sanitizeBlockchainError, sanitizeRpcUrl } from './sanitize.js';

const DEFAULT_TIMEOUT_MS = 30_000;
const DEPLOYED_BYTECODE_REGEX = /^0x([0-9a-fA-F]{2})+$/;
const ZERO_BYTECODE_REGEX = /^0x0+$/i;

export class BlockchainConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BlockchainConfigError';
  }
}

export class BlockchainConnectionError extends Error {
  readonly code?: string;

  constructor(message: string, code?: string) {
    super(message);
    this.name = 'BlockchainConnectionError';
    if (code !== undefined) {
      this.code = code;
    }
  }
}

export class BlockchainChainMismatchError extends Error {
  readonly expectedChainId: number;
  readonly actualChainId: bigint;

  constructor(expectedChainId: number, actualChainId: bigint) {
    super(
      `Blockchain chain ID mismatch: expected ${expectedChainId}, connected to ${actualChainId.toString()}.`
    );
    this.name = 'BlockchainChainMismatchError';
    this.expectedChainId = expectedChainId;
    this.actualChainId = actualChainId;
  }
}

export class BlockchainContractNotDeployedError extends Error {
  readonly contractAddress: string;

  constructor(contractAddress: string) {
    super(`No contract bytecode found at address ${contractAddress}.`);
    this.name = 'BlockchainContractNotDeployedError';
    this.contractAddress = contractAddress;
  }
}

export type BlockchainProviderLike = Pick<
  Provider,
  'getNetwork' | 'getCode' | 'getBalance'
> & {
  destroy?: () => void;
};

export interface CreateJsonRpcProviderOptions {
  rpcUrl?: string;
  timeoutMs?: number;
  env?: Partial<Env>;
}

export interface ValidateChainConnectionOptions {
  provider?: BlockchainProviderLike;
  env?: Partial<Env>;
  rpcUrl?: string;
  expectedChainId?: number;
  contractAddress?: string;
  timeoutMs?: number;
}

export interface ChainValidationResult {
  chainId: number;
  contractAddress: string;
  hasCode: true;
  codeByteLength: number;
}

function validateTimeoutMs(timeoutMs: unknown): number {
  if (
    typeof timeoutMs !== 'number' ||
    !Number.isSafeInteger(timeoutMs) ||
    timeoutMs <= 0
  ) {
    throw new BlockchainConfigError(
      'Blockchain timeoutMs must be a positive safe integer.'
    );
  }

  return timeoutMs;
}

function validateHttpRpcUrl(rpcUrl: unknown): string {
  if (typeof rpcUrl !== 'string' || rpcUrl.trim().length === 0) {
    throw new BlockchainConfigError('Blockchain RPC URL is not configured.');
  }

  const trimmed = rpcUrl.trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new BlockchainConfigError('Blockchain RPC URL is invalid.');
  }

  if (parsed.protocol === 'ws:' || parsed.protocol === 'wss:') {
    throw new BlockchainConfigError(
      `Blockchain RPC URL must use http:// or https:// (WebSocket URLs are not supported by JsonRpcProvider: ${sanitizeRpcUrl(trimmed)}).`
    );
  }

  if (
    (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') ||
    parsed.hostname.length === 0 ||
    parsed.origin === 'null'
  ) {
    throw new BlockchainConfigError(
      'Blockchain RPC URL must be a valid http:// or https:// URL.'
    );
  }

  return trimmed;
}

function collectRpcSecrets(rpcUrl: string | undefined): string[] {
  if (typeof rpcUrl !== 'string' || rpcUrl.trim().length === 0) {
    return [];
  }

  const secrets: string[] = [rpcUrl];
  try {
    const parsed = new URL(rpcUrl.trim());
    if (parsed.password.length > 0) {
      secrets.push(parsed.password);
    }
    if (parsed.username.length > 0) {
      secrets.push(parsed.username);
    }
  } catch {
    // Ignore parse errors for non-URL secret strings
  }

  return secrets;
}

export function createJsonRpcProvider(
  options?: CreateJsonRpcProviderOptions
): JsonRpcProvider {
  const sourceEnv: Partial<Env> = options?.env !== undefined ? options.env : env;
  const rawRpcUrl = options?.rpcUrl ?? sourceEnv.blockchainRpcUrl;
  const rawTimeoutMs =
    options?.timeoutMs ?? sourceEnv.blockchainTxTimeoutMs ?? DEFAULT_TIMEOUT_MS;

  const rpcUrl = validateHttpRpcUrl(rawRpcUrl);
  const timeoutMs = validateTimeoutMs(rawTimeoutMs);

  const fetchRequest = new FetchRequest(rpcUrl);
  fetchRequest.timeout = timeoutMs;

  return new JsonRpcProvider(fetchRequest);
}

export async function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  operation: string
): Promise<T> {
  const validTimeoutMs = validateTimeoutMs(timeoutMs);
  const operationLabel =
    typeof operation === 'string' && operation.trim().length > 0
      ? operation.trim()
      : 'operation';

  promise.catch(() => undefined);

  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(
        new BlockchainConnectionError(
          `Blockchain ${operationLabel} timed out after ${validTimeoutMs}ms.`,
          'TIMEOUT'
        )
      );
    }, validTimeoutMs);
  });

  try {
    return await Promise.race([promise, timeoutPromise]);
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}

export async function validateChainConnection(
  options?: ValidateChainConnectionOptions
): Promise<ChainValidationResult> {
  const sourceEnv: Partial<Env> = options?.env !== undefined ? options.env : env;

  const expectedChainId = options?.expectedChainId ?? sourceEnv.blockchainChainId;
  if (
    typeof expectedChainId !== 'number' ||
    !Number.isSafeInteger(expectedChainId) ||
    expectedChainId <= 0
  ) {
    throw new BlockchainConfigError(
      'Expected blockchain chain ID must be a positive safe integer.'
    );
  }

  const rawContractAddress =
    options?.contractAddress ?? sourceEnv.trustdriveContractAddress;
  if (
    typeof rawContractAddress !== 'string' ||
    !isAddress(rawContractAddress.trim())
  ) {
    throw new BlockchainConfigError(
      'TrustDrive contract address is missing or invalid.'
    );
  }
  const normalizedAddress = getAddress(rawContractAddress.trim());

  const timeoutMs = validateTimeoutMs(
    options?.timeoutMs ?? sourceEnv.blockchainTxTimeoutMs ?? DEFAULT_TIMEOUT_MS
  );
  const rpcUrl = options?.rpcUrl ?? sourceEnv.blockchainRpcUrl;
  const extraSecrets = collectRpcSecrets(rpcUrl);

  const ownsProvider = options?.provider === undefined;
  const provider: BlockchainProviderLike =
    options?.provider ??
    createJsonRpcProvider({
      rpcUrl: options?.rpcUrl,
      timeoutMs,
      env: options?.env,
    });

  try {
    let network: Network;
    try {
      network = await withTimeout(provider.getNetwork(), timeoutMs, 'getNetwork');
    } catch (error) {
      if (error instanceof BlockchainConnectionError) {
        throw error;
      }
      const sanitized = sanitizeBlockchainError(
        error,
        'Failed to query blockchain network',
        extraSecrets
      );
      throw new BlockchainConnectionError(
        sanitized.message,
        (sanitized as Error & { code?: string }).code
      );
    }

    if (network.chainId !== BigInt(expectedChainId)) {
      throw new BlockchainChainMismatchError(expectedChainId, network.chainId);
    }

    let code: string;
    try {
      code = await withTimeout(
        provider.getCode(normalizedAddress),
        timeoutMs,
        'getCode'
      );
    } catch (error) {
      if (error instanceof BlockchainConnectionError) {
        throw error;
      }
      const sanitized = sanitizeBlockchainError(
        error,
        `Failed to fetch contract bytecode at ${normalizedAddress}`,
        extraSecrets
      );
      throw new BlockchainConnectionError(
        sanitized.message,
        (sanitized as Error & { code?: string }).code
      );
    }

    if (
      typeof code !== 'string' ||
      !DEPLOYED_BYTECODE_REGEX.test(code) ||
      ZERO_BYTECODE_REGEX.test(code)
    ) {
      throw new BlockchainContractNotDeployedError(normalizedAddress);
    }

    return {
      chainId: expectedChainId,
      contractAddress: normalizedAddress,
      hasCode: true,
      codeByteLength: (code.length - 2) / 2,
    };
  } finally {
    if (ownsProvider) {
      provider.destroy?.();
    }
  }
}
