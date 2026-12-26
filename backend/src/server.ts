import 'dotenv/config';
import type { Server } from 'node:http';

const SHUTDOWN_TIMEOUT_MS = 10_000;

async function main(): Promise<void> {
  let config;
  let createApp;

  try {
    const envModule = await import('./config/env.js');
    config = envModule.parseEnv();
    const appModule = await import('./app.js');
    createApp = appModule.createApp;
  } catch (error) {
    const message =
      error instanceof Error &&
      error.message.startsWith('Invalid environment configuration:')
        ? error.message
        : 'Failed to load server configuration.';
    console.error(message);
    process.exit(1);
    return;
  }

  const app = createApp(config);

  let syncWorker: { stop: () => Promise<void> } | null = null;
  if (
    config.blockchainRpcUrl &&
    config.trustdriveContractAddress &&
    config.databaseUrl
  ) {
    const [{ prisma }, { startBlockchainSyncWorker }] = await Promise.all([
      import('./lib/prisma.js'),
      import('./transactions/index.js'),
    ]);
    syncWorker = startBlockchainSyncWorker({
      db: prisma as never,
      env: config,
      onError: (msg) => {
        console.error(`[syncWorker] ${msg}`);
      },
    });
  }

  const server: Server = app.listen(config.port, (err?: Error) => {
    if (err) {
      return;
    }
    console.log(`TrustDrive backend listening on port ${config.port}`);
  });

  server.on('error', (err: NodeJS.ErrnoException) => {
    const code = typeof err.code === 'string' ? err.code : 'UNKNOWN';
    console.error(`Server startup error on port ${config.port} (code: ${code}).`);
    process.exit(1);
  });

  let isShuttingDown = false;

  const shutdown = (signal: NodeJS.Signals): void => {
    if (isShuttingDown) {
      return;
    }
    isShuttingDown = true;
    console.log(`Received ${signal}. Closing HTTP server...`);

    const forceExitTimer = setTimeout(() => {
      console.error('Graceful shutdown timed out. Forcing exit.');
      process.exit(1);
    }, SHUTDOWN_TIMEOUT_MS);
    forceExitTimer.unref();

    server.close(async (closeError) => {
      clearTimeout(forceExitTimer);
      if (syncWorker) {
        try {
          await syncWorker.stop();
        } catch {
          // Ignore worker shutdown errors during exit
        }
      }
      if (closeError) {
        console.error('Error while closing HTTP server.');
        process.exit(1);
        return;
      }
      console.log('HTTP server closed cleanly.');
      process.exit(0);
    });
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

void main().catch(() => {
  console.error('Unexpected server startup failure.');
  process.exit(1);
});
