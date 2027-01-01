import { Test, TestingModule } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import cookieParser from 'cookie-parser';
import { randomUUID } from 'crypto';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { PasswordService } from '../src/auth/password.service';
import { PrismaService } from '../src/database/prisma.service';
import { MAIL_SENDER, type MailMessage, type MailSender } from '../src/mail/mail-sender.interface';
import { MatchingRedisKeys } from '../src/matching/matching-queue.constants';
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

describeWithInfra('Phase 04 Step 9 Matching Queue HTTP API (real PostgreSQL 17 + Redis 7)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let redis: RedisService;
  let queue: MatchingQueueService;
  let reconciler: MatchingReconciliationService;
  const mailCapture = new CaptureMailSender();
  const origin = 'http://localhost:3000';
  const pass = 'quiet cedar bridge 2026';

  const emails = ['s9_u1@example.com', 's9_u2@example.com', 's9_u3@example.com'];

  async function resetTestUsers() {
    const users = await prisma.user.findMany({
      where: { email: { in: emails } },
      select: { id: true },
    });
    const client = redis.getClient();
    if (client && users.length > 0) {
      const ids = users.map((u) => u.id);
      await client.zrem(MatchingRedisKeys.queue(), ...ids);
      await client.zrem(MatchingRedisKeys.claiming(), ...ids);
      await client.del(...ids.map((id) => MatchingRedisKeys.ticket(id)));
    }
    await prisma.user.deleteMany({ where: { email: { in: emails } } });
  }

  async function seedUser(email: string, handle: string, displayName: string, optIn = true) {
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
            dateOfBirth: new Date('1996-05-10T00:00:00.000Z'),
            isAdultVerified: true,
            genderIdentity: 'MAN',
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
          create: { languageCode: 'en', proficiency: 'NATIVE', isPrimary: true },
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

    const loginRes = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .set('Origin', origin)
      .send({ email, password: pass })
      .expect(200);

    return {
      userId,
      cookie: extractCookie(loginRes.headers, 'mh_session'),
      csrf: loginRes.body.csrfToken as string,
    };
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

  it('enforces auth, CSRF, strict body validation, eligibility, idempotent enqueue, and safe cancel', async () => {
    await request(app.getHttpServer()).post('/api/v1/matching/queue').expect(401);
    await request(app.getHttpServer()).delete('/api/v1/matching/queue').expect(401);

    const u1 = await seedUser(emails[0]!, 's9_u1_a', 'Queue User 1', true);
    const uIneligible = await seedUser(emails[1]!, 's9_u2_a', 'Queue User 2', false);

    // Missing CSRF rejected
    await request(app.getHttpServer())
      .post('/api/v1/matching/queue')
      .set('Origin', origin)
      .set('Cookie', u1.cookie)
      .send({})
      .expect(403);

    // Client-supplied userId rejected
    await request(app.getHttpServer())
      .post('/api/v1/matching/queue')
      .set('Origin', origin)
      .set('Cookie', u1.cookie)
      .set('X-CSRF-Token', u1.csrf)
      .send({ userId: uIneligible.userId })
      .expect(400);

    // Ineligible user rejected with 403
    await request(app.getHttpServer())
      .post('/api/v1/matching/queue')
      .set('Origin', origin)
      .set('Cookie', uIneligible.cookie)
      .set('X-CSRF-Token', uIneligible.csrf)
      .send({})
      .expect(403);

    // Concurrent duplicate start requests return the SAME WAITING session
    const [s1, s2] = await Promise.all([
      request(app.getHttpServer())
        .post('/api/v1/matching/queue')
        .set('Origin', origin)
        .set('Cookie', u1.cookie)
        .set('X-CSRF-Token', u1.csrf)
        .send({}),
      request(app.getHttpServer())
        .post('/api/v1/matching/queue')
        .set('Origin', origin)
        .set('Cookie', u1.cookie)
        .set('X-CSRF-Token', u1.csrf)
        .send(),
    ]);
    expect(s1.status).toBe(200);
    expect(s2.status).toBe(200);
    expect(s1.body.status).toBe('WAITING');
    expect(s1.body.sessionId).toBe(s2.body.sessionId);

    // Verify /matching/status reflects WAITING
    const st = await request(app.getHttpServer())
      .get('/api/v1/matching/status')
      .set('Cookie', u1.cookie)
      .expect(200);
    expect(st.body.state).toBe('WAITING');

    // Concurrent cancellations: exactly one cancels, repeat returns cancelled: false
    const [c1, c2] = await Promise.all([
      request(app.getHttpServer())
        .delete('/api/v1/matching/queue')
        .set('Origin', origin)
        .set('Cookie', u1.cookie)
        .set('X-CSRF-Token', u1.csrf),
      request(app.getHttpServer())
        .delete('/api/v1/matching/queue')
        .set('Origin', origin)
        .set('Cookie', u1.cookie)
        .set('X-CSRF-Token', u1.csrf),
    ]);
    expect(c1.status).toBe(200);
    expect(c2.status).toBe(200);
    const cancelledFlags = [c1.body.cancelled, c2.body.cancelled].sort();
    expect(cancelledFlags).toEqual([false, true]);
    expect(await queue.getTicket(u1.userId)).toBeNull();
  });

  it('never cancels MATCH_FOUND or ACTIVE sessions and handles cancel/reservation races + sweeper cleanup', async () => {
    const u1 = await seedUser(emails[0]!, 's9_u1_r', 'Race User 1', true);
    const u2 = await seedUser(emails[1]!, 's9_u2_r', 'Race User 2', true);

    await request(app.getHttpServer())
      .post('/api/v1/matching/queue')
      .set('Origin', origin)
      .set('Cookie', u1.cookie)
      .set('X-CSRF-Token', u1.csrf)
      .send({})
      .expect(200);
    await request(app.getHttpServer())
      .post('/api/v1/matching/queue')
      .set('Origin', origin)
      .set('Cookie', u2.cookie)
      .set('X-CSRF-Token', u2.csrf)
      .send({})
      .expect(200);

    // Cancel racing with reserve+match: either cancel wins cleanly OR match wins and cancel returns false.
    const [cancelRes, matchRes] = await Promise.all([
      request(app.getHttpServer())
        .delete('/api/v1/matching/queue')
        .set('Origin', origin)
        .set('Cookie', u1.cookie)
        .set('X-CSRF-Token', u1.csrf),
      queue.attemptReserveAndMatch(u1.userId, u2.userId),
    ]);
    expect(cancelRes.status).toBe(200);

    if (matchRes.committed) {
      expect(cancelRes.body.cancelled).toBe(false);
      // Cancel while MATCH_FOUND returns cancelled: false and preserves the match
      const cancelDuringMatch = await request(app.getHttpServer())
        .delete('/api/v1/matching/queue')
        .set('Origin', origin)
        .set('Cookie', u1.cookie)
        .set('X-CSRF-Token', u1.csrf)
        .expect(200);
      expect(cancelDuringMatch.body).toEqual({ cancelled: false });

      // Both accept -> ACTIVE; cancel must NOT disconnect ACTIVE
      await request(app.getHttpServer())
        .post('/api/v1/matching/accept')
        .set('Origin', origin)
        .set('Cookie', u1.cookie)
        .set('X-CSRF-Token', u1.csrf)
        .send({ sessionId: matchRes.survivorSessionId })
        .expect(200);
      await request(app.getHttpServer())
        .post('/api/v1/matching/accept')
        .set('Origin', origin)
        .set('Cookie', u2.cookie)
        .set('X-CSRF-Token', u2.csrf)
        .send({ sessionId: matchRes.survivorSessionId })
        .expect(200);

      const cancelDuringActive = await request(app.getHttpServer())
        .delete('/api/v1/matching/queue')
        .set('Origin', origin)
        .set('Cookie', u1.cookie)
        .set('X-CSRF-Token', u1.csrf)
        .expect(200);
      expect(cancelDuringActive.body).toEqual({ cancelled: false });

      const stillActive = await prisma.matchingSession.findUnique({
        where: { id: matchRes.survivorSessionId },
      });
      expect(stillActive?.status).toBe('ACTIVE');
    } else {
      expect(cancelRes.body.cancelled).toBe(true);
      // Sweeper must NEVER resurrect cancelled user u1
      await reconciler.runCycle();
      expect(await queue.getTicket(u1.userId)).toBeNull();
    }
  });

  it('deterministically protects MATCH_FOUND and ACTIVE sessions from DELETE /matching/queue', async () => {
    const u1 = await seedUser(emails[0]!, 's9_u1_p', 'Protect User 1', true);
    const u2 = await seedUser(emails[1]!, 's9_u2_p', 'Protect User 2', true);

    await queue.enqueueUser(u1.userId);
    await queue.enqueueUser(u2.userId);

    // Task 2A: Matching reservation commits FIRST -> MATCH_FOUND is guaranteed.
    const matched = await queue.attemptReserveAndMatch(u1.userId, u2.userId);
    expect(matched.committed).toBe(true);
    if (!matched.committed) {
      return;
    }
    const sessionId = matched.survivorSessionId;

    const cancelOnMatchFound = await request(app.getHttpServer())
      .delete('/api/v1/matching/queue')
      .set('Origin', origin)
      .set('Cookie', u1.cookie)
      .set('X-CSRF-Token', u1.csrf)
      .expect(200);
    expect(cancelOnMatchFound.body).toEqual({ cancelled: false });

    const afterMatchCancel = await prisma.matchingSession.findUnique({
      where: { id: sessionId },
    });
    expect(afterMatchCancel?.status).toBe('MATCH_FOUND');
    expect(await prisma.userActiveMatchingSlot.count({ where: { sessionId } })).toBe(2);
    expect(await prisma.matchingEvent.count({ where: { sessionId, eventType: 'CANCELLED' } })).toBe(
      0,
    );
    expect(await prisma.matchingHistory.count({ where: { sessionId } })).toBe(0);

    // Task 3: Both accept -> ACTIVE, then DELETE /matching/queue MUST NOT disconnect.
    await request(app.getHttpServer())
      .post('/api/v1/matching/accept')
      .set('Origin', origin)
      .set('Cookie', u1.cookie)
      .set('X-CSRF-Token', u1.csrf)
      .send({ sessionId })
      .expect(200);
    await request(app.getHttpServer())
      .post('/api/v1/matching/accept')
      .set('Origin', origin)
      .set('Cookie', u2.cookie)
      .set('X-CSRF-Token', u2.csrf)
      .send({ sessionId })
      .expect(200);

    const eventsBefore = await prisma.matchingEvent.count({ where: { sessionId } });
    const cancelOnActive = await request(app.getHttpServer())
      .delete('/api/v1/matching/queue')
      .set('Origin', origin)
      .set('Cookie', u2.cookie)
      .set('X-CSRF-Token', u2.csrf)
      .expect(200);
    expect(cancelOnActive.body).toEqual({ cancelled: false });

    const afterActiveCancel = await prisma.matchingSession.findUnique({
      where: { id: sessionId },
    });
    expect(afterActiveCancel?.status).toBe('ACTIVE');
    expect(await prisma.userActiveMatchingSlot.count({ where: { sessionId } })).toBe(2);
    expect(await prisma.matchingEvent.count({ where: { sessionId } })).toBe(eventsBefore);
    expect(await prisma.matchingHistory.count({ where: { sessionId } })).toBe(0);
    expect(await queue.getTicket(u1.userId)).toBeNull();
    expect(await queue.getTicket(u2.userId)).toBeNull();
  });

  it('deterministically blocks matching after cancellation commits and handles concurrent HTTP start/cancel', async () => {
    const u1 = await seedUser(emails[0]!, 's9_u1_d', 'Det User 1', true);
    const u2 = await seedUser(emails[1]!, 's9_u2_d', 'Det User 2', true);

    // Task 2B: Both enter queue, then u1 cancels FIRST before reservation attempt.
    const join1 = await queue.enqueueUser(u1.userId);
    await queue.enqueueUser(u2.userId);

    const cancelFirst = await request(app.getHttpServer())
      .delete('/api/v1/matching/queue')
      .set('Origin', origin)
      .set('Cookie', u1.cookie)
      .set('X-CSRF-Token', u1.csrf)
      .expect(200);
    expect(cancelFirst.body).toEqual({ cancelled: true, sessionId: join1.sessionId });

    // Attempting to reserve after cancellation must fail cleanly and leave u1 CANCELLED.
    const reserveAfterCancel = await queue.attemptReserveAndMatch(u1.userId, u2.userId);
    expect(reserveAfterCancel.committed).toBe(false);
    const cancelledRow = await prisma.matchingSession.findUnique({
      where: { id: join1.sessionId },
    });
    expect(cancelledRow?.status).toBe('CANCELLED');
    expect(
      await prisma.userActiveMatchingSlot.findUnique({ where: { userId: u1.userId } }),
    ).toBeNull();
    expect(await queue.getTicket(u1.userId)).toBeNull();

    // Even if a stale WAITING ticket somehow exists for cancelled u1, sweeper removes it without resurrecting.
    const client = redis.getClient()!;
    await queue.upsertWaitingTicket(u1.userId, join1.sessionId, Date.now());
    await reconciler.runCycle();
    expect(await queue.getTicket(u1.userId)).toBeNull();
    expect(await client.zscore(MatchingRedisKeys.queue(), u1.userId)).toBeNull();

    // Task 4: Standalone concurrent HTTP POST /matching/queue vs DELETE /matching/queue on u1.
    const [startRace, cancelRace] = await Promise.all([
      request(app.getHttpServer())
        .post('/api/v1/matching/queue')
        .set('Origin', origin)
        .set('Cookie', u1.cookie)
        .set('X-CSRF-Token', u1.csrf)
        .send({}),
      request(app.getHttpServer())
        .delete('/api/v1/matching/queue')
        .set('Origin', origin)
        .set('Cookie', u1.cookie)
        .set('X-CSRF-Token', u1.csrf),
    ]);
    expect(startRace.status).toBe(200);
    expect(cancelRace.status).toBe(200);

    const waitingRows = await prisma.matchingSession.findMany({
      where: { userAId: u1.userId, status: 'WAITING' },
    });
    expect(waitingRows.length).toBeLessThanOrEqual(1);

    const u1Slots = await prisma.userActiveMatchingSlot.findMany({
      where: { userId: u1.userId },
    });

    if (cancelRace.body.cancelled === true) {
      // Cancel ran AFTER start -> u1 must have 0 WAITING sessions, 0 slots, 0 tickets, no resurrection.
      expect(waitingRows).toHaveLength(0);
      expect(u1Slots).toHaveLength(0);
      expect(await queue.getTicket(u1.userId)).toBeNull();
      await reconciler.runCycle();
      expect(await queue.getTicket(u1.userId)).toBeNull();
    } else {
      // Cancel ran BEFORE start -> u1 holds exactly 1 WAITING session, 1 slot, matching Redis ticket.
      expect(waitingRows).toHaveLength(1);
      expect(u1Slots).toHaveLength(1);
      expect(u1Slots[0]!.sessionId).toBe(waitingRows[0]!.id);
      expect((await queue.getTicket(u1.userId))?.sessionId).toBe(waitingRows[0]!.id);
    }

    expect((await queue.getTicket(u2.userId))?.status).toBe('WAITING');
  });
});
