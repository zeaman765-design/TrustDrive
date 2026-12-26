import bcrypt from 'bcryptjs';
import type { RequestHandler } from 'express';
import jwt from 'jsonwebtoken';
import { OperationalRole } from '../../generated/prisma/enums.js';
import { env, type Env } from '../config/env.js';
import { AppError } from './errorHandler.js';

export interface AuthUser {
  userId: string;
  email: string;
  role: OperationalRole;
}

export interface AuthTokenPayload extends AuthUser {
  iat?: number;
  exp?: number;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthUser;
      validatedQuery?: unknown;
    }
  }
}

const BCRYPT_SALT_ROUNDS = 10;
const OPERATIONAL_ROLE_VALUES = new Set<string>(Object.values(OperationalRole));

export function isOperationalRole(role: unknown): role is OperationalRole {
  return (
    typeof role === 'string' &&
    role !== 'DEFAULT_ADMIN_ROLE' &&
    OPERATIONAL_ROLE_VALUES.has(role)
  );
}

function resolveJwtSecret(config?: Partial<Pick<Env, 'jwtSecret'>>): string {
  const hasExplicitSecret =
    config !== undefined && Object.prototype.hasOwnProperty.call(config, 'jwtSecret');
  const secret = hasExplicitSecret ? config.jwtSecret : env.jwtSecret;

  if (typeof secret !== 'string' || secret.trim().length === 0) {
    throw new AppError(500, 'AUTH_CONFIG_ERROR', 'Authentication is not configured', false);
  }

  return secret;
}

function resolveJwtExpiresIn(config?: Partial<Pick<Env, 'jwtExpiresIn'>>): string {
  const hasExplicitExpiry =
    config !== undefined && Object.prototype.hasOwnProperty.call(config, 'jwtExpiresIn');
  const expiresIn = hasExplicitExpiry ? config.jwtExpiresIn : env.jwtExpiresIn;

  if (typeof expiresIn !== 'string' || expiresIn.trim().length === 0) {
    return env.jwtExpiresIn;
  }

  return expiresIn;
}

function extractBearerToken(authorizationHeader: unknown): string | null {
  if (typeof authorizationHeader !== 'string') {
    return null;
  }
  const trimmed = authorizationHeader.trim();
  if (trimmed.length === 0) {
    return null;
  }
  const parts = trimmed.split(/\s+/);
  if (parts.length !== 2 || parts[0].toLowerCase() !== 'bearer' || parts[1].length === 0) {
    return null;
  }
  return parts[1];
}

export async function hashPassword(password: string): Promise<string> {
  if (typeof password !== 'string' || password.length === 0) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Password must be a non-empty string');
  }
  return bcrypt.hash(password, BCRYPT_SALT_ROUNDS);
}

export async function verifyPassword(
  password: string,
  passwordHash: string
): Promise<boolean> {
  if (
    typeof password !== 'string' ||
    typeof passwordHash !== 'string' ||
    password.length === 0 ||
    passwordHash.length === 0
  ) {
    return false;
  }
  try {
    return await bcrypt.compare(password, passwordHash);
  } catch {
    return false;
  }
}

export function signToken(
  payload: AuthUser,
  config?: Partial<Pick<Env, 'jwtSecret' | 'jwtExpiresIn'>>
): string {
  const secret = resolveJwtSecret(config);
  const resolvedExpiresIn = resolveJwtExpiresIn(config);

  if (
    typeof payload?.userId !== 'string' ||
    payload.userId.trim().length === 0 ||
    typeof payload?.email !== 'string' ||
    payload.email.trim().length === 0
  ) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Invalid token user payload');
  }

  if ((payload.role as string) === 'DEFAULT_ADMIN_ROLE' || !isOperationalRole(payload.role)) {
    throw new AppError(403, 'FORBIDDEN', 'Role is not permitted');
  }

  return jwt.sign(
    {
      userId: payload.userId,
      email: payload.email,
      role: payload.role,
    },
    secret,
    {
      algorithm: 'HS256',
      expiresIn: resolvedExpiresIn as jwt.SignOptions['expiresIn'],
      subject: payload.userId,
    }
  );
}

export function verifyToken(
  token: string,
  config?: Partial<Pick<Env, 'jwtSecret'>>
): AuthTokenPayload {
  const secret = resolveJwtSecret(config);

  if (typeof token !== 'string' || token.trim().length === 0) {
    throw new AppError(401, 'UNAUTHORIZED', 'Invalid or expired authentication token');
  }

  let decoded: string | jwt.JwtPayload;
  try {
    decoded = jwt.verify(token, secret, { algorithms: ['HS256'] });
  } catch {
    throw new AppError(401, 'UNAUTHORIZED', 'Invalid or expired authentication token');
  }

  if (typeof decoded !== 'object' || decoded === null) {
    throw new AppError(401, 'UNAUTHORIZED', 'Invalid or expired authentication token');
  }

  const record = decoded as Record<string, unknown>;
  const userId = record.userId;
  const email = record.email;
  const role = record.role;
  const sub = record.sub;

  if (
    typeof userId !== 'string' ||
    userId.trim().length === 0 ||
    typeof email !== 'string' ||
    email.trim().length === 0 ||
    !isOperationalRole(role)
  ) {
    throw new AppError(401, 'UNAUTHORIZED', 'Invalid or expired authentication token');
  }

  if (sub !== undefined && sub !== userId) {
    throw new AppError(401, 'UNAUTHORIZED', 'Invalid or expired authentication token');
  }

  const result: AuthTokenPayload = {
    userId,
    email,
    role,
  };

  if (typeof record.iat === 'number') {
    result.iat = record.iat;
  }
  if (typeof record.exp === 'number') {
    result.exp = record.exp;
  }

  return result;
}

export function createRequireAuth(
  config?: Partial<Pick<Env, 'jwtSecret'>>
): RequestHandler {
  return (req, _res, next) => {
    const token = extractBearerToken(req.headers.authorization);
    if (!token) {
      next(new AppError(401, 'UNAUTHORIZED', 'Authentication required'));
      return;
    }

    try {
      const payload = verifyToken(token, config);
      req.user = {
        userId: payload.userId,
        email: payload.email,
        role: payload.role,
      };
      next();
    } catch (error) {
      next(error);
    }
  };
}

export function createOptionalAuth(
  config?: Partial<Pick<Env, 'jwtSecret'>>
): RequestHandler {
  return (req, _res, next) => {
    const authHeader = req.headers.authorization;
    if (authHeader === undefined) {
      req.user = undefined;
      next();
      return;
    }

    const token = extractBearerToken(authHeader);
    if (!token) {
      next(new AppError(401, 'UNAUTHORIZED', 'Invalid or expired authentication token'));
      return;
    }

    try {
      const payload = verifyToken(token, config);
      req.user = {
        userId: payload.userId,
        email: payload.email,
        role: payload.role,
      };
      next();
    } catch (error) {
      next(error);
    }
  };
}

export const requireAuth: RequestHandler = createRequireAuth();
export const optionalAuth: RequestHandler = createOptionalAuth();
