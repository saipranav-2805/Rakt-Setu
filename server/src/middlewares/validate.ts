import { Request, Response, NextFunction } from 'express';
import { ZodSchema, ZodError } from 'zod';

export type ValidationTarget = 'body' | 'query' | 'params';

export function validate(schema: ZodSchema, target: ValidationTarget = 'body') {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const source = target === 'body' ? (req.body ?? {}) : req[target];
      const parsed = await schema.parseAsync(source);

      if (target === 'body') {
        req.body = parsed;
      } else {
        const container = req[target] as Record<string, unknown> | undefined;
        if (container && typeof container === 'object') {
          for (const key of Object.keys(container)) {
            Reflect.deleteProperty(container, key);
          }
          if (parsed && typeof parsed === 'object') {
            Object.assign(container, parsed);
          }
        }
      }

      next();
    } catch (err: unknown) {
      if (err instanceof ZodError) {
        res.status(400).json({
          success: false,
          error: 'Validation failed',
          code: 'VALIDATION_ERROR',
          issues: err.errors.map((e) => ({
            field: e.path.join('.'),
            message: e.message
          }))
        });
        return;
      }
      res.status(400).json({
        success: false,
        error: 'Validation failed',
        code: 'VALIDATION_ERROR',
        issues: [{ field: '', message: 'Malformed request payload' }]
      });
    }
  };
}
