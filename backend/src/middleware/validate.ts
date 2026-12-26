import type { RequestHandler } from 'express';
import type { z } from 'zod';
import { AppError } from './errorHandler.js';

export function formatZodIssues(error: z.ZodError): string {
  if (error.issues.length === 0) {
    return 'Validation failed';
  }

  return error.issues
    .map((issue) => {
      const path = issue.path.length > 0 ? issue.path.map(String).join('.') : 'request';
      return `${path}: ${issue.message}`;
    })
    .join('; ');
}

export function validateBody<T>(schema: z.ZodType<T>): RequestHandler {
  return (req, _res, next) => {
    const result = schema.safeParse(req.body ?? {});
    if (!result.success) {
      next(new AppError(400, 'VALIDATION_ERROR', formatZodIssues(result.error)));
      return;
    }

    req.body = result.data;
    next();
  };
}

export function validateParams<T>(schema: z.ZodType<T>): RequestHandler {
  return (req, _res, next) => {
    const result = schema.safeParse(req.params);
    if (!result.success) {
      next(new AppError(400, 'VALIDATION_ERROR', formatZodIssues(result.error)));
      return;
    }

    req.params = result.data as Record<string, string>;
    next();
  };
}

export function validateQuery<T>(schema: z.ZodType<T>): RequestHandler {
  return (req, _res, next) => {
    const result = schema.safeParse(req.query);
    if (!result.success) {
      next(new AppError(400, 'VALIDATION_ERROR', formatZodIssues(result.error)));
      return;
    }

    req.validatedQuery = result.data;
    next();
  };
}
