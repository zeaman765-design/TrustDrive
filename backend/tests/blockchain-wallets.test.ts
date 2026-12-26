import { inspect } from 'node:util';
import {
  AbstractSigner,
  Contract,
  JsonRpcProvider,
  Wallet,
  getAddress,
  id,
  type ContractRunner,
  type Network,
  type Provider,
} from 'ethers';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  BlockchainConfigError,
  OPERATIONAL_BLOCKCHAIN_ROLES,
  ROLE_ENV_KEY_MAP,
  ROLE_ONCHAIN_NAME_MAP,
  TRUSTDRIVE_ONCHAIN_ROLE_IDS,
  assertOperationalRole,
  createReadOnlyTrustDriveContract,
  createRoleTrustDriveContract,
  createRoleWallet,
  createRoleWallets,
  getRoleWallet,
  getWalletStatus,
  requireRoleWallet,
  resolveContractAddress,
  validatePrivateKey,
  type BlockchainProviderLike,
  type OperationalBlockchainRole,
} from '../src/blockchain/index.js';

// Deterministic synthetic private keys strictly for offline tests (never real keys)
const SYNTHETIC_KEYS: Record<OperationalBlockchainRole, string> = {
  LICENSING_AUTHORITY: `0x${'1'.repeat(64)}`,
  DRIVING_SCHOOL: `0x${'2'.repeat(64)}`,
  EXAMINER: `0x${'3'.repeat(64)}`,
  VERIFIER: `0x${'4'.repeat(64)}`,
};

const EXPECTED_ADDRESSES: Record<OperationalBlockchainRole, string> = {
  LICENSING_AUTHORITY: new Wallet(SYNTHETIC_KEYS.LICENSING_AUTHORITY).address,
  DRIVING_SCHOOL: new Wallet(SYNTHETIC_KEYS.DRIVING_SCHOOL).address,
  EXAMINER: new Wallet(SYNTHETIC_KEYS.EXAMINER).address,
  VERIFIER: new Wallet(SYNTHETIC_KEYS.VERIFIER).address,
};

const ALL_ROLES_ENV = {
  licensingAuthorityPrivateKey: SYNTHETIC_KEYS.LICENSING_AUTHORITY,
  drivingSchoolPrivateKey: SYNTHETIC_KEYS.DRIVING_SCHOOL,
  examinerPrivateKey: SYNTHETIC_KEYS.EXAMINER,
  verifierPrivateKey: SYNTHETIC_KEYS.VERIFIER,
};

const MIXED_CASE_RAW_CONTRACT = '0x5aaeb6053f3e94c9b9a09f33669435e7ef1beaed';
const CHECKSUMMED_CONTRACT = getAddress(MIXED_CASE_RAW_CONTRACT);

function createStubProvider(
  overrides: Partial<BlockchainProviderLike> = {}
): BlockchainProviderLike {
  return {
    getNetwork: vi.fn(async () => ({ chainId: 31337n }) as Network),
    getCode: vi.fn(async () => '0x60806040'),
    getBalance: vi.fn(async () => 0n),
    destroy: vi.fn(),
    ...overrides,
  };
}

