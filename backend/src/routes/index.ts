import { Router, type RequestHandler } from 'express';
import type { AuthService, LicensingService } from '../services/index.js';
import { createApplicantsRouter } from './applicants.js';
import { createAuthRouter } from './auth.js';
import { createCyclesRouter } from './cycles.js';
import { createLicensesRouter } from './licenses.js';
import { createTransactionsRouter } from './transactions.js';
import { createVerifyRouter } from './verify.js';

export interface ApiV1RouterDeps {
  authService: AuthService;
  licensingService: LicensingService;
  requireAuth: RequestHandler;
  optionalAuth: RequestHandler;
  authLimiter: RequestHandler;
  writeLimiter: RequestHandler;
}

export function createApiV1Router(deps: ApiV1RouterDeps): Router {
  const router = Router();

  router.use(
    '/auth',
    createAuthRouter({
      authService: deps.authService,
      requireAuth: deps.requireAuth,
      authLimiter: deps.authLimiter,
    })
  );

  router.use(
    '/applicants',
    createApplicantsRouter({
      licensingService: deps.licensingService,
      requireAuth: deps.requireAuth,
      writeLimiter: deps.writeLimiter,
    })
  );

  router.use(
    '/cycles',
    createCyclesRouter({
      licensingService: deps.licensingService,
      requireAuth: deps.requireAuth,
      writeLimiter: deps.writeLimiter,
    })
  );

  router.use(
    '/licenses',
    createLicensesRouter({
      licensingService: deps.licensingService,
      requireAuth: deps.requireAuth,
      writeLimiter: deps.writeLimiter,
    })
  );

  router.use(
    '/verify',
    createVerifyRouter({
      licensingService: deps.licensingService,
      optionalAuth: deps.optionalAuth,
      writeLimiter: deps.writeLimiter,
    })
  );

  router.use(
    '/transactions',
    createTransactionsRouter({
      licensingService: deps.licensingService,
      requireAuth: deps.requireAuth,
    })
  );

  return router;
}
