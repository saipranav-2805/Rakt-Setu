import { Request, Response, NextFunction } from 'express';
import { logger, redactPhone } from '../utils/logger.js';

export function errorHandler(err: any, _req: Request, res: Response, _next: NextFunction): void {
  if (res.headersSent) {
    return;
  }

  const syntaxErr = err as SyntaxError & {
    status?: number;
    statusCode?: number;
    type?: string;
  };
  const isJsonSyntaxError =
    err instanceof SyntaxError &&
    (syntaxErr.status === 400 ||
      syntaxErr.statusCode === 400 ||
      syntaxErr.type === 'entity.parse.failed' ||
      'body' in syntaxErr);

  if (isJsonSyntaxError) {
    logger.warn('[GlobalErrorHandler] Malformed JSON request body');
    res.status(400).json({
      success: false,
      error: 'Malformed JSON request body',
      code: 'INVALID_JSON'
    });
    return;
  }

  const statusCode =
    typeof err?.status === 'number'
      ? err.status
      : typeof err?.statusCode === 'number'
        ? err.statusCode
        : 500;

  const code =
    typeof err?.code === 'string' && err.code.trim().length > 0
      ? err.code
      : statusCode === 400
        ? 'BAD_REQUEST'
        : 'INTERNAL_ERROR';

  const rawMessage =
    statusCode >= 500 && process.env.NODE_ENV === 'production'
      ? 'Internal Server Error'
      : err?.message || 'Internal Server Error';
  const message = redactPhone(String(rawMessage));

  logger.error('[GlobalErrorHandler]', {
    statusCode,
    code,
    name: err?.name,
    message
  });

  res.status(statusCode).json({
    success: false,
    error: message,
    code,
    ...(process.env.NODE_ENV === 'development' && err?.stack
      ? { stack: redactPhone(String(err.stack)) }
      : {})
  });
}
