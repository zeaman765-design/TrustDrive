import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import { OperationalRole } from '../../generated/prisma/enums.js';
import { AppError } from '../middleware/errorHandler.js';
import { requireRoles } from '../middleware/rbac.js';
import { validateBody } from '../middleware/validate.js';
import type { AuthService } from '../services/index.js';

const ALL_OPERATIONAL_ROLES: OperationalRole[] = [
  OperationalRole.LICENSING_AUTHORITY,
  OperationalRole.DRIVING_SCHOOL,
  OperationalRole.EXAMINER,
  OperationalRole.VERIFIER,
];

const loginBodySchema = z.object({
  email: z.string().trim().min(1).pipe(z.email()),
  password: z.string().min(1),
});

export interface AuthRouterDeps {
  authService: AuthService;
  requireAuth: RequestHandler;
  authLimiter: RequestHandler;
}

export function createAuthRouter(deps: AuthRouterDeps): Router {
  const router = Router();

  router.post(
    '/login',
    deps.authLimiter,
    validateBody(loginBodySchema),
    async (req, res) => {
      const { email, password } = req.body as z.infer<typeof loginBodySchema>;
      const result = await deps.authService.login({ email, password });
      res.status(200).json(result);
    }
  );

  router.get(
    '/me',
    deps.requireAuth,
    requireRoles(...ALL_OPERATIONAL_ROLES),
    async (req, res) => {
      if (!req.user) {
        throw new AppError(401, 'UNAUTHORIZED', 'Authentication required');
      }
      const user = await deps.authService.getCurrentUser(req.user.userId);
      res.status(200).json(user);
    }
  );

  return router;
}
