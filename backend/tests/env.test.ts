import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseEnv } from '../src/config/env.js';

const DUMMY_KEY_A = `0x${'a'.repeat(64)}`;
const DUMMY_KEY_B = `0x${'b'.repeat(64)}`;
const DUMMY_KEY_C = `0x${'c'.repeat(64)}`;
const DUMMY_KEY_D = `0x${'d'.repeat(64)}`;
const DUMMY_CONTRACT = '0x1111111111111111111111111111111111111111';
const DUMMY_JWT_SECRET = 'synthetic-test-jwt-secret-minimum-32-chars';

describe('parseEnv', () => {
  it('returns defaults without auto-loading backend/.env', () => {
    const result = parseEnv({});

    expect(result).toEqual({
      nodeEnv: 'development',
      port: 3000,
      databaseUrl: undefined,
      frontendUrl: 'http://localhost:5173',
      corsOrigins: ['http://localhost:5173'],
      blockchainRpcUrl: undefined,
      blockchainChainId: undefined,
      blockchainStartBlock: 0,
      trustdriveContractAddress: undefined,
      blockchainTxConfirmations: 1,
      blockchainTxTimeoutMs: 30000,
      licensingAuthorityPrivateKey: undefined,
      drivingSchoolPrivateKey: undefined,
      examinerPrivateKey: undefined,
      verifierPrivateKey: undefined,
      jwtSecret: undefined,
      jwtExpiresIn: '1d',
      publicVerifyBaseUrl: undefined,
    });

    const envSource = readFileSync(new URL('../src/config/env.ts', import.meta.url), 'utf8');
    const appSource = readFileSync(new URL('../src/app.ts', import.meta.url), 'utf8');
    expect(envSource).not.toMatch(/['"]dotenv(?:\/config)?['"]/);
    expect(appSource).not.toMatch(/['"]dotenv(?:\/config)?['"]/);
  });

  it('treats empty or whitespace-only optional variables as undefined/default', () => {
    const result = parseEnv({
      NODE_ENV: '  ',
      PORT: '   ',
      DATABASE_URL: '',
      FRONTEND_URL: '   ',
      CORS_ORIGINS: '  ',
      BLOCKCHAIN_RPC_URL: '',
      BLOCKCHAIN_CHAIN_ID: ' ',
      TRUSTDRIVE_CONTRACT_ADDRESS: '',
      BLOCKCHAIN_TX_CONFIRMATIONS: ' ',
      BLOCKCHAIN_TX_TIMEOUT_MS: '',
      LICENSING_AUTHORITY_PRIVATE_KEY: '  ',
      DRIVING_SCHOOL_PRIVATE_KEY: '',
      EXAMINER_PRIVATE_KEY: '',
      VERIFIER_PRIVATE_KEY: '',
      JWT_SECRET: '   ',
      JWT_EXPIRES_IN: '',
      PUBLIC_VERIFY_BASE_URL: ' ',
    });

    expect(result.nodeEnv).toBe('development');
    expect(result.port).toBe(3000);
    expect(result.frontendUrl).toBe('http://localhost:5173');
    expect(result.corsOrigins).toEqual(['http://localhost:5173']);
    expect(result.databaseUrl).toBeUndefined();
    expect(result.jwtSecret).toBeUndefined();
    expect(result.jwtExpiresIn).toBe('1d');
  });

  it('returns a deeply frozen configuration object', () => {
    const result = parseEnv({});

    expect(Object.isFrozen(result)).toBe(true);
    expect(Object.isFrozen(result.corsOrigins)).toBe(true);
    expect(() => {
      (result as Record<string, unknown>).port = 4000;
    }).toThrow(TypeError);
    expect(() => {
      (result.corsOrigins as string[]).push('https://extra.example.com');
    }).toThrow(TypeError);
  });

  it('parses a complete valid configuration with all 17 variables', () => {
    const result = parseEnv({
      NODE_ENV: 'test',
      PORT: '4100',
      DATABASE_URL: 'postgresql://testuser:test_pass_123@db.example.internal:5432/trustdrive_test?schema=public',
      FRONTEND_URL: 'https://portal.example.com',
      CORS_ORIGINS: 'https://portal.example.com, https://admin.example.com',
      BLOCKCHAIN_RPC_URL: 'https://rpc.example.internal/v1',
      BLOCKCHAIN_CHAIN_ID: '31337',
      BLOCKCHAIN_START_BLOCK: '12345',
      TRUSTDRIVE_CONTRACT_ADDRESS: DUMMY_CONTRACT,
      BLOCKCHAIN_TX_CONFIRMATIONS: '3',
      BLOCKCHAIN_TX_TIMEOUT_MS: '45000',
      LICENSING_AUTHORITY_PRIVATE_KEY: DUMMY_KEY_A,
      DRIVING_SCHOOL_PRIVATE_KEY: DUMMY_KEY_B,
      EXAMINER_PRIVATE_KEY: DUMMY_KEY_C,
      VERIFIER_PRIVATE_KEY: DUMMY_KEY_D,
      JWT_SECRET: DUMMY_JWT_SECRET,
      JWT_EXPIRES_IN: '12h',
      PUBLIC_VERIFY_BASE_URL: 'https://verify.example.com',
    });

    expect(result).toEqual({
      nodeEnv: 'test',
      port: 4100,
      databaseUrl: 'postgresql://testuser:test_pass_123@db.example.internal:5432/trustdrive_test?schema=public',
      frontendUrl: 'https://portal.example.com',
      corsOrigins: ['https://portal.example.com', 'https://admin.example.com'],
      blockchainRpcUrl: 'https://rpc.example.internal/v1',
      blockchainChainId: 31337,
      blockchainStartBlock: 12345,
      trustdriveContractAddress: DUMMY_CONTRACT,
      blockchainTxConfirmations: 3,
      blockchainTxTimeoutMs: 45000,
      licensingAuthorityPrivateKey: DUMMY_KEY_A,
      drivingSchoolPrivateKey: DUMMY_KEY_B,
      examinerPrivateKey: DUMMY_KEY_C,
      verifierPrivateKey: DUMMY_KEY_D,
      jwtSecret: DUMMY_JWT_SECRET,
      jwtExpiresIn: '12h',
      publicVerifyBaseUrl: 'https://verify.example.com',
    });
  });

  describe('CORS_ORIGINS override behavior', () => {
    it('derives corsOrigins from FRONTEND_URL origin when CORS_ORIGINS is omitted', () => {
      const result = parseEnv({
        FRONTEND_URL: 'https://portal.example.com:8443/dashboard?tab=1',
      });
      expect(result.corsOrigins).toEqual(['https://portal.example.com:8443']);
    });

    it('supports a single CORS_ORIGINS override', () => {
      const result = parseEnv({
        FRONTEND_URL: 'https://portal.example.com',
        CORS_ORIGINS: 'https://single.example.com',
      });
      expect(result.corsOrigins).toEqual(['https://single.example.com']);
    });

    it('trims, normalizes paths to origins, and deduplicates multiple origins', () => {
      const result = parseEnv({
        CORS_ORIGINS:
          ' https://one.example.com/path/a , https://two.example.com:9000/b , https://one.example.com/other ',
      });
      expect(result.corsOrigins).toEqual([
        'https://one.example.com',
        'https://two.example.com:9000',
      ]);
      expect(Object.isFrozen(result.corsOrigins)).toBe(true);
    });

    it.each([
      '*',
      'https://one.example.com, *',
      'not-a-url',
      'ftp://files.example.com',
      'https://one.example.com, invalid-origin',
      ',',
      ' , , ',
    ])('rejects invalid CORS_ORIGINS value %j', (corsOrigins) => {
      expect(() => parseEnv({ CORS_ORIGINS: corsOrigins })).toThrow();
    });
  });

  describe('numeric, URL, and cryptographic format validation', () => {
    it.each(['0', '-1', '65536', 'abc', '3000.5'])('rejects invalid PORT %j', (port) => {
      expect(() => parseEnv({ PORT: port })).toThrow();
    });

    it.each(['not-a-url', 'ftp://frontend.example.com', 'javascript:alert(1)'])(
      'rejects invalid FRONTEND_URL %j',
      (frontendUrl) => {
        expect(() => parseEnv({ FRONTEND_URL: frontendUrl })).toThrow();
      },
    );

    it.each([
      'not-a-url',
      'http://db.example.com:5432/trustdrive',
      'mysql://user:pass@db.example.com:3306/trustdrive',
      'postgresql:///no-host',
    ])('rejects invalid DATABASE_URL %j', (databaseUrl) => {
      expect(() => parseEnv({ DATABASE_URL: databaseUrl })).toThrow();
    });

    it.each(['not-a-url', 'ftp://rpc.example.com', 'postgresql://db.example.com'])(
      'rejects invalid BLOCKCHAIN_RPC_URL %j',
      (blockchainRpcUrl) => {
        expect(() => parseEnv({ BLOCKCHAIN_RPC_URL: blockchainRpcUrl })).toThrow();
      },
    );

    it.each(['not-a-url', 'ws://verify.example.com', 'ftp://verify.example.com'])(
      'rejects invalid PUBLIC_VERIFY_BASE_URL %j',
      (publicVerifyBaseUrl) => {
        expect(() => parseEnv({ PUBLIC_VERIFY_BASE_URL: publicVerifyBaseUrl })).toThrow();
      },
    );

    it.each(['0', '-5', '1.5', 'invalid'])(
      'rejects invalid BLOCKCHAIN_CHAIN_ID %j',
      (blockchainChainId) => {
        expect(() => parseEnv({ BLOCKCHAIN_CHAIN_ID: blockchainChainId })).toThrow();
      },
    );

    it.each(['-1', '1.5', 'invalid'])(
      'rejects invalid BLOCKCHAIN_START_BLOCK %j',
      (blockchainStartBlock) => {
        expect(() => parseEnv({ BLOCKCHAIN_START_BLOCK: blockchainStartBlock })).toThrow();
      },
    );

    it.each([
      '1111111111111111111111111111111111111111',
      '0x1234',
      `0x${'a'.repeat(42)}`,
      `0x${'g'.repeat(40)}`,
    ])('rejects invalid TRUSTDRIVE_CONTRACT_ADDRESS %j', (trustdriveContractAddress) => {
      expect(() => parseEnv({ TRUSTDRIVE_CONTRACT_ADDRESS: trustdriveContractAddress })).toThrow();
    });

    it.each([
      'LICENSING_AUTHORITY_PRIVATE_KEY',
      'DRIVING_SCHOOL_PRIVATE_KEY',
      'EXAMINER_PRIVATE_KEY',
      'VERIFIER_PRIVATE_KEY',
    ] as const)('rejects malformed or all-zero %s', (keyName) => {
      const invalidValues = [
        'a'.repeat(64),
        `0x${'a'.repeat(63)}`,
        `0x${'a'.repeat(65)}`,
        `0x${'z'.repeat(64)}`,
        `0x${'0'.repeat(64)}`,
      ];

      for (const value of invalidValues) {
        expect(() => parseEnv({ [keyName]: value })).toThrow();
      }
    });

    it.each([
      `   ${'a'.repeat(29)}`,
      `${'a'.repeat(28)}    `,
      `  ${'a'.repeat(30)}  `,
    ])('rejects whitespace-padded JWT_SECRET shorter than 32 trimmed characters %j', (jwtSecret) => {
      expect(() => parseEnv({ JWT_SECRET: jwtSecret })).toThrow();
    });

    it('trims surrounding whitespace on valid 32+ character JWT_SECRET', () => {
      const result = parseEnv({ JWT_SECRET: `  ${DUMMY_JWT_SECRET}  ` });
      expect(result.jwtSecret).toBe(DUMMY_JWT_SECRET);
    });
  });

  describe('production environment hardening', () => {
    const validProductionEnv = {
      NODE_ENV: 'production',
      DATABASE_URL: 'postgresql://prod_user:synthetic_prod_pw_99@db.prod.example.com:5432/trustdrive',
      FRONTEND_URL: 'https://trustdrive.example.com',
      CORS_ORIGINS: 'https://trustdrive.example.com',
      BLOCKCHAIN_RPC_URL: 'https://sepolia.example.internal/v1',
      BLOCKCHAIN_CHAIN_ID: '11155111',
      BLOCKCHAIN_START_BLOCK: '7500000',
      TRUSTDRIVE_CONTRACT_ADDRESS: DUMMY_CONTRACT,
      PUBLIC_VERIFY_BASE_URL: 'https://trustdrive.example.com/verify',
      JWT_SECRET: DUMMY_JWT_SECRET,
    };

    it('accepts a valid hardened production configuration', () => {
      const result = parseEnv(validProductionEnv);

      expect(result.nodeEnv).toBe('production');
      expect(result.databaseUrl).toBe(validProductionEnv.DATABASE_URL);
      expect(result.frontendUrl).toBe(validProductionEnv.FRONTEND_URL);
      expect(result.corsOrigins).toEqual(['https://trustdrive.example.com']);
      expect(result.blockchainChainId).toBe(11155111);
      expect(result.blockchainStartBlock).toBe(7500000);
      expect(result.publicVerifyBaseUrl).toBe('https://trustdrive.example.com/verify');
      expect(result.jwtSecret).toBe(DUMMY_JWT_SECRET);
    });

    it.each([
      ['missing DATABASE_URL', { ...validProductionEnv, DATABASE_URL: undefined }],
      [
        'placeholder YOUR_PASSWORD in DATABASE_URL',
        {
          ...validProductionEnv,
          DATABASE_URL: 'postgresql://postgres:YOUR_PASSWORD@db.prod.example.com:5432/trustdrive',
        },
      ],
      ['missing JWT_SECRET', { ...validProductionEnv, JWT_SECRET: undefined }],
      ['short JWT_SECRET', { ...validProductionEnv, JWT_SECRET: 'too-short-secret' }],
      ['placeholder JWT_SECRET', { ...validProductionEnv, JWT_SECRET: 'changeme' }],
      ['missing FRONTEND_URL', { ...validProductionEnv, FRONTEND_URL: undefined }],
      [
        'localhost FRONTEND_URL',
        { ...validProductionEnv, FRONTEND_URL: 'http://localhost:5173' },
      ],
      [
        '127.0.0.1 FRONTEND_URL',
        { ...validProductionEnv, FRONTEND_URL: 'http://127.0.0.1:5173' },
      ],
      [
        '::1 FRONTEND_URL',
        { ...validProductionEnv, FRONTEND_URL: 'http://[::1]:5173' },
      ],
      ['missing CORS_ORIGINS', { ...validProductionEnv, CORS_ORIGINS: undefined }],
      [
        'localhost in CORS_ORIGINS',
        {
          ...validProductionEnv,
          CORS_ORIGINS: 'https://trustdrive.example.com,http://localhost:5173',
        },
      ],
      [
        '127.0.0.1 in CORS_ORIGINS',
        { ...validProductionEnv, CORS_ORIGINS: 'http://127.0.0.1:3000' },
      ],
      [
        '::1 in CORS_ORIGINS',
        { ...validProductionEnv, CORS_ORIGINS: 'http://[::1]:3000' },
      ],
      ['wildcard CORS_ORIGINS', { ...validProductionEnv, CORS_ORIGINS: '*' }],
      ['missing BLOCKCHAIN_RPC_URL', { ...validProductionEnv, BLOCKCHAIN_RPC_URL: undefined }],
      ['missing BLOCKCHAIN_CHAIN_ID', { ...validProductionEnv, BLOCKCHAIN_CHAIN_ID: undefined }],
      ['missing BLOCKCHAIN_START_BLOCK', { ...validProductionEnv, BLOCKCHAIN_START_BLOCK: undefined }],
      [
        'missing TRUSTDRIVE_CONTRACT_ADDRESS',
        { ...validProductionEnv, TRUSTDRIVE_CONTRACT_ADDRESS: undefined },
      ],
      [
        'missing PUBLIC_VERIFY_BASE_URL',
        { ...validProductionEnv, PUBLIC_VERIFY_BASE_URL: undefined },
      ],
      [
        'localhost PUBLIC_VERIFY_BASE_URL',
        { ...validProductionEnv, PUBLIC_VERIFY_BASE_URL: 'http://localhost:5173/verify' },
      ],
    ])('rejects production configuration with %s', (_label, input) => {
      expect(() => parseEnv(input)).toThrow();
    });
  });

  describe('secret redaction in validation errors', () => {
    it.each([
      [
        'DATABASE_URL with invalid protocol',
        { DATABASE_URL: 'http://user:SUPER_SECRET_DB_PASS_123@db.example.com:5432/trustdrive' },
        'SUPER_SECRET_DB_PASS_123',
      ],
      [
        'unparseable DATABASE_URL',
        { DATABASE_URL: 'bad://user:SUPER_SECRET_DB_PASS_456@[' },
        'SUPER_SECRET_DB_PASS_456',
      ],
      [
        'invalid JWT_SECRET',
        { JWT_SECRET: 'SUPER_SECRET_JWT_VALUE_789' },
        'SUPER_SECRET_JWT_VALUE_789',
      ],
      [
        'invalid LICENSING_AUTHORITY_PRIVATE_KEY',
        { LICENSING_AUTHORITY_PRIVATE_KEY: '0xSUPER_SECRET_PRIVKEY_ABC' },
        'SUPER_SECRET_PRIVKEY_ABC',
      ],
    ])('never exposes dummy secret substring for %s', (_label, input, secretSubstring) => {
      let caught: unknown;
      try {
        parseEnv(input);
      } catch (err) {
        caught = err;
      }

      expect(caught).toBeInstanceOf(Error);
      const err = caught as Error;
      expect(err.message).not.toContain(secretSubstring);
      expect(JSON.stringify(err)).not.toContain(secretSubstring);
    });
  });
});
