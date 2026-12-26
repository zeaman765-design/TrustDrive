import { env } from '../config/env.js';
import { getPrismaClient } from '../lib/prisma.js';
import {
  isOperationalRole,
  signToken,
  verifyPassword,
} from '../middleware/auth.js';
import { AppError } from '../middleware/errorHandler.js';
import type {
  AuthDbClient,
  AuthService,
  AuthServiceDeps,
  LoginInput,
  LoginResult,
  PublicUserDto,
  UserRecord,
} from './types.js';

export function toPublicUserDto(user: UserRecord): PublicUserDto {
  return {
    id: user.id,
    email: user.email,
    fullName: user.fullName,
    role: user.role,
    walletAddress: user.walletAddress,
    organizationName: user.organizationName,
    isActive: user.isActive,
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
  };
}

function resolveExpiresIn(deps?: AuthServiceDeps): string {
  const configured = deps?.env?.jwtExpiresIn;
  if (typeof configured === 'string' && configured.trim().length > 0) {
    return configured;
  }
  return env.jwtExpiresIn;
}

export function createAuthService(deps?: AuthServiceDeps): AuthService {
  const resolveDb = (): AuthDbClient => deps?.db ?? getPrismaClient();
  const now = deps?.now ?? (() => new Date());

  return {
    async login(input: LoginInput): Promise<LoginResult> {
      const normalizedEmail =
        typeof input?.email === 'string' ? input.email.trim().toLowerCase() : '';
      const password = typeof input?.password === 'string' ? input.password : '';

      if (normalizedEmail.length === 0 || password.length === 0) {
        throw new AppError(401, 'UNAUTHORIZED', 'Invalid email or password');
      }

      const db = resolveDb();
      const user = await db.user.findUnique({
        where: { email: normalizedEmail },
      });

      if (
        !user ||
        !user.isActive ||
        (user.role as string) === 'DEFAULT_ADMIN_ROLE' ||
        !isOperationalRole(user.role)
      ) {
        throw new AppError(401, 'UNAUTHORIZED', 'Invalid email or password');
      }

      const passwordValid = await verifyPassword(password, user.passwordHash);
      if (!passwordValid) {
        throw new AppError(401, 'UNAUTHORIZED', 'Invalid email or password');
      }

      const token = signToken(
        {
          userId: user.id,
          email: user.email,
          role: user.role,
        },
        deps?.env
      );

      if (db.auditLog) {
        await db.auditLog.create({
          data: {
            actorUserId: user.id,
            actorRole: user.role,
            action: 'AUTH_LOGIN',
            entityType: 'User',
            entityId: user.id,
            metadata: {
              email: user.email,
              loggedInAt: now().toISOString(),
            },
          },
        });
      }

      return {
        token,
        expiresIn: resolveExpiresIn(deps),
        user: toPublicUserDto(user),
      };
    },

    async getCurrentUser(userId: string): Promise<PublicUserDto> {
      if (typeof userId !== 'string' || userId.trim().length === 0) {
        throw new AppError(401, 'UNAUTHORIZED', 'Authentication required');
      }

      const db = resolveDb();
      const user = await db.user.findUnique({
        where: { id: userId },
      });

      if (!user || !user.isActive) {
        throw new AppError(401, 'UNAUTHORIZED', 'Authentication required');
      }

      if (
        (user.role as string) === 'DEFAULT_ADMIN_ROLE' ||
        !isOperationalRole(user.role)
      ) {
        throw new AppError(403, 'FORBIDDEN', 'Role is not permitted');
      }

      return toPublicUserDto(user);
    },
  };
}
