import type { RequestHandler } from 'express';
import { OperationalRole } from '../../generated/prisma/enums.js';
import { isOperationalRole } from './auth.js';
import { AppError } from './errorHandler.js';

export function requireRoles(...roles: OperationalRole[]): RequestHandler {
  if (roles.length === 0) {
    throw new Error('requireRoles requires at least one OperationalRole');
  }

  for (const role of roles) {
    if ((role as string) === 'DEFAULT_ADMIN_ROLE' || !isOperationalRole(role)) {
      throw new Error(`Invalid operational role in requireRoles: ${String(role)}`);
    }
  }

  const allowedRoles = new Set<OperationalRole>(roles);

  return (req, _res, next) => {
    if (!req.user) {
      next(new AppError(401, 'UNAUTHORIZED', 'Authentication required'));
      return;
    }

    if (
      (req.user.role as string) === 'DEFAULT_ADMIN_ROLE' ||
      !allowedRoles.has(req.user.role)
    ) {
      next(new AppError(403, 'FORBIDDEN', 'Insufficient role permissions'));
      return;
    }

    next();
  };
}
