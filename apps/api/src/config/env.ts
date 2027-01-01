import { z } from 'zod';
import { NodeEnvSchema } from '@milon-hobe/shared';

const HttpUrlSchema = z
  .string()
  .url()
  .refine(
    (value) => value.startsWith('http://') || value.startsWith('https://'),
    'must use http:// or https:// protocol',
  );

const BooleanStringSchema = z.enum(['true', 'false']).transform((value) => value === 'true');

const RedisUrlSchema = z
  .string()
  .url()
  .refine(
    (value) => value.startsWith('redis://') || value.startsWith('rediss://'),
    'must use redis:// or rediss:// protocol',
  );

const EnvSchema = z.object({
  NODE_ENV: NodeEnvSchema,
  API_PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  WEB_ORIGIN: HttpUrlSchema.default('http://localhost:3000'),
  APP_WEB_BASE_URL: HttpUrlSchema.default('http://localhost:3000'),
  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),
  DATABASE_URL: z.string().min(1).optional(),
  REDIS_URL: RedisUrlSchema.optional(),
  MATCH_COOLDOWN_SECONDS: z.coerce.number().int().min(60).max(604800).default(3600),
  MATCH_WORKER_ENABLED: z
    .enum(['true', 'false'])
    .optional()
    .transform((value) => (value === undefined ? true : value === 'true')),
  MATCH_WORKER_INTERVAL_MS: z.coerce.number().int().min(500).max(60_000).default(2_500),
  MATCH_WORKER_MAX_PAIRS_PER_CYCLE: z.coerce.number().int().min(1).max(50).default(20),
  SESSION_COOKIE_NAME: z
    .string()
    .regex(/^[a-zA-Z0-9_-]{3,40}$/)
    .default('mh_session'),
  SESSION_TTL_DAYS: z.coerce.number().int().min(1).max(90).default(30),
  SESSION_IDLE_DAYS: z.coerce.number().int().min(1).max(30).default(7),
  COOKIE_SECURE: BooleanStringSchema.optional(),
  IP_HASH_SALT: z.string().min(16).default('dev_only_non_secret_ip_salt_change_me'),
});

export type AppEnv = z.infer<typeof EnvSchema>;

export function validateEnv(config: Record<string, unknown>): AppEnv {
  const parsed = EnvSchema.safeParse(config);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
      .join('; ');
    throw new Error(`Invalid environment configuration: ${details}`);
  }

  if (parsed.data.NODE_ENV === 'production') {
    if (!parsed.data.DATABASE_URL) {
      throw new Error('Invalid environment configuration: DATABASE_URL is required in production');
    }
    if (!parsed.data.REDIS_URL) {
      throw new Error('Invalid environment configuration: REDIS_URL is required in production');
    }
    if (parsed.data.IP_HASH_SALT === 'dev_only_non_secret_ip_salt_change_me') {
      throw new Error(
        'Invalid environment configuration: IP_HASH_SALT must be explicitly set in production',
      );
    }
  }

  return parsed.data;
}
