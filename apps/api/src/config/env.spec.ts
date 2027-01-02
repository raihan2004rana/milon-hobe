import { validateEnv } from './env';

describe('validateEnv', () => {
  it('applies defaults for optional values', () => {
    const env = validateEnv({});
    expect(env.NODE_ENV).toBe('development');
    expect(env.API_PORT).toBe(4000);
    expect(env.WEB_ORIGIN).toBe('http://localhost:3000');
    expect(env.SESSION_COOKIE_NAME).toBe('mh_session');
    expect(env.SESSION_TTL_DAYS).toBe(30);
    expect(env.SESSION_IDLE_DAYS).toBe(7);
    expect(env.MATCH_COOLDOWN_SECONDS).toBe(3600);
    expect(env.MATCH_WORKER_ENABLED).toBe(true);
    expect(env.MATCH_WORKER_INTERVAL_MS).toBe(2500);
    expect(env.MATCH_WORKER_MAX_PAIRS_PER_CYCLE).toBe(20);
    expect(env.AI_INSIGHTS_ENABLED).toBe(false);
    expect(env.AI_MODERATION_ENABLED).toBe(false);
    expect(env.IDENTITY_VERIFICATION_ENABLED).toBe(false);
    expect(env.IDENTITY_VERIFICATION_PROVIDER).toBe('none');
    expect(env.AGE_VERIFICATION_ENABLED).toBe(false);
    expect(env.LIVENESS_VERIFICATION_ENABLED).toBe(false);
    expect(env.LOCATION_SHARING_ENABLED).toBe(false);
    expect(env.EMERGENCY_NOTIFICATIONS_ENABLED).toBe(false);
    expect(env.CHAT_ENABLED).toBe(true);
    expect(env.CHAT_MAX_MESSAGE_LENGTH).toBe(2000);
    expect(env.CHAT_EDIT_WINDOW_SECONDS).toBe(900);
    expect(env.CHAT_MAX_CONNECTIONS_PER_USER).toBe(5);
    expect(env.VERIFICATION_TIMEOUT_MS).toBe(5000);
    expect(env.AI_PROVIDER).toBe('none');
    expect(env.AI_TIMEOUT_MS).toBe(5000);
    expect(env.AI_MAX_INPUT_CHARS).toBe(4000);
    expect(env.AI_MAX_OUTPUT_CHARS).toBe(2500);
  });

  it('rejects invalid API_PORT', () => {
    expect(() => validateEnv({ API_PORT: 'not-a-port' })).toThrow(
      /Invalid environment configuration/,
    );
  });

  it('rejects invalid WEB_ORIGIN URL', () => {
    expect(() => validateEnv({ WEB_ORIGIN: 'localhost:3000' })).toThrow(
      /Invalid environment configuration/,
    );
  });

  it('rejects invalid REDIS_URL protocol and out-of-range MATCH_COOLDOWN_SECONDS', () => {
    expect(() => validateEnv({ REDIS_URL: 'http://localhost:6380' })).toThrow(
      /Invalid environment configuration/,
    );
    expect(() => validateEnv({ MATCH_COOLDOWN_SECONDS: '10' })).toThrow(
      /Invalid environment configuration/,
    );
    expect(validateEnv({ REDIS_URL: 'redis://127.0.0.1:6380' }).REDIS_URL).toBe(
      'redis://127.0.0.1:6380',
    );
    expect(validateEnv({ MATCH_WORKER_ENABLED: 'false' }).MATCH_WORKER_ENABLED).toBe(false);
    expect(() => validateEnv({ MATCH_WORKER_INTERVAL_MS: '100' })).toThrow(
      /Invalid environment configuration/,
    );
    expect(() => validateEnv({ MATCH_WORKER_MAX_PAIRS_PER_CYCLE: '0' })).toThrow(
      /Invalid environment configuration/,
    );
    expect(validateEnv({ AI_INSIGHTS_ENABLED: 'true', AI_PROVIDER: 'None' }).AI_PROVIDER).toBe(
      'none',
    );
    expect(() => validateEnv({ AI_PROVIDER: 'bad provider!' })).toThrow(
      /Invalid environment configuration/,
    );
    expect(() => validateEnv({ AI_TIMEOUT_MS: '100' })).toThrow(
      /Invalid environment configuration/,
    );
    expect(() => validateEnv({ AI_MAX_OUTPUT_CHARS: '50' })).toThrow(
      /Invalid environment configuration/,
    );
  });

  it('rejects missing DATABASE_URL in production', () => {
    expect(() =>
      validateEnv({
        NODE_ENV: 'production',
        REDIS_URL: 'redis://127.0.0.1:6380',
        IP_HASH_SALT: 'a_secure_production_salt_value_123',
      }),
    ).toThrow(/DATABASE_URL is required in production/);
  });

  it('rejects missing REDIS_URL in production', () => {
    expect(() =>
      validateEnv({
        NODE_ENV: 'production',
        DATABASE_URL: 'postgresql://user:pass@host:5432/db',
        IP_HASH_SALT: 'a_secure_production_salt_value_123',
      }),
    ).toThrow(/REDIS_URL is required in production/);
  });

  it('rejects default IP_HASH_SALT in production', () => {
    expect(() =>
      validateEnv({
        NODE_ENV: 'production',
        DATABASE_URL: 'postgresql://user:pass@host:5432/db',
        REDIS_URL: 'redis://127.0.0.1:6380',
      }),
    ).toThrow(/IP_HASH_SALT must be explicitly set in production/);
  });
});
