import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { JsonRpcProvider, getAddress, type Network } from 'ethers';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  BlockchainChainMismatchError,
  BlockchainConfigError,
  BlockchainConnectionError,
  BlockchainContractNotDeployedError,
  createJsonRpcProvider,
  validateChainConnection,
  withTimeout,
  type BlockchainProviderLike,
} from '../src/blockchain/provider.js';
import {
  sanitizeBlockchainError,
  sanitizeRpcUrl,
  scrubSensitiveText,
} from '../src/blockchain/sanitize.js';

const LOWERCASE_CONTRACT = '0x1111111111111111111111111111111111111111';
const MIXED_CASE_RAW_ADDRESS = '0x5aaeb6053f3e94c9b9a09f33669435e7ef1beaed';
const CHECKSUMMED_ADDRESS = getAddress(MIXED_CASE_RAW_ADDRESS);

function listTsFilesRecursive(dir: string): string[] {
  const entries = readdirSync(dir, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...listTsFilesRecursive(fullPath));
    } else if (entry.isFile() && entry.name.endsWith('.ts')) {
      files.push(fullPath);
    }
  }
  return files;
}

function createStubProvider(overrides: Partial<BlockchainProviderLike> = {}): BlockchainProviderLike {
  return {
    getNetwork: vi.fn(async () => ({ chainId: 31337n }) as Network),
    getCode: vi.fn(async () => '0x60806040'),
    getBalance: vi.fn(async () => 0n),
    destroy: vi.fn(),
    ...overrides,
  };
}

