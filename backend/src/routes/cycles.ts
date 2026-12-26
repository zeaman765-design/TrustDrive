import { Router, type Request, type RequestHandler } from 'express';
import { z } from 'zod';
import {
  BlockchainTxStatus,
  ExamResult,
  OperationalRole,
  QualificationCycleStatus,
  QualificationCycleType,
} from '../../generated/prisma/enums.js';
import { AppError } from '../middleware/errorHandler.js';
import { requireRoles } from '../middleware/rbac.js';
import {
  validateBody,
  validateParams,
  validateQuery,
} from '../middleware/validate.js';
import type { LicensingService } from '../services/index.js';

function extractIdempotencyKey(req: Request): string | undefined {
  if (!Object.prototype.hasOwnProperty.call(req.headers, 'idempotency-key')) {
    return undefined;
  }
  const raw = req.headers['idempotency-key'];
  if (Array.isArray(raw)) {
    if (raw.length > 1) {
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        'Multiple Idempotency-Key headers are not allowed'
      );
    }
    return raw[0] ?? '';
  }
  return raw ?? '';
}

function getMutationHttpStatus(txStatus: BlockchainTxStatus): number {
  return txStatus === BlockchainTxStatus.CONFIRMED ? 200 : 202;
}

const startCycleBodySchema = z.object({
  applicantId: z.uuid(),
  category: z.number().int().min(1).max(255),
  cycleType: z.enum([
    QualificationCycleType.INITIAL,
    QualificationCycleType.RENEWAL,
    QualificationCycleType.REAPPLICATION,
  ]),
  priorLicenseId: z.uuid().nullable().optional(),
});

const listCyclesQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  applicantId: z.uuid().optional(),
  category: z.coerce.number().int().min(1).max(255).optional(),
  status: z
    .enum([
      QualificationCycleStatus.IN_PROGRESS,
      QualificationCycleStatus.CANCELLED,
      QualificationCycleStatus.ISSUED,
    ])
    .optional(),
});

const cycleIdParamSchema = z.object({
  id: z.uuid(),
});

const cancelCycleBodySchema = z.object({
  reason: z.string().trim().min(1).max(500),
});

const recordExamBodySchema = z.object({
  result: z.enum([ExamResult.PASSED, ExamResult.FAILED]),
});

export interface CyclesRouterDeps {
  licensingService: LicensingService;
  requireAuth: RequestHandler;
  writeLimiter: RequestHandler;
}

export function createCyclesRouter(deps: CyclesRouterDeps): Router {
  const router = Router();

  router.post(
    '/',
    deps.writeLimiter,
    deps.requireAuth,
    requireRoles(OperationalRole.LICENSING_AUTHORITY),
    validateBody(startCycleBodySchema),
    async (req, res) => {
      if (!req.user) {
        throw new AppError(401, 'UNAUTHORIZED', 'Authentication required');
      }
      const body = req.body as z.infer<typeof startCycleBodySchema>;
      const idempotencyKey = extractIdempotencyKey(req);
      const result = await deps.licensingService.startCycle(
        body,
        req.user,
        idempotencyKey
      );
      res.status(getMutationHttpStatus(result.transaction.status)).json(result);
    }
  );

  router.get(
    '/',
    deps.requireAuth,
    requireRoles(
      OperationalRole.LICENSING_AUTHORITY,
      OperationalRole.DRIVING_SCHOOL,
      OperationalRole.EXAMINER
    ),
    validateQuery(listCyclesQuerySchema),
    async (req, res) => {
      const query = (req.validatedQuery ?? req.query) as z.infer<
        typeof listCyclesQuerySchema
      >;
      const result = await deps.licensingService.listCycles(query);
      res.status(200).json(result);
    }
  );

  router.get(
    '/:id',
    deps.requireAuth,
    requireRoles(
      OperationalRole.LICENSING_AUTHORITY,
      OperationalRole.DRIVING_SCHOOL,
      OperationalRole.EXAMINER
    ),
    validateParams(cycleIdParamSchema),
    async (req, res) => {
      const { id } = req.params as z.infer<typeof cycleIdParamSchema>;
      const cycle = await deps.licensingService.getCycleById(id);
      res.status(200).json(cycle);
    }
  );

  router.post(
    '/:id/cancel',
    deps.writeLimiter,
    deps.requireAuth,
    requireRoles(OperationalRole.LICENSING_AUTHORITY),
    validateParams(cycleIdParamSchema),
    validateBody(cancelCycleBodySchema),
    async (req, res) => {
      if (!req.user) {
        throw new AppError(401, 'UNAUTHORIZED', 'Authentication required');
      }
      const { id } = req.params as z.infer<typeof cycleIdParamSchema>;
      const body = req.body as z.infer<typeof cancelCycleBodySchema>;
      const idempotencyKey = extractIdempotencyKey(req);
      const result = await deps.licensingService.cancelCycle(
        id,
        body,
        req.user,
        idempotencyKey
      );
      res.status(getMutationHttpStatus(result.transaction.status)).json(result);
    }
  );

  router.post(
    '/:id/training',
    deps.writeLimiter,
    deps.requireAuth,
    requireRoles(OperationalRole.DRIVING_SCHOOL),
    validateParams(cycleIdParamSchema),
    async (req, res) => {
      if (!req.user) {
        throw new AppError(401, 'UNAUTHORIZED', 'Authentication required');
      }
      const { id } = req.params as z.infer<typeof cycleIdParamSchema>;
      const idempotencyKey = extractIdempotencyKey(req);
      const result = await deps.licensingService.recordTraining(
        id,
        req.user,
        idempotencyKey
      );
      res.status(getMutationHttpStatus(result.transaction.status)).json(result);
    }
  );

  router.post(
    '/:id/exam',
    deps.writeLimiter,
    deps.requireAuth,
    requireRoles(OperationalRole.EXAMINER),
    validateParams(cycleIdParamSchema),
    validateBody(recordExamBodySchema),
    async (req, res) => {
      if (!req.user) {
        throw new AppError(401, 'UNAUTHORIZED', 'Authentication required');
      }
      const { id } = req.params as z.infer<typeof cycleIdParamSchema>;
      const body = req.body as z.infer<typeof recordExamBodySchema>;
      const idempotencyKey = extractIdempotencyKey(req);
      const result = await deps.licensingService.recordExam(
        id,
        body,
        req.user,
        idempotencyKey
      );
      res.status(getMutationHttpStatus(result.transaction.status)).json(result);
    }
  );

  return router;
}
