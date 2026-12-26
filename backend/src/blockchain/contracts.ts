import {
  AbstractSigner,
  Contract,
  getAddress,
  id,
  isAddress,
  type ContractRunner,
  type Provider,
  type Wallet,
} from 'ethers';
import { env, type Env } from '../config/env.js';
import { TRUSTDRIVE_LICENSING_ABI } from './abi/TrustDriveLicensing.js';
import {
  BlockchainConfigError,
  createJsonRpcProvider,
} from './provider.js';
import {
  ROLE_ONCHAIN_NAME_MAP,
  assertOperationalRole,
  requireRoleWallet,
  type OperationalBlockchainRole,
} from './wallets.js';

export const TRUSTDRIVE_ONCHAIN_ROLE_IDS: Readonly<
  Record<OperationalBlockchainRole, string>
> = Object.freeze({
  LICENSING_AUTHORITY: id(ROLE_ONCHAIN_NAME_MAP.LICENSING_AUTHORITY),
  DRIVING_SCHOOL: id(ROLE_ONCHAIN_NAME_MAP.DRIVING_SCHOOL),
  EXAMINER: id(ROLE_ONCHAIN_NAME_MAP.EXAMINER),
  VERIFIER: id(ROLE_ONCHAIN_NAME_MAP.VERIFIER),
});

export interface CreateReadOnlyTrustDriveContractOptions {
  contractAddress?: string;
  provider?: ContractRunner;
  rpcUrl?: string;
  timeoutMs?: number;
  env?: Partial<Env>;
}

export interface CreateRoleTrustDriveContractOptions {
  contractAddress?: string;
  wallet?: Wallet;
  provider?: Provider | null;
  rpcUrl?: string;
  timeoutMs?: number;
  env?: Partial<Env>;
}

function isSignerLike(runner: ContractRunner): boolean {
  if (runner instanceof AbstractSigner) {
    return true;
  }

  return (
    typeof runner === 'object' &&
    runner !== null &&
    'sendTransaction' in runner &&
    typeof (runner as { getAddress?: unknown }).getAddress === 'function'
  );
}

export function resolveContractAddress(
  contractAddress?: string,
  config?: Partial<Env>
): string {
  const sourceConfig: Partial<Env> = config !== undefined ? config : env;
  const rawAddress = contractAddress ?? sourceConfig.trustdriveContractAddress;

  if (typeof rawAddress !== 'string' || !isAddress(rawAddress.trim())) {
    throw new BlockchainConfigError(
      'TrustDrive contract address is missing or invalid.'
    );
  }

  return getAddress(rawAddress.trim());
}

export function createReadOnlyTrustDriveContract(
  options?: CreateReadOnlyTrustDriveContractOptions
): Contract {
  const address = resolveContractAddress(options?.contractAddress, options?.env);

  let runner: ContractRunner;
  if (options?.provider !== undefined) {
    if (
      options.provider === null ||
      typeof options.provider !== 'object' ||
      isSignerLike(options.provider)
    ) {
      throw new BlockchainConfigError(
        'Read-only TrustDrive contract cannot use a Signer or Wallet; supply a read-only Provider or ContractRunner.'
      );
    }
    runner = options.provider;
  } else {
    runner = createJsonRpcProvider({
      rpcUrl: options?.rpcUrl,
      timeoutMs: options?.timeoutMs,
      env: options?.env,
    });
  }

  return new Contract(address, TRUSTDRIVE_LICENSING_ABI, runner);
}

export function createRoleTrustDriveContract(
  role: OperationalBlockchainRole,
  options?: CreateRoleTrustDriveContractOptions
): Contract {
  assertOperationalRole(role);

  const address = resolveContractAddress(options?.contractAddress, options?.env);
  const sourceEnv: Partial<Env> = options?.env !== undefined ? options.env : env;

  const baseWallet =
    options?.wallet !== undefined
      ? options.wallet
      : requireRoleWallet(role, { env: options?.env });

  let signer: Wallet;
  if (options?.provider !== undefined) {
    signer = baseWallet.connect(options.provider);
  } else if (
    options?.rpcUrl !== undefined ||
    sourceEnv.blockchainRpcUrl !== undefined
  ) {
    const provider = createJsonRpcProvider({
      rpcUrl: options?.rpcUrl,
      timeoutMs: options?.timeoutMs,
      env: options?.env,
    });
    signer = baseWallet.connect(provider);
  } else {
    signer = baseWallet;
  }

  return new Contract(address, TRUSTDRIVE_LICENSING_ABI, signer);
}