describe('M2: Architecture & boundary invariants (src/blockchain/**)', () => {
  it('never imports express, dotenv, or dotenv/config in any src/blockchain/** module', () => {
    const blockchainDir = path.resolve(process.cwd(), 'src', 'blockchain');
    const tsFiles = listTsFilesRecursive(blockchainDir);
    expect(tsFiles.length).toBeGreaterThan(0);

    for (const filePath of tsFiles) {
      const source = readFileSync(filePath, 'utf8');
      expect(source, `${filePath} must not import dotenv`).not.toMatch(
        /['"]dotenv(?:\/config)?['"]/
      );
      expect(source, `${filePath} must not import express`).not.toMatch(
        /['"]express['"]/
      );
    }
  });
});

describe('M2: Secret & URL sanitization (sanitize.ts)', () => {
  it.each([
    ['http://127.0.0.1:8545', 'http://127.0.0.1:8545'],
    ['https://rpc.example.com/', 'https://rpc.example.com'],
    [
      'https://user:SECRET_PASS@rpc.example.com/v2/SECRET_API_KEY?apikey=SECRET_QUERY#frag',
      'https://rpc.example.com/[redacted]?[redacted]',
    ],
    [
      'wss://token:WS_SECRET@ws.example.com/ws/API_KEY?auth=123',
      'wss://ws.example.com/[redacted]?[redacted]',
    ],
    ['not-a-valid-url', '[invalid-rpc-url]'],
    ['', '[invalid-rpc-url]'],
    ['   ', '[invalid-rpc-url]'],
  ])('sanitizeRpcUrl(%j) -> %j', (input, expected) => {
    expect(sanitizeRpcUrl(input)).toBe(expected);
  });

  it('scrubs URLs and extraSecrets (with and without 0x) while preserving normal 0x prefixes', () => {
    const syntheticSecret = '0xAbCdEf1234567890AbCdEf1234567890AbCdEf1234567890AbCdEf1234567890';
    const rawWithoutPrefix = syntheticSecret.slice(2).toLowerCase();
    const text = `RPC failed at https://u:TOP_SECRET@rpc.example.com/v2/KEY_123?token=Q_999 with key ${syntheticSecret} and ${rawWithoutPrefix} at bytecode 0x60806040`;

    const scrubbed = scrubSensitiveText(text, [
      syntheticSecret,
      '0x',
      '0X',
      '   ',
      undefined,
    ]);

    expect(scrubbed).not.toContain('TOP_SECRET');
    expect(scrubbed).not.toContain('KEY_123');
    expect(scrubbed).not.toContain('Q_999');
    expect(scrubbed).not.toContain(syntheticSecret);
    expect(scrubbed).not.toContain(rawWithoutPrefix);
    expect(scrubbed).toContain('https://rpc.example.com/[redacted]?[redacted]');
    expect(scrubbed).toContain('0x60806040');
    expect(scrubbed).toContain('[REDACTED]');
  });

  it('scrubs whitespace-padded 0x-prefixed secrets in both trimmed and 0x-stripped forms while ignoring "  0x  "', () => {
    const trimmedSecret = `0x${'0123456789abcdef'.repeat(4)}`;
    const strippedSecret = trimmedSecret.slice(2);
    const paddedSecret = `  ${trimmedSecret}  `;
    const text = `key=${trimmedSecret} raw=${strippedSecret.toUpperCase()} code=0x60806040`;

    const scrubbed = scrubSensitiveText(text, [paddedSecret, '  0x  ', '  0X  ']);

    expect(scrubbed).toBe('key=[REDACTED] raw=[REDACTED] code=0x60806040');
    expect(scrubbed).not.toContain(trimmedSecret);
    expect(scrubbed).not.toContain(strippedSecret);
  });

  it('returns empty string for empty or non-string text in scrubSensitiveText', () => {
    expect(scrubSensitiveText('')).toBe('');
    expect(scrubSensitiveText(null as unknown as string)).toBe('');
  });

  it('sanitizeBlockchainError preserves safe error code and strips sensitive details', () => {
    const rawErr = Object.assign(
      new Error(
        'request failed against https://user:SECRET_PASS@rpc.example.com/v2/SECRET_API_KEY?apikey=SECRET_QUERY'
      ),
      {
        code: 'SERVER_ERROR',
        fetchRequest: { url: 'https://user:SECRET_PASS@rpc.example.com' },
        privateKey: '0x1234',
      }
    );

    const sanitized = sanitizeBlockchainError(
      rawErr,
      'Provider call failed for https://user:SECRET_PASS@rpc.example.com/v2/SECRET_API_KEY',
      ['SECRET_PASS', 'SECRET_API_KEY', 'SECRET_QUERY']
    ) as Error & { code?: string };

    expect(sanitized).toBeInstanceOf(Error);
    expect(sanitized.code).toBe('SERVER_ERROR');
    expect(sanitized.message).toContain('[SERVER_ERROR]');
    expect(sanitized.message).not.toContain('SECRET_PASS');
    expect(sanitized.message).not.toContain('SECRET_API_KEY');
    expect(sanitized.message).not.toContain('SECRET_QUERY');
    expect(JSON.stringify(sanitized)).not.toContain('SECRET_PASS');
    expect((sanitized as unknown as Record<string, unknown>).fetchRequest).toBeUndefined();
    expect((sanitized as unknown as Record<string, unknown>).privateKey).toBeUndefined();
  });

  it('sanitizeBlockchainError omits unsafe non-alphanumeric error codes and extracts shortMessage/reason', () => {
    const sanitized = sanitizeBlockchainError(
      {
        code: 'BAD CODE!',
        shortMessage: 'bad call at https://u:PASS@rpc.example.com/key',
      },
      'Call failed',
      ['PASS']
    ) as Error & { code?: string };

    expect(sanitized.code).toBeUndefined();
    expect(sanitized.message).not.toContain('PASS');
    expect(sanitized.message).toContain('https://rpc.example.com/[redacted]');
  });
});

describe('M2: createJsonRpcProvider & withTimeout (provider.ts)', () => {
  const createdProviders: JsonRpcProvider[] = [];

  afterEach(() => {
    while (createdProviders.length > 0) {
      const provider = createdProviders.pop();
      provider?.destroy();
    }
  });

  it.each([
    ['unset', undefined],
    ['empty string', ''],
    ['whitespace', '   '],
    ['malformed URL', 'not-a-url'],
    ['ws protocol', 'ws://user:WS_SECRET@127.0.0.1:8545/path'],
    ['wss protocol', 'wss://user:WSS_SECRET@rpc.example.com/ws'],
    ['ftp protocol', 'ftp://rpc.example.com'],
  ])('throws BlockchainConfigError when RPC URL is %s', (_label, rpcUrl) => {
    let caught: unknown;
    try {
      createJsonRpcProvider({ env: { blockchainRpcUrl: rpcUrl } });
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(BlockchainConfigError);
    if (typeof rpcUrl === 'string') {
      expect((caught as Error).message).not.toContain('WS_SECRET');
      expect((caught as Error).message).not.toContain('WSS_SECRET');
    }
  });

  it.each([0, -100, 1.5, Number.NaN, Number.POSITIVE_INFINITY, Number.MAX_SAFE_INTEGER + 1])(
    'throws BlockchainConfigError when timeoutMs is invalid (%s)',
    (badTimeout) => {
      expect(() =>
        createJsonRpcProvider({
          rpcUrl: 'http://127.0.0.1:8545',
          timeoutMs: badTimeout,
        })
      ).toThrow(BlockchainConfigError);
    }
  );

  it('enforces options.env isolation without falling back to global env', () => {
    expect(() =>
      createJsonRpcProvider({
        env: {},
      })
    ).toThrow(BlockchainConfigError);
  });

  it.each(['http://127.0.0.1:8545', 'https://rpc.example.com'])(
    'constructs a JsonRpcProvider for valid URL (%s)',
    (rpcUrl) => {
      const provider = createJsonRpcProvider({
        env: { blockchainRpcUrl: rpcUrl, blockchainTxTimeoutMs: 5_000 },
      });
      createdProviders.push(provider);

      expect(provider).toBeInstanceOf(JsonRpcProvider);
    }
  );

  it('withTimeout resolves before deadline and rejects with TIMEOUT without unhandledRejection when inner rejects late', async () => {
    const fast = await withTimeout(Promise.resolve('ok'), 200, 'fastOp');
    expect(fast).toBe('ok');

    const unhandled: unknown[] = [];
    const handler = (reason: unknown) => {
      unhandled.push(reason);
    };
    process.on('unhandledRejection', handler);

    try {
      const lateReject = new Promise<string>((_resolve, reject) => {
        setTimeout(() => reject(new Error('late failure')), 40);
      });

      await expect(withTimeout(lateReject, 10, 'slowOp')).rejects.toMatchObject({
        name: 'BlockchainConnectionError',
        code: 'TIMEOUT',
      });

      await new Promise((resolve) => setTimeout(resolve, 70));
      expect(unhandled).toHaveLength(0);
    } finally {
      process.off('unhandledRejection', handler);
    }
  });
});

describe('M2: validateChainConnection (provider.ts)', () => {
  it('succeeds when chainId matches and bytecode is valid, returning checksummed address and byte length', async () => {
    const provider = createStubProvider({
      getNetwork: vi.fn(async () => ({ chainId: 31337n }) as Network),
      getCode: vi.fn(async () => '0x60806040'),
    });

    const result = await validateChainConnection({
      provider,
      env: {
        blockchainChainId: 31337,
        trustdriveContractAddress: MIXED_CASE_RAW_ADDRESS,
        blockchainTxTimeoutMs: 5_000,
      },
    });

    expect(result).toEqual({
      chainId: 31337,
      contractAddress: CHECKSUMMED_ADDRESS,
      hasCode: true,
      codeByteLength: 4,
    });
    expect(provider.getNetwork).toHaveBeenCalledTimes(1);
    expect(provider.getCode).toHaveBeenCalledWith(CHECKSUMMED_ADDRESS);
    // Caller-supplied provider is not destroyed by validateChainConnection
    expect(provider.destroy).not.toHaveBeenCalled();
  });

  it('enforces options.env isolation and validates expectedChainId and contractAddress', async () => {
    const provider = createStubProvider();

    await expect(
      validateChainConnection({
        provider,
        env: {},
      })
    ).rejects.toThrow(BlockchainConfigError);

    await expect(
      validateChainConnection({
        provider,
        expectedChainId: 0,
        contractAddress: LOWERCASE_CONTRACT,
      })
    ).rejects.toThrow(BlockchainConfigError);

    await expect(
      validateChainConnection({
        provider,
        expectedChainId: 1.5,
        contractAddress: LOWERCASE_CONTRACT,
      })
    ).rejects.toThrow(BlockchainConfigError);

    await expect(
      validateChainConnection({
        provider,
        expectedChainId: 31337,
        contractAddress: 'not-an-address',
      })
    ).rejects.toThrow(BlockchainConfigError);
  });

  it('throws BlockchainChainMismatchError when connected chainId differs from expectedChainId', async () => {
    const provider = createStubProvider({
      getNetwork: vi.fn(async () => ({ chainId: 11155111n }) as Network),
    });

    let caught: unknown;
    try {
      await validateChainConnection({
        provider,
        expectedChainId: 31337,
        contractAddress: LOWERCASE_CONTRACT,
      });
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(BlockchainChainMismatchError);
    const mismatch = caught as BlockchainChainMismatchError;
    expect(mismatch.expectedChainId).toBe(31337);
    expect(mismatch.actualChainId).toBe(11155111n);
    expect(provider.getCode).not.toHaveBeenCalled();
  });

  it.each(['0x', '0x0', '0x0000', '0x123', ''])(
    'throws BlockchainContractNotDeployedError when getCode returns %j',
    async (badCode) => {
      const provider = createStubProvider({
        getCode: vi.fn(async () => badCode),
      });

      let caught: unknown;
      try {
        await validateChainConnection({
          provider,
          expectedChainId: 31337,
          contractAddress: MIXED_CASE_RAW_ADDRESS,
        });
      } catch (err) {
        caught = err;
      }

      expect(caught).toBeInstanceOf(BlockchainContractNotDeployedError);
      expect((caught as BlockchainContractNotDeployedError).contractAddress).toBe(
        CHECKSUMMED_ADDRESS
      );
    }
  );

  it('throws BlockchainConnectionError on getNetwork or getCode timeout without unhandledRejection', async () => {
    const unhandled: unknown[] = [];
    const handler = (reason: unknown) => {
      unhandled.push(reason);
    };
    process.on('unhandledRejection', handler);

    try {
      const hangingNetworkProvider = createStubProvider({
        getNetwork: vi.fn(
          () =>
            new Promise<Network>((_resolve, reject) => {
              setTimeout(() => reject(new Error('late network rejection')), 80);
            })
        ),
      });

      await expect(
        validateChainConnection({
          provider: hangingNetworkProvider,
          expectedChainId: 31337,
          contractAddress: LOWERCASE_CONTRACT,
          timeoutMs: 25,
        })
      ).rejects.toMatchObject({
        name: 'BlockchainConnectionError',
        code: 'TIMEOUT',
      });

      const hangingCodeProvider = createStubProvider({
        getCode: vi.fn(
          () =>
            new Promise<string>((_resolve, reject) => {
              setTimeout(() => reject(new Error('late getCode rejection')), 80);
            })
        ),
      });

      await expect(
        validateChainConnection({
          provider: hangingCodeProvider,
          expectedChainId: 31337,
          contractAddress: LOWERCASE_CONTRACT,
          timeoutMs: 25,
        })
      ).rejects.toMatchObject({
        name: 'BlockchainConnectionError',
        code: 'TIMEOUT',
      });

      await new Promise((resolve) => setTimeout(resolve, 100));
      expect(unhandled).toHaveLength(0);
    } finally {
      process.off('unhandledRejection', handler);
    }
  });

  it('sanitizes RPC errors containing credentials, API key paths, and query tokens', async () => {
    const secretRpcUrl =
      'https://user:SECRET_PASS@rpc.example.com/v2/SECRET_API_KEY?apikey=SECRET_QUERY';

    const failingNetworkProvider = createStubProvider({
      getNetwork: vi.fn(async () => {
        throw Object.assign(
          new Error(`connection refused for ${secretRpcUrl}`),
          {
            code: 'NETWORK_ERROR',
            fetchRequest: { url: secretRpcUrl },
          }
        );
      }),
    });

    let networkErr: unknown;
    try {
      await validateChainConnection({
        provider: failingNetworkProvider,
        rpcUrl: secretRpcUrl,
        expectedChainId: 31337,
        contractAddress: LOWERCASE_CONTRACT,
      });
    } catch (err) {
      networkErr = err;
    }

    expect(networkErr).toBeInstanceOf(BlockchainConnectionError);
    expect((networkErr as BlockchainConnectionError).code).toBe('NETWORK_ERROR');
    const serializedNetworkErr = JSON.stringify(networkErr);
    for (const secret of ['SECRET_PASS', 'SECRET_API_KEY', 'SECRET_QUERY', 'user:SECRET_PASS']) {
      expect((networkErr as Error).message).not.toContain(secret);
      expect(serializedNetworkErr).not.toContain(secret);
    }

    const failingCodeProvider = createStubProvider({
      getCode: vi.fn(async () => {
        throw Object.assign(
          new Error(`bad gateway at ${secretRpcUrl}`),
          { code: 'SERVER_ERROR' }
        );
      }),
    });

    let codeErr: unknown;
    try {
      await validateChainConnection({
        provider: failingCodeProvider,
        env: {
          blockchainRpcUrl: secretRpcUrl,
          blockchainChainId: 31337,
          trustdriveContractAddress: LOWERCASE_CONTRACT,
        },
      });
    } catch (err) {
      codeErr = err;
    }

    expect(codeErr).toBeInstanceOf(BlockchainConnectionError);
    expect((codeErr as BlockchainConnectionError).code).toBe('SERVER_ERROR');
    const serializedCodeErr = JSON.stringify(codeErr);
    for (const secret of ['SECRET_PASS', 'SECRET_API_KEY', 'SECRET_QUERY', 'user:SECRET_PASS']) {
      expect((codeErr as Error).message).not.toContain(secret);
      expect(serializedCodeErr).not.toContain(secret);
    }
  });
});
