import { readFileSync } from 'node:fs';
import util from 'node:util';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const TEST_DB_URL =
  'postgresql://testuser:synthetic_pw_123@db.example.internal:5432/trustdrive_test';
const GLOBAL_STATE_KEY = '__trustdrivePrismaState';

type GlobalWithPrismaState = typeof globalThis & {
  [GLOBAL_STATE_KEY]?: unknown;
};

function clearGlobalPrismaState(): void {
  delete (globalThis as GlobalWithPrismaState)[GLOBAL_STATE_KEY];
}

describe('Database client lifecycle and singleton behavior (src/lib/prisma.ts)', () => {
  const originalDatabaseUrl = process.env.DATABASE_URL;
  const originalNodeEnv = process.env.NODE_ENV;
  const originalJwtSecret = process.env.JWT_SECRET;
  const originalFrontendUrl = process.env.FRONTEND_URL;

  beforeEach(() => {
    vi.resetModules();
    vi.restoreAllMocks();
    clearGlobalPrismaState();
    delete process.env.DATABASE_URL;
    delete process.env.JWT_SECRET;
    delete process.env.FRONTEND_URL;
    process.env.NODE_ENV = 'test';
  });

  afterEach(() => {
    vi.doUnmock('pg');
    vi.doUnmock('@prisma/adapter-pg');
    vi.doUnmock('../generated/prisma/client.js');
    vi.restoreAllMocks();
    clearGlobalPrismaState();

    if (originalDatabaseUrl === undefined) {
      delete process.env.DATABASE_URL;
    } else {
      process.env.DATABASE_URL = originalDatabaseUrl;
    }

    if (originalNodeEnv === undefined) {
      delete process.env.NODE_ENV;
    } else {
      process.env.NODE_ENV = originalNodeEnv;
    }

    if (originalJwtSecret === undefined) {
      delete process.env.JWT_SECRET;
    } else {
      process.env.JWT_SECRET = originalJwtSecret;
    }

    if (originalFrontendUrl === undefined) {
      delete process.env.FRONTEND_URL;
    } else {
      process.env.FRONTEND_URL = originalFrontendUrl;
    }
  });

  it('does not import dotenv or dotenv/config in src/lib/prisma.ts', () => {
    const source = readFileSync(new URL('../src/lib/prisma.ts', import.meta.url), 'utf8');
    expect(source).not.toMatch(/['"]dotenv(?:\/config)?['"]/);
  });

  it('exports expected symbols and imports cleanly when DATABASE_URL is unset', async () => {
    const prismaModule = await import('../src/lib/prisma.js');

    expect(prismaModule.prisma).toBeDefined();
    expect(typeof prismaModule.createPrismaClient).toBe('function');
    expect(typeof prismaModule.getPrismaClient).toBe('function');
    expect(typeof prismaModule.connectDatabase).toBe('function');
    expect(typeof prismaModule.disconnectDatabase).toBe('function');
  });

  it('does not trigger getPrismaClient() when inspecting prisma.then, Promise.resolve(prisma), toStringTag, or util.inspect', async () => {
    const prismaModule = await import('../src/lib/prisma.js');
    const proxyAsUnknown = prismaModule.prisma as unknown as {
      then?: unknown;
      [Symbol.toStringTag]?: string;
    };

    expect(proxyAsUnknown.then).toBeUndefined();
    expect(Object.prototype.toString.call(prismaModule.prisma)).toBe('[object PrismaClient]');
    expect(() => util.inspect(prismaModule.prisma)).not.toThrow();
    const customInspect = Reflect.get(proxyAsUnknown, util.inspect.custom) as
      | (() => string)
      | undefined;
    expect(customInspect?.()).toBe('[PrismaClient Proxy]');

    const resolved = await Promise.resolve(prismaModule.prisma);
    expect(resolved).toBe(prismaModule.prisma);
  });

  it('does not trigger getPrismaClient() or throw on JSON.stringify(prisma) when DATABASE_URL is unset', async () => {
    const prismaModule = await import('../src/lib/prisma.js');
    const proxyAsUnknown = prismaModule.prisma as unknown as {
      toJSON?: unknown;
    };

    expect(proxyAsUnknown.toJSON).toBeUndefined();
    expect(() => JSON.stringify(prismaModule.prisma)).not.toThrow();
    expect(JSON.stringify(prismaModule.prisma)).toBe('{}');
  });

  it('rejects connectDatabase() and throws on getPrismaClient()/createPrismaClient() with descriptive non-leaking errors when DATABASE_URL is unset', async () => {
    const prismaModule = await import('../src/lib/prisma.js');

    await expect(prismaModule.connectDatabase()).rejects.toThrow(/DATABASE_URL/i);
    expect(() => prismaModule.getPrismaClient()).toThrow(/DATABASE_URL/i);
    expect(() => prismaModule.createPrismaClient()).toThrow(/DATABASE_URL/i);
    expect(() => prismaModule.createPrismaClient('   ')).toThrow(/DATABASE_URL/i);

    await expect(prismaModule.disconnectDatabase()).resolves.toBeUndefined();
  });

  describe('with mocked pg, @prisma/adapter-pg, and PrismaClient', () => {
    interface MockPoolInstance {
      connectionString: string;
      ending: boolean;
      ended: boolean;
      on: ReturnType<typeof vi.fn>;
      end: ReturnType<typeof vi.fn>;
    }

    interface MockPrismaInstance {
      $connect: ReturnType<typeof vi.fn>;
      $disconnect: ReturnType<typeof vi.fn>;
      user: { count: ReturnType<typeof vi.fn> };
    }

    function setupPrismaMocks(options?: {
      disconnectError?: Error;
      endError?: Error;
      onDisconnect?: () => Promise<void>;
      onPoolEnd?: () => Promise<void>;
    }) {
      const poolInstances: MockPoolInstance[] = [];
      const adapterArgs: unknown[] = [];
      const prismaInstances: MockPrismaInstance[] = [];
      const errorHandlers: Array<(err: unknown) => void> = [];

      class MockPool {
        connectionString: string;
        ending = false;
        ended = false;
        on = vi.fn((event: string, handler: (err: unknown) => void) => {
          if (event === 'error') {
            errorHandlers.push(handler);
          }
          return this;
        });
        end = vi.fn(async () => {
          if (this.ending || this.ended) {
            throw new Error('Called end on pool more than once');
          }
          this.ending = true;
          try {
            if (options?.onPoolEnd) {
              await options.onPoolEnd();
            }
            if (options?.endError) {
              throw options.endError;
            }
            this.ended = true;
          } finally {
            this.ending = false;
          }
        });

        constructor(config: { connectionString: string }) {
          this.connectionString = config.connectionString;
          poolInstances.push(this);
        }
      }

      class MockPrismaPg {
        pool: unknown;
        constructor(pool: unknown) {
          this.pool = pool;
          adapterArgs.push(pool);
        }
      }

      class MockPrismaClient {
        adapter: unknown;
        $connect = vi.fn(async () => undefined);
        $disconnect = vi.fn(async () => {
          if (options?.onDisconnect) {
            await options.onDisconnect();
          }
          if (options?.disconnectError) {
            throw options.disconnectError;
          }
        });
        user = {
          count: vi.fn(async () => 4),
        };

        constructor(config: { adapter: unknown }) {
          this.adapter = config.adapter;
          prismaInstances.push(this);
        }
      }

      vi.doMock('pg', () => ({ Pool: MockPool }));
      vi.doMock('@prisma/adapter-pg', () => ({ PrismaPg: MockPrismaPg }));
      vi.doMock('../generated/prisma/client.js', () => ({
        PrismaClient: MockPrismaClient,
      }));

      return { poolInstances, adapterArgs, prismaInstances, errorHandlers };
    }

    it('createPrismaClient(url) wires Pool, error listener, PrismaPg, and PrismaClient without leaking secrets', async () => {
      const mocks = setupPrismaMocks();
      const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);

      const { createPrismaClient } = await import('../src/lib/prisma.js');
      const state = createPrismaClient(TEST_DB_URL);

      expect(mocks.poolInstances).toHaveLength(1);
      expect(mocks.poolInstances[0]?.connectionString).toBe(TEST_DB_URL);
      expect(mocks.poolInstances[0]?.on).toHaveBeenCalledWith('error', expect.any(Function));
      expect(mocks.adapterArgs).toHaveLength(1);
      expect(mocks.adapterArgs[0]).toBe(state.pool);
      expect(mocks.prismaInstances).toHaveLength(1);
      expect(state.prisma).toBe(mocks.prismaInstances[0]);

      const errWithCode = Object.assign(new Error('idle socket dropped for synthetic_pw_123'), {
        code: 'ECONNRESET',
      });
      mocks.errorHandlers[0]?.(errWithCode);
      expect(consoleErrorSpy).toHaveBeenCalledTimes(1);
      const loggedText = String(consoleErrorSpy.mock.calls[0]?.[0] ?? '');
      expect(loggedText).toContain('ECONNRESET');
      expect(loggedText).not.toContain('synthetic_pw_123');
    });

    it('reuses globalThis singleton across repeated calls and module reloads in non-production', async () => {
      const mocks = setupPrismaMocks();
      process.env.NODE_ENV = 'development';
      process.env.DATABASE_URL = TEST_DB_URL;

      const mod1 = await import('../src/lib/prisma.js');
      const client1 = mod1.getPrismaClient();
      const client2 = mod1.getPrismaClient();
      await mod1.connectDatabase();
      const count = await mod1.prisma.user.count();

      expect(client1).toBe(client2);
      expect(count).toBe(4);
      expect(mocks.poolInstances).toHaveLength(1);
      expect(mocks.prismaInstances).toHaveLength(1);
      expect(mocks.prismaInstances[0]?.$connect).toHaveBeenCalledTimes(1);

      vi.resetModules();
      vi.doMock('pg', () => ({ Pool: class UnexpectedPool {} }));
      vi.doMock('@prisma/adapter-pg', () => ({ PrismaPg: class UnexpectedAdapter {} }));
      vi.doMock('../generated/prisma/client.js', () => ({
        PrismaClient: class UnexpectedPrismaClient {},
      }));

      const mod2 = await import('../src/lib/prisma.js');
      const clientAfterReload = mod2.getPrismaClient();
      expect(clientAfterReload).toBe(client1);
      expect(mocks.poolInstances).toHaveLength(1);
    });

    it('does not cache singleton on globalThis when NODE_ENV is production', async () => {
      const mocks = setupPrismaMocks();
      process.env.NODE_ENV = 'production';
      process.env.DATABASE_URL = TEST_DB_URL;
      process.env.JWT_SECRET = 'synthetic-production-jwt-secret-min-32-chars';
      process.env.FRONTEND_URL = 'https://trustdrive.example.com';
      process.env.CORS_ORIGINS = 'https://trustdrive.example.com';
      process.env.BLOCKCHAIN_RPC_URL = 'https://sepolia.example.internal/v1';
      process.env.BLOCKCHAIN_CHAIN_ID = '11155111';
      process.env.BLOCKCHAIN_START_BLOCK = '7500000';
      process.env.TRUSTDRIVE_CONTRACT_ADDRESS = '0x1111111111111111111111111111111111111111';
      process.env.PUBLIC_VERIFY_BASE_URL = 'https://trustdrive.example.com/verify';

      const mod1 = await import('../src/lib/prisma.js');
      const client1 = mod1.getPrismaClient();
      const client2 = mod1.getPrismaClient();

      expect(client1).toBe(client2);
      expect((globalThis as GlobalWithPrismaState)[GLOBAL_STATE_KEY]).toBeUndefined();
      expect(mocks.poolInstances).toHaveLength(1);

      vi.resetModules();
      setupPrismaMocks();
      const mod2 = await import('../src/lib/prisma.js');
      const client3 = mod2.getPrismaClient();
      expect(client3).not.toBe(client1);
    });

    it('disconnectDatabase() calls $disconnect() and pool.end() idempotently and clears cached state', async () => {
      const mocks = setupPrismaMocks();
      process.env.NODE_ENV = 'test';
      process.env.DATABASE_URL = TEST_DB_URL;

      const prismaModule = await import('../src/lib/prisma.js');
      const firstClient = prismaModule.getPrismaClient();

      await prismaModule.disconnectDatabase();
      await prismaModule.disconnectDatabase();

      expect(mocks.prismaInstances[0]?.$disconnect).toHaveBeenCalledTimes(1);
      expect(mocks.poolInstances[0]?.end).toHaveBeenCalledTimes(1);
      expect((globalThis as GlobalWithPrismaState)[GLOBAL_STATE_KEY]).toBeUndefined();

      const secondClient = prismaModule.getPrismaClient();
      expect(secondClient).not.toBe(firstClient);
      expect(mocks.poolInstances).toHaveLength(2);
    });

    it('disconnectDatabase() skips pool.end() if pool.ended is already true', async () => {
      const mocks = setupPrismaMocks();
      process.env.NODE_ENV = 'test';
      process.env.DATABASE_URL = TEST_DB_URL;

      const prismaModule = await import('../src/lib/prisma.js');
      prismaModule.getPrismaClient();
      if (mocks.poolInstances[0]) {
        mocks.poolInstances[0].ended = true;
      }

      await prismaModule.disconnectDatabase();

      expect(mocks.prismaInstances[0]?.$disconnect).toHaveBeenCalledTimes(1);
      expect(mocks.poolInstances[0]?.end).not.toHaveBeenCalled();
      expect((globalThis as GlobalWithPrismaState)[GLOBAL_STATE_KEY]).toBeUndefined();
    });

    it('disconnectDatabase() still ends pool and clears cached state even if $disconnect() throws', async () => {
      const mocks = setupPrismaMocks({
        disconnectError: new Error('disconnect failed'),
      });
      process.env.NODE_ENV = 'test';
      process.env.DATABASE_URL = TEST_DB_URL;

      const prismaModule = await import('../src/lib/prisma.js');
      const firstClient = prismaModule.getPrismaClient();

      await expect(prismaModule.disconnectDatabase()).rejects.toThrow('disconnect failed');

      expect(mocks.prismaInstances[0]?.$disconnect).toHaveBeenCalledTimes(1);
      expect(mocks.poolInstances[0]?.end).toHaveBeenCalledTimes(1);
      expect((globalThis as GlobalWithPrismaState)[GLOBAL_STATE_KEY]).toBeUndefined();

      const nextClient = prismaModule.getPrismaClient();
      expect(nextClient).not.toBe(firstClient);
    });

    it('handles concurrent Promise.all([disconnectDatabase(), disconnectDatabase()]) without calling pool.end() more than once', async () => {
      const mocks = setupPrismaMocks({
        onDisconnect: () => new Promise((resolve) => setTimeout(resolve, 10)),
        onPoolEnd: () => new Promise((resolve) => setTimeout(resolve, 10)),
      });
      process.env.NODE_ENV = 'test';
      process.env.DATABASE_URL = TEST_DB_URL;

      const prismaModule = await import('../src/lib/prisma.js');
      prismaModule.getPrismaClient();

      await expect(
        Promise.all([prismaModule.disconnectDatabase(), prismaModule.disconnectDatabase()]),
      ).resolves.toEqual([undefined, undefined]);

      expect(mocks.prismaInstances[0]?.$disconnect).toHaveBeenCalledTimes(1);
      expect(mocks.poolInstances[0]?.end).toHaveBeenCalledTimes(1);
      expect(mocks.poolInstances[0]?.ended).toBe(true);
      expect((globalThis as GlobalWithPrismaState)[GLOBAL_STATE_KEY]).toBeUndefined();
    });

    it('creates a fresh Pool and PrismaClient when getPrismaClient() is called mid-disconnect', async () => {
      let releasePoolEnd: (() => void) | undefined;
      const poolEndGate = new Promise<void>((resolve) => {
        releasePoolEnd = resolve;
      });
      let markPoolEndStarted: (() => void) | undefined;
      const poolEndStarted = new Promise<void>((resolve) => {
        markPoolEndStarted = resolve;
      });

      const mocks = setupPrismaMocks({
        onPoolEnd: async () => {
          markPoolEndStarted?.();
          await poolEndGate;
        },
      });
      process.env.NODE_ENV = 'test';
      process.env.DATABASE_URL = TEST_DB_URL;

      const prismaModule = await import('../src/lib/prisma.js');
      const c1 = prismaModule.getPrismaClient();

      const disconnectPromise = prismaModule.disconnectDatabase();
      await poolEndStarted;

      expect(mocks.poolInstances[0]?.ending).toBe(true);
      const c2 = prismaModule.getPrismaClient();

      expect(c2).not.toBe(c1);
      expect(mocks.poolInstances).toHaveLength(2);
      expect(mocks.poolInstances[1]?.ending).toBe(false);
      expect(mocks.poolInstances[1]?.ended).toBe(false);

      releasePoolEnd?.();
      await disconnectPromise;

      expect(mocks.poolInstances[0]?.ended).toBe(true);
      expect(prismaModule.getPrismaClient()).toBe(c2);

      await prismaModule.disconnectDatabase();
      expect(mocks.poolInstances[1]?.ended).toBe(true);
    });
  });
});
