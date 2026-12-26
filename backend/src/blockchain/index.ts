export {
  TRUSTDRIVE_LICENSING_ABI,
  TRUSTDRIVE_LICENSING_CONTRACT_NAME,
  TRUSTDRIVE_LICENSING_METADATA,
  TRUSTDRIVE_LICENSING_SOURCE_NAME,
} from './abi/TrustDriveLicensing.js';

export {
  sanitizeBlockchainError,
  sanitizeRpcUrl,
  scrubSensitiveText,
} from './sanitize.js';

export {
  BlockchainChainMismatchError,
  BlockchainConfigError,
  BlockchainConnectionError,
  BlockchainContractNotDeployedError,
  createJsonRpcProvider,
  validateChainConnection,
  withTimeout,
  type BlockchainProviderLike,
  type ChainValidationResult,
  type CreateJsonRpcProviderOptions,
  type ValidateChainConnectionOptions,
} from './provider.js';

export {
  OPERATIONAL_BLOCKCHAIN_ROLES,
  ROLE_ENV_KEY_MAP,
  ROLE_ONCHAIN_NAME_MAP,
  assertOperationalRole,
  createRoleWallet,
  createRoleWallets,
  getRoleWallet,
  getWalletStatus,
  requireRoleWallet,
  validatePrivateKey,
  type GetWalletStatusOptions,
  type OnChainRoleName,
  type OperationalBlockchainRole,
  type RoleEnvKey,
  type RoleWalletMap,
  type RoleWalletOptions,
  type RoleWalletStatus,
} from './wallets.js';

export {
  TRUSTDRIVE_ONCHAIN_ROLE_IDS,
  createReadOnlyTrustDriveContract,
  createRoleTrustDriveContract,
  resolveContractAddress,
  type CreateReadOnlyTrustDriveContractOptions,
  type CreateRoleTrustDriveContractOptions,
} from './contracts.js';
