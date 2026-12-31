import {
  Inject,
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Redis, { type RedisOptions } from 'ioredis';

export type RedisConnectionStatus =
  'unconfigured' | 'initializing' | 'connecting' | 'ready' | 'reconnecting' | 'error' | 'closed';

export type RedisReadinessState = 'up' | 'down' | 'unconfigured';

export interface RedisClientLike {
  status: string;
  connect(): Promise<void>;
  ping(): Promise<string>;
  quit(): Promise<string>;
  disconnect(reconnect?: boolean): void;
  on(event: string, listener: (...args: unknown[]) => void): this;
  get(key: string): Promise<string | null>;
  set(...args: Array<string | number>): Promise<string | null>;
  del(...keys: string[]): Promise<number>;
  hset(key: string, ...args: Array<string | number>): Promise<number>;
  hgetall(key: string): Promise<Record<string, string>>;
  expire(key: string, seconds: number): Promise<number>;
  zadd(key: string, score: number | string, member: string): Promise<number>;
  zrem(key: string, ...members: string[]): Promise<number>;
  zrange(key: string, start: number, stop: number): Promise<string[]>;
  zrangebyscore(
    key: string,
    min: number | string,
    max: number | string,
    limitKeyword?: 'LIMIT',
    offset?: number,
    count?: number,
  ): Promise<string[]>;
  zscore(key: string, member: string): Promise<string | null>;
  eval(script: string, numKeys: number, ...args: Array<string | number>): Promise<unknown>;
}

export const REDIS_CLIENT_FACTORY = Symbol('REDIS_CLIENT_FACTORY');
export type RedisClientFactory = (url: string, options: RedisOptions) => RedisClientLike;

const MAX_RECONNECT_DELAY_MS = 5_000;
const BASE_RECONNECT_DELAY_MS = 100;
const PING_TIMEOUT_MS = 2_000;

export function buildReconnectDelay(attempt: number): number {
  const safeAttempt = Math.max(1, attempt);
  const exponential = BASE_RECONNECT_DELAY_MS * 2 ** (safeAttempt - 1);
  return Math.min(exponential, MAX_RECONNECT_DELAY_MS);
}

/**
 * Strips credentials from a Redis URL before logging.
 */
function redactRedisUrl(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.password) {
      parsed.password = '***';
    }
    if (parsed.username) {
      parsed.username = '***';
    }
    return parsed.toString();
  } catch {
    return '[invalid-redis-url]';
  }
}

@Injectable()
export class RedisService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(RedisService.name);
  private readonly redisUrl: string | undefined;
  private readonly clientFactory: RedisClientFactory;
  private client: RedisClientLike | null = null;
  private connectionStatus: RedisConnectionStatus = 'unconfigured';

  constructor(
    config: ConfigService,
    @Optional() @Inject(REDIS_CLIENT_FACTORY) clientFactory?: RedisClientFactory,
  ) {
    this.redisUrl = config.get<string>('REDIS_URL');
    this.clientFactory =
      clientFactory ??
      ((url: string, options: RedisOptions) =>
        new Redis(url, options) as unknown as RedisClientLike);

    if (this.redisUrl) {
      this.connectionStatus = 'initializing';
    }
  }

  isConfigured(): boolean {
    return Boolean(this.redisUrl);
  }

  getStatus(): RedisConnectionStatus {
    return this.connectionStatus;
  }

  getClient(): RedisClientLike | null {
    return this.client;
  }

  async onModuleInit(): Promise<void> {
    if (!this.redisUrl) {
      this.connectionStatus = 'unconfigured';
      this.logger.warn('REDIS_URL is not configured; Redis readiness will report unconfigured.');
      return;
    }

    const options: RedisOptions = {
      lazyConnect: true,
      maxRetriesPerRequest: 2,
      enableOfflineQueue: false,
      connectTimeout: 5_000,
      retryStrategy: (times: number) => buildReconnectDelay(times),
    };

    const client = this.clientFactory(this.redisUrl, options);
    this.client = client;
    this.registerListeners(client);

    try {
      this.connectionStatus = 'connecting';
      await client.connect();
      const pong = await this.pingWithTimeout(client);
      this.connectionStatus = pong === 'PONG' ? 'ready' : 'error';
      if (this.connectionStatus === 'ready') {
        this.logger.log(`Connected to Redis at ${redactRedisUrl(this.redisUrl)}`);
      }
    } catch (error) {
      this.connectionStatus = 'error';
      this.logger.error(
        `Failed to connect to Redis at ${redactRedisUrl(this.redisUrl)}`,
        error instanceof Error ? error.message : String(error),
      );
    }
  }

  async ping(): Promise<boolean> {
    if (!this.client || !this.redisUrl) {
      return false;
    }
    try {
      const response = await this.pingWithTimeout(this.client);
      if (response === 'PONG') {
        this.connectionStatus = 'ready';
        return true;
      }
      return false;
    } catch {
      return false;
    }
  }

  async isHealthy(): Promise<boolean> {
    return this.ping();
  }

  async getReadinessState(): Promise<RedisReadinessState> {
    if (!this.isConfigured()) {
      return 'unconfigured';
    }
    return (await this.ping()) ? 'up' : 'down';
  }

  async onModuleDestroy(): Promise<void> {
    if (!this.client) {
      return;
    }

    const activeClient = this.client;
    this.client = null;

    try {
      await activeClient.quit();
      this.connectionStatus = 'closed';
    } catch (error) {
      this.logger.warn(
        'Graceful Redis QUIT failed; forcing disconnect.',
        error instanceof Error ? error.message : String(error),
      );
      activeClient.disconnect(false);
      this.connectionStatus = 'closed';
    }
  }

  private registerListeners(client: RedisClientLike): void {
    client.on('connect', () => {
      this.connectionStatus = 'connecting';
    });

    client.on('ready', () => {
      this.connectionStatus = 'ready';
      this.logger.log('Redis connection is ready.');
    });

    client.on('reconnecting', () => {
      this.connectionStatus = 'reconnecting';
      this.logger.warn('Reconnecting to Redis...');
    });

    client.on('close', () => {
      if (this.connectionStatus !== 'closed') {
        this.connectionStatus = 'closed';
      }
    });

    client.on('error', (err: unknown) => {
      this.connectionStatus = 'error';
      const message = err instanceof Error ? err.message : String(err);
      this.logger.error(`Redis client error: ${message}`);
    });
  }

  private async pingWithTimeout(client: RedisClientLike): Promise<string> {
    let timer: NodeJS.Timeout | undefined;
    try {
      return await Promise.race([
        client.ping(),
        new Promise<string>((_, reject) => {
          timer = setTimeout(() => reject(new Error('Redis ping timeout')), PING_TIMEOUT_MS);
        }),
      ]);
    } finally {
      if (timer) {
        clearTimeout(timer);
      }
    }
  }
}
