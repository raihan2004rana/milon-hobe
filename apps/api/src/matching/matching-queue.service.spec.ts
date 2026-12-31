import { ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { BlocksService } from '../blocks/blocks.service';
import type { PrismaService } from '../database/prisma.service';
import type { RedisClientLike, RedisService } from '../redis/redis.service';
import type { MatchingEligibilityService } from './matching-eligibility.service';
import { MatchingRedisKeys } from './matching-queue.constants';
import { MatchingQueueService } from './matching-queue.service';

const USER_A = '00000000-0000-4000-8000-000000000001';
const USER_B = '00000000-0000-4000-8000-000000000002';
const SESS_A = '10000000-0000-4000-8000-000000000001';
const SESS_B = '10000000-0000-4000-8000-000000000002';

function makeMocks(redisReady = true) {
  const redisClient: Partial<RedisClientLike> = {
    hset: jest.fn().mockResolvedValue(1),
    expire: jest.fn().mockResolvedValue(1),
    zadd: jest.fn().mockResolvedValue(1),
    hgetall: jest.fn().mockResolvedValue({}),
    eval: jest.fn().mockResolvedValue(['OK', SESS_A, SESS_B, '1000', '2000']),
    get: jest.fn().mockResolvedValue(null),
    set: jest.fn().mockResolvedValue('OK'),
    zrange: jest.fn().mockResolvedValue([]),
  };

  const redis = {
    getClient: jest.fn().mockReturnValue(redisReady ? redisClient : null),
    getStatus: jest.fn().mockReturnValue(redisReady ? 'ready' : 'error'),
  };

  const prisma = {
    $transaction: jest.fn(),
    matchingSession: {
      findUnique: jest.fn(),
      updateMany: jest.fn(),
    },
    matchingHistory: {
      findFirst: jest.fn().mockResolvedValue(null),
    },
  };

  const eligibility = {
    evaluateUserEligibility: jest.fn().mockResolvedValue({ eligible: true }),
    evaluatePairEligibility: jest.fn().mockResolvedValue({ eligible: true }),
  };

  const blocks = {
    isBlockedBetween: jest.fn().mockResolvedValue(false),
  };

  const config = {
    get: jest.fn((key: string) => (key === 'MATCH_COOLDOWN_SECONDS' ? 3600 : undefined)),
  };

  const service = new MatchingQueueService(
    prisma as unknown as PrismaService,
    redis as unknown as RedisService,
    eligibility as unknown as MatchingEligibilityService,
    blocks as unknown as BlocksService,
    config as unknown as ConfigService,
  );

  return { redisClient, redis, prisma, eligibility, blocks, service };
}

describe('MatchingQueueService (unit)', () => {
  it('validates UUIDs strictly before constructing versioned Redis keys', () => {
    expect(MatchingRedisKeys.ticket(USER_A)).toBe(`mh:v1:match:ticket:${USER_A}`);
    expect(MatchingRedisKeys.cooldown(USER_B, USER_A)).toBe(
      `mh:v1:match:cooldown:${USER_A}:${USER_B}`,
    );
    expect(() => MatchingRedisKeys.ticket('bad-key:*')).toThrow(/Invalid userId identifier/);
  });

  it('fails closed with 503 when Redis is unavailable on enqueue', async () => {
    const { service, prisma } = makeMocks(false);
    await expect(service.enqueueUser(USER_A)).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('writes only minimal non-PII operational fields with 120s TTL to Redis ticket', async () => {
    const { service, redisClient } = makeMocks(true);
    await service.upsertWaitingTicket(USER_A, SESS_A, 1700000000000);

    expect(redisClient.hset).toHaveBeenCalledWith(
      MatchingRedisKeys.ticket(USER_A),
      'sessionId',
      SESS_A,
      'userId',
      USER_A,
      'enqueuedAt',
      '1700000000000',
      'ticketVersion',
      '1',
      'status',
      'WAITING',
      'claimId',
      '',
      'claimExpiresAt',
      '',
    );
    expect(redisClient.expire).toHaveBeenCalledWith(MatchingRedisKeys.ticket(USER_A), 120);
    expect(redisClient.zadd).toHaveBeenCalledWith(MatchingRedisKeys.queue(), 1700000000000, USER_A);
  });

  it('rejects self-reservation without touching Redis', async () => {
    const { service, redisClient } = makeMocks(true);
    const result = await service.reservePair(USER_A, USER_A);
    expect(result).toEqual({ reserved: false, reason: 'SAME_USER' });
    expect(redisClient.eval).not.toHaveBeenCalled();
  });

  it('refuses heartbeat refresh for non-WAITING or expired PG sessions', async () => {
    const { service, prisma, redisClient } = makeMocks(true);
    prisma.matchingSession.findUnique.mockResolvedValueOnce({
      id: SESS_A,
      userAId: USER_A,
      status: 'CANCELLED',
      expiresAt: new Date(Date.now() + 60_000),
      lastHeartbeatAt: new Date(),
      createdAt: new Date(),
    });

    const refreshed = await service.refreshTicketHeartbeat(USER_A, SESS_A);
    expect(refreshed).toBe(false);
    expect(redisClient.hset).not.toHaveBeenCalled();
  });

  it('does not delete tickets during rollback recovery when PG is unavailable', async () => {
    const { service, prisma, redisClient } = makeMocks(true);
    prisma.matchingSession.findUnique.mockRejectedValue(new Error('DB temporarily down'));

    const res = await service.recoverFailedReservation({
      claimId: '20000000-0000-4000-8000-000000000001',
      userAId: USER_A,
      userBId: USER_B,
      sessionAId: SESS_A,
      sessionBId: SESS_B,
      enqueuedA: 1000,
      enqueuedB: 2000,
      leaseExpiresAt: Date.now() + 10_000,
    });

    expect(res).toBe('PG_UNAVAILABLE');
    expect(redisClient.eval).not.toHaveBeenCalled();
  });

  it('returns REDIS_UNAVAILABLE cleanly on finalize when Redis drops', async () => {
    const { service } = makeMocks(false);
    const res = await service.finalizeReservation({
      claimId: '20000000-0000-4000-8000-000000000001',
      userAId: USER_A,
      userBId: USER_B,
      sessionAId: SESS_A,
      sessionBId: SESS_B,
      enqueuedA: 1000,
      enqueuedB: 2000,
      leaseExpiresAt: Date.now() + 10_000,
    });
    expect(res).toBe('REDIS_UNAVAILABLE');
  });
});
