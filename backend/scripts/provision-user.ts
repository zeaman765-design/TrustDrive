import path from 'node:path';
import { createInterface } from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';
import { fileURLToPath } from 'node:url';
import { getAddress, isAddress } from 'ethers';
import { z } from 'zod';
import { OperationalRole } from '../generated/prisma/enums.js';

const ALLOWED_ROLES = [
  OperationalRole.LICENSING_AUTHORITY,
  OperationalRole.DRIVING_SCHOOL,
  OperationalRole.EXAMINER,
  OperationalRole.VERIFIER,
] as const;

const ALLOWED_ROLE_SET = new Set<string>(ALLOWED_ROLES);
const MIN_PASSWORD_LENGTH = 12;

export interface ProvisionCliArgs {
  help: boolean;
  dryRun: boolean;
  email: string;
  fullName: string;
  role: OperationalRole;
  walletAddress: string | null;
  organizationName: string | null;
}

function printHelp(): void {
  console.log(`TrustDrive Institutional User Provisioning CLI

Usage:
  npm run user:provision -- --email <email> --full-name "<name>" --role <role> [options]

Required:
  --email <email>            Institutional user email (normalized to lowercase)
  --full-name <name>         Full display name
  --role <role>              One of: ${ALLOWED_ROLES.join(', ')}

Optional:
  --wallet <address>         Ethereum wallet address (0x-prefixed 40 hex chars)
  --org <name>               Organization name (alias: --organization)
  --dry-run                  Validate inputs without prompting or writing to the database
  --help, -h                 Show this help message and exit

Security:
  Passwords are never accepted via CLI arguments or defaults; you will be
  prompted interactively with character echo disabled (minimum ${MIN_PASSWORD_LENGTH} chars).`);
}

function readFlagValue(argv: string[], index: number, flag: string): string {
  const next = argv[index + 1];
  if (next === undefined || next.startsWith('--')) {
    throw new Error(`Missing value for ${flag}.`);
  }
  return next;
}

export function parseProvisionArgs(argv: string[]): ProvisionCliArgs {
  let help = false;
  let dryRun = false;
  let rawEmail: string | undefined;
  let rawFullName: string | undefined;
  let rawRole: string | undefined;
  let rawWallet: string | undefined;
  let rawOrg: string | undefined;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    if (arg === '--help' || arg === '-h') {
      help = true;
      continue;
    }
    if (arg === '--dry-run') {
      dryRun = true;
      continue;
    }
    if (arg === '--password' || arg === '-p' || arg.startsWith('--password=')) {
      throw new Error(
        'Passing passwords via CLI arguments is forbidden. Use the interactive prompt.'
      );
    }
    if (arg === '--email') {
      rawEmail = readFlagValue(argv, i, '--email');
      i += 1;
      continue;
    }
    if (arg === '--full-name') {
      rawFullName = readFlagValue(argv, i, '--full-name');
      i += 1;
      continue;
    }
    if (arg === '--role') {
      rawRole = readFlagValue(argv, i, '--role');
      i += 1;
      continue;
    }
    if (arg === '--wallet') {
      rawWallet = readFlagValue(argv, i, '--wallet');
      i += 1;
      continue;
    }
    if (arg === '--org' || arg === '--organization') {
      rawOrg = readFlagValue(argv, i, arg);
      i += 1;
      continue;
    }
    throw new Error(`Unknown argument: ${arg}`);
  }

  if (help) {
    return {
      help: true,
      dryRun,
      email: '',
      fullName: '',
      role: OperationalRole.VERIFIER,
      walletAddress: null,
      organizationName: null,
    };
  }

  const normalizedEmail = (rawEmail ?? '').trim().toLowerCase();
  const emailCheck = z.string().min(1).pipe(z.email()).safeParse(normalizedEmail);
  if (!emailCheck.success) {
    throw new Error('A valid --email address is required.');
  }

  const fullName = (rawFullName ?? '').trim();
  if (fullName.length === 0) {
    throw new Error('A non-empty --full-name is required.');
  }

  const roleInput = (rawRole ?? '').trim();
  if (!ALLOWED_ROLE_SET.has(roleInput)) {
    throw new Error(
      `Invalid or missing --role. Must be one of: ${ALLOWED_ROLES.join(', ')}.`
    );
  }

  let walletAddress: string | null = null;
  if (rawWallet !== undefined) {
    const trimmedWallet = rawWallet.trim();
    if (!isAddress(trimmedWallet)) {
      throw new Error('Invalid --wallet Ethereum address.');
    }
    walletAddress = getAddress(trimmedWallet);
  }

  const organizationName =
    rawOrg !== undefined && rawOrg.trim().length > 0 ? rawOrg.trim() : null;

  return {
    help: false,
    dryRun,
    email: normalizedEmail,
    fullName,
    role: roleInput as OperationalRole,
    walletAddress,
    organizationName,
  };
}

