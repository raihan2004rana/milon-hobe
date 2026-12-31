import { ConfigService } from '@nestjs/config';
import type { PrismaService } from '../database/prisma.service';
import type { RedisClientLike, RedisService } from '../redis/redis.service';
import { MatchingRedisKeys } from './matching-queue.constants';
import type { MatchingQueueService } from './matching-queue.service';
import { MatchingReconciliationService } from './matching-reconciliation.service';

function makeMocks(redisReady = true) {
  const redisClient: Partial<RedisClientLike> = {
    set: jest.fn().mockResolvedValue('OK'),
    eval: jest.fn().mockResolvedValue(1),
    zrangebyscore: jest.fn().mockResolvedValue([]),
    zrange: jest.fn().mockResolvedValue([]),
    zscore: jest.fn().mockResolvedValue(null),
    zadd: jest.fn().mockResolvedValue(1),
    zrem: jest.fn().mockResolvedValue(1),
    del: jest.fn().mockResolvedValue(1),
    hgetall: jest.fn().mockResolvedValue({}),
  };

  const redis = {
    getClient: jest.fn().mockReturnValue(redisReady ? redisClient : null),
    getStatus: jest.fn().mockReturnValue(redisReady ? 'ready' : 'error'),
  };

  const prisma = {
    matchingSession: {
      findMany: jest.fn().mockResolvedValue([]),
      findUnique: jest.fn().mockResolvedValue(null),
    },
    $transaction: jest.fn(),
  };

  const queueService = {
    getTicket: jest.fn().mockResolvedValue(null),
    upsertWaitingTicket: jest.fn().mockResolvedValue(undefined),
    removeTicketIfWaiting: jest.fn().mockResolvedValue('REMOVED'),
    finalizeReservation: jest.fn().mockResolvedValue('COMPLETED'),
    recoverFailedReservation: jest.fn().mockResolvedValue('RELEASED'),
  };

  const config = {
    get: jest.fn((key: string) => (key === 'NODE_ENV' ? 'test' : undefined)),
  };

  const service = new MatchingReconciliationService(
    prisma as unknown as PrismaService,
    redis as unknown as RedisService,
    queueService as unknown as MatchingQueueService,
    config as unknown as ConfigService,
  );

  return { redisClient, redis, prisma, queueService, service };
}

describe('MatchingReconciliationService (unit)', () => {
  it('skips cleanly when Redis is unavailable without throwing', async () => {
    const { service } = makeMocks(false);
    const summary = await service.runCycle();
    expect(summary.skipped).toBe(true);
  });

  it('skips cycle when another instance holds the distributed sweeper lock', async () => {
    const { service, redisClient } = makeMocks(true);
    (redisClient.set as jest.Mock).mockResolvedValueOnce(null);

    const summary = await service.runCycle();
    expect(summary.skipped).toBe(true);
    expect(redisClient.eval).not.toHaveBeenCalled();
  });

  it('prevents overlapping in-process executions and releases lock by owner token', async () => {
    const { service, redisClient } = makeMocks(true);
    let releaseFirst!: () => void;
    const gate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    (redisClient.zrangebyscore as jest.Mock).mockImplementationOnce(async () => {
      await gate;
      return [];
    });

    const firstRun = service.runCycle();
    // Wait a microtask so firstRun enters runningInProcess
    await Promise.resolve();
    const secondRun = await service.runCycle();
    expect(secondRun.skipped).toBe(true);

    releaseFirst();
    const firstResult = await firstRun;
    expect(firstResult.skipped).toBe(false);
    expect(redisClient.eval).toHaveBeenCalledWith(
      expect.any(String),
      1,
      MatchingRedisKeys.sweeperLock(),
      expect.any(String),
    );
  });

  it('rehydrates missing Redis ticket for a valid PG WAITING session', async () => {
    const { service, prisma, queueService } = makeMocks(true);
    const now = new Date('2026-12-31T09:00:00.000Z');
    const createdAt = new Date('2026-12-31T08:59:00.000Z');
    prisma.matchingSession.findMany.mockResolvedValueOnce([
      {
        id: '10000000-0000-4000-8000-000000000001',
        userAId: '00000000-0000-4000-8000-000000000001',
        expiresAt: new Date(now.getTime() + 300_000),
        lastHeartbeatAt: now,
        createdAt,
      },
    ]);

    const summary = await service.runCycle(now);
    expect(summary.rehydratedTickets).toBe(1);
    expect(queueService.upsertWaitingTicket).toHaveBeenCalledWith(
      '00000000-0000-4000-8000-000000000001',
      '10000000-0000-4000-8000-000000000001',
      createdAt.getTime(),
    );
  });
});
