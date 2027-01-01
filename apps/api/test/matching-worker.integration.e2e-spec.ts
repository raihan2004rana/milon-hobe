import { ConfigService } from '@nestjs/config';
import { Test, TestingModule } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { AppModule } from '../src/app.module';
import { PasswordService } from '../src/auth/password.service';
import { BlocksService } from '../src/blocks/blocks.service';
import { PrismaService } from '../src/database/prisma.service';
import { MAIL_SENDER, type MailMessage, type MailSender } from '../src/mail/mail-sender.interface';
import { MatchingEligibilityService } from '../src/matching/matching-eligibility.service';
import { MatchingPreferencesService } from '../src/matching/matching-preferences.service';
import { MatchingRedisKeys } from '../src/matching/matching-queue.constants';
import { MatchingQueueService } from '../src/matching/matching-queue.service';
import { MatchingReconciliationService } from '../src/matching/matching-reconciliation.service';
import { MatchingSessionService } from '../src/matching/matching-session.service';
import { MatchingWorkerService } from '../src/matching/matching-worker.service';
import { RedisService } from '../src/redis/redis.service';

const testDatabaseUrl = process.env['DATABASE_TEST_URL'];
const testRedisUrl = process.env['REDIS_URL'];
const describeWithInfra = testDatabaseUrl && testRedisUrl ? describe : describe.skip;

class CaptureMailSender implements MailSender {
  messages: MailMessage[] = [];
  async send(message: MailMessage): Promise<void> {
    this.messages.push(message);
  }
}

interface SeedOptions {
  countryCode?: string;
  preferredLanguage?: string;
  globalDiscovery?: boolean;
  preferredCountryCodes?: string[];
  preferredLanguageCodes?: string[];
  preferredMinAge?: number;
  preferredMaxAge?: number | null;
  dateOfBirth?: Date;
}

