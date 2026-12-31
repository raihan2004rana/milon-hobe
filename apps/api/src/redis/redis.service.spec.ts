import { EventEmitter } from 'events';
import { ConfigService } from '@nestjs/config';
import { buildReconnectDelay, RedisService, type RedisClientLike } from './redis.service';

class MockRedisClient extends EventEmitter implements RedisClientLike {
  status = 'wait';
  connect = jest.fn<Promise<void>, []>().mockResolvedValue(undefined);
  ping = jest.fn<Promise<string>, []>().mockResolvedValue('PONG');
  quit = jest.fn<Promise<string>, []>().mockResolvedValue('OK');
  disconnect = jest.fn<void, [boolean?]>();
  get = jest.fn<Promise<string | null>, [string]>().mockResolvedValue(null);
  set = jest.fn<Promise<string | null>, Array<string | number>>().mockResolvedValue('OK');
  del = jest.fn<Promise<number>, string[]>().mockResolvedValue(0);
  hset = jest.fn<Promise<number>, [string, ...Array<string | number>]>().mockResolvedValue(0);
  hgetall = jest.fn<Promise<Record<string, string>>, [string]>().mockResolvedValue({});
  expire = jest.fn<Promise<number>, [string, number]>().mockResolvedValue(1);
  zadd = jest.fn<Promise<number>, [string, number | string, string]>().mockResolvedValue(1);
  zrem = jest.fn<Promise<number>, [string, ...string[]]>().mockResolvedValue(0);
  zrange = jest.fn<Promise<string[]>, [string, number, number]>().mockResolvedValue([]);
  zrangebyscore = jest
    .fn<Promise<string[]>, [string, number | string, number | string, 'LIMIT'?, number?, number?]>()
    .mockResolvedValue([]);
  zscore = jest.fn<Promise<string | null>, [string, string]>().mockResolvedValue(null);
  eval = jest
    .fn<Promise<unknown>, [string, number, ...Array<string | number>]>()
    .mockResolvedValue(0);
}

function makeConfig(values: Record<string, string | undefined>): ConfigService {
  return {
    get: jest.fn((key: string) => values[key]),
  } as unknown as ConfigService;
}

describe('RedisService', () => {
  it('computes bounded exponential reconnect backoff delays', () => {
    expect(buildReconnectDelay(1)).toBe(100);
    expect(buildReconnectDelay(2)).toBe(200);
    expect(buildReconnectDelay(3)).toBe(400);
    expect(buildReconnectDelay(10)).toBe(5000);
    expect(buildReconnectDelay(0)).toBe(100);
  });

  it('reports unconfigured cleanly when REDIS_URL is absent', async () => {
    const factory = jest.fn();
    const service = new RedisService(makeConfig({}), factory);

    await service.onModuleInit();

    expect(factory).not.toHaveBeenCalled();
    expect(service.isConfigured()).toBe(false);
    expect(service.getStatus()).toBe('unconfigured');
    expect(await service.ping()).toBe(false);
    expect(await service.isHealthy()).toBe(false);
    expect(await service.getReadinessState()).toBe('unconfigured');
    await service.onModuleDestroy();
  });

  it('connects, verifies PONG, tracks status transitions, and shuts down gracefully', async () => {
    const mockClient = new MockRedisClient();
    const service = new RedisService(
      makeConfig({ REDIS_URL: 'redis://127.0.0.1:6380' }),
      () => mockClient,
    );

    await service.onModuleInit();

    expect(mockClient.connect).toHaveBeenCalledTimes(1);
    expect(mockClient.ping).toHaveBeenCalledTimes(1);
    expect(service.getStatus()).toBe('ready');
    expect(await service.getReadinessState()).toBe('up');

    mockClient.emit('reconnecting');
    expect(service.getStatus()).toBe('reconnecting');

    mockClient.emit('ready');
    expect(service.getStatus()).toBe('ready');

    await service.onModuleDestroy();
    expect(mockClient.quit).toHaveBeenCalledTimes(1);
    expect(mockClient.disconnect).not.toHaveBeenCalled();
    expect(service.getStatus()).toBe('closed');
    expect(service.getClient()).toBeNull();
  });

  it('handles connection failure and failed ping without crashing startup', async () => {
    const mockClient = new MockRedisClient();
    mockClient.connect.mockRejectedValueOnce(new Error('ECONNREFUSED'));
    mockClient.ping.mockRejectedValue(new Error('Connection is closed'));

    const service = new RedisService(
      makeConfig({ REDIS_URL: 'redis://127.0.0.1:6380' }),
      () => mockClient,
    );

    await service.onModuleInit();
    expect(service.getStatus()).toBe('error');
    expect(await service.isHealthy()).toBe(false);
    expect(await service.getReadinessState()).toBe('down');
  });

  it('falls back to disconnect when graceful quit fails', async () => {
    const mockClient = new MockRedisClient();
    mockClient.quit.mockRejectedValueOnce(new Error('Socket already closed'));

    const service = new RedisService(
      makeConfig({ REDIS_URL: 'redis://127.0.0.1:6380' }),
      () => mockClient,
    );

    await service.onModuleInit();
    await service.onModuleDestroy();

    expect(mockClient.quit).toHaveBeenCalledTimes(1);
    expect(mockClient.disconnect).toHaveBeenCalledWith(false);
    expect(service.getStatus()).toBe('closed');
  });

  it('transitions to error status on client error event', async () => {
    const mockClient = new MockRedisClient();
    const service = new RedisService(
      makeConfig({ REDIS_URL: 'redis://user:supersecret@127.0.0.1:6380' }),
      () => mockClient,
    );

    await service.onModuleInit();
    mockClient.emit('error', new Error('Network reset'));
    expect(service.getStatus()).toBe('error');
    await service.onModuleDestroy();
  });
});