describe('M3: Role wallets & private key validation (wallets.ts)', () => {
  it('derives isolated Wallet instances and expected checksummed addresses for all 4 roles', () => {
    const wallets = createRoleWallets({ env: ALL_ROLES_ENV });

    expect(Object.isFrozen(wallets)).toBe(true);

    const seenAddresses = new Set<string>();
    for (const role of OPERATIONAL_BLOCKCHAIN_ROLES) {
      const wallet = wallets[role];
      expect(wallet).toBeInstanceOf(Wallet);
      expect(wallet?.address).toBe(EXPECTED_ADDRESSES[role]);
      seenAddresses.add(wallet!.address);

      // Isolated instances across calls
      const individual = getRoleWallet(role, { env: ALL_ROLES_ENV });
      expect(individual).toBeInstanceOf(Wallet);
      expect(individual).not.toBe(wallet);
      expect(individual?.address).toBe(EXPECTED_ADDRESSES[role]);

      const required = requireRoleWallet(role, { env: ALL_ROLES_ENV });
      expect(required.address).toBe(EXPECTED_ADDRESSES[role]);
    }

    expect(seenAddresses.size).toBe(4);
  });

  it('leaves unconfigured roles undefined in createRoleWallets and enforces options.env isolation', () => {
    const partial = createRoleWallets({
      env: {
        licensingAuthorityPrivateKey: SYNTHETIC_KEYS.LICENSING_AUTHORITY,
      },
    });

    expect(partial.LICENSING_AUTHORITY?.address).toBe(
      EXPECTED_ADDRESSES.LICENSING_AUTHORITY
    );
    expect(partial.DRIVING_SCHOOL).toBeUndefined();
    expect(partial.EXAMINER).toBeUndefined();
    expect(partial.VERIFIER).toBeUndefined();

    const empty = createRoleWallets({ env: {} });
    for (const role of OPERATIONAL_BLOCKCHAIN_ROLES) {
      expect(empty[role]).toBeUndefined();
      expect(getRoleWallet(role, { env: {} })).toBeUndefined();
      expect(() => requireRoleWallet(role, { env: {} })).toThrow(
        BlockchainConfigError
      );
    }
  });

  it.each(['DEFAULT_ADMIN_ROLE', 'SUPER_ADMIN', '', 'licensing_authority'])(
    'rejects invalid or excluded role %j across wallet helpers',
    (badRole) => {
      const roleArg = badRole as OperationalBlockchainRole;
      expect(() => assertOperationalRole(badRole)).toThrow(BlockchainConfigError);
      expect(() =>
        createRoleWallet(roleArg, SYNTHETIC_KEYS.LICENSING_AUTHORITY)
      ).toThrow(BlockchainConfigError);
      expect(() => getRoleWallet(roleArg, { env: ALL_ROLES_ENV })).toThrow(
        BlockchainConfigError
      );
      expect(() => requireRoleWallet(roleArg, { env: ALL_ROLES_ENV })).toThrow(
        BlockchainConfigError
      );
    }
  );

  it('rejects non-string role input without throwing TypeError', () => {
    expect(() =>
      assertOperationalRole(null as unknown as string)
    ).toThrow(BlockchainConfigError);
  });

  it.each([
    ['null', null],
    ['undefined', undefined],
    ['number', 12345],
    ['object', { key: SYNTHETIC_KEYS.LICENSING_AUTHORITY }],
    ['missing 0x prefix', '1'.repeat(64)],
    ['short hex', '0x1234abcd'],
    ['long hex', `0x${'1'.repeat(66)}`],
    ['non-hex characters', `0x${'z'.repeat(64)}`],
    ['all-zero key', `0x${'0'.repeat(64)}`],
    ['secp256k1 max uint256 overflow', `0x${'f'.repeat(64)}`],
    [
      'secp256k1 curve order n overflow',
      '0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141',
    ],
  ])(
    'validatePrivateKey rejects %s with BlockchainConfigError and never leaks secret material',
    (_label, badKey) => {
      let caught: unknown;
      try {
        validatePrivateKey(badKey, 'EXAMINER');
      } catch (err) {
        caught = err;
      }

      expect(caught).toBeInstanceOf(BlockchainConfigError);
      expect(caught).not.toBeInstanceOf(TypeError);

      if (typeof badKey === 'string' && badKey.length >= 8) {
        const stripped = badKey.replace(/^0x/i, '');
        expect((caught as Error).message).not.toContain(badKey);
        expect((caught as Error).message).not.toContain(stripped);
        expect(JSON.stringify(caught)).not.toContain(badKey);
        expect(JSON.stringify(caught)).not.toContain(stripped);
      }
    }
  );

  it('never exposes private keys in JSON.stringify(wallets) or util.inspect(wallets)', () => {
    const wallets = createRoleWallets({ env: ALL_ROLES_ENV });
    const serialized = JSON.stringify(wallets);
    const inspected = inspect(wallets);

    for (const role of OPERATIONAL_BLOCKCHAIN_ROLES) {
      const key = SYNTHETIC_KEYS[role];
      const rawHex = key.slice(2);
      expect(serialized).not.toContain(key);
      expect(serialized).not.toContain(rawHex);
      expect(inspected).not.toContain(key);
      expect(inspected).not.toContain(rawHex);
      expect(serialized).toContain(EXPECTED_ADDRESSES[role]);
      expect(inspected).toContain(EXPECTED_ADDRESSES[role]);
    }
  });
});

