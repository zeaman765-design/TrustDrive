import { Router, type Request, type RequestHandler } from 'express';
import { z } from 'zod';
import {
  BlockchainTxStatus,
  LicenseStatus,
  OperationalRole,
} from '../../generated/prisma/enums.js';
import { AppError } from '../middleware/errorHandler.js';
import { requireRoles } from '../middleware/rbac.js';
import {
  validateBody,
  validateParams,
  validateQuery,
} from '../middleware/validate.js';
import type { LicensingService } from '../services/index.js';

const ALL_OPERATIONAL_ROLES: OperationalRole[] = [
  OperationalRole.LICENSING_AUTHORITY,
  OperationalRole.DRIVING_SCHOOL,
  OperationalRole.EXAMINER,
  OperationalRole.VERIFIER,
];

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

const futureDateSchema = z
  .union([z.date(), z.string().trim().min(1)])
  .transform((value, ctx) => {
    const parsed = value instanceof Date ? new Date(value.getTime()) : new Date(value);
    if (Number.isNaN(parsed.getTime())) {
      ctx.addIssue({
        code: 'custom',
        message: 'expiresAt must be a valid date',
      });
      return z.NEVER;
    }
    return parsed;
  })
  .refine((d) => d.getTime() > Date.now(), {
    message: 'expiresAt must be in the future',
  });

const issueLicenseBodySchema = z.object({
  cycleId: z.uuid(),
  licenseNumber: z.string().trim().min(1).max(100).optional(),
  metadataHash: z.string().trim().min(1).max(255).optional(),
  expiresAt: futureDateSchema,
});

const listLicensesQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  applicantId: z.uuid().optional(),
  category: z.coerce.number().int().min(1).max(255).optional(),
  status: z
    .enum([
      LicenseStatus.PENDING,
      LicenseStatus.ACTIVE,
      LicenseStatus.EXPIRED,
      LicenseStatus.SUSPENDED,
      LicenseStatus.REVOKED,
    ])
    .optional(),
});

const licenseIdParamSchema = z.object({
  id: z.uuid(),
});

const renewLicenseBodySchema = z.object({
  expiresAt: futureDateSchema,
  cycleId: z.uuid().nullable().optional(),
  licenseNumber: z.string().trim().min(1).max(100).optional(),
  metadataHash: z.string().trim().min(1).max(255).optional(),
});

const licenseStatusReasonBodySchema = z.object({
  reason: z.string().trim().min(1).max(500).optional(),
});

export interface LicensesRouterDeps {
  licensingService: LicensingService;
  requireAuth: RequestHandler;
  writeLimiter: RequestHandler;
}

export function createLicensesRouter(deps: LicensesRouterDeps): Router {
  const router = Router();

  router.post(
    '/',
    deps.writeLimiter,
    deps.requireAuth,
    requireRoles(OperationalRole.LICENSING_AUTHORITY),
    validateBody(issueLicenseBodySchema),
    async (req, res) => {
      if (!req.user) {
        throw new AppError(401, 'UNAUTHORIZED', 'Authentication required');
      }
      const body = req.body as z.infer<typeof issueLicenseBodySchema>;
      const idempotencyKey = extractIdempotencyKey(req);
      const result = await deps.licensingService.issueLicense(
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
    requireRoles(...ALL_OPERATIONAL_ROLES),
    validateQuery(listLicensesQuerySchema),
    async (req, res) => {
      const query = (req.validatedQuery ?? req.query) as z.infer<
        typeof listLicensesQuerySchema
      >;
      const result = await deps.licensingService.listLicenses(query);
      res.status(200).json(result);
    }
  );

  router.get(
    '/:id',
    deps.requireAuth,
    requireRoles(...ALL_OPERATIONAL_ROLES),
    validateParams(licenseIdParamSchema),
    async (req, res) => {
      const { id } = req.params as z.infer<typeof licenseIdParamSchema>;
      const license = await deps.licensingService.getLicenseById(id);
      res.status(200).json(license);
    }
  );

  router.post(
    '/:id/renew',
    deps.writeLimiter,
    deps.requireAuth,
    requireRoles(OperationalRole.LICENSING_AUTHORITY),
    validateParams(licenseIdParamSchema),
    validateBody(renewLicenseBodySchema),
    async (req, res) => {
      if (!req.user) {
        throw new AppError(401, 'UNAUTHORIZED', 'Authentication required');
      }
      const { id } = req.params as z.infer<typeof licenseIdParamSchema>;
      const body = req.body as z.infer<typeof renewLicenseBodySchema>;
      const idempotencyKey = extractIdempotencyKey(req);
      const result = await deps.licensingService.renewLicense(
        id,
        body,
        req.user,
        idempotencyKey
      );
      res.status(getMutationHttpStatus(result.transaction.status)).json(result);
    }
  );

  router.post(
    '/:id/suspend',
    deps.writeLimiter,
    deps.requireAuth,
    requireRoles(OperationalRole.LICENSING_AUTHORITY),
    validateParams(licenseIdParamSchema),
    validateBody(licenseStatusReasonBodySchema),
    async (req, res) => {
      if (!req.user) {
        throw new AppError(401, 'UNAUTHORIZED', 'Authentication required');
      }
      const { id } = req.params as z.infer<typeof licenseIdParamSchema>;
      const body = req.body as z.infer<typeof licenseStatusReasonBodySchema>;
      const idempotencyKey = extractIdempotencyKey(req);
      const result = await deps.licensingService.suspendLicense(
        id,
        body,
        req.user,
        idempotencyKey
      );
      res.status(getMutationHttpStatus(result.transaction.status)).json(result);
    }
  );

  router.post(
    '/:id/reinstate',
    deps.writeLimiter,
    deps.requireAuth,
    requireRoles(OperationalRole.LICENSING_AUTHORITY),
    validateParams(licenseIdParamSchema),
    async (req, res) => {
      if (!req.user) {
        throw new AppError(401, 'UNAUTHORIZED', 'Authentication required');
      }
      const { id } = req.params as z.infer<typeof licenseIdParamSchema>;
      const idempotencyKey = extractIdempotencyKey(req);
      const result = await deps.licensingService.reinstateLicense(
        id,
        req.user,
        idempotencyKey
      );
      res.status(getMutationHttpStatus(result.transaction.status)).json(result);
    }
  );

  router.post(
    '/:id/revoke',
    deps.writeLimiter,
    deps.requireAuth,
    requireRoles(OperationalRole.LICENSING_AUTHORITY),
    validateParams(licenseIdParamSchema),
    validateBody(licenseStatusReasonBodySchema),
    async (req, res) => {
      if (!req.user) {
        throw new AppError(401, 'UNAUTHORIZED', 'Authentication required');
      }
      const { id } = req.params as z.infer<typeof licenseIdParamSchema>;
      const body = req.body as z.infer<typeof licenseStatusReasonBodySchema>;
      const idempotencyKey = extractIdempotencyKey(req);
      const result = await deps.licensingService.revokeLicense(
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