function promptHidden(promptLabel: string): Promise<string> {
  if (!input.isTTY) {
    return Promise.reject(
      new Error('Interactive TTY is required to enter a password securely.')
    );
  }

  return new Promise((resolve, reject) => {
    output.write(promptLabel);
    const wasRaw = Boolean(input.isRaw);
    input.setRawMode(true);
    input.resume();
    input.setEncoding('utf8');

    const chars: string[] = [];
    let cleanedUp = false;

    const cleanup = (): void => {
      if (cleanedUp) {
        return;
      }
      cleanedUp = true;
      input.removeListener('data', onData);
      input.removeListener('error', onError);
      process.removeListener('SIGTERM', onSigTerm);
      process.removeListener('SIGINT', onSigInt);
      try {
        input.setRawMode(wasRaw);
      } catch {
        // Ignore raw mode restoration errors if stream already closed
      }
      input.pause();
    };

    const fail = (err: Error): void => {
      chars.fill('');
      chars.length = 0;
      cleanup();
      output.write('\n');
      reject(err);
    };

    const onError = (): void => {
      fail(new Error('Terminal input error during password entry.'));
    };

    const onSigTerm = (): void => {
      fail(new Error('Password entry interrupted by SIGTERM.'));
    };

    const onSigInt = (): void => {
      fail(new Error('Password entry cancelled.'));
    };

    const onData = (chunk: string): void => {
      for (const ch of chunk) {
        if (ch === '\r' || ch === '\n') {
          const result = chars.join('');
          chars.fill('');
          chars.length = 0;
          cleanup();
          output.write('\n');
          resolve(result);
          return;
        }
        if (ch === '\u0003') {
          fail(new Error('Password entry cancelled.'));
          return;
        }
        if (ch === '\u007f' || ch === '\b') {
          if (chars.length > 0) {
            chars[chars.length - 1] = '';
            chars.pop();
          }
          continue;
        }
        chars.push(ch);
      }
    };

    input.on('data', onData);
    input.on('error', onError);
    process.on('SIGTERM', onSigTerm);
    process.on('SIGINT', onSigInt);
  });
}

export function validatePasswordPolicy(password: string): void {
  if (password.trim().length === 0) {
    throw new Error('Password must not be empty or whitespace-only.');
  }
  if (password.length < MIN_PASSWORD_LENGTH) {
    throw new Error(
      `Password must be at least ${MIN_PASSWORD_LENGTH} characters long.`
    );
  }
}

