import { z } from 'zod';

export type NodeEnv = 'development' | 'test' | 'production';

export type Env = Readonly<{
  nodeEnv: NodeEnv;
  port: number;
  databaseUrl: string | undefined;
  frontendUrl: string;
  corsOrigins: readonly string[];
  blockchainRpcUrl: string | undefined;
  blockchainChainId: number | undefined;
  blockchainStartBlock: number;
  trustdriveContractAddress: string | undefined;
  blockchainTxConfirmations: number;
  blockchainTxTimeoutMs: number;
  licensingAuthorityPrivateKey: string | undefined;
  drivingSchoolPrivateKey: string | undefined;
  examinerPrivateKey: string | undefined;
  verifierPrivateKey: string | undefined;
  jwtSecret: string | undefined;
  jwtExpiresIn: string;
  publicVerifyBaseUrl: string | undefined;
}>;

const ETH_ADDRESS_REGEX = /^0x[a-fA-F0-9]{40}$/;
const PRIVATE_KEY_REGEX = /^0x[a-fA-F0-9]{64}$/;
const ZERO_PRIVATE_KEY_REGEX = /^0x0{64}$/;
const INTEGER_STRING_REGEX = /^\d+$/;
const JWT_EXPIRES_IN_REGEX = /^\d+(ms|s|m|h|d|w|y)?$/;

const PLACEHOLDER_JWT_SECRETS = new Set([
  'changeme',
  'change-me',
  'change_me',
  'secret',
  'jwt-secret',
  'jwt_secret',
  'your-jwt-secret',
  'your_jwt_secret',
  'your-secret-here',
  'your_secret_here',
  'placeholder',
  'replace-me',
  'replace_me',
  'default',
  'default-secret',
  'default_secret',
  'password',
]);

function emptyToUndefined(value: unknown): unknown {
  if (value === undefined) {
    return undefined;
  }
  if (typeof value === 'string') {
    return value.trim().length === 0 ? undefined : value;
  }
  return value;
}

function tryParseUrl(value: string): URL | null {
  try {
    return new URL(value);
  } catch {
    return null;
  }
}

