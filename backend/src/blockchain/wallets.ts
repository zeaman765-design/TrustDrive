import { inspect } from 'node:util';
import { Wallet, formatEther, type Provider } from 'ethers';
import { env, type Env } from '../config/env.js';
import {
  BlockchainConfigError,
  createJsonRpcProvider,
  withTimeout,
  type BlockchainProviderLike,
} from './provider.js';
import { sanitizeBlockchainError } from './sanitize.js';

const DEFAULT_TIMEOUT_MS = 30_000;
const PRIVATE_KEY_HEX_REGEX = /^0x[0-9a-fA-F]{64}$/;
const ZERO_PRIVATE_KEY_REGEX = /^0x0{64}$/;

export const OPERATIONAL_BLOCKCHAIN_ROLES = [
  'LICENSING_AUTHORITY',
  'DRIVING_SCHOOL',
  'EXAMINER',
  'VERIFIER',
] as const;

export type OperationalBlockchainRole =
  (typeof OPERATIONAL_BLOCKCHAIN_ROLES)[number];

export type RoleEnvKey =
  | 'licensingAuthorityPrivateKey'
  | 'drivingSchoolPrivateKey'
  | 'examinerPrivateKey'
  | 'verifierPrivateKey';

export type OnChainRoleName =
  | 'LICENSING_AUTHORITY_ROLE'
  | 'DRIVING_SCHOOL_ROLE'
  | 'EXAMINER_ROLE'
  | 'VERIFIER_ROLE';

export const ROLE_ENV_KEY_MAP: Readonly<
  Record<OperationalBlockchainRole, RoleEnvKey>
> = Object.freeze({
  LICENSING_AUTHORITY: 'licensingAuthorityPrivateKey',
  DRIVING_SCHOOL: 'drivingSchoolPrivateKey',
  EXAMINER: 'examinerPrivateKey',
  VERIFIER: 'verifierPrivateKey',
});

export const ROLE_ONCHAIN_NAME_MAP: Readonly<
  Record<OperationalBlockchainRole, OnChainRoleName>
> = Object.freeze({
  LICENSING_AUTHORITY: 'LICENSING_AUTHORITY_ROLE',
  DRIVING_SCHOOL: 'DRIVING_SCHOOL_ROLE',
  EXAMINER: 'EXAMINER_ROLE',
  VERIFIER: 'VERIFIER_ROLE',
});

export type RoleWalletMap = Readonly<
  Record<OperationalBlockchainRole, Wallet | undefined>
>;

export interface RoleWalletOptions {
  env?: Partial<Env>;
  provider?: Provider | null;
}

export interface RoleWalletStatus {
  role: OperationalBlockchainRole;
  configured: boolean;
  address: string | null;
  balanceWei: string | null;
  balanceEth: string | null;
  error?: string;
}

