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
  AI_INSIGHTS_ENABLED: BooleanStringSchema.default(false),
  AI_MODERATION_ENABLED: BooleanStringSchema.default(false),
  IDENTITY_VERIFICATION_ENABLED: BooleanStringSchema.default(false),
  IDENTITY_VERIFICATION_PROVIDER: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9_-]{1,32}$/, 'must be a lowercase provider identifier')
    .default('none'),
  AGE_VERIFICATION_ENABLED: BooleanStringSchema.default(false),
  LIVENESS_VERIFICATION_ENABLED: BooleanStringSchema.default(false),
  LOCATION_SHARING_ENABLED: BooleanStringSchema.default(false),
  EMERGENCY_NOTIFICATIONS_ENABLED: BooleanStringSchema.default(false),
  CHAT_ENABLED: z
    .enum(['true', 'false'])
    .optional()
    .transform((value) => (value === undefined ? true : value === 'true')),
  CHAT_MAX_MESSAGE_LENGTH: z.coerce.number().int().min(100).max(4000).default(2000),
  CHAT_EDIT_WINDOW_SECONDS: z.coerce.number().int().min(60).max(86_400).default(900),
  CHAT_MAX_CONNECTIONS_PER_USER: z.coerce.number().int().min(1).max(20).default(5),
  CHAT_PRESENCE_TTL_SECONDS: z.coerce.number().int().min(15).max(300).default(60),
  CHAT_TYPING_TTL_SECONDS: z.coerce.number().int().min(2).max(15).default(5),
  CHAT_ALLOWED_ORIGINS: z.string().trim().optional(),
  VERIFICATION_WEBHOOK_SECRET: z.string().min(16).optional(),
  VERIFICATION_TIMEOUT_MS: z.coerce.number().int().min(500).max(15_000).default(5_000),
  AI_PROVIDER: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9_-]{1,32}$/, 'must be a lowercase provider identifier')
    .default('none'),
  AI_TIMEOUT_MS: z.coerce.number().int().min(500).max(15_000).default(5_000),
  AI_MAX_INPUT_CHARS: z.coerce.number().int().min(256).max(8_000).default(4_000),
  AI_MAX_OUTPUT_CHARS: z.coerce.number().int().min(256).max(8_000).default(2_500),
  SESSION_COOKIE_NAME: z
    .string()
    .regex(/^[a-zA-Z0-9_-]{3,40}$/)
    .default('mh_session'),
  SESSION_TTL_DAYS: z.coerce.number().int().min(1).max(90).default(30),
  SESSION_IDLE_DAYS: z.coerce.number().int().min(1).max(30).default(7),
  COOKIE_SECURE: BooleanStringSchema.optional(),
  TRUST_PROXY: BooleanStringSchema.optional(),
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
    if (
      parsed.data.IP_HASH_SALT === 'dev_only_non_secret_ip_salt_change_me' ||
      parsed.data.IP_HASH_SALT.length < 32
    ) {
      throw new Error(
        'Invalid environment configuration: IP_HASH_SALT must be explicitly set (min 32 chars) in production',
      );
    }
    if (!parsed.data.WEB_ORIGIN.startsWith('https://')) {
      throw new Error(
        'Invalid environment configuration: WEB_ORIGIN must use https:// in production',
      );
    }
    if (!parsed.data.APP_WEB_BASE_URL.startsWith('https://')) {
      throw new Error(
        'Invalid environment configuration: APP_WEB_BASE_URL must use https:// in production',
      );
    }
    if (parsed.data.COOKIE_SECURE === false) {
      throw new Error(
        'Invalid environment configuration: COOKIE_SECURE cannot be false in production',
      );
    }
    const anyVerificationEnabled =
      parsed.data.IDENTITY_VERIFICATION_ENABLED ||
      parsed.data.AGE_VERIFICATION_ENABLED ||
      parsed.data.LIVENESS_VERIFICATION_ENABLED;
    if (anyVerificationEnabled) {
      if (parsed.data.IDENTITY_VERIFICATION_PROVIDER === 'none') {
        throw new Error(
          'Invalid environment configuration: IDENTITY_VERIFICATION_PROVIDER must be configured when verification is enabled in production',
        );
      }
      if (
        !parsed.data.VERIFICATION_WEBHOOK_SECRET ||
        parsed.data.VERIFICATION_WEBHOOK_SECRET.length < 32
      ) {
        throw new Error(
          'Invalid environment configuration: VERIFICATION_WEBHOOK_SECRET (min 32 chars) is required when verification is enabled in production',
        );
      }
    }
  }

  return parsed.data;
}
