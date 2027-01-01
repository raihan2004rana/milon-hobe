import { ConflictException, ForbiddenException, ServiceUnavailableException } from '@nestjs/common';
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

  it('enqueues an eligible user durably and creates a Redis ticket post-commit', async () => {
    const { service, prisma, redisClient } = makeMocks(true);
    const now = new Date('2027-01-01T00:00:00.000Z');
    const expiresAt = new Date(now.getTime() + 600_000);
    const tx = {
      $executeRaw: jest.fn().mockResolvedValue(1),
      userActiveMatchingSlot: {
        findUnique: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockResolvedValue({}),
      },
      matchingSession: {
        create: jest.fn().mockResolvedValue({ id: SESS_A, expiresAt, createdAt: now }),
      },
      matchingEvent: {
        create: jest.fn().mockResolvedValue({}),
      },
    };
    prisma.$transaction.mockImplementationOnce(async (cb: (client: typeof tx) => unknown) =>
      cb(tx),
    );

    const result = await service.enqueueUser(USER_A, now);
    expect(result).toEqual({ sessionId: SESS_A, status: 'WAITING', expiresAt, reused: false });
    expect(tx.matchingSession.create).toHaveBeenCalledTimes(1);
    expect(tx.userActiveMatchingSlot.create).toHaveBeenCalledWith({
      data: { userId: USER_A, sessionId: SESS_A },
    });
    expect(tx.matchingEvent.create).toHaveBeenCalledWith({
      data: { sessionId: SESS_A, actorUserId: USER_A, eventType: 'ENQUEUED' },
    });
    expect(redisClient.hset).toHaveBeenCalledTimes(1);
  });

  it('reuses an active non-expired WAITING session idempotently on duplicate enqueue', async () => {
    const { service, prisma } = makeMocks(true);
    const now = new Date('2027-01-01T00:00:00.000Z');
    const future = new Date(now.getTime() + 300_000);
    const tx = {
      $executeRaw: jest.fn().mockResolvedValue(1),
      userActiveMatchingSlot: {
        findUnique: jest.fn().mockResolvedValue({
          sessionId: SESS_A,
          session: { id: SESS_A, status: 'WAITING', expiresAt: future, createdAt: now },
        }),
      },
      matchingSession: {
        update: jest.fn().mockResolvedValue({}),
        create: jest.fn(),
      },
    };
    prisma.$transaction.mockImplementationOnce(async (cb: (client: typeof tx) => unknown) =>
      cb(tx),
    );

    const result = await service.enqueueUser(USER_A, now);
    expect(result).toEqual({
      sessionId: SESS_A,
      status: 'WAITING',
      expiresAt: future,
      reused: true,
    });
    expect(tx.matchingSession.create).not.toHaveBeenCalled();
  });

  it('replaces an expired WAITING session cleanly during enqueue', async () => {
    const { service, prisma } = makeMocks(true);
    const now = new Date('2027-01-01T00:00:00.000Z');
    const past = new Date(now.getTime() - 10_000);
    const nextExpires = new Date(now.getTime() + 600_000);
    const tx = {
      $executeRaw: jest.fn().mockResolvedValue(1),
      userActiveMatchingSlot: {
        findUnique: jest.fn().mockResolvedValue({
          sessionId: SESS_A,
          session: { id: SESS_A, status: 'WAITING', expiresAt: past, createdAt: past },
        }),
        delete: jest.fn().mockResolvedValue({}),
        create: jest.fn().mockResolvedValue({}),
      },
      matchingSession: {
        update: jest.fn().mockResolvedValue({}),
        create: jest.fn().mockResolvedValue({ id: SESS_B, expiresAt: nextExpires, createdAt: now }),
      },
      matchingEvent: {
        create: jest.fn().mockResolvedValue({}),
      },
    };
    prisma.$transaction.mockImplementationOnce(async (cb: (client: typeof tx) => unknown) =>
      cb(tx),
    );

    const result = await service.enqueueUser(USER_A, now);
    expect(result.sessionId).toBe(SESS_B);
    expect(result.reused).toBe(false);
    expect(tx.userActiveMatchingSlot.delete).toHaveBeenCalledWith({ where: { userId: USER_A } });
    expect(tx.matchingEvent.create).toHaveBeenNthCalledWith(1, {
      data: { sessionId: SESS_A, actorUserId: USER_A, eventType: 'EXPIRED' },
    });
  });

  it('rejects enqueue with ForbiddenException when eligibility or consent fails', async () => {
    const { service, prisma, eligibility } = makeMocks(true);
    eligibility.evaluateUserEligibility.mockResolvedValueOnce({
      eligible: false,
      reason: 'REQUIRED_CONSENT_MISSING',
    });
    const tx = {
      $executeRaw: jest.fn().mockResolvedValue(1),
      userActiveMatchingSlot: { findUnique: jest.fn().mockResolvedValue(null) },
    };
    prisma.$transaction.mockImplementationOnce(async (cb: (client: typeof tx) => unknown) =>
      cb(tx),
    );

    await expect(service.enqueueUser(USER_A)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('rejects enqueue with ConflictException when user already has an active match', async () => {
    const { service, prisma } = makeMocks(true);
    const tx = {
      $executeRaw: jest.fn().mockResolvedValue(1),
      userActiveMatchingSlot: {
        findUnique: jest.fn().mockResolvedValue({
          sessionId: SESS_A,
          session: {
            id: SESS_A,
            status: 'MATCH_FOUND',
            expiresAt: new Date(Date.now() + 30_000),
            createdAt: new Date(),
          },
        }),
      },
    };
    prisma.$transaction.mockImplementationOnce(async (cb: (client: typeof tx) => unknown) =>
      cb(tx),
    );

    await expect(service.enqueueUser(USER_A)).rejects.toBeInstanceOf(ConflictException);
  });

  it('returns 503 while preserving PG WAITING row if Redis ticket write fails post-commit', async () => {
    const { service, prisma, redisClient } = makeMocks(true);
    const now = new Date('2027-01-01T00:00:00.000Z');
    const expiresAt = new Date(now.getTime() + 600_000);
    const tx = {
      $executeRaw: jest.fn().mockResolvedValue(1),
      userActiveMatchingSlot: {
        findUnique: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockResolvedValue({}),
      },
      matchingSession: {
        create: jest.fn().mockResolvedValue({ id: SESS_A, expiresAt, createdAt: now }),
      },
      matchingEvent: {
        create: jest.fn().mockResolvedValue({}),
      },
    };
    prisma.$transaction.mockImplementationOnce(async (cb: (client: typeof tx) => unknown) =>
      cb(tx),
    );
    (redisClient.hset as jest.Mock).mockRejectedValueOnce(new Error('Redis write timeout'));

    await expect(service.enqueueUser(USER_A, now)).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
    expect(tx.matchingSession.create).toHaveBeenCalledTimes(1);
  });

  it('propagates database failure during enqueue without creating a Redis ticket', async () => {
    const { service, prisma, redisClient } = makeMocks(true);
    prisma.$transaction.mockRejectedValueOnce(new Error('DB connection lost'));

    await expect(service.enqueueUser(USER_A)).rejects.toThrow('DB connection lost');
    expect(redisClient.hset).not.toHaveBeenCalled();
  });

  it('dequeues an active WAITING session and tolerates Redis unavailability', async () => {
    const { service, prisma } = makeMocks(false);
    const tx = {
      $executeRaw: jest.fn().mockResolvedValue(1),
      userActiveMatchingSlot: {
        findUnique: jest.fn().mockResolvedValue({
          sessionId: SESS_A,
          session: { id: SESS_A, status: 'WAITING' },
        }),
        deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      matchingSession: {
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      matchingEvent: {
        create: jest.fn().mockResolvedValue({}),
      },
    };
    prisma.$transaction.mockImplementationOnce(async (cb: (client: typeof tx) => unknown) =>
      cb(tx),
    );

    const result = await service.dequeueUser(USER_A);
    expect(result).toEqual({ cancelled: true, sessionId: SESS_A });
    expect(tx.userActiveMatchingSlot.deleteMany).toHaveBeenCalledWith({
      where: { userId: USER_A },
    });
  });

  it('does not cancel MATCH_FOUND, ACCEPTED, ACTIVE, or missing sessions on dequeue', async () => {
    for (const state of [null, 'MATCH_FOUND', 'ACCEPTED', 'ACTIVE'] as const) {
      const { service, prisma } = makeMocks(true);
      const tx = {
        $executeRaw: jest.fn().mockResolvedValue(1),
        userActiveMatchingSlot: {
          findUnique: jest
            .fn()
            .mockResolvedValue(
              state ? { sessionId: SESS_A, session: { id: SESS_A, status: state } } : null,
            ),
          deleteMany: jest.fn(),
        },
        matchingSession: { updateMany: jest.fn() },
        matchingEvent: { create: jest.fn() },
      };
      prisma.$transaction.mockImplementationOnce(async (cb: (client: typeof tx) => unknown) =>
        cb(tx),
      );

      expect(await service.dequeueUser(USER_A)).toEqual({ cancelled: false });
      expect(tx.matchingSession.updateMany).not.toHaveBeenCalled();
      expect(tx.userActiveMatchingSlot.deleteMany).not.toHaveBeenCalled();
    }
  });
});