export interface GetWalletStatusOptions {
  env?: Partial<Env>;
  provider?: BlockchainProviderLike;
  rpcUrl?: string;
  timeoutMs?: number;
  roles?: readonly OperationalBlockchainRole[];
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

export function assertOperationalRole(
  role: string
): asserts role is OperationalBlockchainRole {
  if (typeof role !== 'string') {
    throw new BlockchainConfigError(
      `Invalid blockchain role: expected one of ${OPERATIONAL_BLOCKCHAIN_ROLES.join(', ')}.`
    );
  }

  if (role === 'DEFAULT_ADMIN_ROLE') {
    throw new BlockchainConfigError(
      "Role 'DEFAULT_ADMIN_ROLE' is explicitly excluded and cannot be used by backend role wallets."
    );
  }

  if (!OPERATIONAL_BLOCKCHAIN_ROLES.includes(role as OperationalBlockchainRole)) {
    throw new BlockchainConfigError(
      `Unknown blockchain role '${role}'. Expected one of: ${OPERATIONAL_BLOCKCHAIN_ROLES.join(', ')}.`
    );
  }
}

export function validatePrivateKey(
  privateKey: unknown,
  role?: OperationalBlockchainRole
): string {
  if (role !== undefined) {
    assertOperationalRole(role);
  }

  const rolePrefix = role !== undefined ? `Role ${role} ` : 'Blockchain ';

  if (typeof privateKey !== 'string') {
    throw new BlockchainConfigError(
      `${rolePrefix}private key must be a 0x-prefixed 64-hex-character string.`
    );
  }

  const trimmed = privateKey.trim();
  if (!PRIVATE_KEY_HEX_REGEX.test(trimmed)) {
    throw new BlockchainConfigError(
      `${rolePrefix}private key must be a 0x-prefixed 64-hex-character hex string.`
    );
  }

  if (ZERO_PRIVATE_KEY_REGEX.test(trimmed)) {
    throw new BlockchainConfigError(
      `${rolePrefix}private key must not be all zeros.`
    );
  }

  try {
    // Validates secp256k1 scalar bounds (1 <= k < n) without echoing key material.
    new Wallet(trimmed);
  } catch {
    throw new BlockchainConfigError(
      `${rolePrefix}private key is outside the valid secp256k1 curve range.`
    );
  }

  return trimmed;
}

export function createRoleWallet(
  role: OperationalBlockchainRole,
  privateKey: string,
  provider?: Provider | null
): Wallet {
  assertOperationalRole(role);
  const normalizedKey = validatePrivateKey(privateKey, role);
  return new Wallet(normalizedKey, provider);
}

export function createRoleWallets(options?: RoleWalletOptions): RoleWalletMap {
  const sourceEnv: Partial<Env> = options?.env !== undefined ? options.env : env;
  const walletMap = {} as Record<OperationalBlockchainRole, Wallet | undefined>;

  for (const role of OPERATIONAL_BLOCKCHAIN_ROLES) {
    const rawKey = sourceEnv[ROLE_ENV_KEY_MAP[role]];
    walletMap[role] =
      rawKey !== undefined
        ? createRoleWallet(role, rawKey, options?.provider)
        : undefined;
  }

  const summarizeWalletAddresses = (): Record<
    OperationalBlockchainRole,
    string | null
  > => ({
    LICENSING_AUTHORITY: walletMap.LICENSING_AUTHORITY?.address ?? null,
    DRIVING_SCHOOL: walletMap.DRIVING_SCHOOL?.address ?? null,
    EXAMINER: walletMap.EXAMINER?.address ?? null,
    VERIFIER: walletMap.VERIFIER?.address ?? null,
  });

  Object.defineProperty(walletMap, 'toJSON', {
    value: summarizeWalletAddresses,
    enumerable: false,
    configurable: false,
    writable: false,
  });

  Object.defineProperty(walletMap, inspect.custom, {
    value: summarizeWalletAddresses,
    enumerable: false,
    configurable: false,
    writable: false,
  });

  return Object.freeze(walletMap);
}

export function getRoleWallet(
  role: OperationalBlockchainRole,
  options?: RoleWalletOptions
): Wallet | undefined {
  assertOperationalRole(role);
  const sourceEnv: Partial<Env> = options?.env !== undefined ? options.env : env;
  const rawKey = sourceEnv[ROLE_ENV_KEY_MAP[role]];

  if (rawKey === undefined) {
    return undefined;
  }

  return createRoleWallet(role, rawKey, options?.provider);
}

export function requireRoleWallet(
  role: OperationalBlockchainRole,
  options?: RoleWalletOptions
): Wallet {
  const wallet = getRoleWallet(role, options);
  if (wallet === undefined) {
    throw new BlockchainConfigError(
      `Private key for blockchain role '${role}' is not configured.`
    );
  }

  return wallet;
}

export async function getWalletStatus(
  options?: GetWalletStatusOptions
): Promise<RoleWalletStatus[]> {
  const targetRoles = options?.roles ?? OPERATIONAL_BLOCKCHAIN_ROLES;
  for (const role of targetRoles) {
    assertOperationalRole(role);
  }

  const sourceEnv: Partial<Env> = options?.env !== undefined ? options.env : env;
  const rpcUrl = options?.rpcUrl ?? sourceEnv.blockchainRpcUrl;
  const timeoutMs = validateTimeoutMs(
    options?.timeoutMs ?? sourceEnv.blockchainTxTimeoutMs ?? DEFAULT_TIMEOUT_MS
  );

  const resolvedRoles: Array<{
    role: OperationalBlockchainRole;
    wallet: Wallet | undefined;
    rawKey: string | undefined;
  }> = [];
  const extraSecrets: string[] = collectRpcSecrets(rpcUrl);

  for (const role of targetRoles) {
    const rawKey = sourceEnv[ROLE_ENV_KEY_MAP[role]];
    if (rawKey === undefined) {
      resolvedRoles.push({ role, wallet: undefined, rawKey: undefined });
      continue;
    }

    const wallet = createRoleWallet(role, rawKey);
    extraSecrets.push(rawKey, wallet.privateKey);
    resolvedRoles.push({ role, wallet, rawKey });
  }

  const hasConfiguredRole = resolvedRoles.some(
    (entry) => entry.wallet !== undefined
  );
  if (!hasConfiguredRole) {
    return resolvedRoles.map((entry) => ({
      role: entry.role,
      configured: false,
      address: null,
      balanceWei: null,
      balanceEth: null,
    }));
  }

  let provider: BlockchainProviderLike | undefined = options?.provider;
  let ownsProvider = false;

  if (provider === undefined && rpcUrl !== undefined) {
    provider = createJsonRpcProvider({
      rpcUrl: options?.rpcUrl,
      timeoutMs,
      env: options?.env,
    });
    ownsProvider = true;
  }

  try {
    const statuses: RoleWalletStatus[] = [];

    for (const entry of resolvedRoles) {
      if (entry.wallet === undefined) {
        statuses.push({
          role: entry.role,
          configured: false,
          address: null,
          balanceWei: null,
          balanceEth: null,
        });
        continue;
      }

      const address = entry.wallet.address;

      if (provider === undefined) {
        statuses.push({
          role: entry.role,
          configured: true,
          address,
          balanceWei: null,
          balanceEth: null,
          error: 'Blockchain RPC URL is not configured.',
        });
        continue;
      }

      try {
        const balance = await withTimeout(
          provider.getBalance(address),
          timeoutMs,
          'getBalance'
        );
        statuses.push({
          role: entry.role,
          configured: true,
          address,
          balanceWei: balance.toString(),
          balanceEth: formatEther(balance),
        });
      } catch (error) {
        const sanitized = sanitizeBlockchainError(
          error,
          `Failed to query balance for role ${entry.role} (${address})`,
          extraSecrets
        );
        statuses.push({
          role: entry.role,
          configured: true,
          address,
          balanceWei: null,
          balanceEth: null,
          error: sanitized.message,
        });
      }
    }

    return statuses;
  } finally {
    if (ownsProvider && provider !== undefined) {
      provider.destroy?.();
    }
  }
}