describe('M3: getWalletStatus (wallets.ts)', () => {
  it('validates options.roles upfront via assertOperationalRole', async () => {
    await expect(
      getWalletStatus({
        env: ALL_ROLES_ENV,
        roles: ['LICENSING_AUTHORITY', 'DEFAULT_ADMIN_ROLE' as OperationalBlockchainRole],
      })
    ).rejects.toThrow(BlockchainConfigError);

    await expect(
      getWalletStatus({
        env: ALL_ROLES_ENV,
        roles: ['UNKNOWN_ROLE' as OperationalBlockchainRole],
      })
    ).rejects.toThrow(BlockchainConfigError);
  });

  it('returns addresses and formatted balances for configured roles and nulls for unconfigured roles', async () => {
    const provider = createStubProvider({
      getBalance: vi.fn(async (addr) => {
        if (addr === EXPECTED_ADDRESSES.LICENSING_AUTHORITY) {
          return 1_500_000_000_000_000_000n;
        }
        return 250_000_000_000_000_000n;
      }),
    });

    const statuses = await getWalletStatus({
      provider,
      env: {
        licensingAuthorityPrivateKey: SYNTHETIC_KEYS.LICENSING_AUTHORITY,
        examinerPrivateKey: SYNTHETIC_KEYS.EXAMINER,
      },
    });

    expect(statuses).toEqual([
      {
        role: 'LICENSING_AUTHORITY',
        configured: true,
        address: EXPECTED_ADDRESSES.LICENSING_AUTHORITY,
        balanceWei: '1500000000000000000',
        balanceEth: '1.5',
      },
      {
        role: 'DRIVING_SCHOOL',
        configured: false,
        address: null,
        balanceWei: null,
        balanceEth: null,
      },
      {
        role: 'EXAMINER',
        configured: true,
        address: EXPECTED_ADDRESSES.EXAMINER,
        balanceWei: '250000000000000000',
        balanceEth: '0.25',
      },
      {
        role: 'VERIFIER',
        configured: false,
        address: null,
        balanceWei: null,
        balanceEth: null,
      },
    ]);

    expect(() => JSON.stringify(statuses)).not.toThrow();
    expect(provider.getBalance).toHaveBeenCalledTimes(2);
    expect(provider.destroy).not.toHaveBeenCalled();
  });

  it('skips creating a transient provider when zero requested roles are configured', async () => {
    // Even with an invalid rpcUrl, zero configured roles must not attempt provider creation
    const statuses = await getWalletStatus({
      env: {
        blockchainRpcUrl: 'not-a-valid-url',
      },
      roles: ['DRIVING_SCHOOL', 'VERIFIER'],
    });

    expect(statuses).toEqual([
      {
        role: 'DRIVING_SCHOOL',
        configured: false,
        address: null,
        balanceWei: null,
        balanceEth: null,
      },
      {
        role: 'VERIFIER',
        configured: false,
        address: null,
        balanceWei: null,
        balanceEth: null,
      },
    ]);
  });

  it('reports missing RPC URL per configured role when neither provider nor rpcUrl is configured', async () => {
    const statuses = await getWalletStatus({
      env: {
        verifierPrivateKey: SYNTHETIC_KEYS.VERIFIER,
      },
      roles: ['VERIFIER'],
    });

    expect(statuses).toEqual([
      {
        role: 'VERIFIER',
        configured: true,
        address: EXPECTED_ADDRESSES.VERIFIER,
        balanceWei: null,
        balanceEth: null,
        error: 'Blockchain RPC URL is not configured.',
      },
    ]);
  });

  it('fails fast with BlockchainConfigError when a configured private key is invalid without leaking it', async () => {
    const badKey = `0x${'z'.repeat(64)}`;
    let caught: unknown;
    try {
      await getWalletStatus({
        env: {
          drivingSchoolPrivateKey: badKey,
        },
        roles: ['DRIVING_SCHOOL'],
      });
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(BlockchainConfigError);
    expect((caught as Error).message).not.toContain(badKey);
    expect((caught as Error).message).not.toContain(badKey.slice(2));
  });

  it('handles getBalance RPC errors and timeouts per role without leaking credentials or private keys', async () => {
    const secretRpcUrl =
      'https://user:SECRET_PASS@rpc.example.com/v2/SECRET_API_KEY?apikey=SECRET_QUERY';

    const provider = createStubProvider({
      getBalance: vi.fn(async (addr) => {
        if (addr === EXPECTED_ADDRESSES.LICENSING_AUTHORITY) {
          throw new Error(
            `RPC failure at ${secretRpcUrl} for key ${SYNTHETIC_KEYS.LICENSING_AUTHORITY}`
          );
        }
        return new Promise<bigint>(() => {
          // Never resolves -> triggers timeout
        });
      }),
    });

    const statuses = await getWalletStatus({
      provider,
      rpcUrl: secretRpcUrl,
      timeoutMs: 25,
      env: {
        licensingAuthorityPrivateKey: SYNTHETIC_KEYS.LICENSING_AUTHORITY,
        examinerPrivateKey: SYNTHETIC_KEYS.EXAMINER,
      },
      roles: ['LICENSING_AUTHORITY', 'EXAMINER'],
    });

    expect(statuses).toHaveLength(2);
    expect(statuses[0]).toMatchObject({
      role: 'LICENSING_AUTHORITY',
      configured: true,
      address: EXPECTED_ADDRESSES.LICENSING_AUTHORITY,
      balanceWei: null,
      balanceEth: null,
    });
    expect(statuses[0].error).toBeTruthy();
    for (const secret of [
      'SECRET_PASS',
      'SECRET_API_KEY',
      'SECRET_QUERY',
      SYNTHETIC_KEYS.LICENSING_AUTHORITY,
      SYNTHETIC_KEYS.LICENSING_AUTHORITY.slice(2),
    ]) {
      expect(statuses[0].error).not.toContain(secret);
    }

    expect(statuses[1]).toMatchObject({
      role: 'EXAMINER',
      configured: true,
      address: EXPECTED_ADDRESSES.EXAMINER,
      balanceWei: null,
      balanceEth: null,
    });
    expect(statuses[1].error).toMatch(/timed out/i);
  });

  it('redacts whitespace-padded private keys (both trimmed 0x... and stripped hex) from getBalance errors', async () => {
    const trimmedKey = SYNTHETIC_KEYS.LICENSING_AUTHORITY;
    const strippedHex = trimmedKey.slice(2);
    const paddedKey = `  ${trimmedKey}  `;

    const provider = createStubProvider({
      getBalance: vi.fn(async () => {
        throw new Error(`signing failure for ${trimmedKey} (${strippedHex})`);
      }),
    });

    const statuses = await getWalletStatus({
      provider,
      env: {
        licensingAuthorityPrivateKey: paddedKey,
      },
      roles: ['LICENSING_AUTHORITY'],
    });

    expect(statuses).toHaveLength(1);
    expect(statuses[0]).toMatchObject({
      role: 'LICENSING_AUTHORITY',
      configured: true,
      address: EXPECTED_ADDRESSES.LICENSING_AUTHORITY,
      balanceWei: null,
      balanceEth: null,
    });
    expect(statuses[0].error).toBeTruthy();
    expect(statuses[0].error).not.toContain(trimmedKey);
    expect(statuses[0].error).not.toContain(strippedHex);
    expect(statuses[0].error).toContain('[REDACTED]');
  });
});

describe('M3: Contract bindings & role IDs (contracts.ts & index.ts)', () => {
  const providersToDestroy: JsonRpcProvider[] = [];

  afterEach(() => {
    while (providersToDestroy.length > 0) {
      providersToDestroy.pop()?.destroy();
    }
  });

  it('exports TRUSTDRIVE_ONCHAIN_ROLE_IDS matching keccak256 hashes of on-chain role names', () => {
    for (const role of OPERATIONAL_BLOCKCHAIN_ROLES) {
      expect(TRUSTDRIVE_ONCHAIN_ROLE_IDS[role]).toBe(
        id(ROLE_ONCHAIN_NAME_MAP[role])
      );
      expect(ROLE_ENV_KEY_MAP[role]).toBeDefined();
    }
  });

  it('resolveContractAddress normalizes checksum and respects options.env isolation', () => {
    expect(resolveContractAddress(MIXED_CASE_RAW_CONTRACT, {})).toBe(
      CHECKSUMMED_CONTRACT
    );
    expect(
      resolveContractAddress(undefined, {
        trustdriveContractAddress: MIXED_CASE_RAW_CONTRACT,
      })
    ).toBe(CHECKSUMMED_CONTRACT);

    expect(() => resolveContractAddress(undefined, {})).toThrow(
      BlockchainConfigError
    );
    expect(() => resolveContractAddress('invalid-address', {})).toThrow(
      BlockchainConfigError
    );
  });

  it('createReadOnlyTrustDriveContract binds to a read-only ContractRunner and exposes ABI view methods', async () => {
    const stubRunner: ContractRunner = {
      provider: null,
      call: vi.fn(async () => '0x'),
    };

    const contract = createReadOnlyTrustDriveContract({
      contractAddress: MIXED_CASE_RAW_CONTRACT,
      provider: stubRunner,
    });

    expect(contract).toBeInstanceOf(Contract);
    expect(await contract.getAddress()).toBe(CHECKSUMMED_CONTRACT);
    expect(contract.runner).toBe(stubRunner);
    expect(typeof contract.verifyLicense).toBe('function');
    expect(typeof contract.getLatestLicenseId).toBe('function');
    expect(typeof contract.hasRole).toBe('function');
  });

  it('createReadOnlyTrustDriveContract rejects Signer, Wallet, signer-like runner, or null provider', () => {
    const wallet = new Wallet(SYNTHETIC_KEYS.LICENSING_AUTHORITY);

    expect(() =>
      createReadOnlyTrustDriveContract({
        contractAddress: CHECKSUMMED_CONTRACT,
        provider: wallet as unknown as ContractRunner,
      })
    ).toThrow(BlockchainConfigError);

    class CustomAbstractSigner extends AbstractSigner {
      async getAddress(): Promise<string> {
        return EXPECTED_ADDRESSES.VERIFIER;
      }
      connect(): AbstractSigner {
        return this;
      }
      async signTransaction(): Promise<string> {
        return '0x';
      }
      async signMessage(): Promise<string> {
        return '0x';
      }
      async signTypedData(): Promise<string> {
        return '0x';
      }
    }

    expect(() =>
      createReadOnlyTrustDriveContract({
        contractAddress: CHECKSUMMED_CONTRACT,
        provider: new CustomAbstractSigner() as unknown as ContractRunner,
      })
    ).toThrow(BlockchainConfigError);

    const signerLike = {
      getAddress: async () => EXPECTED_ADDRESSES.EXAMINER,
      sendTransaction: async () => ({}),
    };

    expect(() =>
      createReadOnlyTrustDriveContract({
        contractAddress: CHECKSUMMED_CONTRACT,
        provider: signerLike as unknown as ContractRunner,
      })
    ).toThrow(BlockchainConfigError);

    expect(() =>
      createReadOnlyTrustDriveContract({
        contractAddress: CHECKSUMMED_CONTRACT,
        provider: null as unknown as ContractRunner,
      })
    ).toThrow(BlockchainConfigError);
  });

  it('createRoleTrustDriveContract binds each operational role Wallet and exposes role write functions', async () => {
    for (const role of OPERATIONAL_BLOCKCHAIN_ROLES) {
      const contract = createRoleTrustDriveContract(role, {
        env: {
          ...ALL_ROLES_ENV,
          trustdriveContractAddress: MIXED_CASE_RAW_CONTRACT,
        },
      });

      expect(contract).toBeInstanceOf(Contract);
      expect(await contract.getAddress()).toBe(CHECKSUMMED_CONTRACT);
      expect(contract.runner).toBeInstanceOf(Wallet);
      expect((contract.runner as Wallet).address).toBe(EXPECTED_ADDRESSES[role]);
      expect(typeof contract.startInitialCycle).toBe('function');
      expect(typeof contract.recordTrainingCompletion).toBe('function');
      expect(typeof contract.recordExamResult).toBe('function');
      expect(typeof contract.logVerification).toBe('function');
    }
  });

  it('createRoleTrustDriveContract enforces wallet/provider precedence and cleanup', () => {
    const preConnectedProvider = new JsonRpcProvider('http://127.0.0.1:8545');
    providersToDestroy.push(preConnectedProvider);
    const overrideWallet = new Wallet(
      SYNTHETIC_KEYS.VERIFIER,
      preConnectedProvider
    );

    // 1. options.wallet retains existing provider when neither options.provider nor rpcUrl is set
    const c1 = createRoleTrustDriveContract('VERIFIER', {
      contractAddress: CHECKSUMMED_CONTRACT,
      wallet: overrideWallet,
      env: {},
    });
    expect((c1.runner as Wallet).address).toBe(EXPECTED_ADDRESSES.VERIFIER);
    expect((c1.runner as Wallet).provider).toBe(preConnectedProvider);

    // 2. options.provider: null explicitly unbinds preConnectedProvider
    const c2 = createRoleTrustDriveContract('VERIFIER', {
      contractAddress: CHECKSUMMED_CONTRACT,
      wallet: overrideWallet,
      provider: null,
      env: { blockchainRpcUrl: 'http://127.0.0.1:8545' },
    });
    expect((c2.runner as Wallet).provider).toBeNull();

    // 3. options.provider overrides rpcUrl
    const customProvider = { getNetwork: vi.fn() } as unknown as Provider;
    const c3 = createRoleTrustDriveContract('LICENSING_AUTHORITY', {
      contractAddress: CHECKSUMMED_CONTRACT,
      provider: customProvider,
      rpcUrl: 'http://127.0.0.1:8545',
      env: ALL_ROLES_ENV,
    });
    expect((c3.runner as Wallet).provider).toBe(customProvider);

    // 4. options.rpcUrl creates and connects a JsonRpcProvider when options.provider is omitted
    const c4 = createRoleTrustDriveContract('EXAMINER', {
      contractAddress: CHECKSUMMED_CONTRACT,
      rpcUrl: 'http://127.0.0.1:8545',
      env: ALL_ROLES_ENV,
    });
    const boundProvider = (c4.runner as Wallet).provider as JsonRpcProvider;
    expect(boundProvider).toBeInstanceOf(JsonRpcProvider);
    providersToDestroy.push(boundProvider);
  });

  it('createRoleTrustDriveContract rejects DEFAULT_ADMIN_ROLE, unconfigured roles, and invalid contract address', () => {
    expect(() =>
      createRoleTrustDriveContract(
        'DEFAULT_ADMIN_ROLE' as OperationalBlockchainRole,
        {
          contractAddress: CHECKSUMMED_CONTRACT,
          env: ALL_ROLES_ENV,
        }
      )
    ).toThrow(BlockchainConfigError);

    expect(() =>
      createRoleTrustDriveContract('DRIVING_SCHOOL', {
        contractAddress: CHECKSUMMED_CONTRACT,
        env: {},
      })
    ).toThrow(BlockchainConfigError);

    expect(() =>
      createRoleTrustDriveContract('DRIVING_SCHOOL', {
        contractAddress: 'bad-address',
        env: ALL_ROLES_ENV,
      })
    ).toThrow(BlockchainConfigError);
  });
});
