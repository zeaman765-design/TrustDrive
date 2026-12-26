import util from 'node:util';
import { PrismaPg } from '@prisma/adapter-pg';
import { Pool } from 'pg';
import { PrismaClient } from '../../generated/prisma/client.js';
import { env } from '../config/env.js';

export type PrismaState = {
  prisma: PrismaClient;
  pool: Pool;
};

const globalForPrisma = globalThis as typeof globalThis & {
  __trustdrivePrismaState?: PrismaState;
};

let prismaState: PrismaState | undefined;
let activeDisconnectPromise: Promise<void> | undefined;

export function createPrismaClient(databaseUrl?: string): PrismaState {
  const connectionString = databaseUrl ?? env.databaseUrl;
  if (!connectionString || connectionString.trim().length === 0) {
    throw new Error('DATABASE_URL is required to create a Prisma client.');
  }

  const pool = new Pool({ connectionString });
  pool.on('error', (err) => {
    const code =
      typeof (err as NodeJS.ErrnoException | undefined)?.code === 'string'
        ? (err as NodeJS.ErrnoException).code
        : 'UNKNOWN';
    console.error(`PostgreSQL pool error (code: ${code}).`);
  });

  const adapter = new PrismaPg(pool);
  const client = new PrismaClient({ adapter });

  return { prisma: client, pool };
}

function getOrInitializePrismaState(): PrismaState {
  if (prismaState && !prismaState.pool.ending && !prismaState.pool.ended) {
    return prismaState;
  }

  if (
    env.nodeEnv !== 'production' &&
    globalForPrisma.__trustdrivePrismaState &&
    !globalForPrisma.__trustdrivePrismaState.pool.ending &&
    !globalForPrisma.__trustdrivePrismaState.pool.ended
  ) {
    prismaState = globalForPrisma.__trustdrivePrismaState;
    return prismaState;
  }

  if (!env.databaseUrl) {
    throw new Error('DATABASE_URL is required to connect to PostgreSQL.');
  }

  const created = createPrismaClient(env.databaseUrl);
  prismaState = created;

  if (env.nodeEnv !== 'production') {
    globalForPrisma.__trustdrivePrismaState = created;
  }

  return created;
}

export function getPrismaClient(): PrismaClient {
  return getOrInitializePrismaState().prisma;
}

export const prisma: PrismaClient = new Proxy({} as PrismaClient, {
  get(_target, prop) {
    if (prop === 'then' || prop === 'toJSON') {
      return undefined;
    }
    if (prop === Symbol.toStringTag) {
      return 'PrismaClient';
    }
    if (prop === util.inspect.custom) {
      return () => '[PrismaClient Proxy]';
    }

    const client = getPrismaClient();
    const value = Reflect.get(client, prop, client);
    return typeof value === 'function' ? value.bind(client) : value;
  },
});

export async function connectDatabase(): Promise<void> {
  const hasCachedState =
    Boolean(
      prismaState && !prismaState.pool.ending && !prismaState.pool.ended
    ) ||
    (env.nodeEnv !== 'production' &&
      Boolean(
        globalForPrisma.__trustdrivePrismaState &&
          !globalForPrisma.__trustdrivePrismaState.pool.ending &&
          !globalForPrisma.__trustdrivePrismaState.pool.ended
      ));

  if (!hasCachedState && !env.databaseUrl) {
    throw new Error('DATABASE_URL is required to connect to PostgreSQL.');
  }

  const client = getPrismaClient();
  await client.$connect();
}

export async function disconnectDatabase(): Promise<void> {
  const state =
    prismaState ??
    (env.nodeEnv !== 'production'
      ? globalForPrisma.__trustdrivePrismaState
      : undefined);

  prismaState = undefined;
  globalForPrisma.__trustdrivePrismaState = undefined;

  const previousDisconnect = activeDisconnectPromise;

  if (!state) {
    if (previousDisconnect) {
      await previousDisconnect;
    }
    return;
  }

  const disconnectPromise = (async () => {
    if (previousDisconnect) {
      try {
        await previousDisconnect;
      } catch {
        // Ensure an earlier disconnect failure does not prevent shutting down the new state.
      }
    }

    try {
      await state.prisma.$disconnect();
    } finally {
      if (!state.pool.ending && !state.pool.ended) {
        await state.pool.end();
      }
    }
  })();

  activeDisconnectPromise = disconnectPromise;
  try {
    await disconnectPromise;
  } finally {
    if (activeDisconnectPromise === disconnectPromise) {
      activeDisconnectPromise = undefined;
    }
  }
}
