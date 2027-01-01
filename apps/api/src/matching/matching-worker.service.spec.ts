import { ConfigService } from '@nestjs/config';
import type { BlocksService } from '../blocks/blocks.service';
import type { RedisClientLike, RedisService } from '../redis/redis.service';
import type { MatchingEligibilityService } from './matching-eligibility.service';
import type { MatchingCandidateProfile } from './matching-preferences.service';
import { MatchingPreferencesService } from './matching-preferences.service';
import { MatchingRedisKeys } from './matching-queue.constants';
import type { MatchingQueueService } from './matching-queue.service';
import { MatchingWorkerService } from './matching-worker.service';

const U1 = '00000000-0000-4000-8000-000000000001';
const U2 = '00000000-0000-4000-8000-000000000002';
const U3 = '00000000-0000-4000-8000-000000000003';
const U4 = '00000000-0000-4000-8000-000000000004';
const S1 = '10000000-0000-4000-8000-000000000001';
const S2 = '10000000-0000-4000-8000-000000000002';
const S3 = '10000000-0000-4000-8000-000000000003';
const S4 = '10000000-0000-4000-8000-000000000004';

function makeProfile(overrides: Partial<MatchingCandidateProfile> = {}): MatchingCandidateProfile {
  return {
    ageYears: 26,
    countryCode: 'BD',
    spokenLanguages: ['en'],
    globalDiscovery: true,
    preferredCountryCodes: [],
    preferredLanguageCodes: [],
    preferredMinAge: 18,
    preferredMaxAge: null,
    preferredConnectionCategories: [],
    preferredGenderIdentities: [],
    genderIdentity: null,
    useGenderForMatching: false,
    hasMatchingDataConsent: false,
    ...overrides,
  };
}

function makeHarness(
  opts: {
    redisReady?: boolean;
    nodeEnv?: string;
    enabled?: boolean;
    maxPairsPerCycle?: number;
  } = {},
) {
  const redisReady = opts.redisReady ?? true;
  const redisClient: Partial<RedisClientLike> = {
    set: jest.fn().mockResolvedValue('OK'),
    eval: jest.fn().mockResolvedValue(1),
  };

  const redis = {
    getClient: jest.fn().mockReturnValue(redisReady ? redisClient : null),
    getStatus: jest.fn().mockReturnValue(redisReady ? 'ready' : 'error'),
  };

  const ticketMap = new Map<string, { sessionId: string; status: 'WAITING' | 'CLAIMING' }>([
    [U1, { sessionId: S1, status: 'WAITING' }],
    [U2, { sessionId: S2, status: 'WAITING' }],
    [U3, { sessionId: S3, status: 'WAITING' }],
    [U4, { sessionId: S4, status: 'WAITING' }],
  ]);

  const queueService = {
    getWaitingCandidateWindow: jest.fn().mockResolvedValue({ candidates: [], reachedEnd: true }),
    commitWorkerCursor: jest.fn().mockResolvedValue(true),
    getTicket: jest.fn(async (id: string) => ticketMap.get(id) ?? null),
    isPairInCooldown: jest.fn().mockResolvedValue(false),
    attemptReserveAndMatch: jest.fn().mockResolvedValue({
      committed: true,
      survivorSessionId: S1,
      consumedSessionId: S2,
    }),
  };

  const eligibilityService = {
    evaluateUserEligibility: jest
      .fn()
      .mockResolvedValue({ eligible: true, candidate: makeProfile() }),
  };

  const preferencesService = new MatchingPreferencesService();

  const blocksService = {
    isBlockedBetween: jest.fn().mockResolvedValue(false),
  };

  const configMap: Record<string, unknown> = {
    NODE_ENV: opts.nodeEnv ?? 'test',
    MATCH_WORKER_ENABLED: opts.enabled ?? true,
    MATCH_WORKER_INTERVAL_MS: 2_500,
    MATCH_WORKER_MAX_PAIRS_PER_CYCLE: opts.maxPairsPerCycle ?? 20,
  };
  const config = {
    get: jest.fn((key: string) => configMap[key]),
  };

  const service = new MatchingWorkerService(
    redis as unknown as RedisService,
    queueService as unknown as MatchingQueueService,
    eligibilityService as unknown as MatchingEligibilityService,
    preferencesService,
    blocksService as unknown as BlocksService,
    config as unknown as ConfigService,
  );

  return {
    service,
    redisClient,
    redis,
    queueService,
    eligibilityService,
    blocksService,
    ticketMap,
  };
}

