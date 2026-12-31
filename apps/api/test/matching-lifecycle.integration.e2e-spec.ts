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
  'Phase 04 Step 7 Matching Session Lifecycle & API (real PostgreSQL 17 + Redis 7)',
  () => {
    let app: INestApplication;
    let prisma: PrismaService;
    let redis: RedisService;
    let queue: MatchingQueueService;
    const mailCapture = new CaptureMailSender();
    const origin = 'http://localhost:3000';
    const pass = 'quiet cedar bridge 2026';

    const emails = ['s7_u1@example.com', 's7_u2@example.com', 's7_u3@example.com'];

    async function resetTestUsers() {
      const users = await prisma.user.findMany({
        where: { email: { in: emails } },
        select: { id: true },
      });
      const client = redis.getClient();
      if (client && users.length > 0) {
        const userIds = users.map((u) => u.id);
        const ticketKeys = userIds.map((id) => MatchingRedisKeys.ticket(id));
        const cooldownKeys: string[] = [];
        for (let i = 0; i < users.length; i += 1) {
          for (let j = i + 1; j < users.length; j += 1) {
            cooldownKeys.push(MatchingRedisKeys.cooldown(users[i]!.id, users[j]!.id));
          }
        }
        await client.zrem(MatchingRedisKeys.queue(), ...userIds);
        await client.zrem(MatchingRedisKeys.claiming(), ...userIds);
        await client.del(...ticketKeys, ...cooldownKeys);
      }
      await prisma.user.deleteMany({ where: { email: { in: emails } } });
    }

    async function seedUser(
      email: string,
      handle: string,
      displayName: string,
      opts: {
        showCountry?: boolean;
        showBio?: boolean;
        showInterests?: boolean;
        bio?: string;
      } = {},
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
              bio: opts.bio ?? 'Hello from Milon Hobe',
              profileVisibility: 'HIDDEN',
              isDiscoverable: false,
              showCountry: opts.showCountry ?? true,
              showBio: opts.showBio ?? false,
              showInterests: opts.showInterests ?? false,
              onboardingStep: 4,
              onboardingCompletedAt: now,
            },
          },
          privateAttributes: {
            create: {
              dateOfBirth: new Date('1996-03-14T00:00:00.000Z'),
              isAdultVerified: true,
              genderIdentity: 'WOMAN',
              sexualOrientation: 'BISEXUAL',
            },
          },
          connectionPreferences: {
            create: {
              allowRandomMatching: true,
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
        handle,
        displayName,
        cookie: extractCookie(loginRes.headers, 'mh_session'),
        csrf: loginRes.body.csrfToken as string,
      };
    }

    async function createMatchedPair(
      u1: { userId: string },
      u2: { userId: string },
    ): Promise<string> {
      await queue.enqueueUser(u1.userId);
      await queue.enqueueUser(u2.userId);
      const res = await queue.attemptReserveAndMatch(u1.userId, u2.userId);
      expect(res.committed).toBe(true);
      if (!res.committed) {
        throw new Error('Failed to create matched pair');
      }
      return res.survivorSessionId;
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

      await resetTestUsers();
    });

    afterEach(async () => {
      await resetTestUsers();
    });

    afterAll(async () => {
      await resetTestUsers();
      await app.close();
    });

    it('enforces auth/CSRF, full mutual acceptance -> ACTIVE -> disconnect flow, safe peer card, and IDOR isolation', async () => {
      // Unauthenticated rejected
      await request(app.getHttpServer()).get('/api/v1/matching/status').expect(401);

      const u1 = await seedUser(emails[0]!, 's7_u1_a', 'Alice', {
        showCountry: true,
        showBio: false,
        showInterests: false,
      });
      const u2 = await seedUser(emails[1]!, 's7_u2_a', 'Bob', {
        showCountry: false,
        showBio: true,
        bio: 'Loves books',
      });
      const stranger = await seedUser(emails[2]!, 's7_u3_a', 'Eve');

      // IDLE status
      const idleRes = await request(app.getHttpServer())
        .get('/api/v1/matching/status')
        .set('Cookie', u1.cookie)
        .expect(200);
      expect(idleRes.body).toEqual({ state: 'IDLE' });

      // WAITING status
      await queue.enqueueUser(u1.userId);
      const waitingRes = await request(app.getHttpServer())
        .get('/api/v1/matching/status')
        .set('Cookie', u1.cookie)
        .expect(200);
      expect(waitingRes.body.state).toBe('WAITING');
      expect(waitingRes.body.peer).toBeUndefined();

      // Match u1 and u2 -> MATCH_FOUND with strictly allowlisted peer card (even for HIDDEN profiles)
      await queue.enqueueUser(u2.userId);
      const matched = await queue.attemptReserveAndMatch(u1.userId, u2.userId);
      expect(matched.committed).toBe(true);
      if (!matched.committed) {
        return;
      }
      const sessionId = matched.survivorSessionId;

      const statusU1 = await request(app.getHttpServer())
        .get('/api/v1/matching/status')
        .set('Cookie', u1.cookie)
        .expect(200);
      expect(statusU1.body.state).toBe('MATCH_FOUND');
      expect(statusU1.body.selfAccepted).toBe(false);
      expect(statusU1.body.peerAccepted).toBe(false);
      expect(statusU1.body.peer).toEqual({
        handle: u2.handle,
        displayName: u2.displayName,
        preferredLanguage: 'en',
        bio: 'Loves books',
      });
      // Private attributes MUST NEVER appear
      expect(statusU1.body.peer.userId).toBeUndefined();
      expect(statusU1.body.peer.email).toBeUndefined();
      expect(statusU1.body.peer.dateOfBirth).toBeUndefined();
      expect(statusU1.body.peer.genderIdentity).toBeUndefined();
      expect(statusU1.body.peer.sexualOrientation).toBeUndefined();
      expect(statusU1.body.peer.countryCode).toBeUndefined(); // showCountry: false

      // CSRF missing -> 403
      await request(app.getHttpServer())
        .post('/api/v1/matching/accept')
        .set('Origin', origin)
        .set('Cookie', u1.cookie)
        .send({ sessionId })
        .expect(403);

      // Strict body validation rejects client-supplied userId
      await request(app.getHttpServer())
        .post('/api/v1/matching/accept')
        .set('Origin', origin)
        .set('Cookie', u1.cookie)
        .set('X-CSRF-Token', u1.csrf)
        .send({ sessionId, userId: u2.userId })
        .expect(400);

      // Unauthorized stranger cannot accept / skip / disconnect (404, no existence leak)
      await request(app.getHttpServer())
        .post('/api/v1/matching/accept')
        .set('Origin', origin)
        .set('Cookie', stranger.cookie)
        .set('X-CSRF-Token', stranger.csrf)
        .send({ sessionId })
        .expect(404);
      await request(app.getHttpServer())
        .post('/api/v1/matching/skip')
        .set('Origin', origin)
        .set('Cookie', stranger.cookie)
        .set('X-CSRF-Token', stranger.csrf)
        .send({ sessionId })
        .expect(404);
      await request(app.getHttpServer())
        .post('/api/v1/matching/disconnect')
        .set('Origin', origin)
        .set('Cookie', stranger.cookie)
        .set('X-CSRF-Token', stranger.csrf)
        .send({ sessionId })
        .expect(404);

      // First participant accepts -> ACCEPTED (NOT ACTIVE!)
      const accept1 = await request(app.getHttpServer())
        .post('/api/v1/matching/accept')
        .set('Origin', origin)
        .set('Cookie', u1.cookie)
        .set('X-CSRF-Token', u1.csrf)
        .send({ sessionId })
        .expect(200);
      expect(accept1.body.status).toBe('ACCEPTED');

      // Duplicate accept by same participant stays ACCEPTED & writes no duplicate event
      const accept1Dup = await request(app.getHttpServer())
        .post('/api/v1/matching/accept')
        .set('Origin', origin)
        .set('Cookie', u1.cookie)
        .set('X-CSRF-Token', u1.csrf)
        .send({ sessionId })
        .expect(200);
      expect(accept1Dup.body.status).toBe('ACCEPTED');

      // Disconnect while ACCEPTED rejected (409)
      await request(app.getHttpServer())
        .post('/api/v1/matching/disconnect')
        .set('Origin', origin)
        .set('Cookie', u1.cookie)
        .set('X-CSRF-Token', u1.csrf)
        .send({ sessionId })
        .expect(409);

      // Second participant accepts -> ACTIVE
      const accept2 = await request(app.getHttpServer())
        .post('/api/v1/matching/accept')
        .set('Origin', origin)
        .set('Cookie', u2.cookie)
        .set('X-CSRF-Token', u2.csrf)
        .send({ sessionId })
        .expect(200);
      expect(accept2.body.status).toBe('ACTIVE');

      // Skip while ACTIVE rejected (409)
      await request(app.getHttpServer())
        .post('/api/v1/matching/skip')
        .set('Origin', origin)
        .set('Cookie', u1.cookie)
        .set('X-CSRF-Token', u1.csrf)
        .send({ sessionId })
        .expect(409);

      // Disconnect ACTIVE -> releases both slots + records history once + idempotent repeat
      const disc1 = await request(app.getHttpServer())
        .post('/api/v1/matching/disconnect')
        .set('Origin', origin)
        .set('Cookie', u1.cookie)
        .set('X-CSRF-Token', u1.csrf)
        .send({ sessionId })
        .expect(200);
      expect(disc1.body.status).toBe('DISCONNECTED');

      const disc2 = await request(app.getHttpServer())
        .post('/api/v1/matching/disconnect')
        .set('Origin', origin)
        .set('Cookie', u2.cookie)
        .set('X-CSRF-Token', u2.csrf)
        .send({ sessionId })
        .expect(200);
      expect(disc2.body.status).toBe('DISCONNECTED');

      // Zero stale active slots, exact event counts, exactly one history record
      expect(await prisma.userActiveMatchingSlot.count({ where: { sessionId } })).toBe(0);
      expect(
        await prisma.matchingEvent.count({ where: { sessionId, eventType: 'ACCEPTED' } }),
      ).toBe(2);
      expect(
        await prisma.matchingEvent.count({ where: { sessionId, eventType: 'ACTIVATED' } }),
      ).toBe(1);
      expect(
        await prisma.matchingEvent.count({ where: { sessionId, eventType: 'DISCONNECTED' } }),
      ).toBe(1);
      expect(await prisma.matchingHistory.count({ where: { sessionId } })).toBe(1);

      // History endpoint: both participants see their own row; stranger sees empty list
      const h1 = await request(app.getHttpServer())
        .get('/api/v1/matching/history?limit=1')
        .set('Cookie', u1.cookie)
        .expect(200);
      expect(h1.body.items).toHaveLength(1);
      expect(h1.body.items[0]).toMatchObject({
        sessionId,
        outcome: 'DISCONNECTED',
        peerHandle: u2.handle,
        peerDisplayName: u2.displayName,
      });
      expect(h1.body.items[0].endedByUserId).toBeUndefined();

      const hStranger = await request(app.getHttpServer())
        .get('/api/v1/matching/history')
        .set('Cookie', stranger.cookie)
        .expect(200);
      expect(hStranger.body.items).toEqual([]);

      // Limit > 50 rejected by validation
      await request(app.getHttpServer())
        .get('/api/v1/matching/history?limit=51')
        .set('Cookie', u1.cookie)
        .expect(400);
    });

    it('serializes concurrent mutual accepts, accept-vs-skip races, and supports cursor pagination', async () => {
      const u1 = await seedUser(emails[0]!, 's7_u1_r', 'Racer 1');
      const u2 = await seedUser(emails[1]!, 's7_u2_r', 'Racer 2');
      const u3 = await seedUser(emails[2]!, 's7_u3_r', 'Racer 3');

      // 1. Concurrent mutual accepts -> cleanly reaches ACTIVE with 1 ACTIVATED event
      const sessionA = await createMatchedPair(u1, u2);
      const [c1, c2] = await Promise.all([
        request(app.getHttpServer())
          .post('/api/v1/matching/accept')
          .set('Origin', origin)
          .set('Cookie', u1.cookie)
          .set('X-CSRF-Token', u1.csrf)
          .send({ sessionId: sessionA }),
        request(app.getHttpServer())
          .post('/api/v1/matching/accept')
          .set('Origin', origin)
          .set('Cookie', u2.cookie)
          .set('X-CSRF-Token', u2.csrf)
          .send({ sessionId: sessionA }),
      ]);
      expect([c1.status, c2.status]).toEqual([200, 200]);
      const statuses = [c1.body.status, c2.body.status].sort();
      expect(statuses).toEqual(['ACCEPTED', 'ACTIVE']);
      expect(
        await prisma.matchingEvent.count({
          where: { sessionId: sessionA, eventType: 'ACTIVATED' },
        }),
      ).toBe(1);

      // Disconnect sessionA to free both users for next scenario
      await request(app.getHttpServer())
        .post('/api/v1/matching/disconnect')
        .set('Origin', origin)
        .set('Cookie', u1.cookie)
        .set('X-CSRF-Token', u1.csrf)
        .send({ sessionId: sessionA })
        .expect(200);

      // 2. Concurrent accept vs skip race on u1 + u3 -> NEVER leaves inconsistent state
      const sessionB = await createMatchedPair(u1, u3);
      const [accRes, skipRes] = await Promise.all([
        request(app.getHttpServer())
          .post('/api/v1/matching/accept')
          .set('Origin', origin)
          .set('Cookie', u1.cookie)
          .set('X-CSRF-Token', u1.csrf)
          .send({ sessionId: sessionB }),
        request(app.getHttpServer())
          .post('/api/v1/matching/skip')
          .set('Origin', origin)
          .set('Cookie', u3.cookie)
          .set('X-CSRF-Token', u3.csrf)
          .send({ sessionId: sessionB }),
      ]);
      // Skip must ALWAYS succeed here (allowed from both MATCH_FOUND and ACCEPTED)
      expect(skipRes.status).toBe(200);
      expect(skipRes.body.status).toBe('SKIPPED');
      // Accept either finished first (200 ACCEPTED) or lost to skip (409 Conflict)
      expect([200, 409]).toContain(accRes.status);

      const finalB = await prisma.matchingSession.findUnique({ where: { id: sessionB } });
      expect(finalB?.status).toBe('SKIPPED');
      expect(await prisma.userActiveMatchingSlot.count({ where: { sessionId: sessionB } })).toBe(0);
      expect(await prisma.matchingHistory.count({ where: { sessionId: sessionB } })).toBe(1);

      // 3. Cursor pagination across u1's 2 history items (sessionB SKIPPED, sessionA DISCONNECTED)
      const page1 = await request(app.getHttpServer())
        .get('/api/v1/matching/history?limit=1')
        .set('Cookie', u1.cookie)
        .expect(200);
      expect(page1.body.items).toHaveLength(1);
      expect(page1.body.nextCursor).toBeTruthy();

      const page2 = await request(app.getHttpServer())
        .get(`/api/v1/matching/history?limit=1&cursor=${page1.body.nextCursor}`)
        .set('Cookie', u1.cookie)
        .expect(200);
      expect(page2.body.items).toHaveLength(1);
      expect(page2.body.nextCursor).toBeNull();
      expect(page2.body.items[0].sessionId).not.toBe(page1.body.items[0].sessionId);
    });

    it('serializes concurrent accept-vs-disconnect races cleanly from MATCH_FOUND and ACCEPTED', async () => {
      const u1 = await seedUser(emails[0]!, 's7_u1_d', 'Race D1');
      const u2 = await seedUser(emails[1]!, 's7_u2_d', 'Race D2');

      // Case 1: MATCH_FOUND — accept and disconnect race.
      // DISCONNECTED is never valid from MATCH_FOUND/ACCEPTED, and ACTIVE requires both accepts.
      const session1 = await createMatchedPair(u1, u2);
      const [mAcc, mDisc] = await Promise.all([
        request(app.getHttpServer())
          .post('/api/v1/matching/accept')
          .set('Origin', origin)
          .set('Cookie', u1.cookie)
          .set('X-CSRF-Token', u1.csrf)
          .send({ sessionId: session1 }),
        request(app.getHttpServer())
          .post('/api/v1/matching/disconnect')
          .set('Origin', origin)
          .set('Cookie', u2.cookie)
          .set('X-CSRF-Token', u2.csrf)
          .send({ sessionId: session1 }),
      ]);
      expect(mAcc.status).toBe(200);
      expect(mAcc.body.status).toBe('ACCEPTED');
      expect(mDisc.status).toBe(409);

      const state1 = await prisma.matchingSession.findUnique({ where: { id: session1 } });
      expect(state1?.status).toBe('ACCEPTED');
      expect(state1?.activatedAt).toBeNull();
      expect(
        await prisma.matchingEvent.count({ where: { sessionId: session1, eventType: 'ACCEPTED' } }),
      ).toBe(1);
      expect(
        await prisma.matchingEvent.count({
          where: { sessionId: session1, eventType: 'ACTIVATED' },
        }),
      ).toBe(0);
      expect(
        await prisma.matchingEvent.count({
          where: { sessionId: session1, eventType: 'DISCONNECTED' },
        }),
      ).toBe(0);
      expect(await prisma.matchingHistory.count({ where: { sessionId: session1 } })).toBe(0);
      expect(await prisma.userActiveMatchingSlot.count({ where: { sessionId: session1 } })).toBe(2);

      // Case 2: ACCEPTED (u1 already accepted) — u2 accept races u1 disconnect.
      // Two valid serialized outcomes:
      //   A) accept commits first -> u2 gets 200 ACTIVE, u1 gets 200 DISCONNECTED (final: DISCONNECTED, 0 slots, 1 history)
      //   B) disconnect runs first -> u1 gets 409 Conflict, u2 gets 200 ACTIVE (final: ACTIVE, 2 slots, 0 history)
      const [aAcc, aDisc] = await Promise.all([
        request(app.getHttpServer())
          .post('/api/v1/matching/accept')
          .set('Origin', origin)
          .set('Cookie', u2.cookie)
          .set('X-CSRF-Token', u2.csrf)
          .send({ sessionId: session1 }),
        request(app.getHttpServer())
          .post('/api/v1/matching/disconnect')
          .set('Origin', origin)
          .set('Cookie', u1.cookie)
          .set('X-CSRF-Token', u1.csrf)
          .send({ sessionId: session1 }),
      ]);

      expect(aAcc.status).toBe(200);
      expect(aAcc.body.status).toBe('ACTIVE');
      expect([200, 409]).toContain(aDisc.status);

      const finalRow = await prisma.matchingSession.findUnique({ where: { id: session1 } });
      expect(
        await prisma.matchingEvent.count({ where: { sessionId: session1, eventType: 'ACCEPTED' } }),
      ).toBe(2);
      expect(
        await prisma.matchingEvent.count({
          where: { sessionId: session1, eventType: 'ACTIVATED' },
        }),
      ).toBe(1);

      if (aDisc.status === 200) {
        expect(aDisc.body.status).toBe('DISCONNECTED');
        expect(finalRow?.status).toBe('DISCONNECTED');
        expect(await prisma.userActiveMatchingSlot.count({ where: { sessionId: session1 } })).toBe(
          0,
        );
        expect(
          await prisma.matchingEvent.count({
            where: { sessionId: session1, eventType: 'DISCONNECTED' },
          }),
        ).toBe(1);
        expect(await prisma.matchingHistory.count({ where: { sessionId: session1 } })).toBe(1);
      } else {
        expect(finalRow?.status).toBe('ACTIVE');
        expect(await prisma.userActiveMatchingSlot.count({ where: { sessionId: session1 } })).toBe(
          2,
        );
        expect(
          await prisma.matchingEvent.count({
            where: { sessionId: session1, eventType: 'DISCONNECTED' },
          }),
        ).toBe(0);
        expect(await prisma.matchingHistory.count({ where: { sessionId: session1 } })).toBe(0);
        // Clean up active session via disconnect
        await request(app.getHttpServer())
          .post('/api/v1/matching/disconnect')
          .set('Origin', origin)
          .set('Cookie', u1.cookie)
          .set('X-CSRF-Token', u1.csrf)
          .send({ sessionId: session1 })
          .expect(200);
        expect(await prisma.userActiveMatchingSlot.count({ where: { sessionId: session1 } })).toBe(
          0,
        );
      }

      // Neither user can occupy two active sessions
      expect(await prisma.userActiveMatchingSlot.count({ where: { userId: u1.userId } })).toBe(0);
      expect(await prisma.userActiveMatchingSlot.count({ where: { userId: u2.userId } })).toBe(0);
    });
  },
);
