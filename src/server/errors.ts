import crypto from 'node:crypto';
import type { ErrorRequestHandler, NextFunction, Request, RequestHandler, Response } from 'express';
import { ZodError } from 'zod';

export type ApiErrorCode =
  | 'BAD_REQUEST'
  | 'VALIDATION_ERROR'
  | 'INVALID_JSON'
  | 'UNAUTHORIZED'
  | 'SESSION_REVOKED'
  | 'FORBIDDEN'
  | 'PLAN_QUOTA_EXCEEDED'
  | 'NOT_FOUND'
  | 'CONFLICT'
  | 'RATE_LIMITED'
  | 'SERVICE_UNAVAILABLE'
  | 'INTERNAL_ERROR';

export interface StructuredApiErrorPayload {
  error: string;
  code: ApiErrorCode;
  requestId: string;
  details?: Record<string, unknown>;
}

declare global {
  namespace Express {
    interface Request {
      requestId?: string;
    }
  }
}

export class AppError extends Error {
  public readonly status: number;
  public readonly code: ApiErrorCode;
  public readonly details?: Record<string, unknown>;

  constructor(
    status: number,
    message: string,
    code: ApiErrorCode = statusToDefaultCode(status),
    details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'AppError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export function statusToDefaultCode(status: number): ApiErrorCode {
  if (status === 400) return 'BAD_REQUEST';
  if (status === 401) return 'UNAUTHORIZED';
  if (status === 403) return 'FORBIDDEN';
  if (status === 404) return 'NOT_FOUND';
  if (status === 409) return 'CONFLICT';
  if (status === 429) return 'RATE_LIMITED';
  if (status === 503) return 'SERVICE_UNAVAILABLE';
  return 'INTERNAL_ERROR';
}

export function requestIdMiddleware(req: Request, res: Response, next: NextFunction): void {
  const incoming = req.header('x-request-id');
  const sanitized =
    incoming && /^[a-zA-Z0-9._-]{6,64}$/.test(incoming.trim())
      ? incoming.trim()
      : crypto.randomUUID();
  req.requestId = sanitized;
  res.setHeader('X-Request-Id', sanitized);
  next();
}

export function asyncHandler(
  fn: (req: Request, res: Response, next: NextFunction) => Promise<unknown> | unknown,
): RequestHandler {
  return (req, res, next) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}

function extractPgCode(err: unknown): string | undefined {
  if (!err || typeof err !== 'object') return undefined;
  const candidate = err as { code?: unknown; cause?: { code?: unknown } };
  if (typeof candidate.code === 'string') return candidate.code;
  if (candidate.cause && typeof candidate.cause.code === 'string') return candidate.cause.code;
  return undefined;
}

export function formatErrorResponse(
  err: unknown,
  requestId: string,
): { status: number; payload: StructuredApiErrorPayload } {
  if (err instanceof AppError) {
    return {
      status: err.status,
      payload: {
        error: err.message,
        code: err.code,
        requestId,
        ...(err.details ? { details: err.details } : {}),
      },
    };
  }

  if (err instanceof ZodError) {
    const firstIssue = err.issues[0];
    const message = firstIssue
      ? `${firstIssue.path.join('.') || 'Request'}: ${firstIssue.message}`
      : 'Validation failed.';
    return {
      status: 400,
      payload: {
        error: message,
        code: 'VALIDATION_ERROR',
        requestId,
        details: {
          issues: err.issues.map((i) => ({
            path: i.path.join('.'),
            message: i.message,
          })),
        },
      },
    };
  }

  if (
    err instanceof SyntaxError &&
    typeof (err as SyntaxError & { status?: number }).status === 'number' &&
    (err as SyntaxError & { status?: number }).status === 400
  ) {
    return {
      status: 400,
      payload: {
        error: 'Malformed JSON request body.',
        code: 'INVALID_JSON',
        requestId,
      },
    };
  }

  const pgCode = extractPgCode(err);
  if (pgCode === '22P02') {
    return {
      status: 400,
      payload: {
        error: 'Invalid identifier or value format.',
        code: 'BAD_REQUEST',
        requestId,
      },
    };
  }
  if (pgCode === '23505') {
    return {
      status: 409,
      payload: {
        error: 'A record with the same unique value already exists.',
        code: 'CONFLICT',
        requestId,
      },
    };
  }
  if (pgCode === '23503') {
    return {
      status: 409,
      payload: {
        error: 'This operation references or conflicts with a linked record.',
        code: 'CONFLICT',
        requestId,
      },
    };
  }

  const maybeStatus =
    err && typeof err === 'object' && 'status' in err && typeof (err as { status?: unknown }).status === 'number'
      ? (err as { status: number }).status
      : 500;

  if (maybeStatus === 413) {
    return {
      status: 413,
      payload: {
        error: 'Request payload is too large.',
        code: 'BAD_REQUEST',
        requestId,
      },
    };
  }

  return {
    status: 500,
    payload: {
      error: 'An unexpected server error occurred. Please try again.',
      code: 'INTERNAL_ERROR',
      requestId,
    },
  };
}

export const apiErrorHandler: ErrorRequestHandler = (err, req, res, next) => {
  if (res.headersSent) {
    next(err);
    return;
  }
  const requestId = req.requestId || crypto.randomUUID();
  res.setHeader('X-Request-Id', requestId);
  const { status, payload } = formatErrorResponse(err, requestId);
  if (status >= 500) {
    console.error(`[API ERROR] ${requestId} ${req.method} ${req.originalUrl}:`, err);
  }
  res.status(status).json(payload);
};
