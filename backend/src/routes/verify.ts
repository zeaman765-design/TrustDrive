import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import { isOperationalRole } from '../middleware/auth.js';
import { AppError } from '../middleware/errorHandler.js';
import { validateParams } from '../middleware/validate.js';
import type { LicensingService } from '../services/index.js';

const BYTES32_HEX_REGEX = /^0x[0-9a-fA-F]{64}$/;

const verifyLicenseParamSchema = z.object({
  licenseId: z.union([
    z.uuid(),
    z
      .string()
      .trim()
      .regex(BYTES32_HEX_REGEX, 'Invalid license ID format'),
  ]),
});

const requireOptionalOperationalRole: RequestHandler = (req, _res, next) => {
  if (req.user) {
    if (
      (req.user.role as string) === 'DEFAULT_ADMIN_ROLE' ||
      !isOperationalRole(req.user.role)
    ) {
      next(new AppError(403, 'FORBIDDEN', 'Insufficient role permissions'));
      return;
    }
  }
  next();
};

export interface VerifyRouterDeps {
  licensingService: LicensingService;
  optionalAuth: RequestHandler;
  writeLimiter: RequestHandler;
}

export function createVerifyRouter(deps: VerifyRouterDeps): Router {
  const router = Router();

  router.get(
    '/:licenseId',
    deps.writeLimiter,
    deps.optionalAuth,
    requireOptionalOperationalRole,
    validateParams(verifyLicenseParamSchema),
    async (req, res) => {
      const { licenseId } = req.params as z.infer<typeof verifyLicenseParamSchema>;
      const result = await deps.licensingService.verifyLicense(
        licenseId,
        req.user
      );
      res.status(200).json(result);
    }
  );

  return router;
}
