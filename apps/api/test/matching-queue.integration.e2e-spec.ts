import { Test, TestingModule } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import cookieParser from 'cookie-parser';
import { randomUUID } from 'crypto';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { PasswordService } from '../src/auth/password.service';
import { PrismaService } from '../src/database/prisma.service';
import { MAIL_SENDER, type MailMessage, type MailSender } from '../src/mail/mail-sender.interface';
import {
  MATCHING_REDIS_NAMESPACE,
  MatchingRedisKeys,
} from '../src/matching/matching-queue.constants';
import {
  FINALIZE_RESERVATION_LUA,
  RESERVE_PAIR_LUA,
  RESTORE_RESERVATION_LUA,
} from '../src/matching/matching-lua.scripts';
import { MatchingQueueService } from '../src/matching/matching-queue.service';
import { MatchingReconciliationService } from '../src/matching/matching-reconciliation.service';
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

function extractCookie(
  headers: Record<string, string | string[] | undefined>,
  name: string,
): string {
  const setCookie = headers['set-cookie'];
  const list = Array.isArray(setCookie) ? setCookie : setCookie ? [setCookie] : [];
  const match = list.find((item) => item.startsWith(`${name}=`));
  return match ? (match.split(';')[0] ?? '') : '';
}

describeWithInfra(
  'Phase 04 Step 6 Queue, Lua Reservation & Reconciliation (real Redis 7 + PostgreSQL 17)',
  () => {
    let app: INestApplication;
    let prisma: PrismaService;
    let redis: RedisService;
    let queue: MatchingQueueService;
    let reconciler: MatchingReconciliationService;
    const mailCapture = new CaptureMailSender();
    const origin = 'http://localhost:3000';

    const emails = [
      's6_u1@example.com',
      's6_u2@example.com',
      's6_u3@example.com',
      's6_u4@example.com',
    ];
    const pass = 'quiet cedar bridge 2026';

    async function clearMatchingRedisKeys() {
      const client = redis.getClient();
      if (!client) {
        return;
      }
      // Safe namespace-only cleanup (never touches unrelated Redis keys).
      const queueMembers = await client.zrange(MatchingRedisKeys.queue(), 0, -1);
      const claimMembers = await client.zrange(MatchingRedisKeys.claiming(), 0, -1);
      const keysToDelete = [
        MatchingRedisKeys.queue(),
        MatchingRedisKeys.claiming(),
        MatchingRedisKeys.sweeperLock(),
        ...queueMembers.map((id) => MatchingRedisKeys.ticket(id)),
        ...claimMembers.map((id) => MatchingRedisKeys.ticket(id)),
      ];
      if (keysToDelete.length > 0) {
        await client.del(...keysToDelete);
      }
    }

    async function resetTestUsers() {
      await clearMatchingRedisKeys();
      await prisma.user.deleteMany({ where: { email: { in: emails } } });
    }

    async function seedEligibleUser(
      email: string,
      handle: string,
      displayName: string,
      optIn = true,
      withLogin = true,
    ) {
      const passwordHash = await app.get(PasswordService).hashPassword(pass);
      const userId = randomUUID();
      const now = new Date();

      await prisma.user.create({
        data: {
          id: userId,
          email,
          passwordHash,
          emailVerifiedAt: now,
          accountStatus: 'ACTIVE',
          profile: {
            create: {
              handle,
              displayName,
              countryCode: 'BD',
              preferredLanguage: 'en',
              profileVisibility: 'HIDDEN',
              isDiscoverable: false,
              onboardingStep: 4,
              onboardingCompletedAt: now,
            },
          },
          privateAttributes: {
            create: {
              dateOfBirth: new Date('1997-04-12T00:00:00.000Z'),
              isAdultVerified: true,
              genderIdentity: 'WOMAN',
              sexualOrientation: 'BISEXUAL',
            },
          },
          connectionPreferences: {
            create: {
              allowRandomMatching: optIn,
              globalDiscovery: true,
              preferredMinAge: 18,
              preferredMaxAge: null,
            },
          },
          languages: {
            create: {
              languageCode: 'en',
              proficiency: 'NATIVE',
              isPrimary: true,
            },
          },
          roleAssignments: {
            create: { role: 'USER' },
          },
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

      if (!withLogin) {
        return { userId, handle, cookie: '', csrf: '' };
      }

      const loginRes = await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .set('Origin', origin)
        .send({ email, password: pass })
        .expect(200);

      const cookie = extractCookie(loginRes.headers, 'mh_session');
      const csrf = loginRes.body.csrfToken as string;

      return { userId, handle, cookie, csrf };
    }

    beforeAll(async () => {
      process.env['DATABASE_URL'] = testDatabaseUrl;
      process.env['REDIS_URL'] = testRedisUrl;
      process.env['WEB_ORIGIN'] = origin;
      process.env['COOKIE_SECURE'] = 'false';

      const moduleFixture: TestingModule = await Test.createTestingModule({
        imports: [AppModule],
      })
        .overrideProvider(MAIL_SENDER)
        .useValue(mailCapture)
        .compile();

      app = moduleFixture.createNestApplication();
      app.use(cookieParser());
      app.enableCors({ origin: [origin], credentials: true });
      app.setGlobalPrefix('api/v1');
      await app.init();

      prisma = app.get(PrismaService);
      redis = app.get(RedisService);
      queue = app.get(MatchingQueueService);
      reconciler = app.get(MatchingReconciliationService);

      await resetTestUsers();
    });

    afterEach(async () => {
      await resetTestUsers();
    });

    afterAll(async () => {
      await resetTestUsers();
      await app.close();
    });

    it('creates durable WAITING session, enforces idempotency/concurrency, writes non-PII 120s ticket, and rejects ineligible users', async () => {
      const u1 = await seedEligibleUser(emails[0]!, 's6_u1_h', 'User 1', true);
      const uIneligible = await seedEligibleUser(emails[1]!, 's6_u2_h', 'User 2', false);

      await expect(queue.enqueueUser(uIneligible.userId)).rejects.toThrow();

      // Concurrent enqueue attempts produce exactly ONE WAITING session & ONE slot.
      const [first, second] = await Promise.all([
        queue.enqueueUser(u1.userId),
        queue.enqueueUser(u1.userId),
      ]);
      expect(first.sessionId).toBe(second.sessionId);

      const slots = await prisma.userActiveMatchingSlot.count({ where: { userId: u1.userId } });
      expect(slots).toBe(1);

      // Verify Redis ticket contains ONLY minimal operational fields (zero PII).
      const client = redis.getClient()!;
      const rawTicket = await client.hgetall(MatchingRedisKeys.ticket(u1.userId));
      expect(Object.keys(rawTicket).sort()).toEqual([
        'claimExpiresAt',
        'claimId',
        'enqueuedAt',
        'sessionId',
        'status',
        'ticketVersion',
        'userId',
      ]);
      expect(rawTicket['email']).toBeUndefined();
      expect(rawTicket['genderIdentity']).toBeUndefined();
      expect(rawTicket['sexualOrientation']).toBeUndefined();

      // Heartbeat refresh succeeds for valid WAITING session.
      expect(await queue.refreshTicketHeartbeat(u1.userId, first.sessionId)).toBe(true);

      // Dequeue cancels durably and removes Redis ticket.
      const dequeued = await queue.dequeueUser(u1.userId);
      expect(dequeued).toEqual({ cancelled: true, sessionId: first.sessionId });
      expect(await queue.getTicket(u1.userId)).toBeNull();
    });

    it('atomically reserves pairs via Lua, runs survivor-merge, prevents overlapping races, and rejects blocked pairs', async () => {
      const u1 = await seedEligibleUser(emails[0]!, 's6_u1_r', 'User 1');
      const u2 = await seedEligibleUser(emails[1]!, 's6_u2_r', 'User 2');
      const u3 = await seedEligibleUser(emails[2]!, 's6_u3_r', 'User 3');

      const q1 = await queue.enqueueUser(u1.userId);
      const q2 = await queue.enqueueUser(u2.userId);
      await queue.enqueueUser(u3.userId);

      // Same user reservation fails atomically in Lua.
      expect(await queue.reservePair(u1.userId, u1.userId)).toEqual({
        reserved: false,
        reason: 'SAME_USER',
      });

      // Concurrent overlapping reservations (u1+u2 vs u2+u3): EXACTLY ONE succeeds!
      const [matchA, matchB] = await Promise.all([
        queue.attemptReserveAndMatch(u1.userId, u2.userId),
        queue.attemptReserveAndMatch(u2.userId, u3.userId),
      ]);
      const successes = [matchA, matchB].filter((m) => m.committed);
      expect(successes).toHaveLength(1);

      const winner = successes[0] as {
        committed: true;
        survivorSessionId: string;
        consumedSessionId: string;
      };
      const survivor = await prisma.matchingSession.findUnique({
        where: { id: winner.survivorSessionId },
      });
      const consumed = await prisma.matchingSession.findUnique({
        where: { id: winner.consumedSessionId },
      });

      expect(survivor?.status).toBe('MATCH_FOUND');
      expect(survivor!.userAId < survivor!.userBId!).toBe(true);
      expect(consumed?.status).toBe('CANCELLED');
      expect(consumed?.endReason).toBe('MERGED_INTO_MATCH');
      expect(consumed?.mergedIntoSessionId).toBe(survivor?.id);

      // Both active slots point to survivor.
      const winnerSlots = await prisma.userActiveMatchingSlot.findMany({
        where: { sessionId: winner.survivorSessionId },
      });
      expect(winnerSlots).toHaveLength(2);

      // Singleton MATCH_CREATED event exists exactly once.
      const matchEvents = await prisma.matchingEvent.findMany({
        where: { sessionId: winner.survivorSessionId, eventType: 'MATCH_CREATED' },
      });
      expect(matchEvents).toHaveLength(1);

      // Finalized tickets cannot be restored after a committed match.
      expect(await queue.getTicket(u2.userId)).toBeNull();
      const completedClaimId = randomUUID();
      const client = redis.getClient()!;
      const finalizeRes = await client.eval(
        FINALIZE_RESERVATION_LUA,
        5,
        MatchingRedisKeys.queue(),
        MatchingRedisKeys.claiming(),
        MatchingRedisKeys.ticket(u1.userId),
        MatchingRedisKeys.ticket(u2.userId),
        MatchingRedisKeys.reservation(completedClaimId),
        u1.userId,
        u2.userId,
        completedClaimId,
        String(Date.now()),
        '60',
      );
      expect(finalizeRes).toBe('COMPLETED');
      const restoreAfterComplete = await client.eval(
        RESTORE_RESERVATION_LUA,
        5,
        MatchingRedisKeys.queue(),
        MatchingRedisKeys.claiming(),
        MatchingRedisKeys.ticket(u1.userId),
        MatchingRedisKeys.ticket(u2.userId),
        MatchingRedisKeys.reservation(completedClaimId),
        u1.userId,
        u2.userId,
        completedClaimId,
        '1',
        '1',
        String(Date.now()),
        '120',
        '60',
      );
      expect(restoreAfterComplete).toBe('ALREADY_COMPLETED');
      await client.del(MatchingRedisKeys.reservation(completedClaimId));
      void q1;
      void q2;
    });

    it('restores WAITING tickets on PG rollback / blocked pair, reconciles Redis data loss, expired leases, stale entries, and owner-only lock release', async () => {
      const u1 = await seedEligibleUser(emails[0]!, 's6_u1_c', 'User 1');
      const u2 = await seedEligibleUser(emails[1]!, 's6_u2_c', 'User 2');
      const q1 = await queue.enqueueUser(u1.userId);
      const q2 = await queue.enqueueUser(u2.userId);

      // 1. Block pair AFTER enqueue -> reserve succeeds in Redis, PG rejects -> both restored safely!
      await request(app.getHttpServer())
        .post('/api/v1/blocks')
        .set('Origin', origin)
        .set('Cookie', u1.cookie)
        .set('X-CSRF-Token', u1.csrf)
        .send({ handle: u2.handle })
        .expect(201);

      const blockedAttempt = await queue.attemptReserveAndMatch(u1.userId, u2.userId);
      expect(blockedAttempt).toEqual({ committed: false, reason: 'BLOCKED' });
      expect((await queue.getTicket(u1.userId))?.status).toBe('WAITING');
      expect((await queue.getTicket(u2.userId))?.status).toBe('WAITING');

      // 2. Simulate complete Redis queue data loss (delete tickets & queue).
      const client = redis.getClient()!;
      await client.del(
        MatchingRedisKeys.queue(),
        MatchingRedisKeys.ticket(u1.userId),
        MatchingRedisKeys.ticket(u2.userId),
      );
      expect(await queue.getTicket(u1.userId)).toBeNull();

      // Add a stale ticket for a fake cancelled session.
      const fakeUserId = '00000000-0000-4000-8000-999999999999';
      await client.hset(
        MatchingRedisKeys.ticket(fakeUserId),
        'sessionId',
        '10000000-0000-4000-8000-999999999999',
        'userId',
        fakeUserId,
        'enqueuedAt',
        String(Date.now()),
        'status',
        'WAITING',
      );
      await client.zadd(MatchingRedisKeys.queue(), Date.now(), fakeUserId);

      // Sweeper rehydrates u1 & u2 from PG and removes stale fake ticket.
      const summary = await reconciler.runCycle();
      expect(summary.rehydratedTickets).toBe(2);
      expect(summary.staleQueueEntriesRemoved).toBeGreaterThanOrEqual(1);
      expect((await queue.getTicket(u1.userId))?.sessionId).toBe(q1.sessionId);
      expect((await queue.getTicket(u2.userId))?.sessionId).toBe(q2.sessionId);
      expect(await queue.getTicket(fakeUserId)).toBeNull();

      // 3. Simulate expired CLAIMING lease with valid PG WAITING state -> sweeper restores.
      const res = await queue.reservePair(u1.userId, u2.userId);
      expect(res.reserved).toBe(true);
      if (res.reserved) {
        const past = Date.now() - 5_000;
        await client.zadd(MatchingRedisKeys.claiming(), past, u1.userId);
        await client.zadd(MatchingRedisKeys.claiming(), past, u2.userId);

        const recSummary = await reconciler.runCycle(new Date());
        expect(recSummary.expiredClaimsHandled).toBeGreaterThanOrEqual(1);
        expect((await queue.getTicket(u1.userId))?.status).toBe('WAITING');
        expect((await queue.getTicket(u2.userId))?.status).toBe('WAITING');
      }

      // 4. Verify owner-only distributed lock release.
      const testLock = `${MATCHING_REDIS_NAMESPACE}:lock:test_owner`;
      const ownerA = await reconciler.acquireLock(testLock, 5_000);
      expect(ownerA).toBeTruthy();
      expect(await reconciler.acquireLock(testLock, 5_000)).toBeNull();
      expect(await reconciler.releaseLock(testLock, 'wrong-owner-token')).toBe(false);
      expect(await reconciler.releaseLock(testLock, ownerA!)).toBe(true);

      // 5. Heartbeat older than 120s expires PG WAITING session and deletes slot + ticket.
      await prisma.matchingSession.update({
        where: { id: q1.sessionId },
        data: { lastHeartbeatAt: new Date(Date.now() - 180_000) },
      });
      const expireSummary = await reconciler.runCycle(new Date());
      expect(expireSummary.expiredWaitingSessions).toBeGreaterThanOrEqual(1);
      const expiredSession = await prisma.matchingSession.findUnique({
        where: { id: q1.sessionId },
      });
      expect(expiredSession?.status).toBe('EXPIRED');
      expect(
        await prisma.userActiveMatchingSlot.findUnique({ where: { userId: u1.userId } }),
      ).toBeNull();
      expect(await queue.getTicket(u1.userId)).toBeNull();
    });

    describe('Step 6 regression tests', () => {
      it('returns explicit Lua error codes for missing/already-claimed tickets and idempotent finalize/restore', async () => {
        const u1 = await seedEligibleUser(emails[0]!, 's6_rg1_h', 'Reg User 1', true, false);
        const u2 = await seedEligibleUser(emails[1]!, 's6_rg2_h', 'Reg User 2', true, false);
        const u3 = await seedEligibleUser(emails[2]!, 's6_rg3_h', 'Reg User 3', true, false);
        await queue.enqueueUser(u1.userId);
        await queue.enqueueUser(u2.userId);
        await queue.enqueueUser(u3.userId);

        const client = redis.getClient()!;
        const missingUser = '00000000-0000-4000-8000-000000000888';

        // MISSING_TICKET_A and MISSING_TICKET_B
        const missA = (await client.eval(
          RESERVE_PAIR_LUA,
          5,
          MatchingRedisKeys.queue(),
          MatchingRedisKeys.claiming(),
          MatchingRedisKeys.ticket(missingUser),
          MatchingRedisKeys.ticket(u2.userId),
          MatchingRedisKeys.reservation(randomUUID()),
          missingUser,
          u2.userId,
          randomUUID(),
          String(Date.now()),
          String(Date.now() + 10_000),
          '10',
          '60',
        )) as string[];
        expect(missA).toEqual(['ERR', 'MISSING_TICKET_A']);

        const missB = (await client.eval(
          RESERVE_PAIR_LUA,
          5,
          MatchingRedisKeys.queue(),
          MatchingRedisKeys.claiming(),
          MatchingRedisKeys.ticket(u1.userId),
          MatchingRedisKeys.ticket(missingUser),
          MatchingRedisKeys.reservation(randomUUID()),
          u1.userId,
          missingUser,
          randomUUID(),
          String(Date.now()),
          String(Date.now() + 10_000),
          '10',
          '60',
        )) as string[];
        expect(missB).toEqual(['ERR', 'MISSING_TICKET_B']);

        // Reserve u1 + u2 so both become CLAIMING
        const held = await queue.reservePair(u1.userId, u2.userId);
        expect(held.reserved).toBe(true);
        if (!held.reserved) {
          return;
        }

        // ALREADY_CLAIMED_A and ALREADY_CLAIMED_B
        const claimA = (await client.eval(
          RESERVE_PAIR_LUA,
          5,
          MatchingRedisKeys.queue(),
          MatchingRedisKeys.claiming(),
          MatchingRedisKeys.ticket(u1.userId),
          MatchingRedisKeys.ticket(u3.userId),
          MatchingRedisKeys.reservation(randomUUID()),
          u1.userId,
          u3.userId,
          randomUUID(),
          String(Date.now()),
          String(Date.now() + 10_000),
          '10',
          '60',
        )) as string[];
        expect(claimA).toEqual(['ERR', 'ALREADY_CLAIMED_A']);

        const claimB = (await client.eval(
          RESERVE_PAIR_LUA,
          5,
          MatchingRedisKeys.queue(),
          MatchingRedisKeys.claiming(),
          MatchingRedisKeys.ticket(u3.userId),
          MatchingRedisKeys.ticket(u2.userId),
          MatchingRedisKeys.reservation(randomUUID()),
          u3.userId,
          u2.userId,
          randomUUID(),
          String(Date.now()),
          String(Date.now() + 10_000),
          '10',
          '60',
        )) as string[];
        expect(claimB).toEqual(['ERR', 'ALREADY_CLAIMED_B']);

        // Repeated RESTORE_RESERVATION_LUA returns ALREADY_RELEASED idempotently
        const restore1 = await queue.recoverFailedReservation(held.reservation);
        expect(restore1).toBe('RELEASED');
        const restore2 = await queue.recoverFailedReservation(held.reservation);
        expect(restore2).toBe('ALREADY_RELEASED');
        await client.del(MatchingRedisKeys.reservation(held.reservation.claimId));

        // Repeated FINALIZE_RESERVATION_LUA returns ALREADY_COMPLETED idempotently
        const finalClaim = await queue.reservePair(u1.userId, u2.userId);
        expect(finalClaim.reserved).toBe(true);
        if (!finalClaim.reserved) {
          return;
        }
        expect(await queue.finalizeReservation(finalClaim.reservation)).toBe('COMPLETED');
        expect(await queue.finalizeReservation(finalClaim.reservation)).toBe('ALREADY_COMPLETED');
        await client.del(MatchingRedisKeys.reservation(finalClaim.reservation.claimId));
      });

      it('reconciles a simulated post-PG-commit finalization gap without restoring matched tickets', async () => {
        const u1 = await seedEligibleUser(emails[0]!, 's6_fg1_h', 'Gap User 1', true, false);
        const u2 = await seedEligibleUser(emails[1]!, 's6_fg2_h', 'Gap User 2', true, false);
        await queue.enqueueUser(u1.userId);
        await queue.enqueueUser(u2.userId);

        const reserved = await queue.reservePair(u1.userId, u2.userId);
        expect(reserved.reserved).toBe(true);
        if (!reserved.reserved) {
          return;
        }

        // Simulate PG committing MATCH_FOUND while Redis finalize was missed/dropped:
        const [minId, maxId] =
          u1.userId < u2.userId ? [u1.userId, u2.userId] : [u2.userId, u1.userId];
        await prisma.matchingSession.update({
          where: { id: reserved.reservation.sessionBId },
          data: {
            status: 'CANCELLED',
            endReason: 'MERGED_INTO_MATCH',
            mergedIntoSessionId: reserved.reservation.sessionAId,
            endedAt: new Date(),
          },
        });
        await prisma.matchingSession.update({
          where: { id: reserved.reservation.sessionAId },
          data: {
            status: 'MATCH_FOUND',
            userAId: minId,
            userBId: maxId,
            matchedAt: new Date(),
            expiresAt: new Date(Date.now() + 30_000),
          },
        });
        await prisma.userActiveMatchingSlot.updateMany({
          where: { userId: { in: [minId, maxId] } },
          data: { sessionId: reserved.reservation.sessionAId },
        });

        // Expire the CLAIMING lease in Redis so the sweeper inspects authoritative PG state
        const client = redis.getClient()!;
        const past = Date.now() - 5_000;
        await client.zadd(MatchingRedisKeys.claiming(), past, u1.userId);
        await client.zadd(MatchingRedisKeys.claiming(), past, u2.userId);

        const summary = await reconciler.runCycle(new Date());
        expect(summary.expiredClaimsHandled).toBeGreaterThanOrEqual(1);

        // Matched users must NOT be restored to WAITING; tickets are finalized/removed.
        expect(await queue.getTicket(u1.userId)).toBeNull();
        expect(await queue.getTicket(u2.userId)).toBeNull();
        expect(await client.zscore(MatchingRedisKeys.queue(), u1.userId)).toBeNull();
        expect(await client.zscore(MatchingRedisKeys.queue(), u2.userId)).toBeNull();
        const resHash = await client.hgetall(
          MatchingRedisKeys.reservation(reserved.reservation.claimId),
        );
        expect(resHash['status']).toBe('COMPLETED');
        await client.del(MatchingRedisKeys.reservation(reserved.reservation.claimId));
      });
    });
  },
);