async function promptValidatedPassword(): Promise<string> {
  const password = await promptHidden('Password (min 12 chars, hidden): ');
  validatePasswordPolicy(password);
  const confirm = await promptHidden('Confirm password (hidden): ');
  if (password !== confirm) {
    throw new Error('Passwords do not match.');
  }
  return password;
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

export interface SanitizedDatabaseTarget {
  hostname: string;
  databaseName: string;
}

export function parseDatabaseTarget(raw: string | undefined): SanitizedDatabaseTarget {
  if (!raw || raw.trim().length === 0) {
    throw new Error(
      'DATABASE_URL must be explicitly set in the shell environment (backend/.env is not auto-loaded).'
    );
  }

  let parsed: URL;
  try {
    parsed = new URL(raw.trim());
  } catch {
    throw new Error(
      'DATABASE_URL is invalid. Set a valid PostgreSQL connection URL before provisioning users.'
    );
  }

  if (
    (parsed.protocol !== 'postgresql:' && parsed.protocol !== 'postgres:') ||
    parsed.hostname.length === 0
  ) {
    throw new Error(
      'DATABASE_URL is invalid. Set a valid PostgreSQL connection URL before provisioning users.'
    );
  }

  if (isLoopbackHostname(parsed.hostname)) {
    throw new Error(
      'Refusing to provision against a loopback database host (localhost / 127.0.0.1 / ::1).'
    );
  }

  const databaseName = parsed.pathname.replace(/^\/+/, '') || '(default)';
  return {
    hostname: parsed.hostname,
    databaseName,
  };
}

async function confirmTargetDatabase(target: SanitizedDatabaseTarget): Promise<void> {
  if (!input.isTTY) {
    throw new Error('Interactive TTY is required to confirm user provisioning.');
  }
  console.log(
    `Target database: host=${target.hostname}, database=${target.databaseName}`
  );
  const rl = createInterface({ input, output });
  try {
    const answer = await rl.question(
      'Type "PROVISION" to confirm creating this institutional user: '
    );
    if (answer.trim() !== 'PROVISION') {
      throw new Error('Provisioning cancelled by operator.');
    }
  } finally {
    rl.close();
  }
}

async function main(): Promise<void> {
  const args = parseProvisionArgs(process.argv.slice(2));

  if (args.help) {
    printHelp();
    return;
  }

  if (args.dryRun) {
    console.log(
      JSON.stringify(
        {
          dryRun: true,
          email: args.email,
          fullName: args.fullName,
          role: args.role,
          walletAddress: args.walletAddress,
          organizationName: args.organizationName,
          note: 'No database connection or writes performed.',
        },
        null,
        2
      )
    );
    return;
  }

  const dbTarget = parseDatabaseTarget(process.env.DATABASE_URL);
  const password = await promptValidatedPassword();

  const [{ hashPassword }, { connectDatabase, disconnectDatabase, getPrismaClient }] =
    await Promise.all([
      import('../src/middleware/auth.js'),
      import('../src/lib/prisma.js'),
    ]);

  const passwordHash = await hashPassword(password);
  await confirmTargetDatabase(dbTarget);

  try {
    await connectDatabase();
    const prisma = getPrismaClient();
    await prisma.$queryRaw`SELECT 1`;

    const created = await prisma.$transaction(async (tx) => {
      const existingByEmail = await tx.user.findUnique({
        where: { email: args.email },
        select: { id: true },
      });
      if (existingByEmail) {
        throw new Error(`User with email "${args.email}" already exists. Aborting without changes.`);
      }

      if (args.walletAddress !== null) {
        const existingByWallet = await tx.user.findUnique({
          where: { walletAddress: args.walletAddress },
          select: { id: true },
        });
        if (existingByWallet) {
          throw new Error(
            `User with wallet address "${args.walletAddress}" already exists. Aborting without changes.`
          );
        }
      }

      const user = await tx.user.create({
        data: {
          email: args.email,
          passwordHash,
          fullName: args.fullName,
          role: args.role,
          walletAddress: args.walletAddress,
          organizationName: args.organizationName,
          isActive: true,
        },
        select: {
          id: true,
          email: true,
          fullName: true,
          role: true,
          walletAddress: true,
          organizationName: true,
          isActive: true,
          createdAt: true,
        },
      });

      await tx.auditLog.create({
        data: {
          actorUserId: user.id,
          actorRole: user.role,
          action: 'USER_PROVISIONED',
          entityType: 'User',
          entityId: user.id,
          metadata: {
            email: user.email,
            role: user.role,
            walletAddress: user.walletAddress,
            organizationName: user.organizationName,
            source: 'cli:provision-user',
          },
        },
      });

      return user;
    }, { maxWait: 15_000, timeout: 15_000 });

    console.log(
      JSON.stringify(
        {
          status: 'PROVISIONED',
          user: created,
        },
        null,
        2
      )
    );
  } finally {
    await disconnectDatabase().catch(() => undefined);
  }
}

function isMainModule(): boolean {
  if (!process.argv[1]) {
    return false;
  }
  const entryPath = path.resolve(process.argv[1]);
  const selfPath = path.resolve(fileURLToPath(import.meta.url));
  if (process.platform === 'win32') {
    return entryPath.toLowerCase() === selfPath.toLowerCase();
  }
  return entryPath === selfPath;
}

if (isMainModule()) {
  main().catch((error: unknown) => {
    const message =
      error instanceof Error ? error.message : 'User provisioning failed.';
    console.error(`Error: ${message}`);
    process.exitCode = 1;
  });
}