describeWithInfra(
  'Phase 04 Step 10 Task 3 — Live Matching Worker Integration & Concurrency (PG17 + Redis7)',
  () => {
    let app: INestApplication;
    let prisma: PrismaService;
    let redis: RedisService;
    let queue: MatchingQueueService;
    let worker: MatchingWorkerService;
    let reconciler: MatchingReconciliationService;
    let sessions: MatchingSessionService;
    let blocks: BlocksService;
    let eligibility: MatchingEligibilityService;
    let preferences: MatchingPreferencesService;
    let sharedPasswordHash: string;
    const mailCapture = new CaptureMailSender();
    const createdUserIds: string[] = [];

    async function cleanupCreatedUsers() {
      const client = redis.getClient();
      if (client && createdUserIds.length > 0) {
        const cooldownKeys: string[] = [];
        for (let i = 0; i < createdUserIds.length && i < 12; i += 1) {
          for (let j = i + 1; j < createdUserIds.length && j < 12; j += 1) {
            cooldownKeys.push(MatchingRedisKeys.cooldown(createdUserIds[i]!, createdUserIds[j]!));
          }
        }
        await client.zrem(MatchingRedisKeys.queue(), ...createdUserIds);
        await client.zrem(MatchingRedisKeys.claiming(), ...createdUserIds);
        await client.del(
          MatchingRedisKeys.workerLock(),
          MatchingRedisKeys.workerCursor(),
          MatchingRedisKeys.sweeperLock(),
          ...createdUserIds.map((id) => MatchingRedisKeys.ticket(id)),
          ...cooldownKeys,
        );
      }
      if (createdUserIds.length > 0) {
        await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
        createdUserIds.length = 0;
      }
    }

    async function seedUser(tag: string, opts: SeedOptions = {}): Promise<string> {
      const userId = randomUUID();
      const suffix = userId.slice(0, 8);
      const now = new Date();
      createdUserIds.push(userId);

      await prisma.user.create({
        data: {
          id: userId,
          email: `s10_${tag}_${suffix}@example.com`,
          passwordHash: sharedPasswordHash,
          emailVerifiedAt: now,
          accountStatus: 'ACTIVE',
          profile: {
            create: {
              handle: `s10_${tag}_${suffix}`.slice(0, 30),
              displayName: `Worker ${tag}`,
              countryCode: opts.countryCode ?? 'BD',
              preferredLanguage: opts.preferredLanguage ?? 'en',
              profileVisibility: 'HIDDEN',
              isDiscoverable: false,
              onboardingStep: 4,
              onboardingCompletedAt: now,
            },
          },
          privateAttributes: {
            create: {
              dateOfBirth: opts.dateOfBirth ?? new Date('1996-06-15T00:00:00.000Z'),
              isAdultVerified: true,
              genderIdentity: 'MAN',
              sexualOrientation: 'BISEXUAL',
            },
          },
          connectionPreferences: {
            create: {
              allowRandomMatching: true,
              globalDiscovery: opts.globalDiscovery ?? true,
              preferredCountryCodes: opts.preferredCountryCodes ?? [],
              preferredLanguageCodes: opts.preferredLanguageCodes ?? [],
              preferredMinAge: opts.preferredMinAge ?? 18,
              preferredMaxAge: opts.preferredMaxAge ?? null,
            },
          },
          languages: {
            create: {
              languageCode: opts.preferredLanguage ?? 'en',
              proficiency: 'NATIVE',
              isPrimary: true,
            },
          },
          roleAssignments: { create: { role: 'USER' } },
          consents: {
            createMany: {
              data: [
                { consentType: 'TERMS', policyVersion: '2026-12-v1', granted: true },
                { consentType: 'PRIVACY_POLICY', policyVersion: '2026-12-v1', granted: true },
                { consentType: 'AGE_18_ATTESTATION', policyVersion: '2026-12-v1', granted: true },
              ],
            },
          },
        },
      });

      return userId;
    }

    function createIndependentWorker(): MatchingWorkerService {
      const config = {
        get: (key: string) => {
          if (key === 'NODE_ENV') return 'test';
          if (key === 'MATCH_WORKER_ENABLED') return true;
          if (key === 'MATCH_WORKER_INTERVAL_MS') return 2_500;
          if (key === 'MATCH_WORKER_MAX_PAIRS_PER_CYCLE') return 20;
          return undefined;
        },
      } as unknown as ConfigService;

      return new MatchingWorkerService(redis, queue, eligibility, preferences, blocks, config);
    }

    beforeAll(async () => {
      process.env['DATABASE_URL'] = testDatabaseUrl;
      process.env['REDIS_URL'] = testRedisUrl;
      process.env['WEB_ORIGIN'] = 'http://localhost:3000';
      process.env['COOKIE_SECURE'] = 'false';

      const moduleFixture: TestingModule = await Test.createTestingModule({
        imports: [AppModule],
      })
        .overrideProvider(MAIL_SENDER)
        .useValue(mailCapture)
        .compile();

      app = moduleFixture.createNestApplication();
      await app.init();

      prisma = app.get(PrismaService);
      redis = app.get(RedisService);
      queue = app.get(MatchingQueueService);
      worker = app.get(MatchingWorkerService);
      reconciler = app.get(MatchingReconciliationService);
      sessions = app.get(MatchingSessionService);
      blocks = app.get(BlocksService);
      eligibility = app.get(MatchingEligibilityService);
      preferences = app.get(MatchingPreferencesService);
      sharedPasswordHash = await app.get(PasswordService).hashPassword('worker test pass 2027');

      await cleanupCreatedUsers();
    });

    afterEach(async () => {
      await cleanupCreatedUsers();
    });

    afterAll(async () => {
      await cleanupCreatedUsers();
      await app.close();
    });

    it('automatically pairs two compatible WAITING users and updates status, slots, events, and Redis', async () => {
      const u1 = await seedUser('ap1');
      const u2 = await seedUser('ap2');

      await queue.enqueueUser(u1);
      await queue.enqueueUser(u2);

      const summary = await worker.runCycle();
      expect(summary.skipped).toBe(false);
      expect(summary.matchesCommitted).toBe(1);

      const [minId, maxId] = u1 < u2 ? [u1, u2] : [u2, u1];
      const matched = await prisma.matchingSession.findMany({
        where: { userAId: minId, userBId: maxId, status: 'MATCH_FOUND' },
      });
      expect(matched).toHaveLength(1);

      const sessionId = matched[0]!.id;
      expect(await prisma.userActiveMatchingSlot.count({ where: { sessionId } })).toBe(2);
      expect(
        await prisma.matchingEvent.count({ where: { sessionId, eventType: 'MATCH_CREATED' } }),
      ).toBe(1);
      expect(await queue.getTicket(u1)).toBeNull();
      expect(await queue.getTicket(u2)).toBeNull();

      const s1 = await sessions.getStatus(u1);
      const s2 = await sessions.getStatus(u2);
      expect(s1.state).toBe('MATCH_FOUND');
      expect(s2.state).toBe('MATCH_FOUND');

      const health = worker.getHealthSnapshot();
      expect(health.running).toBe(false);
      expect(health.lastCycleAt).toBeTruthy();
      expect(health.lastSuccessAt).toBeTruthy();
      expect(health.consecutiveFailures).toBe(0);
      expect(health.lastErrorSummary).toBeNull();
    });

    it('refuses to match incompatible age, country, language, blocked, and cooldown pairs', async () => {
      // A. Age mismatch
      const ageA = await seedUser('ag1', {
        dateOfBirth: new Date('2004-01-01T00:00:00.000Z'),
        preferredMinAge: 18,
        preferredMaxAge: 25,
      });
      const ageB = await seedUser('ag2', {
        dateOfBirth: new Date('1985-01-01T00:00:00.000Z'),
        preferredMinAge: 30,
      });

      // B. Country mismatch
      const cA = await seedUser('co1', {
        countryCode: 'BD',
        globalDiscovery: false,
        preferredCountryCodes: ['JP'],
      });
      const cB = await seedUser('co2', {
        countryCode: 'US',
        globalDiscovery: false,
        preferredCountryCodes: ['CA'],
      });

      // C. Language mismatch
      const lA = await seedUser('la1', {
        countryCode: 'DE',
        preferredLanguage: 'de',
        preferredLanguageCodes: ['de'],
        globalDiscovery: false,
        preferredCountryCodes: ['DE'],
      });
      const lB = await seedUser('la2', {
        countryCode: 'FR',
        preferredLanguage: 'fr',
        preferredLanguageCodes: ['fr'],
        globalDiscovery: false,
        preferredCountryCodes: ['FR'],
      });

      for (const id of [ageA, ageB, cA, cB, lA, lB]) {
        await queue.enqueueUser(id);
      }
      const incompatSummary = await worker.runCycle();
      expect(incompatSummary.matchesCommitted).toBe(0);
      expect(
        await prisma.matchingSession.count({
          where: { userAId: { in: [ageA, ageB, cA, cB, lA, lB] }, status: 'MATCH_FOUND' },
        }),
      ).toBe(0);
      await cleanupCreatedUsers();

      // D. Bidirectional block
      const b1 = await seedUser('bl1');
      const b2 = await seedUser('bl2');
      await prisma.userBlock.create({ data: { blockerUserId: b1, blockedUserId: b2 } });
      await queue.enqueueUser(b1);
      await queue.enqueueUser(b2);
      const blockSummary = await worker.runCycle();
      expect(blockSummary.matchesCommitted).toBe(0);
      expect(await queue.getTicket(b1)).not.toBeNull();
      expect(await queue.getTicket(b2)).not.toBeNull();
      await cleanupCreatedUsers();

      // E. Active pair cooldown
      const cd1 = await seedUser('cd1');
      const cd2 = await seedUser('cd2');
      const [minId, maxId] = cd1 < cd2 ? [cd1, cd2] : [cd2, cd1];
      const priorSession = await prisma.matchingSession.create({
        data: {
          status: 'SKIPPED',
          userAId: minId,
          userBId: maxId,
          matchedAt: new Date(Date.now() - 60_000),
          endedAt: new Date(Date.now() - 30_000),
          expiresAt: new Date(Date.now() - 30_000),
          endReason: 'USER_SKIPPED',
        },
      });
      await prisma.matchingHistory.create({
        data: {
          sessionId: priorSession.id,
          userAId: minId,
          userBId: maxId,
          outcome: 'SKIPPED',
          endedAt: new Date(Date.now() - 30_000),
          cooldownUntil: new Date(Date.now() + 3_600_000),
        },
      });
      await queue.enqueueUser(cd1);
      await queue.enqueueUser(cd2);
      const cdSummary = await worker.runCycle();
      expect(cdSummary.matchesCommitted).toBe(0);
      expect(
        await prisma.matchingEvent.count({
          where: { sessionId: priorSession.id, eventType: 'MATCH_CREATED' },
        }),
      ).toBe(0);
    });

    it('handles deterministic cancellations before/after reservation, stale tickets, and lease loss', async () => {
      // A & C. Cancel before worker runs (with stale ticket left in queue) -> skipped, never resurrected
      const c1 = await seedUser('ca1');
      const c2 = await seedUser('ca2');
      const q1 = await queue.enqueueUser(c1);
      await queue.enqueueUser(c2);
      await queue.dequeueUser(c1);
      await queue.upsertWaitingTicket(c1, q1.sessionId, Date.now());
      const afterCancel = await worker.runCycle();
      expect(afterCancel.matchesCommitted).toBe(0);
      expect(
        (await prisma.matchingSession.findUnique({ where: { id: q1.sessionId } }))?.status,
      ).toBe('CANCELLED');
      await reconciler.runCycle();
      expect(await queue.getTicket(c1)).toBeNull();
      await cleanupCreatedUsers();

      // D. Cancellation AFTER Redis CLAIMING reservation -> PG rejects merge, restores valid peer only
      const r1 = await seedUser('cl1');
      const r2 = await seedUser('cl2');
      await queue.enqueueUser(r1);
      await queue.enqueueUser(r2);
      const reserved = await queue.reservePair(r1, r2);
      expect(reserved.reserved).toBe(true);
      if (reserved.reserved) {
        const dequeued = await queue.dequeueUser(r1);
        expect(dequeued.cancelled).toBe(true);
        const commitAttempt = await queue.commitReservedPair(reserved.reservation);
        expect(commitAttempt.committed).toBe(false);
        expect(await queue.getTicket(r1)).toBeNull();
        expect((await queue.getTicket(r2))?.status).toBe('WAITING');
      }
      await cleanupCreatedUsers();

      // B & E. Worker reservation commits first -> dequeue returns false; foreign lock owner blocks renew
      const w1 = await seedUser('ll1');
      const w2 = await seedUser('ll2');
      await queue.enqueueUser(w1);
      await queue.enqueueUser(w2);
      const lockKey = MatchingRedisKeys.workerLock();
      const token = await worker.acquireLock(lockKey, 5_000);
      expect(token).toBeTruthy();
      const client = redis.getClient()!;
      await client.set(lockKey, 'foreign-owner-token', 'PX', 5_000);
      expect(await worker.renewLock(lockKey, token!, 5_000)).toBe(false);
      expect(await worker.releaseLock(lockKey, token!)).toBe(false);
      await client.del(lockKey);

      const matchRes = await worker.runCycle();
      expect(matchRes.matchesCommitted).toBe(1);
      expect(await queue.dequeueUser(w1)).toEqual({ cancelled: false });
    });

    it('coordinates two independent worker instances on the dedicated worker lock without duplicate matches', async () => {
      const u1 = await seedUser('mw1');
      const u2 = await seedUser('mw2');
      await queue.enqueueUser(u1);
      await queue.enqueueUser(u2);

      const workerA = createIndependentWorker();
      const workerB = createIndependentWorker();

      // Concurrent dual-instance runCycle() against live Redis + PG
      const [resA, resB] = await Promise.all([workerA.runCycle(), workerB.runCycle()]);
      const committedTotal = resA.matchesCommitted + resB.matchesCommitted;
      expect(committedTotal).toBe(1);

      const skippedLock = [resA, resB].filter((r) => r.reason === 'LOCK_NOT_ACQUIRED');
      expect(skippedLock.length).toBeLessThanOrEqual(1);

      // Concurrent worker + sweeper run safely on distinct lock keys
      await Promise.all([workerA.runCycle(), reconciler.runCycle()]);

      const [minId, maxId] = u1 < u2 ? [u1, u2] : [u2, u1];
      const matchSessions = await prisma.matchingSession.findMany({
        where: { userAId: minId, userBId: maxId, status: 'MATCH_FOUND' },
      });
      expect(matchSessions).toHaveLength(1);
      expect(
        await prisma.matchingEvent.count({
          where: { sessionId: matchSessions[0]!.id, eventType: 'MATCH_CREATED' },
        }),
      ).toBe(1);
    });

    it('verifies WAITING heartbeat refresh, 600s deadline invariance, and non-refresh for MATCH_FOUND', async () => {
      const u1 = await seedUser('hb1');
      const u2 = await seedUser('hb2');
      const joined = await queue.enqueueUser(u1);

      // Age DB lastHeartbeatAt beyond the 20s throttle window
      const staleTime = new Date(Date.now() - 60_000);
      await prisma.matchingSession.update({
        where: { id: joined.sessionId },
        data: { lastHeartbeatAt: staleTime },
      });

      const status = await sessions.getStatus(u1);
      expect(status.state).toBe('WAITING');

      const refreshed = await prisma.matchingSession.findUnique({
        where: { id: joined.sessionId },
      });
      expect(refreshed!.lastHeartbeatAt.getTime()).toBeGreaterThan(staleTime.getTime());
      expect(refreshed!.expiresAt.getTime()).toBe(joined.expiresAt.getTime());

      // Match pair and verify MATCH_FOUND status read does NOT recreate WAITING ticket
      await queue.enqueueUser(u2);
      await worker.runCycle();
      const matchedStatus = await sessions.getStatus(u1);
      expect(matchedStatus.state).toBe('MATCH_FOUND');
      expect(await queue.getTicket(u1)).toBeNull();
    });

    it('rotates safely past 50 incompatible users to match a compatible pair without starvation', async () => {
      // Seed 50 incompatible users strictly older than 2 compatible users (positions 51 & 52).
      const batchStart = Date.now() - 100_000;
      for (let i = 0; i < 50; i += 1) {
        const uid = await seedUser(`s${i}`, {
          countryCode: 'BD',
          globalDiscovery: false,
          preferredCountryCodes: ['AQ'],
        });
        await queue.enqueueUser(uid, new Date(batchStart + i * 10));
        await redis.getClient()!.zadd(MatchingRedisKeys.queue(), batchStart + i * 10, uid);
      }

      const compat1 = await seedUser('fc1', { countryCode: 'BD', globalDiscovery: true });
      const compat2 = await seedUser('fc2', { countryCode: 'BD', globalDiscovery: true });
      await queue.enqueueUser(compat1, new Date(Date.now()));
      await queue.enqueueUser(compat2, new Date(Date.now() + 10));

      // Cycle 1 scans oldest 50 -> no compatible pairs, saves cursor at #50
      const cycle1 = await worker.runCycle();
      expect(cycle1.candidatesScanned).toBe(50);
      expect(cycle1.matchesCommitted).toBe(0);
      const cursorRaw = await redis.getClient()!.hgetall(MatchingRedisKeys.workerCursor());
      expect(cursorRaw['member']).toBeTruthy();

      // Cycle 2 resumes strictly AFTER cursor #50 -> discovers & matches compat1 + compat2, wraps/clears cursor!
      const cycle2 = await worker.runCycle();
      expect(cycle2.candidatesScanned).toBe(2);
      expect(cycle2.matchesCommitted).toBe(1);
      expect(await redis.getClient()!.hgetall(MatchingRedisKeys.workerCursor())).toEqual({});

      const [minId, maxId] = compat1 < compat2 ? [compat1, compat2] : [compat2, compat1];
      const matched = await prisma.matchingSession.findMany({
        where: { userAId: minId, userBId: maxId, status: 'MATCH_FOUND' },
      });
      expect(matched).toHaveLength(1);
      expect(
        await prisma.userActiveMatchingSlot.count({ where: { sessionId: matched[0]!.id } }),
      ).toBe(2);
    });

    it('handles equal ZSET scores, removed cursor members, concurrent enqueue/dequeue, empty reset, and owner-only cursor updates', async () => {
      const client = redis.getClient()!;
      const lockKey = MatchingRedisKeys.workerLock();
      const sameScore = 1_700_000_000_000;

      // B. Equal ZSET scores across 5 candidates (sorted lexicographically by UUID)
      const ids: string[] = [];
      for (let i = 0; i < 5; i += 1) {
        const uid = await seedUser(`eq${i}`);
        await queue.enqueueUser(uid, new Date(sameScore));
        await client.zadd(MatchingRedisKeys.queue(), sameScore, uid);
        ids.push(uid);
      }
      ids.sort();

      // First window of size 2 returns ids[0], ids[1] with reachedEnd=false
      const win1 = await queue.getWaitingCandidateWindow(2);
      expect(win1.reachedEnd).toBe(false);
      expect(win1.candidates.map((c) => c.userId)).toEqual([ids[0], ids[1]]);

      // Owner-only cursor update rejects foreign token, accepts real owner
      const owner = await worker.acquireLock(lockKey, 5_000);
      expect(owner).toBeTruthy();
      expect(
        await queue.commitWorkerCursor(lockKey, 'wrong-owner-token', win1.candidates[1]!),
      ).toBe(false);
      expect(await queue.commitWorkerCursor(lockKey, owner!, win1.candidates[1]!)).toBe(true);

      // E. Remove cursor member (ids[1]) + C. concurrently enqueue a new higher-score member
      await queue.dequeueUser(ids[1]!);
      const newcomer = await seedUser('nw1');
      await queue.enqueueUser(newcomer, new Date(sameScore + 5_000));
      await client.zadd(MatchingRedisKeys.queue(), sameScore + 5_000, newcomer);

      // Next window starts strictly after (sameScore, ids[1]) -> returns ids[2], ids[3] cleanly!
      const win2 = await queue.getWaitingCandidateWindow(2);
      expect(win2.reachedEnd).toBe(false);
      expect(win2.candidates.map((c) => c.userId)).toEqual([ids[2], ids[3]]);

      // D. Remove remaining members so queue points past tail -> wraps/returns remaining cleanly
      await queue.commitWorkerCursor(lockKey, owner!, win2.candidates[1]!);
      await queue.dequeueUser(ids[2]!);
      await queue.dequeueUser(ids[3]!);
      const win3 = await queue.getWaitingCandidateWindow(2);
      expect(win3.candidates.map((c) => c.userId)).toEqual([ids[4], newcomer]);

      // F & G. Clear cursor on wrap/empty queue, verify empty queue + new user works
      await queue.commitWorkerCursor(lockKey, owner!, null);
      for (const uid of [ids[0]!, ids[4]!, newcomer]) {
        await queue.dequeueUser(uid);
      }
      const emptyWin = await queue.getWaitingCandidateWindow(2);
      expect(emptyWin).toEqual({ candidates: [], reachedEnd: true });

      const fresh = await seedUser('fr1');
      await queue.enqueueUser(fresh);
      const freshWin = await queue.getWaitingCandidateWindow(2);
      expect(freshWin.candidates.map((c) => c.userId)).toEqual([fresh]);

      await worker.releaseLock(lockKey, owner!);
    });

    it('scans all 600 identical-score users without skipping, even with removed cursor members and concurrent mutations', async () => {
      const client = redis.getClient()!;
      const lockKey = MatchingRedisKeys.workerLock();
      const identicalScore = 1_750_000_000_000;

      // Deterministic lexicographically sortable UUIDs for 600 equal-score entries
      const ids: string[] = [];
      for (let i = 0; i < 600; i += 1) {
        const hex = i.toString(16).padStart(12, '0');
        ids.push(`00000000-0000-4000-8000-${hex}`);
      }
      const newcomerId = '00000000-0000-4000-8000-ffffffffffff';
      const allCleanupIds = [...ids, newcomerId];

      try {
        // Insert all 600 entries with the EXACT same score (bounded chunks)
        for (let i = 0; i < ids.length; i += 1) {
          await client.zadd(MatchingRedisKeys.queue(), identicalScore, ids[i]!);
        }
        await client.del(MatchingRedisKeys.workerCursor());

        const owner = await worker.acquireLock(lockKey, 15_000);
        expect(owner).toBeTruthy();

        const visited = new Set<string>();
        let removedAt549 = false;
        let injectedNewcomer = false;
        let pages = 0;

        while (pages < 20) {
          pages += 1;
          const win = await queue.getWaitingCandidateWindow(50);
          expect(win.candidates.length).toBeGreaterThan(0);
          expect(win.candidates.length).toBeLessThanOrEqual(50);

          for (const entry of win.candidates) {
            expect(visited.has(entry.userId)).toBe(false);
            visited.add(entry.userId);
          }

          const last = win.candidates[win.candidates.length - 1]!;
          const mid = win.candidates[Math.floor((win.candidates.length - 1) / 2)]!;
          const start = win.candidates[0]!;

          if (win.reachedEnd) {
            expect(await queue.commitWorkerCursor(lockKey, owner!, null)).toBe(true);
            break;
          }

          expect(
            await queue.commitWorkerCursor(lockKey, owner!, {
              ...last,
              anchorMid: mid.userId,
              anchorStart: start.userId,
            }),
          ).toBe(true);

          // Simulate real concurrent mutation right at position 549 (past the old 510 cap!):
          // remove the exact cursor member AND enqueue a new member with the same score + dequeue an earlier member.
          if (!removedAt549 && visited.size === 550) {
            removedAt549 = true;
            injectedNewcomer = true;
            await client.zrem(MatchingRedisKeys.queue(), last.userId);
            await client.zrem(MatchingRedisKeys.queue(), ids[10]!);
            await client.zadd(MatchingRedisKeys.queue(), identicalScore, newcomerId);
          }
        }

        expect(removedAt549).toBe(true);
        expect(injectedNewcomer).toBe(true);
        // EVERY remaining equal-score user (all 600 original + newcomer) MUST have been visited!
        expect(visited.size).toBe(601);
        for (const id of ids) {
          expect(visited.has(id)).toBe(true);
        }
        expect(visited.has(newcomerId)).toBe(true);
        expect(pages).toBe(13); // 12 windows of 50 + 1 final window of 1

        // Cursor deletion / expiration recovers cleanly from FIFO start
        const w1 = await queue.getWaitingCandidateWindow(50);
        await client.del(MatchingRedisKeys.workerCursor());
        const afterExpire = await queue.getWaitingCandidateWindow(50);
        expect(afterExpire.candidates[0]?.userId).toBe(ids[0]);
        expect(w1.candidates[0]?.userId).toBe(ids[0]);

        // Foreign worker cannot overwrite cursor during active lock ownership
        expect(
          await queue.commitWorkerCursor(lockKey, 'deposed-worker-token', {
            userId: ids[100]!,
            score: String(identicalScore),
          }),
        ).toBe(false);

        await worker.releaseLock(lockKey, owner!);
      } finally {
        await client.zrem(MatchingRedisKeys.queue(), ...allCleanupIds);
        await client.del(MatchingRedisKeys.workerCursor(), MatchingRedisKeys.workerLock());
      }
    });
  },
);
