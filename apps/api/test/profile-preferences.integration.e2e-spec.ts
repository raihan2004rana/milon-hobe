import { Test, TestingModule } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/database/prisma.service';
import { MAIL_SENDER, type MailMessage, type MailSender } from '../src/mail/mail-sender.interface';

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

describeWithDb('Phase 03 Profile, Preferences & Visibility Integration (milon_hobe_test)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const mailCapture = new CaptureMailSender();
  const origin = 'http://localhost:3000';

  const aliceEmail = 'p3_alice@example.com';
  const aliceHandle = 'p3_alice_01';
  const bobEmail = 'p3_bob@example.com';
  const bobHandle = 'p3_bob_01';
  const pass = 'quiet cedar melody 2026';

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

    // Clean only Phase 03 test users (leave curated interests intact).
    await prisma.user.deleteMany({
      where: { email: { in: [aliceEmail, bobEmail] } },
    });
  });

  afterAll(async () => {
    await prisma.user.deleteMany({
      where: { email: { in: [aliceEmail, bobEmail] } },
    });
    await app.close();
  });

  async function registerAndLogin(email: string, handle: string, displayName: string) {
    await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .set('Origin', origin)
      .send({
        email,
        password: pass,
        handle,
        displayName,
        countryCode: 'BD',
        preferredLanguage: 'en',
        dateOfBirth: '1997-06-10',
        genderIdentity: 'WOMAN',
        sexualOrientation: 'BISEXUAL',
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

  it('enforces interests catalog, handle check, consent gate, onboarding default HIDDEN, visibility matrix, and PostgreSQL constraints', async () => {
    // 1. Seeded curated interest catalog is accessible and populated.
    const catalog = await request(app.getHttpServer()).get('/api/v1/interests').expect(200);
    expect(catalog.body.length).toBe(40);

    // 2. Register and log in Alice & Bob.
    const alice = await registerAndLogin(aliceEmail, aliceHandle, 'Alice P3');
    const bob = await registerAndLogin(bobEmail, bobHandle, 'Bob P3');

    // 3. Handle availability check.
    const taken = await request(app.getHttpServer())
      .get(`/api/v1/profiles/check-handle?handle=${aliceHandle}`)
      .expect(200);
    expect(taken.body).toEqual({ available: false });
    const free = await request(app.getHttpServer())
      .get('/api/v1/profiles/check-handle?handle=available_handle_99')
      .expect(200);
    expect(free.body).toEqual({ available: true });

    // 4. Cannot set PUBLIC before completing onboarding.
    await request(app.getHttpServer())
      .patch('/api/v1/users/me/visibility')
      .set('Origin', origin)
      .set('Cookie', alice.cookie)
      .set('X-CSRF-Token', alice.csrf)
      .send({ profileVisibility: 'PUBLIC' })
      .expect(400);

    // 5. Interests: invalid slug fails atomically; valid slugs save cleanly.
    await request(app.getHttpServer())
      .put('/api/v1/users/me/interests')
      .set('Origin', origin)
      .set('Cookie', alice.cookie)
      .set('X-CSRF-Token', alice.csrf)
      .send({ slugs: ['hiking', 'not_a_real_interest'] })
      .expect(400);
    const savedInterests = await request(app.getHttpServer())
      .put('/api/v1/users/me/interests')
      .set('Origin', origin)
      .set('Cookie', alice.cookie)
      .set('X-CSRF-Token', alice.csrf)
      .send({ slugs: ['hiking', 'photography'] })
      .expect(200);
    expect(savedInterests.body.length).toBe(2);

    // 6. Languages: syncs UserProfile.preferredLanguage to primary.
    await request(app.getHttpServer())
      .put('/api/v1/users/me/languages')
      .set('Origin', origin)
      .set('Cookie', alice.cookie)
      .set('X-CSRF-Token', alice.csrf)
      .send({
        languages: [
          { languageCode: 'bn', proficiency: 'NATIVE', isPrimary: true },
          { languageCode: 'en', proficiency: 'FLUENT', isPrimary: false },
        ],
      })
      .expect(200);
    const ownProfile = await request(app.getHttpServer())
      .get('/api/v1/users/me/profile')
      .set('Cookie', alice.cookie)
      .expect(200);
    expect(ownProfile.body.preferredLanguage).toBe('bn');

    // 7. Consent gate: enabling sensitive attributes for matching requires active MATCHING_DATA_USE consent.
    await request(app.getHttpServer())
      .patch('/api/v1/users/me/private-attributes')
      .set('Origin', origin)
      .set('Cookie', alice.cookie)
      .set('X-CSRF-Token', alice.csrf)
      .send({ useOrientationForMatching: true })
      .expect(400);
    await request(app.getHttpServer())
      .post('/api/v1/users/me/consents')
      .set('Origin', origin)
      .set('Cookie', alice.cookie)
      .set('X-CSRF-Token', alice.csrf)
      .send({
        consentType: 'MATCHING_DATA_USE',
        policyVersion: '2026-12-v1',
        granted: true,
      })
      .expect(201);
    await request(app.getHttpServer())
      .patch('/api/v1/users/me/private-attributes')
      .set('Origin', origin)
      .set('Cookie', alice.cookie)
      .set('X-CSRF-Token', alice.csrf)
      .send({ useOrientationForMatching: true })
      .expect(200);

    // 8. Connection preferences enforce 18+ default and update cleanly.
    const defaultPrefs = await request(app.getHttpServer())
      .get('/api/v1/users/me/preferences')
      .set('Cookie', alice.cookie)
      .expect(200);
    expect(defaultPrefs.body.preferredMinAge).toBe(18);
    expect(defaultPrefs.body.preferredMaxAge).toBeNull();

    // 9. Completing onboarding defaults to HIDDEN (never auto-exposes profile).
    const completed = await request(app.getHttpServer())
      .post('/api/v1/users/me/onboarding/complete')
      .set('Origin', origin)
      .set('Cookie', alice.cookie)
      .set('X-CSRF-Token', alice.csrf)
      .send({})
      .expect(200);
    expect(completed.body.profileVisibility).toBe('HIDDEN');
    expect(completed.body.isDiscoverable).toBe(false);
    await request(app.getHttpServer()).get(`/api/v1/profiles/${aliceHandle}`).expect(404);
    await request(app.getHttpServer())
      .get(`/api/v1/profiles/${aliceHandle}`)
      .set('Cookie', bob.cookie)
      .expect(404);

    // 10. SIGNED_IN_ONLY: 404 anonymous, 200 signed-in member (zero private fields).
    await request(app.getHttpServer())
      .patch('/api/v1/users/me/visibility')
      .set('Origin', origin)
      .set('Cookie', alice.cookie)
      .set('X-CSRF-Token', alice.csrf)
      .send({ profileVisibility: 'SIGNED_IN_ONLY' })
      .expect(200);
    await request(app.getHttpServer()).get(`/api/v1/profiles/${aliceHandle}`).expect(404);
    const memberView = await request(app.getHttpServer())
      .get(`/api/v1/profiles/${aliceHandle}`)
      .set('Cookie', bob.cookie)
      .expect(200);
    expect(memberView.body.handle).toBe(aliceHandle);
    expect(memberView.body.email).toBeUndefined();
    expect(memberView.body.dateOfBirth).toBeUndefined();
    expect(memberView.body.genderIdentity).toBeUndefined();
    expect(memberView.body.sexualOrientation).toBeUndefined();
    expect(memberView.body.userId).toBeUndefined();

    // 11. PUBLIC with field toggles hidden omits country, bio, interests.
    await request(app.getHttpServer())
      .patch('/api/v1/users/me/visibility')
      .set('Origin', origin)
      .set('Cookie', alice.cookie)
      .set('X-CSRF-Token', alice.csrf)
      .send({
        profileVisibility: 'PUBLIC',
        showCountry: false,
        showBio: false,
        showInterests: false,
      })
      .expect(200);
    const publicView = await request(app.getHttpServer())
      .get(`/api/v1/profiles/${aliceHandle}`)
      .expect(200);
    expect(publicView.body).toEqual({
      handle: aliceHandle,
      displayName: 'Alice P3',
      preferredLanguage: 'bn',
    });

    // 12. PostgreSQL CHECK constraints & partial unique index enforcement.
    await expect(
      prisma.$executeRaw`
        UPDATE "user_connection_preferences"
        SET "preferred_min_age" = 17
        WHERE "user_id" = ${alice.userId}::uuid
      `,
    ).rejects.toThrow();

    await expect(
      prisma.$executeRaw`
        UPDATE "user_connection_preferences"
        SET "preferred_min_age" = 30, "preferred_max_age" = 20
        WHERE "user_id" = ${alice.userId}::uuid
      `,
    ).rejects.toThrow();

    await expect(
      prisma.userLanguage.create({
        data: {
          userId: alice.userId,
          languageCode: 'ja',
          proficiency: 'BASIC',
          isPrimary: true,
        },
      }),
    ).rejects.toThrow();
  });
});
