import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import { OperationalRole } from '../../generated/prisma/enums.js';
import { requireRoles } from '../middleware/rbac.js';
import { validateParams } from '../middleware/validate.js';
import type { LicensingService } from '../services/index.js';

const ALL_OPERATIONAL_ROLES: OperationalRole[] = [
  OperationalRole.LICENSING_AUTHORITY,
  OperationalRole.DRIVING_SCHOOL,
  OperationalRole.EXAMINER,
  OperationalRole.VERIFIER,
];

const idempotencyKeyParamSchema = z.object({
  idempotencyKey: z.string().trim().min(1),
});

const transactionIdParamSchema = z.object({
  id: z.uuid(),
});

export interface TransactionsRouterDeps {
  licensingService: LicensingService;
  requireAuth: RequestHandler;
}

export function createTransactionsRouter(deps: TransactionsRouterDeps): Router {
  const router = Router();

  // MUST be registered BEFORE /:id so '/by-key/:idempotencyKey' is not captured as ':id'
  router.get(
    '/by-key/:idempotencyKey',
    deps.requireAuth,
    requireRoles(...ALL_OPERATIONAL_ROLES),
    validateParams(idempotencyKeyParamSchema),
    async (req, res) => {
      const { idempotencyKey } = req.params as z.infer<
        typeof idempotencyKeyParamSchema
      >;
      const transaction =
        await deps.licensingService.getTransactionByIdempotencyKey(
          idempotencyKey
        );
      res.status(200).json(transaction);
    }
  );

  router.get(
    '/:id',
    deps.requireAuth,
    requireRoles(...ALL_OPERATIONAL_ROLES),
    validateParams(transactionIdParamSchema),
    async (req, res) => {
      const { id } = req.params as z.infer<typeof transactionIdParamSchema>;
      const transaction = await deps.licensingService.getTransactionById(id);
      res.status(200).json(transaction);
    }
  );

  return router;
}
