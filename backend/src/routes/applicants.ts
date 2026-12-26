import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import { OperationalRole } from '../../generated/prisma/enums.js';
import { AppError } from '../middleware/errorHandler.js';
import { requireRoles } from '../middleware/rbac.js';
import {
  validateBody,
  validateParams,
  validateQuery,
} from '../middleware/validate.js';
import type { LicensingService } from '../services/index.js';

const BYTES32_HEX_REGEX = /^0x[0-9a-fA-F]{64}$/;

const dateValueSchema = z
  .union([z.date(), z.string().trim().min(1)])
  .transform((value, ctx) => {
    const parsed = value instanceof Date ? new Date(value.getTime()) : new Date(value);
    if (Number.isNaN(parsed.getTime())) {
      ctx.addIssue({
        code: 'custom',
        message: 'Invalid date',
      });
      return z.NEVER;
    }
    return parsed;
  });

const createApplicantBodySchema = z.object({
  nationalIdNumber: z.string().trim().min(1).max(100),
  fullName: z.string().trim().min(1).max(200),
  dateOfBirth: dateValueSchema.refine((d) => d.getTime() < Date.now(), {
    message: 'dateOfBirth must be in the past',
  }),
  phoneNumber: z.string().trim().max(50).nullable().optional(),
  address: z.string().trim().max(500).nullable().optional(),
  onChainApplicantId: z
    .string()
    .trim()
    .regex(BYTES32_HEX_REGEX, 'onChainApplicantId must be a 0x-prefixed 32-byte hex string')
    .optional(),
});

const listApplicantsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  search: z.string().trim().max(200).optional(),
});

const applicantIdParamSchema = z.object({
  id: z.uuid(),
});

export interface ApplicantsRouterDeps {
  licensingService: LicensingService;
  requireAuth: RequestHandler;
  writeLimiter: RequestHandler;
}

export function createApplicantsRouter(deps: ApplicantsRouterDeps): Router {
  const router = Router();

  router.post(
    '/',
    deps.writeLimiter,
    deps.requireAuth,
    requireRoles(OperationalRole.LICENSING_AUTHORITY),
    validateBody(createApplicantBodySchema),
    async (req, res) => {
      if (!req.user) {
        throw new AppError(401, 'UNAUTHORIZED', 'Authentication required');
      }
      const body = req.body as z.infer<typeof createApplicantBodySchema>;
      const applicant = await deps.licensingService.createApplicant(body, req.user);
      res.status(201).json(applicant);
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
    validateQuery(listApplicantsQuerySchema),
    async (req, res) => {
      const query = (req.validatedQuery ?? req.query) as z.infer<
        typeof listApplicantsQuerySchema
      >;
      const result = await deps.licensingService.listApplicants(query);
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
    validateParams(applicantIdParamSchema),
    async (req, res) => {
      const { id } = req.params as z.infer<typeof applicantIdParamSchema>;
      const applicant = await deps.licensingService.getApplicantById(id);
      res.status(200).json(applicant);
    }
  );

  return router;
}
