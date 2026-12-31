import { ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { PrismaService } from '../database/prisma.service';
import type { RedisService } from '../redis/redis.service';
import { HealthService } from './health.service';

describe('HealthService', () => {
  const mockConfig = {
    get: jest.fn().mockReturnValue('test'),
  } as unknown as ConfigService;

  it('returns ok status with service metadata', () => {
    const mockPrisma = { isHealthy: jest.fn() } as unknown as PrismaService;
    const mockRedis = { getReadinessState: jest.fn() } as unknown as RedisService;
    const service = new HealthService(mockConfig, mockPrisma, mockRedis);
    const result = service.getHealth();

    expect(result.status).toBe('ok');
    expect(result.service).toBe('milon-hobe-api');
    expect(result.environment).toBe('test');
    expect(typeof result.uptimeSeconds).toBe('number');
    expect(Number.isNaN(Date.parse(result.timestamp))).toBe(false);
  });

  it('reports ready when database and Redis are up', async () => {
    const healthyPrisma = {
      isHealthy: jest.fn().mockResolvedValue(true),
    } as unknown as PrismaService;
    const healthyRedis = {
      getReadinessState: jest.fn().mockResolvedValue('up'),
    } as unknown as RedisService;

    const service = new HealthService(mockConfig, healthyPrisma, healthyRedis);
    const ready = await service.getReadiness();

    expect(ready.status).toBe('ready');
    expect(ready.database).toBe('up');
    expect(ready.redis).toBe('up');
  });

  it('reports ready with redis unconfigured when REDIS_URL is absent', async () => {
    const healthyPrisma = {
      isHealthy: jest.fn().mockResolvedValue(true),
    } as unknown as PrismaService;
    const unconfiguredRedis = {
      getReadinessState: jest.fn().mockResolvedValue('unconfigured'),
    } as unknown as RedisService;

    const service = new HealthService(mockConfig, healthyPrisma, unconfiguredRedis);
    const ready = await service.getReadiness();

    expect(ready.status).toBe('ready');
    expect(ready.database).toBe('up');
    expect(ready.redis).toBe('unconfigured');
  });

  it('throws 503 when database is down or Redis is down', async () => {
    const downPrisma = {
      isHealthy: jest.fn().mockResolvedValue(false),
    } as unknown as PrismaService;
    const upRedis = {
      getReadinessState: jest.fn().mockResolvedValue('up'),
    } as unknown as RedisService;
    const dbDownService = new HealthService(mockConfig, downPrisma, upRedis);
    await expect(dbDownService.getReadiness()).rejects.toBeInstanceOf(ServiceUnavailableException);

    const upPrisma = {
      isHealthy: jest.fn().mockResolvedValue(true),
    } as unknown as PrismaService;
    const downRedis = {
      getReadinessState: jest.fn().mockResolvedValue('down'),
    } as unknown as RedisService;
    const redisDownService = new HealthService(mockConfig, upPrisma, downRedis);
    await expect(redisDownService.getReadiness()).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });
});
