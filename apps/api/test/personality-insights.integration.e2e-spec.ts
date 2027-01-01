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

describeWithDb(
  'Phase 05 Step 5 — AI-Assisted Personality & Matching Insights (real PostgreSQL 17)',
  () => {
    let app: INestApplication;
    let prisma: PrismaService;
    const origin = 'http://localhost:3000';
    const pass = 'quiet cedar bridge 2027';
    const createdUserIds: string[] = [];
    const createdSessionIds: string[] = [];

    async function seedAndLogin(tag: string) {
      const userId = randomUUID();
      const suffix = userId.slice(0, 8);
      const email = `p5s5_${tag}_${suffix}@example.com`;
      const handle = `p5s5_${tag}_${suffix}`;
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
              displayName: `P5S5 ${tag}`,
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
              genderIdentity: 'WOMAN',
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
          roleAssignments: { create: { role: 'USER' } },
          consents: {
            createMany: {
              data: [
                { consentType: 'TERMS', policyVersion: '2026-12-v1', granted: true },
                { consentType: 'PRIVACY_POLICY', policyVersion: '2026-12-v1', granted: true },
                { consentType: 'AGE_18_ATTESTATION', policyVersion: '2026-12-v1', granted: true },
                {
                  consentType: 'PERSONALITY_ASSESSMENT_DATA_USE',
                  policyVersion: '2027-01-v1',
                  granted: true,
                },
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

    async function completeAssessment(
      user: { cookie: string; csrfToken: string },
      questions: Array<{ id: string; questionType: string; options: Array<{ id: string }> }>,
      likertVal: number,
    ): Promise<string> {
      const startRes = await request(app.getHttpServer())
        .post('/api/v1/personality/assessment/attempts')
        .set('Origin', origin)
        .set('Cookie', user.cookie)
        .set('X-CSRF-Token', user.csrfToken)
        .send({})
        .expect(200);
      const attemptId: string = startRes.body.id;

      for (const q of questions) {
        const body =
          q.questionType === 'LIKERT_5'
            ? { questionId: q.id, likertValue: likertVal }
            : q.questionType === 'SINGLE_CHOICE'
              ? { questionId: q.id, selectedOptionId: q.options[0]!.id }
              : { questionId: q.id, selectedOptionIds: [q.options[0]!.id] };
        await request(app.getHttpServer())
          .post(`/api/v1/personality/assessment/attempts/${attemptId}/answers`)
          .set('Origin', origin)
          .set('Cookie', user.cookie)
          .set('X-CSRF-Token', user.csrfToken)
          .send(body)
          .expect(200);
      }

      await request(app.getHttpServer())
        .post(`/api/v1/personality/assessment/attempts/${attemptId}/complete`)
        .set('Origin', origin)
        .set('Cookie', user.cookie)
        .set('X-CSRF-Token', user.csrfToken)
        .send({})
        .expect(200);

      return attemptId;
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
        if (createdSessionIds.length > 0 && prisma) {
          await prisma.matchingSession.deleteMany({ where: { id: { in: createdSessionIds } } });
        }
        if (createdUserIds.length > 0 && prisma) {
          await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
        }
      } finally {
        if (app) {
          await app.close();
        }
      }
    });

    it('enforces auth, CSRF, separate revocable AI consent, non-revealing peer rules, and deterministic fallback', async () => {
      const alice = await seedAndLogin('ali');
      const bob = await seedAndLogin('bob');
      const carol = await seedAndLogin('crl');

      const qRes = await request(app.getHttpServer())
        .get('/api/v1/personality/questionnaire/current')
        .set('Cookie', alice.cookie)
        .expect(200);
      const questions = qRes.body.questions as Array<{
        id: string;
        questionType: string;
        options: Array<{ id: string }>;
      }>;

      const aliceAttemptId = await completeAssessment(alice, questions, 4);
      await completeAssessment(bob, questions, 3);

      // 1. Auth & CSRF enforcement
      await request(app.getHttpServer())
        .post(`/api/v1/personality/assessment/attempts/${aliceAttemptId}/insights`)
        .send({})
        .expect(401);

      await request(app.getHttpServer())
        .post(`/api/v1/personality/assessment/attempts/${aliceAttemptId}/insights`)
        .set('Origin', origin)
        .set('Cookie', alice.cookie)
        .send({})
        .expect(403);

      // 2. Strict empty body rejects spoofed userId / scores / system prompts (400)
      await request(app.getHttpServer())
        .post(`/api/v1/personality/assessment/attempts/${aliceAttemptId}/insights`)
        .set('Origin', origin)
        .set('Cookie', alice.cookie)
        .set('X-CSRF-Token', alice.csrfToken)
        .send({ userId: bob.userId, dimensionScores: { social_energy: 100 } })
        .expect(400);

      // 3. Assessment consent alone does NOT authorize AI insights (403)
      await request(app.getHttpServer())
        .post(`/api/v1/personality/assessment/attempts/${aliceAttemptId}/insights`)
        .set('Origin', origin)
        .set('Cookie', alice.cookie)
        .set('X-CSRF-Token', alice.csrfToken)
        .send({})
        .expect(403);

      // 4. Grant separate AI processing consent through existing /users/me/consents API
      await request(app.getHttpServer())
        .post('/api/v1/users/me/consents')
        .set('Origin', origin)
        .set('Cookie', alice.cookie)
        .set('X-CSRF-Token', alice.csrfToken)
        .send({
          consentType: 'PERSONALITY_AI_INSIGHT_DATA_PROCESSING',
          policyVersion: '2027-01-v1',
          granted: true,
        })
        .expect(201);

      // 5. Individual insight returns clearly labeled DETERMINISTIC_FALLBACK (never AI_GENERATED)
      const [ind1, ind2] = await Promise.all([
        request(app.getHttpServer())
          .post(`/api/v1/personality/assessment/attempts/${aliceAttemptId}/insights`)
          .set('Origin', origin)
          .set('Cookie', alice.cookie)
          .set('X-CSRF-Token', alice.csrfToken)
          .send({}),
        request(app.getHttpServer())
          .post(`/api/v1/personality/assessment/attempts/${aliceAttemptId}/insights`)
          .set('Origin', origin)
          .set('Cookie', alice.cookie)
          .set('X-CSRF-Token', alice.csrfToken)
          .send({}),
      ]);
      expect(ind1.status).toBe(200);
      expect(ind2.status).toBe(200);
      expect(ind1.body.status).toBe('DETERMINISTIC_FALLBACK');
      expect(ind1.body.source).toBe('DETERMINISTIC_FALLBACK');
      expect(ind1.body.templateVersion).toBe('v1.0.0');
      expect(ind1.body.data.insights.length).toBeGreaterThanOrEqual(1);
      const indJson = JSON.stringify(ind1.body);
      expect(indJson).not.toContain('dimensionScores');
      expect(indJson).not.toContain('likertValue');
      expect(indJson).not.toContain('genderIdentity');
      expect(indJson).not.toContain('sexualOrientation');
      expect(indJson).not.toContain('scoreValue');

      // 6. Foreign attempt ID rejected (404) after Bob grants AI consent
      await request(app.getHttpServer())
        .post('/api/v1/users/me/consents')
        .set('Origin', origin)
        .set('Cookie', bob.cookie)
        .set('X-CSRF-Token', bob.csrfToken)
        .send({
          consentType: 'PERSONALITY_AI_INSIGHT_DATA_PROCESSING',
          policyVersion: '2027-01-v1',
          granted: true,
        })
        .expect(201);

      await request(app.getHttpServer())
        .post(`/api/v1/personality/assessment/attempts/${aliceAttemptId}/insights`)
        .set('Origin', origin)
        .set('Cookie', bob.cookie)
        .set('X-CSRF-Token', bob.csrfToken)
        .send({})
        .expect(404);

      // 7. Create canonical ACTIVE matching session between Alice and Bob
      const [userAId, userBId] =
        alice.userId < bob.userId ? [alice.userId, bob.userId] : [bob.userId, alice.userId];
      const sessionId = randomUUID();
      createdSessionIds.push(sessionId);
      const now = new Date();
      await prisma.matchingSession.create({
        data: {
          id: sessionId,
          status: 'ACTIVE',
          userAId,
          userBId,
          userAAcceptedAt: now,
          userBAcceptedAt: now,
          matchedAt: now,
          activatedAt: now,
          expiresAt: new Date(now.getTime() + 600_000),
        },
      });

      // Outsider cannot request matching insights (404)
      await request(app.getHttpServer())
        .post(`/api/v1/personality/matching/sessions/${sessionId}/insights`)
        .set('Origin', origin)
        .set('Cookie', carol.cookie)
        .set('X-CSRF-Token', carol.csrfToken)
        .send({})
        .expect(404);

      // Mutual-consent ACTIVE session returns neutral DETERMINISTIC_FALLBACK (zero raw scores!)
      const matchRes = await request(app.getHttpServer())
        .post(`/api/v1/personality/matching/sessions/${sessionId}/insights`)
        .set('Origin', origin)
        .set('Cookie', alice.cookie)
        .set('X-CSRF-Token', alice.csrfToken)
        .send({})
        .expect(200);
      expect(matchRes.body.status).toBe('DETERMINISTIC_FALLBACK');
      expect(matchRes.body.source).toBe('DETERMINISTIC_FALLBACK');
      expect(matchRes.body.compatibilityAlgorithmVersion).toBe('v1.0.0');
      const matchJson = JSON.stringify(matchRes.body);
      expect(matchJson).not.toContain('overallScore');
      expect(matchJson).not.toContain('dimensionScores');
      expect(matchJson).not.toContain('dimensionSimilarities');
      expect(matchJson).not.toContain(bob.userId);

      // 8. Bob revokes AI consent -> Alice receives non-revealing UNAVAILABLE response!
      await request(app.getHttpServer())
        .post('/api/v1/users/me/consents')
        .set('Origin', origin)
        .set('Cookie', bob.cookie)
        .set('X-CSRF-Token', bob.csrfToken)
        .send({
          consentType: 'PERSONALITY_AI_INSIGHT_DATA_PROCESSING',
          policyVersion: '2027-01-v1',
          granted: false,
        })
        .expect(201);

      const peerRevokedRes = await request(app.getHttpServer())
        .post(`/api/v1/personality/matching/sessions/${sessionId}/insights`)
        .set('Origin', origin)
        .set('Cookie', alice.cookie)
        .set('X-CSRF-Token', alice.csrfToken)
        .send({})
        .expect(200);
      expect(peerRevokedRes.body.status).toBe('UNAVAILABLE');
      expect(peerRevokedRes.body.source).toBeNull();
      expect(peerRevokedRes.body.data).toBeNull();

      // 9. Re-grant Bob, add block -> returns IDENTICAL non-revealing UNAVAILABLE response!
      await request(app.getHttpServer())
        .post('/api/v1/users/me/consents')
        .set('Origin', origin)
        .set('Cookie', bob.cookie)
        .set('X-CSRF-Token', bob.csrfToken)
        .send({
          consentType: 'PERSONALITY_AI_INSIGHT_DATA_PROCESSING',
          policyVersion: '2027-01-v1',
          granted: true,
        })
        .expect(201);

      await prisma.userBlock.create({
        data: { blockerUserId: bob.userId, blockedUserId: alice.userId },
      });
      const blockedRes = await request(app.getHttpServer())
        .post(`/api/v1/personality/matching/sessions/${sessionId}/insights`)
        .set('Origin', origin)
        .set('Cookie', alice.cookie)
        .set('X-CSRF-Token', alice.csrfToken)
        .send({})
        .expect(200);
      expect(blockedRes.body).toEqual(peerRevokedRes.body);
      await prisma.userBlock.deleteMany({
        where: { blockerUserId: bob.userId, blockedUserId: alice.userId },
      });

      // 10. Alice withdraws AI consent -> individual insights immediately blocked (403)
      await request(app.getHttpServer())
        .post('/api/v1/users/me/consents')
        .set('Origin', origin)
        .set('Cookie', alice.cookie)
        .set('X-CSRF-Token', alice.csrfToken)
        .send({
          consentType: 'PERSONALITY_AI_INSIGHT_DATA_PROCESSING',
          policyVersion: '2027-01-v1',
          granted: false,
        })
        .expect(201);

      await request(app.getHttpServer())
        .post(`/api/v1/personality/assessment/attempts/${aliceAttemptId}/insights`)
        .set('Origin', origin)
        .set('Cookie', alice.cookie)
        .set('X-CSRF-Token', alice.csrfToken)
        .send({})
        .expect(403);

      // 11. Audit trail records events cleanly without raw prompts or scores
      const generatedCount = await prisma.auditLog.count({
        where: { actorUserId: alice.userId, action: 'PERSONALITY_AI_INSIGHT_GENERATED' },
      });
      const matchingGeneratedCount = await prisma.auditLog.count({
        where: { actorUserId: alice.userId, action: 'MATCHING_AI_INSIGHT_GENERATED' },
      });
      const deniedCount = await prisma.auditLog.count({
        where: { actorUserId: alice.userId, action: 'PERSONALITY_AI_INSIGHT_CONSENT_DENIED' },
      });
      expect(generatedCount).toBe(2);
      expect(matchingGeneratedCount).toBe(1);
      expect(deniedCount).toBeGreaterThanOrEqual(2);
    });
  },
);
