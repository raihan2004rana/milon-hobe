import { Test, TestingModule } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { MatchingHistoryResponseSchema } from '@milon-hobe/shared';
import { AppModule } from '../src/app.module';
import { BlocksService } from '../src/blocks/blocks.service';
import { PrismaService } from '../src/database/prisma.service';
import { MAIL_SENDER, type MailMessage, type MailSender } from '../src/mail/mail-sender.interface';
import { MatchingEligibilityService } from '../src/matching/matching-eligibility.service';
import { MatchingHistoryService } from '../src/matching/matching-history.service';
import { MatchingPreferencesService } from '../src/matching/matching-preferences.service';

const testDatabaseUrl = process.env['DATABASE_TEST_URL'];
const describeWithDb = testDatabaseUrl ? describe : describe.skip;

class CaptureMailSender implements MailSender {
  messages: MailMessage[] = [];
  async send(message: MailMessage): Promise<void> {
    this.messages.push(message);
  }
}

function extractToken(actionUrl: string): string {
  const url = new URL(actionUrl);
  return url.searchParams.get('token') ?? '';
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

describeWithDb('Phase 04 Step 5 Services Integration (real PostgreSQL: milon_hobe_test)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let eligibility: MatchingEligibilityService;
  let history: MatchingHistoryService;
  const mailCapture = new CaptureMailSender();
  const origin = 'http://localhost:3000';

  const aliceEmail = 's5_alice@example.com';
  const aliceHandle = 's5_alice_01';
  const bobEmail = 's5_bob@example.com';
  const bobHandle = 's5_bob_01';
  const carolEmail = 's5_carol@example.com';
  const carolHandle = 's5_carol_01';
  const pass = 'quiet cedar horizon 2026';

  beforeAll(async () => {
    process.env['DATABASE_URL'] = testDatabaseUrl;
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
    const blocks = app.get(BlocksService);
    eligibility = new MatchingEligibilityService(prisma, blocks, new MatchingPreferencesService());
    history = new MatchingHistoryService(prisma);

    await prisma.user.deleteMany({
      where: { email: { in: [aliceEmail, bobEmail, carolEmail] } },
    });
  });

  afterAll(async () => {
    await prisma.user.deleteMany({
      where: { email: { in: [aliceEmail, bobEmail, carolEmail] } },
    });
    await app.close();
  });

  async function registerAndLogin(
    email: string,
    handle: string,
    displayName: string,
    country = 'BD',
  ) {
    await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .set('Origin', origin)
      .send({
        email,
        password: pass,
        handle,
        displayName,
        countryCode: country,
        preferredLanguage: 'en',
        dateOfBirth: '1997-04-12',
        acceptTerms: true,
        acceptPrivacyPolicy: true,
        confirmAge18Plus: true,
      })
      .expect(202);

    const verifyMsg = [...mailCapture.messages]
      .reverse()
      .find((m) => m.kind === 'EMAIL_VERIFICATION' && m.to === email);
    await request(app.getHttpServer())
      .post('/api/v1/auth/verify-email')
      .set('Origin', origin)
      .send({ token: extractToken(verifyMsg!.actionUrl) })
      .expect(200);

    const loginRes = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .set('Origin', origin)
      .send({ email, password: pass })
      .expect(200);

    return {
      userId: loginRes.body.userId as string,
      cookie: extractCookie(loginRes.headers, 'mh_session'),
      csrf: loginRes.body.csrfToken as string,
    };
  }

  it('keeps allowRandomMatching independent of HIDDEN visibility, evaluates pair eligibility, blocks, and retrieves isolated history', async () => {
    const alice = await registerAndLogin(aliceEmail, aliceHandle, 'Alice S5', 'BD');
    const bob = await registerAndLogin(bobEmail, bobHandle, 'Bob S5', 'JP');
    const carol = await registerAndLogin(carolEmail, carolHandle, 'Carol S5', 'BD');

    // Complete onboarding leaving profileVisibility strictly HIDDEN
    for (const user of [alice, bob, carol]) {
      await request(app.getHttpServer())
        .post('/api/v1/users/me/onboarding/complete')
        .set('Origin', origin)
        .set('Cookie', user.cookie)
        .set('X-CSRF-Token', user.csrf)
        .send({ profileVisibility: 'HIDDEN' })
        .expect(200);
    }

    // Default allowRandomMatching is false
    const initialPrefs = await request(app.getHttpServer())
      .get('/api/v1/users/me/preferences')
      .set('Cookie', alice.cookie)
      .expect(200);
    expect(initialPrefs.body.allowRandomMatching).toBe(false);
    expect(await eligibility.evaluateUserEligibility(alice.userId)).toEqual({
      eligible: false,
      reason: 'RANDOM_MATCHING_DISABLED',
    });

    // Enable allowRandomMatching WITHOUT changing profileVisibility (stays HIDDEN -> /profiles returns 404!)
    for (const user of [alice, bob, carol]) {
      const updated = await request(app.getHttpServer())
        .patch('/api/v1/users/me/preferences')
        .set('Origin', origin)
        .set('Cookie', user.cookie)
        .set('X-CSRF-Token', user.csrf)
        .send({ allowRandomMatching: true })
        .expect(200);
      expect(updated.body.allowRandomMatching).toBe(true);
    }
    await request(app.getHttpServer()).get(`/api/v1/profiles/${aliceHandle}`).expect(404);

    // Pair eligible across countries under globalDiscovery=true even though profiles are HIDDEN
    expect(await eligibility.evaluatePairEligibility(alice.userId, bob.userId)).toEqual({
      eligible: true,
    });

    // globalDiscovery=false + empty countries => same-country fallback only
    await request(app.getHttpServer())
      .patch('/api/v1/users/me/preferences')
      .set('Origin', origin)
      .set('Cookie', alice.cookie)
      .set('X-CSRF-Token', alice.csrf)
      .send({ globalDiscovery: false, preferredCountryCodes: [] })
      .expect(200);
    expect(await eligibility.evaluatePairEligibility(alice.userId, bob.userId)).toEqual({
      eligible: false,
      reason: 'PREFERENCES_INCOMPATIBLE',
    });
    expect(await eligibility.evaluatePairEligibility(alice.userId, carol.userId)).toEqual({
      eligible: true,
    });

    // Bidirectional block excludes Alice and Carol
    await request(app.getHttpServer())
      .post('/api/v1/blocks')
      .set('Origin', origin)
      .set('Cookie', carol.cookie)
      .set('X-CSRF-Token', carol.csrf)
      .send({ handle: aliceHandle })
      .expect(201);
    expect(await eligibility.evaluatePairEligibility(alice.userId, carol.userId)).toEqual({
      eligible: false,
      reason: 'BLOCKED',
    });

    // Active matching slot prevents eligibility
    const [minId, maxId] = [alice.userId, bob.userId].sort();
    const session = await prisma.matchingSession.create({
      data: {
        status: 'WAITING',
        userAId: alice.userId,
        expiresAt: new Date(Date.now() + 600_000),
      },
      select: { id: true },
    });
    await prisma.userActiveMatchingSlot.create({
      data: { userId: alice.userId, sessionId: session.id },
    });
    expect(await eligibility.evaluateUserEligibility(alice.userId)).toEqual({
      eligible: false,
      reason: 'ACTIVE_MATCH_SLOT_EXISTS',
    });
    await prisma.userActiveMatchingSlot.delete({ where: { userId: alice.userId } });

    // Seed a terminal paired session + history row and verify ownership/privacy/cursor isolation
    await prisma.matchingSession.update({
      where: { id: session.id },
      data: {
        userAId: minId!,
        userBId: maxId!,
        status: 'SKIPPED',
        matchedAt: new Date(),
        endedAt: new Date(),
        endedByUserId: alice.userId,
        endReason: 'USER_SKIPPED',
      },
    });
    const histRow = await prisma.matchingHistory.create({
      data: {
        sessionId: session.id,
        userAId: minId!,
        userBId: maxId!,
        outcome: 'SKIPPED',
        endedAt: new Date(),
        cooldownUntil: new Date(Date.now() + 3600_000),
      },
      select: { id: true },
    });

    const aliceHistory = await history.getHistoryForUser(alice.userId);
    expect(MatchingHistoryResponseSchema.safeParse(aliceHistory).success).toBe(true);
    expect(aliceHistory.items).toHaveLength(1);
    expect(aliceHistory.items[0]?.peerHandle).toBe(bobHandle);
    expect((aliceHistory.items[0] as Record<string, unknown>)['endedByUserId']).toBeUndefined();

    const bobHistory = await history.getHistoryForUser(bob.userId);
    expect(bobHistory.items).toHaveLength(1);
    expect(bobHistory.items[0]?.peerHandle).toBe(aliceHandle);

    // Carol sees zero history and cannot probe Alice's cursor
    const carolHistory = await history.getHistoryForUser(carol.userId);
    expect(carolHistory).toEqual({ items: [], nextCursor: null });
    await expect(history.getHistoryForUser(carol.userId, { cursor: histRow.id })).rejects.toThrow();
  });
});
