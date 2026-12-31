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

describeWithDb('Authentication & Privacy Integration (real PostgreSQL: milon_hobe_test)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const mailCapture = new CaptureMailSender();
  const origin = 'http://localhost:3000';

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
    await prisma.auditLog.deleteMany();
    await prisma.session.deleteMany();
    await prisma.authToken.deleteMany();
    await prisma.userConsent.deleteMany();
    await prisma.userRoleAssignment.deleteMany();
    await prisma.userPrivateAttributes.deleteMany();
    await prisma.userProfile.deleteMany();
    await prisma.user.deleteMany();
  });

  afterAll(async () => {
    await app.close();
  });

  it('rejects underage registration and mass-assigned privileged role', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .set('Origin', origin)
      .send({
        email: 'minor@example.com',
        password: 'a very strong passphrase 2026',
        handle: 'minor_user',
        displayName: 'Minor',
        countryCode: 'BD',
        preferredLanguage: 'en',
        dateOfBirth: '2015-01-01',
        acceptTerms: true,
        acceptPrivacyPolicy: true,
        confirmAge18Plus: true,
      })
      .expect(400);

    await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .set('Origin', origin)
      .send({
        email: 'escalate@example.com',
        password: 'a very strong passphrase 2026',
        handle: 'esc_user',
        displayName: 'Esc',
        countryCode: 'BD',
        preferredLanguage: 'en',
        dateOfBirth: '1998-01-01',
        role: 'SUPER_ADMIN',
        acceptTerms: true,
        acceptPrivacyPolicy: true,
        confirmAge18Plus: true,
      })
      .expect(400);
  });

  it('registers, prevents email enumeration, verifies email, logs in, enforces CSRF, isolates privacy, and resets password revoking all sessions', async () => {
    const email = 'alice.integration@example.com';
    const password = 'quiet lantern river 2026';

    const reg1 = await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .set('Origin', origin)
      .send({
        email,
        password,
        handle: 'alice_int_01',
        displayName: 'Alice',
        countryCode: 'BD',
        preferredLanguage: 'bn',
        dateOfBirth: '1997-04-12',
        genderIdentity: 'WOMAN',
        sexualOrientation: 'BISEXUAL',
        acceptTerms: true,
        acceptPrivacyPolicy: true,
        confirmAge18Plus: true,
      })
      .expect(202);

    // Duplicate email returns identical anti-enumeration response.
    const regDup = await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .set('Origin', origin)
      .send({
        email,
        password,
        handle: 'alice_int_02',
        displayName: 'Alice 2',
        countryCode: 'BD',
        preferredLanguage: 'en',
        dateOfBirth: '1997-04-12',
        acceptTerms: true,
        acceptPrivacyPolicy: true,
        confirmAge18Plus: true,
      })
      .expect(202);
    expect(regDup.body.message).toBe(reg1.body.message);

    // Verify email using single-use token (replay must fail).
    const verifyMsg = mailCapture.messages.find((m) => m.kind === 'EMAIL_VERIFICATION');
    expect(verifyMsg).toBeDefined();
    const verifyToken = extractToken(verifyMsg!.actionUrl);
    await request(app.getHttpServer())
      .post('/api/v1/auth/verify-email')
      .set('Origin', origin)
      .send({ token: verifyToken })
      .expect(200);
    await request(app.getHttpServer())
      .post('/api/v1/auth/verify-email')
      .set('Origin', origin)
      .send({ token: verifyToken })
      .expect(400);

    // Login issues HttpOnly cookie + CSRF token.
    const loginRes = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .set('Origin', origin)
      .send({ email, password })
      .expect(200);
    const sessionCookie = extractCookie(loginRes.headers, 'mh_session');
    const csrfToken = loginRes.body.csrfToken as string;
    expect(sessionCookie).toContain('mh_session=');
    expect(csrfToken).toBeTruthy();
    expect(loginRes.body.roles).toEqual(['USER']);

    // CSRF rejection without header.
    await request(app.getHttpServer())
      .patch('/api/v1/users/me/profile')
      .set('Origin', origin)
      .set('Cookie', sessionCookie)
      .send({ bio: 'Blocked without CSRF' })
      .expect(403);

    // Profile remains HIDDEN by default before onboarding completion (no public leak).
    await request(app.getHttpServer()).get('/api/v1/profiles/alice_int_01').expect(404);

    // Forgot & reset password consumes token atomically and revokes existing session.
    await request(app.getHttpServer())
      .post('/api/v1/auth/forgot-password')
      .set('Origin', origin)
      .send({ email })
      .expect(202);
    const resetMsg = [...mailCapture.messages].reverse().find((m) => m.kind === 'PASSWORD_RESET');
    expect(resetMsg).toBeDefined();
    const resetToken = extractToken(resetMsg!.actionUrl);

    await request(app.getHttpServer())
      .post('/api/v1/auth/reset-password')
      .set('Origin', origin)
      .send({ token: resetToken, newPassword: 'new harbor breeze melody 2026' })
      .expect(200);
    // Token replay must fail.
    await request(app.getHttpServer())
      .post('/api/v1/auth/reset-password')
      .set('Origin', origin)
      .send({ token: resetToken, newPassword: 'another harbor breeze 2026' })
      .expect(400);
    // Previous session must now be revoked.
    await request(app.getHttpServer())
      .get('/api/v1/auth/me')
      .set('Cookie', sessionCookie)
      .expect(401);
  });

  it('verifies readiness probe, valid CSRF updates, IDOR session isolation, logout, lockout, and PostgreSQL constraints', async () => {
    // 1. Readiness probe confirms live PostgreSQL connection.
    const readyRes = await request(app.getHttpServer()).get('/api/v1/health/ready').expect(200);
    expect(readyRes.body.status).toBe('ready');
    expect(readyRes.body.database).toBe('up');

    // 2. Register & verify a second user (Bob) to test cross-user session IDOR protection.
    const bobEmail = 'bob.integration@example.com';
    const bobPassword = 'calm ocean horizon 2026';
    await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .set('Origin', origin)
      .send({
        email: bobEmail,
        password: bobPassword,
        handle: 'bob_int_01',
        displayName: 'Bob',
        countryCode: 'BD',
        preferredLanguage: 'en',
        dateOfBirth: '1996-08-20',
        acceptTerms: true,
        acceptPrivacyPolicy: true,
        confirmAge18Plus: true,
      })
      .expect(202);
    const bobVerifyMsg = [...mailCapture.messages]
      .reverse()
      .find((m) => m.kind === 'EMAIL_VERIFICATION');
    await request(app.getHttpServer())
      .post('/api/v1/auth/verify-email')
      .set('Origin', origin)
      .send({ token: extractToken(bobVerifyMsg!.actionUrl) })
      .expect(200);

    // 3. Log in as Alice (with her reset password) and Bob.
    const aliceLogin = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .set('Origin', origin)
      .send({
        email: 'alice.integration@example.com',
        password: 'new harbor breeze melody 2026',
      })
      .expect(200);
    const aliceCookie = extractCookie(aliceLogin.headers, 'mh_session');
    const aliceCsrf = aliceLogin.body.csrfToken as string;

    const bobLogin = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .set('Origin', origin)
      .send({ email: bobEmail, password: bobPassword })
      .expect(200);
    const bobCookie = extractCookie(bobLogin.headers, 'mh_session');
    const bobCsrf = bobLogin.body.csrfToken as string;

    // 4. Valid CSRF allows updating Alice's profile and private attributes independently.
    await request(app.getHttpServer())
      .patch('/api/v1/users/me/profile')
      .set('Origin', origin)
      .set('Cookie', aliceCookie)
      .set('X-CSRF-Token', aliceCsrf)
      .send({ bio: 'Hello from integration test' })
      .expect(200);

    await request(app.getHttpServer())
      .patch('/api/v1/users/me/private-attributes')
      .set('Origin', origin)
      .set('Cookie', aliceCookie)
      .set('X-CSRF-Token', aliceCsrf)
      .send({ genderIdentity: 'WOMAN', sexualOrientation: 'PREFER_NOT_TO_SAY' })
      .expect(200);

    // Profile stays HIDDEN until onboarding completes and user explicitly chooses visibility.
    await request(app.getHttpServer()).get('/api/v1/profiles/alice_int_01').expect(404);

    // 5. IDOR protection: Bob cannot revoke Alice's session.
    const aliceSessions = await request(app.getHttpServer())
      .get('/api/v1/users/me/sessions')
      .set('Cookie', aliceCookie)
      .expect(200);
    const aliceSessionId = aliceSessions.body[0].id as string;

    await request(app.getHttpServer())
      .delete(`/api/v1/users/me/sessions/${aliceSessionId}`)
      .set('Origin', origin)
      .set('Cookie', bobCookie)
      .set('X-CSRF-Token', bobCsrf)
      .expect(404);

    // Alice's session remains active until she logs out.
    await request(app.getHttpServer())
      .get('/api/v1/auth/me')
      .set('Cookie', aliceCookie)
      .expect(200);

    await request(app.getHttpServer())
      .post('/api/v1/auth/logout')
      .set('Origin', origin)
      .set('Cookie', aliceCookie)
      .set('X-CSRF-Token', aliceCsrf)
      .expect(200);

    await request(app.getHttpServer())
      .get('/api/v1/auth/me')
      .set('Cookie', aliceCookie)
      .expect(401);

    // 6. Account lockout after 5 consecutive failed logins.
    for (let i = 0; i < 5; i += 1) {
      await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .set('Origin', origin)
        .send({ email: bobEmail, password: 'wrong password guess' })
        .expect(401);
    }
    // Even the correct password is rejected while locked.
    await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .set('Origin', origin)
      .send({ email: bobEmail, password: bobPassword })
      .expect(401);

    // 7. Database CHECK constraint & partial unique index enforcement.
    await expect(
      prisma.$executeRaw`
        INSERT INTO "users" ("id", "email", "password_hash", "updated_at")
        VALUES (gen_random_uuid(), 'UPPER@EXAMPLE.COM', 'hash', NOW())
      `,
    ).rejects.toThrow();

    const bobUser = await prisma.user.findUnique({
      where: { email: bobEmail },
      select: { id: true },
    });
    await expect(
      prisma.userRoleAssignment.create({
        data: { userId: bobUser!.id, role: 'USER' },
      }),
    ).rejects.toThrow();
  });
});