function decodeURIComponentSafe(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function isValidHttpUrl(value: string): boolean {
  const url = tryParseUrl(value);
  return (
    url !== null &&
    (url.protocol === 'http:' || url.protocol === 'https:') &&
    url.hostname.length > 0 &&
    url.origin !== 'null'
  );
}

function isValidDatabaseUrl(value: string): boolean {
  const url = tryParseUrl(value);
  return (
    url !== null &&
    (url.protocol === 'postgresql:' || url.protocol === 'postgres:') &&
    url.hostname.length > 0
  );
}

function isValidRpcUrl(value: string): boolean {
  const url = tryParseUrl(value);
  return (
    url !== null &&
    (url.protocol === 'http:' ||
      url.protocol === 'https:' ||
      url.protocol === 'ws:' ||
      url.protocol === 'wss:') &&
    url.hostname.length > 0
  );
}

function isLoopbackHostname(hostname: string): boolean {
  const normalized = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  return (
    normalized === 'localhost' ||
    normalized.endsWith('.localhost') ||
    normalized === '127.0.0.1' ||
    normalized.startsWith('127.') ||
    normalized === '::1' ||
    normalized === '0:0:0:0:0:0:0:1' ||
    normalized === '::ffff:127.0.0.1' ||
    normalized === '::ffff:7f00:1'
  );
}

function hasPlaceholderDbPassword(databaseUrl: string): boolean {
  const url = tryParseUrl(databaseUrl);
  if (!url) {
    return false;
  }
  const decodedPassword = decodeURIComponentSafe(url.password).trim().toLowerCase();
  return (
    decodedPassword === 'your_password' ||
    decodedPassword === 'changeme' ||
    decodedPassword.includes('your_password') ||
    decodedPassword.includes('changeme')
  );
}

function isPlaceholderJwtSecret(secret: string): boolean {
  const normalized = secret.trim().toLowerCase();
  return (
    PLACEHOLDER_JWT_SECRETS.has(normalized) ||
    normalized.startsWith('changeme') ||
    normalized.startsWith('your-jwt-secret') ||
    normalized.startsWith('your_jwt_secret')
  );
}

function createIntegerSchema(min: number, max?: number) {
  return z
    .string({ error: 'Must be a valid integer string' })
    .trim()
    .regex(INTEGER_STRING_REGEX, {
      error:
        max !== undefined
          ? `Must be an integer between ${min} and ${max}`
          : `Must be an integer >= ${min}`,
    })
    .transform((value) => Number(value))
    .refine(
      (num) =>
        Number.isSafeInteger(num) &&
        num >= min &&
        (max === undefined || num <= max),
      {
        error:
          max !== undefined
            ? `Must be an integer between ${min} and ${max}`
            : `Must be an integer >= ${min}`,
      }
    );
}

function createPrivateKeySchema() {
  return z
    .string({ error: 'Must be a 64-hex-character private key prefixed with 0x' })
    .trim()
    .regex(PRIVATE_KEY_REGEX, {
      error: 'Must be a 0x-prefixed 64-hex-character private key',
    })
    .refine((value) => !ZERO_PRIVATE_KEY_REGEX.test(value), {
      error: 'Private key must not be all zeros',
    })
    .optional();
}

const rawEnvSchema = z.object({
  NODE_ENV: z
    .enum(['development', 'test', 'production'], {
      error: 'Must be one of development, test, production',
    })
    .default('development'),
  PORT: createIntegerSchema(1, 65535).default(3000),
  DATABASE_URL: z
    .string({ error: 'Must be a valid PostgreSQL URL' })
    .trim()
    .refine(isValidDatabaseUrl, {
      error: 'Must be a valid postgresql:// or postgres:// URL with a hostname',
    })
    .optional(),
  FRONTEND_URL: z
    .string({ error: 'Must be a valid http or https URL' })
    .trim()
    .refine(isValidHttpUrl, {
      error: 'Must be a valid http:// or https:// URL',
    })
    .default('http://localhost:5173'),
  CORS_ORIGINS: z
    .string({ error: 'Must be a comma-separated list of valid http or https URLs' })
    .optional(),
  BLOCKCHAIN_RPC_URL: z
    .string({ error: 'Must be a valid RPC URL' })
    .trim()
    .refine(isValidRpcUrl, {
      error: 'Must be a valid http://, https://, ws://, or wss:// URL',
    })
    .optional(),
  BLOCKCHAIN_CHAIN_ID: createIntegerSchema(1).optional(),
  BLOCKCHAIN_START_BLOCK: createIntegerSchema(0).optional(),
  TRUSTDRIVE_CONTRACT_ADDRESS: z
    .string({ error: 'Must be a valid Ethereum address' })
    .trim()
    .regex(ETH_ADDRESS_REGEX, {
      error: 'Must be a 0x-prefixed 40-hex-character Ethereum address',
    })
    .optional(),
  BLOCKCHAIN_TX_CONFIRMATIONS: createIntegerSchema(1).default(1),
  BLOCKCHAIN_TX_TIMEOUT_MS: createIntegerSchema(1000).default(30000),
  LICENSING_AUTHORITY_PRIVATE_KEY: createPrivateKeySchema(),
  DRIVING_SCHOOL_PRIVATE_KEY: createPrivateKeySchema(),
  EXAMINER_PRIVATE_KEY: createPrivateKeySchema(),
  VERIFIER_PRIVATE_KEY: createPrivateKeySchema(),
  JWT_SECRET: z
    .string({ error: 'Must be a non-empty string' })
    .trim()
    .refine((value) => value.length >= 32, {
      error: 'Must be at least 32 characters',
    })
    .refine((value) => !isPlaceholderJwtSecret(value), {
      error: 'Must not use a placeholder value',
    })
    .optional(),
  JWT_EXPIRES_IN: z
    .string({ error: 'Must be a valid duration string' })
    .trim()
    .regex(JWT_EXPIRES_IN_REGEX, {
      error: 'Must match a valid duration format such as 1d, 12h, or 3600s',
    })
    .default('1d'),
  PUBLIC_VERIFY_BASE_URL: z
    .string({ error: 'Must be a valid http or https URL' })
    .trim()
    .refine(isValidHttpUrl, {
      error: 'Must be a valid http:// or https:// URL',
    })
    .optional(),
});

function formatZodError(error: z.ZodError): Error {
  const lines = error.issues.map((issue) => {
    const field = issue.path.length > 0 ? issue.path.map(String).join('.') : 'ENV';
    return `- ${field}: ${issue.message}`;
  });
  return new Error(`Invalid environment configuration:\n${lines.join('\n')}`);
}

export function parseEnv(
  input: Record<string, string | undefined> = process.env
): Env {
  const safeInput = input ?? {};
  const preprocessed = {
    NODE_ENV: emptyToUndefined(safeInput.NODE_ENV),
    PORT: emptyToUndefined(safeInput.PORT),
    DATABASE_URL: emptyToUndefined(safeInput.DATABASE_URL),
    FRONTEND_URL: emptyToUndefined(safeInput.FRONTEND_URL),
    CORS_ORIGINS: emptyToUndefined(safeInput.CORS_ORIGINS),
    BLOCKCHAIN_RPC_URL: emptyToUndefined(safeInput.BLOCKCHAIN_RPC_URL),
    BLOCKCHAIN_CHAIN_ID: emptyToUndefined(safeInput.BLOCKCHAIN_CHAIN_ID),
    BLOCKCHAIN_START_BLOCK: emptyToUndefined(safeInput.BLOCKCHAIN_START_BLOCK),
    TRUSTDRIVE_CONTRACT_ADDRESS: emptyToUndefined(safeInput.TRUSTDRIVE_CONTRACT_ADDRESS),
    BLOCKCHAIN_TX_CONFIRMATIONS: emptyToUndefined(safeInput.BLOCKCHAIN_TX_CONFIRMATIONS),
    BLOCKCHAIN_TX_TIMEOUT_MS: emptyToUndefined(safeInput.BLOCKCHAIN_TX_TIMEOUT_MS),
    LICENSING_AUTHORITY_PRIVATE_KEY: emptyToUndefined(
      safeInput.LICENSING_AUTHORITY_PRIVATE_KEY
    ),
    DRIVING_SCHOOL_PRIVATE_KEY: emptyToUndefined(safeInput.DRIVING_SCHOOL_PRIVATE_KEY),
    EXAMINER_PRIVATE_KEY: emptyToUndefined(safeInput.EXAMINER_PRIVATE_KEY),
    VERIFIER_PRIVATE_KEY: emptyToUndefined(safeInput.VERIFIER_PRIVATE_KEY),
    JWT_SECRET: emptyToUndefined(safeInput.JWT_SECRET),
    JWT_EXPIRES_IN: emptyToUndefined(safeInput.JWT_EXPIRES_IN),
    PUBLIC_VERIFY_BASE_URL: emptyToUndefined(safeInput.PUBLIC_VERIFY_BASE_URL),
  };

  const hasExplicitFrontendUrl = preprocessed.FRONTEND_URL !== undefined;

  const fullSchema = rawEnvSchema.superRefine((data, ctx) => {
    const isProduction = data.NODE_ENV === 'production';

    if (isProduction) {
      if (!data.DATABASE_URL) {
        ctx.addIssue({
          code: 'custom',
          path: ['DATABASE_URL'],
          message: 'Required in production',
        });
      } else if (hasPlaceholderDbPassword(data.DATABASE_URL)) {
        ctx.addIssue({
          code: 'custom',
          path: ['DATABASE_URL'],
          message: 'Must not contain a placeholder password in production',
        });
      }

      if (!data.JWT_SECRET) {
        ctx.addIssue({
          code: 'custom',
          path: ['JWT_SECRET'],
          message: 'Required in production',
        });
      }

      if (!hasExplicitFrontendUrl) {
        ctx.addIssue({
          code: 'custom',
          path: ['FRONTEND_URL'],
          message: 'Must be explicitly set in production',
        });
      } else {
        const frontendParsed = tryParseUrl(data.FRONTEND_URL);
        if (frontendParsed && isLoopbackHostname(frontendParsed.hostname)) {
          ctx.addIssue({
            code: 'custom',
            path: ['FRONTEND_URL'],
            message: 'Must not point to a loopback address in production',
          });
        }
      }

      if (!data.CORS_ORIGINS) {
        ctx.addIssue({
          code: 'custom',
          path: ['CORS_ORIGINS'],
          message: 'Required in production',
        });
      }

      if (!data.BLOCKCHAIN_RPC_URL) {
        ctx.addIssue({
          code: 'custom',
          path: ['BLOCKCHAIN_RPC_URL'],
          message: 'Required in production',
        });
      }

      if (data.BLOCKCHAIN_CHAIN_ID === undefined) {
        ctx.addIssue({
          code: 'custom',
          path: ['BLOCKCHAIN_CHAIN_ID'],
          message: 'Required in production',
        });
      }

      if (data.BLOCKCHAIN_START_BLOCK === undefined) {
        ctx.addIssue({
          code: 'custom',
          path: ['BLOCKCHAIN_START_BLOCK'],
          message: 'Required in production',
        });
      }

      if (!data.TRUSTDRIVE_CONTRACT_ADDRESS) {
        ctx.addIssue({
          code: 'custom',
          path: ['TRUSTDRIVE_CONTRACT_ADDRESS'],
          message: 'Required in production',
        });
      }

      if (!data.PUBLIC_VERIFY_BASE_URL) {
        ctx.addIssue({
          code: 'custom',
          path: ['PUBLIC_VERIFY_BASE_URL'],
          message: 'Required in production',
        });
      } else {
        const verifyParsed = tryParseUrl(data.PUBLIC_VERIFY_BASE_URL);
        if (verifyParsed && isLoopbackHostname(verifyParsed.hostname)) {
          ctx.addIssue({
            code: 'custom',
            path: ['PUBLIC_VERIFY_BASE_URL'],
            message: 'Must not point to a loopback address in production',
          });
        }
      }
    }

    if (data.CORS_ORIGINS !== undefined) {
      const segments = data.CORS_ORIGINS.split(',')
        .map((segment) => segment.trim())
        .filter((segment) => segment.length > 0);

      if (segments.length === 0) {
        ctx.addIssue({
          code: 'custom',
          path: ['CORS_ORIGINS'],
          message: 'Must contain at least one valid origin when provided',
        });
        return;
      }

      for (const segment of segments) {
        if (segment === '*') {
          ctx.addIssue({
            code: 'custom',
            path: ['CORS_ORIGINS'],
            message: 'Wildcard "*" is not allowed',
          });
          return;
        }

        const parsedOrigin = tryParseUrl(segment);
        if (
          parsedOrigin === null ||
          (parsedOrigin.protocol !== 'http:' && parsedOrigin.protocol !== 'https:') ||
          parsedOrigin.hostname.length === 0 ||
          parsedOrigin.origin === 'null'
        ) {
          ctx.addIssue({
            code: 'custom',
            path: ['CORS_ORIGINS'],
            message: 'Each entry must be a valid http:// or https:// URL',
          });
          return;
        }

        if (isProduction && isLoopbackHostname(parsedOrigin.hostname)) {
          ctx.addIssue({
            code: 'custom',
            path: ['CORS_ORIGINS'],
            message: 'Must not contain loopback origins in production',
          });
          return;
        }
      }
    }
  });

  let parsed: z.infer<typeof fullSchema>;
  try {
    parsed = fullSchema.parse(preprocessed);
  } catch (error) {
    if (error instanceof z.ZodError) {
      throw formatZodError(error);
    }
    throw new Error('Invalid environment configuration.');
  }

  let corsOrigins: string[];
  if (parsed.CORS_ORIGINS !== undefined) {
    const normalized = parsed.CORS_ORIGINS.split(',')
      .map((segment) => segment.trim())
      .filter((segment) => segment.length > 0)
      .map((segment) => tryParseUrl(segment)!.origin);
    corsOrigins = Array.from(new Set(normalized));
  } else {
    corsOrigins = [tryParseUrl(parsed.FRONTEND_URL)!.origin];
  }

  const frozenResult: Env = Object.freeze({
    nodeEnv: parsed.NODE_ENV,
    port: parsed.PORT,
    databaseUrl: parsed.DATABASE_URL,
    frontendUrl: parsed.FRONTEND_URL,
    corsOrigins: Object.freeze(corsOrigins),
    blockchainRpcUrl: parsed.BLOCKCHAIN_RPC_URL,
    blockchainChainId: parsed.BLOCKCHAIN_CHAIN_ID,
    blockchainStartBlock: parsed.BLOCKCHAIN_START_BLOCK ?? 0,
    trustdriveContractAddress: parsed.TRUSTDRIVE_CONTRACT_ADDRESS,
    blockchainTxConfirmations: parsed.BLOCKCHAIN_TX_CONFIRMATIONS,
    blockchainTxTimeoutMs: parsed.BLOCKCHAIN_TX_TIMEOUT_MS,
    licensingAuthorityPrivateKey: parsed.LICENSING_AUTHORITY_PRIVATE_KEY,
    drivingSchoolPrivateKey: parsed.DRIVING_SCHOOL_PRIVATE_KEY,
    examinerPrivateKey: parsed.EXAMINER_PRIVATE_KEY,
    verifierPrivateKey: parsed.VERIFIER_PRIVATE_KEY,
    jwtSecret: parsed.JWT_SECRET,
    jwtExpiresIn: parsed.JWT_EXPIRES_IN,
    publicVerifyBaseUrl: parsed.PUBLIC_VERIFY_BASE_URL,
  });

  return frozenResult;
}

export const env: Env = parseEnv();
