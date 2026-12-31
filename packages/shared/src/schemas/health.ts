import { z } from 'zod';

/**
 * Standard API health response shared between apps/api and apps/web.
 */
export const HealthResponseSchema = z.object({
  status: z.enum(['ok', 'degraded']),
  service: z.string(),
  timestamp: z.string().datetime(),
  environment: z.enum(['development', 'test', 'production']),
  uptimeSeconds: z.number().nonnegative(),
});

export type HealthResponse = z.infer<typeof HealthResponseSchema>;

/**
 * Standard API error envelope.
 */
export const ApiErrorSchema = z.object({
  statusCode: z.number().int().min(400).max(599),
  error: z.string(),
  message: z.string(),
  timestamp: z.string().datetime(),
  path: z.string(),
});

export type ApiError = z.infer<typeof ApiErrorSchema>;

/**
 * Node runtime environment validation schema.
 */
export const NodeEnvSchema = z.enum(['development', 'test', 'production']).default('development');
export type NodeEnv = z.infer<typeof NodeEnvSchema>;
