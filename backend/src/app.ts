import cors from 'cors';
import express, { type Express, type RequestHandler } from 'express';
import { rateLimit } from 'express-rate-limit';
import helmet from 'helmet';
import morgan from 'morgan';
import { env, type Env } from './config/env.js';
import { createOptionalAuth, createRequireAuth } from './middleware/auth.js';
import { errorHandler, notFoundHandler } from './middleware/errorHandler.js';
import { createApiV1Router } from './routes/index.js';
import {
  createAuthService,
  createLicensingService,
  type AuthDbClient,
  type AuthService,
  type LicensingDbClient,
  type LicensingService,
  type ReadOnlyVerifierContract,
  type TransactionDispatcher,
} from './services/index.js';

export interface AppRateLimitOptions {
  authMax?: number;
  writeMax?: number;
  windowMs?: number;
}

export interface AppDependencies {
  authService?: AuthService;
  licensingService?: LicensingService;
  db?: AuthDbClient & LicensingDbClient;
  sendTransaction?: TransactionDispatcher;
  readContract?: ReadOnlyVerifierContract;
  rateLimit?: AppRateLimitOptions;
}

morgan.token('safe-path', (req) => {
  const expressReq = req as express.Request;
  const rawUrl = expressReq.originalUrl || req.url || '/';
  const withoutQuery = rawUrl.split('?')[0] ?? '/';
  return withoutQuery.replace(/[\r\n]/g, '');
});

function createRateLimitExceededHandler(message: string): RequestHandler {
  return (_req, res) => {
    res.status(429).json({
      error: {
        code: 'RATE_LIMIT_EXCEEDED',
        message,
      },
    });
  };
}

export function createApp(
  config: Env = env,
  deps: AppDependencies = {}
): Express {
  const app = express();

  if (config.nodeEnv === 'production') {
    app.set('trust proxy', 1);
  }

  app.disable('x-powered-by');
  app.use(helmet());
  app.use(
    cors({
      origin: [...config.corsOrigins],
      credentials: true,
    })
  );
  app.use(express.json({ limit: '1mb' }));

  if (config.nodeEnv !== 'test') {
    app.use(
      morgan(
        ':method :safe-path :status :res[content-length] - :response-time ms'
      )
    );
  }

  app.get('/health', (_req, res) => {
    res.status(200).json({
      status: 'ok',
      timestamp: new Date().toISOString(),
    });
  });

  const windowMs = deps.rateLimit?.windowMs ?? 15 * 60 * 1000;
  const authMax = deps.rateLimit?.authMax ?? 20;
  const writeMax = deps.rateLimit?.writeMax ?? 100;

  const authLimiter = rateLimit({
    windowMs,
    limit: authMax,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: createRateLimitExceededHandler(
      'Too many authentication attempts, please try again later'
    ),
  });

  const writeLimiter = rateLimit({
    windowMs,
    limit: writeMax,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: createRateLimitExceededHandler(
      'Too many requests, please try again later'
    ),
  });

  const requireAuth = createRequireAuth(config);
  const optionalAuth = createOptionalAuth(config);
  const authService =
    deps.authService ?? createAuthService({ env: config, db: deps.db });
  const licensingService =
    deps.licensingService ??
    createLicensingService({
      env: config,
      db: deps.db,
      sendTransaction: deps.sendTransaction,
      readContract: deps.readContract,
    });

  app.use(
    '/api/v1',
    createApiV1Router({
      authService,
      licensingService,
      requireAuth,
      optionalAuth,
      authLimiter,
      writeLimiter,
    })
  );

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
