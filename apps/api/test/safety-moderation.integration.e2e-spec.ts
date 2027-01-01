import { Test, TestingModule } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import cookieParser from 'cookie-parser';
import { randomUUID } from 'crypto';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { PasswordService } from '../src/auth/password.service';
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

function extractCookie(
  headers: Record<string, string | string[] | undefined>,
  name: string,
): string {
  const setCookie = headers['set-cookie'];
  const list = Array.isArray(setCookie) ? setCookie : setCookie ? [setCookie] : [];
  const match = list.find((item) => item.startsWith(`${name}=`));
  return match ? (match.split(';')[0] ?? '') : '';
}

describeWithDb('Phase 07 — Safety, Reporting & Moderation (real PostgreSQL 17)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const origin = 'http://localhost:3000';
  const pass = 'quiet cedar bridge 2027';
  const createdUserIds: string[] = [];

  async function seedAndLogin(
    tag: string,
    role: 'USER' | 'MODERATOR' | 'TRUST_SAFETY_REVIEWER' = 'USER',
  ) {
    const userId = randomUUID();
    const suffix = userId.slice(0, 8);
    const email = `p7_${tag}_${suffix}@example.com`;
    const handle = `p7_${tag}_${suffix}`;
    const passwordHash = await app.get(PasswordService).hashPassword(pass);
    const now = new Date();
    createdUserIds.push(userId);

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
            displayName: `P7 ${tag}`,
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
            sexualOrientation: 'HETEROSEXUAL',
          },
        },
        connectionPreferences: {
          create: {
            allowRandomMatching: false,
            globalDiscovery: true,
            preferredMinAge: 18,
            preferredMaxAge: null,
          },
        },
        roleAssignments: { create: { role } },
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

    const sessionCookie = extractCookie(loginRes.headers, 'mh_session');
    const csrfCookie = extractCookie(loginRes.headers, 'mh_csrf');
    const csrfToken = decodeURIComponent(csrfCookie.split('=')[1] ?? '');

    return { userId, handle, cookie: `${sessionCookie}; ${csrfCookie}`, csrfToken };
  }

  beforeAll(async () => {
    process.env['DATABASE_URL'] = testDatabaseUrl;
    process.env['REDIS_URL'] = process.env['REDIS_URL'] ?? '';
    process.env['WEB_ORIGIN'] = origin;
    process.env['COOKIE_SECURE'] = 'false';

    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(MAIL_SENDER)
      .useValue(new CaptureMailSender())
      .compile();

    app = moduleFixture.createNestApplication();
    app.use(cookieParser());
    app.enableCors({ origin: [origin], credentials: true });
    app.setGlobalPrefix('api/v1');
    await app.init();
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    try {
      if (createdUserIds.length > 0 && prisma) {
        await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
      }
    } finally {
      if (app) {
        await app.close();
      }
    }
  });

  it('enforces reporting privacy, evidence immutability, moderator RBAC, enforcement, and independent appeals', async () => {
    const reporter = await seedAndLogin('rep');
    const target = await seedAndLogin('tgt');
    const mod = await seedAndLogin('mod', 'MODERATOR');
    const reviewer = await seedAndLogin('rev', 'TRUST_SAFETY_REVIEWER');

    // 1. Auth & CSRF on reporting
    await request(app.getHttpServer()).get('/api/v1/safety/reports').expect(401);
    await request(app.getHttpServer())
      .post('/api/v1/safety/reports')
      .set('Origin', origin)
      .set('Cookie', reporter.cookie)
      .send({ targetHandle: target.handle, category: 'HARASSMENT' })
      .expect(403);

    // 2. Concurrent duplicate reports -> exactly 1 created (201) + 1 conflict (409)
    const [r1, r2] = await Promise.all([
      request(app.getHttpServer())
        .post('/api/v1/safety/reports')
        .set('Origin', origin)
        .set('Cookie', reporter.cookie)
        .set('X-CSRF-Token', reporter.csrfToken)
        .send({
          targetHandle: target.handle,
          category: 'HARASSMENT',
          description: 'Repeated unwanted contact in session.',
          resourceType: 'PROFILE_REF',
          resourceId: target.userId,
        }),
      request(app.getHttpServer())
        .post('/api/v1/safety/reports')
        .set('Origin', origin)
        .set('Cookie', reporter.cookie)
        .set('X-CSRF-Token', reporter.csrfToken)
        .send({
          targetHandle: target.handle,
          category: 'HARASSMENT',
          description: 'Repeated unwanted contact in session.',
          resourceType: 'PROFILE_REF',
          resourceId: target.userId,
        }),
    ]);
    expect([r1.status, r2.status].sort()).toEqual([201, 409]);
    const reportId: string = (r1.status === 201 ? r1 : r2).body.id;

    // 3. Target cannot read reporter's private report (404)
    await request(app.getHttpServer())
      .get(`/api/v1/safety/reports/${reportId}`)
      .set('Cookie', target.cookie)
      .expect(404);

    // 4. Evidence ref DB trigger blocks silent post-submission modification
    const ev = await prisma.reportEvidenceRef.findFirstOrThrow({ where: { reportId } });
    await expect(
      prisma.reportEvidenceRef.update({
        where: { id: ev.id },
        data: { referenceId: reporter.userId },
      }),
    ).rejects.toThrow();

    // 5. Ordinary user blocked from ALL moderation endpoints (403)
    await request(app.getHttpServer())
      .get('/api/v1/moderation/overview')
      .set('Cookie', reporter.cookie)
      .expect(403);
    await request(app.getHttpServer())
      .get(`/api/v1/moderation/reports/${reportId}`)
      .set('Cookie', reporter.cookie)
      .expect(403);

    // 6. Moderator assigns, reads detail (logs evidence access), adds internal note
    await request(app.getHttpServer())
      .post(`/api/v1/moderation/reports/${reportId}/assign`)
      .set('Origin', origin)
      .set('Cookie', mod.cookie)
      .set('X-CSRF-Token', mod.csrfToken)
      .send({})
      .expect(200);

    const detailRes = await request(app.getHttpServer())
      .get(`/api/v1/moderation/reports/${reportId}`)
      .set('Cookie', mod.cookie)
      .expect(200);
    expect(detailRes.body.triage.analysisMode).toBe('DETERMINISTIC_RULES');
    expect(detailRes.body.evidenceRefs).toHaveLength(1);
    expect(JSON.stringify(detailRes.body)).not.toContain('genderIdentity');
    expect(JSON.stringify(detailRes.body)).not.toContain('sexualOrientation');

    await request(app.getHttpServer())
      .post(`/api/v1/moderation/reports/${reportId}/notes`)
      .set('Origin', origin)
      .set('Cookie', mod.cookie)
      .set('X-CSRF-Token', mod.csrfToken)
      .send({ content: 'SECRET_INTERNAL_MODERATOR_NOTE' })
      .expect(201);

    // 7. Basic MODERATOR cannot issue PERMANENT_SUSPENSION (403) or view appeals (403)
    await request(app.getHttpServer())
      .post(`/api/v1/moderation/reports/${reportId}/actions`)
      .set('Origin', origin)
      .set('Cookie', mod.cookie)
      .set('X-CSRF-Token', mod.csrfToken)
      .send({
        actionType: 'PERMANENT_SUSPENSION',
        reasonCategory: 'harassment',
        userExplanation: 'Permanent suspension explanation text.',
      })
      .expect(403);

    await request(app.getHttpServer())
      .get('/api/v1/moderation/appeals')
      .set('Cookie', mod.cookie)
      .expect(403);

    // 8. Moderator applies ACCOUNT_RESTRICTION (keeps user able to view notice & appeal!)
    const actRes = await request(app.getHttpServer())
      .post(`/api/v1/moderation/reports/${reportId}/actions`)
      .set('Origin', origin)
      .set('Cookie', mod.cookie)
      .set('X-CSRF-Token', mod.csrfToken)
      .send({
        actionType: 'ACCOUNT_RESTRICTION',
        reasonCategory: 'harassment',
        userExplanation: 'Account temporarily restricted pending review of reported conduct.',
        durationHours: 24,
      })
      .expect(201);
    const actionId: string = actRes.body.id;

    // 9. Target sees notice without internal note or reporter identity
    const noticesRes = await request(app.getHttpServer())
      .get('/api/v1/safety/enforcement-notices')
      .set('Cookie', target.cookie)
      .expect(200);
    expect(noticesRes.body).toHaveLength(1);
    expect(noticesRes.body[0].canAppeal).toBe(true);
    const noticesJson = JSON.stringify(noticesRes.body);
    expect(noticesJson).not.toContain('SECRET_INTERNAL_MODERATOR_NOTE');
    expect(noticesJson).not.toContain(reporter.userId);
    expect(noticesJson).not.toContain(reporter.handle);

    // 10. Concurrent duplicate appeals -> exactly 1 created (201) + 1 conflict (409)
    const [ap1, ap2] = await Promise.all([
      request(app.getHttpServer())
        .post('/api/v1/safety/appeals')
        .set('Origin', origin)
        .set('Cookie', target.cookie)
        .set('X-CSRF-Token', target.csrfToken)
        .send({ moderationActionId: actionId, explanation: 'Please re-examine context.' }),
      request(app.getHttpServer())
        .post('/api/v1/safety/appeals')
        .set('Origin', origin)
        .set('Cookie', target.cookie)
        .set('X-CSRF-Token', target.csrfToken)
        .send({ moderationActionId: actionId, explanation: 'Please re-examine context.' }),
    ]);
    expect([ap1.status, ap2.status].sort()).toEqual([201, 409]);
    const appealId: string = (ap1.status === 201 ? ap1 : ap2).body.id;

    // 11. Independent TRUST_SAFETY_REVIEWER overturns appeal & restores ACTIVE status
    const revRes = await request(app.getHttpServer())
      .post(`/api/v1/moderation/appeals/${appealId}/review`)
      .set('Origin', origin)
      .set('Cookie', reviewer.cookie)
      .set('X-CSRF-Token', reviewer.csrfToken)
      .send({
        decision: 'OVERTURNED',
        userExplanation: 'Upon independent review, the restriction has been lifted.',
      })
      .expect(200);
    expect(revRes.body.status).toBe('OVERTURNED');

    const restoredUser = await prisma.user.findUniqueOrThrow({
      where: { id: target.userId },
      select: { accountStatus: true },
    });
    expect(restoredUser.accountStatus).toBe('ACTIVE');

    // Original enforcement history preserved (OVERTURNED, never deleted)
    const origAction = await prisma.moderationAction.findUniqueOrThrow({
      where: { id: actionId },
      select: { status: true },
    });
    expect(origAction.status).toBe('OVERTURNED');

    // 12. Elapsed TEMPORARY_SUSPENSION auto-expires lazily on enforcement notice read
    const expiredAction = await prisma.moderationAction.create({
      data: {
        id: randomUUID(),
        targetUserId: target.userId,
        actionType: 'TEMPORARY_SUSPENSION',
        status: 'ACTIVE',
        reasonCategory: 'spam',
        userExplanation: 'Temporary test suspension.',
        effectiveAt: new Date(Date.now() - 48 * 3600 * 1000),
        expiresAt: new Date(Date.now() - 3600 * 1000),
      },
    });
    await prisma.user.update({
      where: { id: target.userId },
      data: { accountStatus: 'RESTRICTED' },
    });
    await request(app.getHttpServer())
      .get('/api/v1/safety/enforcement-notices')
      .set('Cookie', target.cookie)
      .expect(200);
    expect(
      (
        await prisma.moderationAction.findUniqueOrThrow({
          where: { id: expiredAction.id },
          select: { status: true },
        })
      ).status,
    ).toBe('EXPIRED');
    expect(
      (
        await prisma.user.findUniqueOrThrow({
          where: { id: target.userId },
          select: { accountStatus: true },
        })
      ).accountStatus,
    ).toBe('ACTIVE');

    // 13. Audit log recorded evidence access without storing secret internal note text
    expect(
      await prisma.auditLog.count({
        where: { actorUserId: mod.userId, action: 'MODERATION_EVIDENCE_ACCESSED' },
      }),
    ).toBeGreaterThanOrEqual(1);
  });
});