describe('MatchingWorkerService (unit)', () => {
  afterEach(() => {
    jest.useRealTimers();
  });

  it('disables automatic scheduling when MATCH_WORKER_ENABLED is false or NODE_ENV is test', async () => {
    jest.useFakeTimers();
    const disabled = makeHarness({ nodeEnv: 'production', enabled: false });
    disabled.service.onModuleInit();
    expect(disabled.service.getHealthSnapshot().enabled).toBe(false);
    jest.advanceTimersByTime(10_000);
    expect(disabled.queueService.getWaitingCandidateWindow).not.toHaveBeenCalled();
    await disabled.service.onModuleDestroy();

    const testEnv = makeHarness({ nodeEnv: 'test', enabled: true });
    testEnv.service.onModuleInit();
    jest.advanceTimersByTime(10_000);
    expect(testEnv.queueService.getWaitingCandidateWindow).not.toHaveBeenCalled();
    await testEnv.service.onModuleDestroy();
  });

  it('starts and stops scheduling cleanly when enabled outside test environment', async () => {
    jest.useFakeTimers();
    const h = makeHarness({ nodeEnv: 'development', enabled: true });
    h.service.onModuleInit();
    jest.advanceTimersByTime(2_600);
    await Promise.resolve();
    await h.service.onModuleDestroy();
    expect(h.queueService.getWaitingCandidateWindow).toHaveBeenCalled();
  });

  it('skips cleanly and records health failure when Redis is unavailable', async () => {
    const h = makeHarness({ redisReady: false });
    const summary = await h.service.runCycle();
    expect(summary.skipped).toBe(true);
    expect(summary.reason).toBe('REDIS_UNAVAILABLE');
    const health = h.service.getHealthSnapshot();
    expect(health.consecutiveFailures).toBe(1);
    expect(health.lastErrorSummary).toBe('Redis unavailable');
  });

  it('skips cleanly when another worker holds the dedicated worker lock', async () => {
    const h = makeHarness();
    (h.redisClient.set as jest.Mock).mockResolvedValueOnce(null);

    const summary = await h.service.runCycle();
    expect(summary.skipped).toBe(true);
    expect(summary.reason).toBe('LOCK_NOT_ACQUIRED');
    expect(h.redisClient.set).toHaveBeenCalledWith(
      MatchingRedisKeys.workerLock(),
      expect.any(String),
      'PX',
      15_000,
      'NX',
    );
    expect(h.redisClient.eval).not.toHaveBeenCalled();
  });

  it('prevents overlapping in-process executions and releases lock by owner token', async () => {
    const h = makeHarness();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    h.queueService.getWaitingCandidateWindow.mockImplementationOnce(async () => {
      await gate;
      return { candidates: [], reachedEnd: true };
    });

    const first = h.service.runCycle();
    await Promise.resolve();
    const second = await h.service.runCycle();
    expect(second.skipped).toBe(true);
    expect(second.reason).toBe('SINGLE_FLIGHT');

    release();
    const firstResult = await first;
    expect(firstResult.skipped).toBe(false);
    // Final call is owner-only lock release on mh:v1:match:lock:worker
    expect(h.redisClient.eval).toHaveBeenCalledWith(
      expect.any(String),
      1,
      MatchingRedisKeys.workerLock(),
      expect.any(String),
    );
  });

  it('aborts cycle immediately if atomic lock lease renewal fails', async () => {
    const h = makeHarness();
    h.queueService.getWaitingCandidateWindow.mockResolvedValueOnce({
      candidates: [U1, U2].map((userId, i) => ({ userId, score: String(1000 + i) })),
      reachedEnd: true,
    });
    // renewLock returns 0 (lease lost)
    (h.redisClient.eval as jest.Mock).mockResolvedValueOnce(0);

    const summary = await h.service.runCycle();
    expect(summary.reason).toBe('LEASE_LOST');
    expect(summary.matchesCommitted).toBe(0);
    expect(h.queueService.attemptReserveAndMatch).not.toHaveBeenCalled();
  });

  it('enforces maxPairsPerCycle and never reserves the same user twice in one cycle', async () => {
    const h = makeHarness({ maxPairsPerCycle: 1 });
    h.queueService.getWaitingCandidateWindow.mockResolvedValueOnce({
      candidates: [U1, U2, U3, U4].map((userId, i) => ({ userId, score: String(1000 + i) })),
      reachedEnd: false,
    });

    const summary = await h.service.runCycle();
    expect(summary.candidatesScanned).toBe(4);
    expect(summary.eligibleCandidates).toBe(4);
    expect(summary.matchesCommitted).toBe(1);
    expect(h.queueService.attemptReserveAndMatch).toHaveBeenCalledTimes(1);
    expect(h.queueService.attemptReserveAndMatch).toHaveBeenCalledWith(U1, U2, expect.any(Date));
    expect(h.queueService.commitWorkerCursor).toHaveBeenCalledWith(
      MatchingRedisKeys.workerLock(),
      expect.any(String),
      { userId: U4, score: '1003', anchorMid: U2, anchorStart: U1 },
    );
  });

  it('matches disjoint compatible pairs across a cycle and tracks reservation conflicts', async () => {
    const h = makeHarness({ maxPairsPerCycle: 2 });
    h.queueService.getWaitingCandidateWindow.mockResolvedValueOnce({
      candidates: [U1, U2, U3, U4].map((userId, i) => ({ userId, score: String(1000 + i) })),
      reachedEnd: true,
    });
    h.queueService.attemptReserveAndMatch
      .mockResolvedValueOnce({ committed: false, reason: 'ALREADY_CLAIMED_B' })
      .mockResolvedValueOnce({ committed: true, survivorSessionId: S1, consumedSessionId: S3 });

    const summary = await h.service.runCycle();
    expect(summary.pairsAttempted).toBe(3);
    expect(summary.reservationConflicts).toBe(1);
    expect(summary.matchesCommitted).toBe(2);
    expect(h.queueService.attemptReserveAndMatch).toHaveBeenNthCalledWith(
      1,
      U1,
      U2,
      expect.any(Date),
    );
    expect(h.queueService.attemptReserveAndMatch).toHaveBeenNthCalledWith(
      2,
      U1,
      U3,
      expect.any(Date),
    );
    expect(h.queueService.attemptReserveAndMatch).toHaveBeenNthCalledWith(
      3,
      U2,
      U4,
      expect.any(Date),
    );
  });

  it('skips incompatible, blocked, and cooldown pairs in memory before reserving', async () => {
    const h = makeHarness();
    h.queueService.getWaitingCandidateWindow.mockResolvedValueOnce({
      candidates: [U1, U2, U3].map((userId, i) => ({ userId, score: String(1000 + i) })),
      reachedEnd: true,
    });
    h.eligibilityService.evaluateUserEligibility
      .mockResolvedValueOnce({
        eligible: true,
        candidate: makeProfile({ globalDiscovery: false, preferredCountryCodes: ['JP'] }),
      })
      .mockResolvedValueOnce({
        eligible: true,
        candidate: makeProfile({ countryCode: 'BD' }),
      })
      .mockResolvedValueOnce({
        eligible: true,
        candidate: makeProfile({ countryCode: 'JP' }),
      });

    const summary = await h.service.runCycle();
    expect(summary.matchesCommitted).toBe(1);
    expect(h.queueService.attemptReserveAndMatch).toHaveBeenCalledWith(U1, U3, expect.any(Date));
  });

  it('sanitizes credentials/URLs in health snapshot error summaries on PG/cycle errors', async () => {
    const h = makeHarness();
    h.queueService.getWaitingCandidateWindow.mockRejectedValueOnce(
      new Error('Connection failed to postgresql://user:secret@127.0.0.1:5433/db'),
    );

    const summary = await h.service.runCycle();
    expect(summary.reason).toBe('ERROR');
    const health = h.service.getHealthSnapshot();
    expect(health.consecutiveFailures).toBe(1);
    expect(health.lastErrorSummary).toContain('[db-url]');
    expect(health.lastErrorSummary).not.toContain('secret');
  });

  it('awaits in-flight cycle during graceful shutdown and refuses new cycles', async () => {
    const h = makeHarness();
    let resolveWork!: () => void;
    const gate = new Promise<void>((resolve) => {
      resolveWork = resolve;
    });
    let workCompleted = false;
    h.queueService.getWaitingCandidateWindow.mockImplementationOnce(async () => {
      await gate;
      workCompleted = true;
      return { candidates: [], reachedEnd: true };
    });

    const cycle = h.service.runCycle();
    await Promise.resolve();
    const shutdownPromise = h.service.onModuleDestroy();

    // New cycle refused while stopping
    const blocked = await h.service.runCycle();
    expect(blocked.reason).toBe('STOPPING');

    resolveWork();
    await Promise.all([cycle, shutdownPromise]);
    expect(workCompleted).toBe(true);
  });
});
