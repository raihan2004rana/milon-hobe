import { Test, TestingModule } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import cookieParser from 'cookie-parser';
import { randomUUID } from 'crypto';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { PasswordService } from '../src/auth/password.service';
import { PrismaService } from '../src/database/prisma.service';
import { MAIL_SENDER, type MailMessage, type MailSender } from '../src/mail/mail-sender.interface';
import { PersonalityCompatibilityService } from '../src/personality/personality-compatibility.service';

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
  'Phase 05 Steps 1–2 — Questionnaire & Answer Management (real PostgreSQL 17)',
  () => {
    let app: INestApplication;
    let prisma: PrismaService;
    const mailCapture = new CaptureMailSender();
    const origin = 'http://localhost:3000';
    const pass = 'quiet cedar bridge 2027';
    const createdUserIds: string[] = [];

    async function seedAndLogin(tag: string, withPersonalityConsent: boolean) {
      const userId = randomUUID();
      const suffix = userId.slice(0, 8);
      const email = `p5s2_${tag}_${suffix}@example.com`;
      const handle = `p5s2_${tag}_${suffix}`;
      const passwordHash = await app.get(PasswordService).hashPassword(pass);
      const now = new Date();
      createdUserIds.push(userId);

      const consentRows: Array<{
        consentType:
          'TERMS' | 'PRIVACY_POLICY' | 'AGE_18_ATTESTATION' | 'PERSONALITY_ASSESSMENT_DATA_USE';
        policyVersion: string;
        granted: boolean;
      }> = [
        { consentType: 'TERMS', policyVersion: '2026-12-v1', granted: true },
        { consentType: 'PRIVACY_POLICY', policyVersion: '2026-12-v1', granted: true },
        { consentType: 'AGE_18_ATTESTATION', policyVersion: '2026-12-v1', granted: true },
      ];
      if (withPersonalityConsent) {
        consentRows.push({
          consentType: 'PERSONALITY_ASSESSMENT_DATA_USE',
          policyVersion: '2027-01-v1',
          granted: true,
        });
      }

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
              displayName: `P5 ${tag}`,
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
              allowRandomMatching: false,
              globalDiscovery: true,
              preferredMinAge: 18,
              preferredMaxAge: null,
            },
          },
          roleAssignments: { create: { role: 'USER' } },
          consents: { createMany: { data: consentRows } },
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
        .useValue(mailCapture)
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
        // Preserve all audit_logs (immutable); delete only test-created users.
        if (createdUserIds.length > 0 && prisma) {
          await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
        }
      } finally {
        if (app) {
          await app.close();
        }
      }
    });

    it('verifies full questionnaire, progress, concurrency, immutability, and consent lifecycle', async () => {
      await request(app.getHttpServer())
        .get('/api/v1/personality/questionnaire/current')
        .expect(401);

      const unconsented = await seedAndLogin('noc', false);
      const alice = await seedAndLogin('ali', true);
      const bob = await seedAndLogin('bob', true);

      // 1. Unpublished DRAFT questionnaire is never served by /questionnaire/current
      const draft = await prisma.assessmentQuestionnaire.create({
        data: {
          id: randomUUID(),
          key: 'milon_discovery_core',
          version: 99,
          title: 'Unpublished Draft Questionnaire',
          description: 'Must never appear on current published endpoint.',
          disclaimer: 'Draft disclaimer for automated test only.',
          status: 'DRAFT',
        },
      });
      try {
        const qRes = await request(app.getHttpServer())
          .get('/api/v1/personality/questionnaire/current')
          .set('Cookie', alice.cookie)
          .expect(200);
        expect(qRes.body.questionnaire.version).toBe(1);
        expect(qRes.body.questionnaire.status).toBe('PUBLISHED');
        expect(qRes.body.dimensions.length).toBe(5);
        expect(qRes.body.questions.length).toBe(10);
        const serialized = JSON.stringify(qRes.body);
        expect(serialized).not.toContain('scoreValue');
        expect(serialized).not.toContain('scoringWeight');
        expect(serialized).not.toContain('reverseScored');

        const questions = qRes.body.questions as Array<{
          id: string;
          questionType: string;
          options: Array<{ id: string }>;
        }>;
        const likertQ = questions.find((q) => q.questionType === 'LIKERT_5')!;
        const singleQ = questions.find((q) => q.questionType === 'SINGLE_CHOICE')!;
        const multiQ = questions.find((q) => q.questionType === 'MULTI_CHOICE')!;

        // 2. CSRF & consent enforcement
        await request(app.getHttpServer())
          .post('/api/v1/personality/assessment/attempts')
          .set('Origin', origin)
          .set('Cookie', alice.cookie)
          .send({})
          .expect(403);

        await request(app.getHttpServer())
          .post('/api/v1/personality/assessment/attempts')
          .set('Origin', origin)
          .set('Cookie', unconsented.cookie)
          .set('X-CSRF-Token', unconsented.csrfToken)
          .send({})
          .expect(403);

        await request(app.getHttpServer())
          .get('/api/v1/personality/assessment/attempts')
          .set('Cookie', unconsented.cookie)
          .expect(403);

        // 3. Reject requesting unpublished DRAFT version & spoofed userId
        await request(app.getHttpServer())
          .post('/api/v1/personality/assessment/attempts')
          .set('Origin', origin)
          .set('Cookie', alice.cookie)
          .set('X-CSRF-Token', alice.csrfToken)
          .send({ questionnaireVersion: 99 })
          .expect(404);

        await request(app.getHttpServer())
          .post('/api/v1/personality/assessment/attempts')
          .set('Origin', origin)
          .set('Cookie', alice.cookie)
          .set('X-CSRF-Token', alice.csrfToken)
          .send({ userId: bob.userId })
          .expect(400);

        // 4. Concurrent start requests return exact same single IN_PROGRESS attempt
        const [start1, start2] = await Promise.all([
          request(app.getHttpServer())
            .post('/api/v1/personality/assessment/attempts')
            .set('Origin', origin)
            .set('Cookie', alice.cookie)
            .set('X-CSRF-Token', alice.csrfToken)
            .send({}),
          request(app.getHttpServer())
            .post('/api/v1/personality/assessment/attempts')
            .set('Origin', origin)
            .set('Cookie', alice.cookie)
            .set('X-CSRF-Token', alice.csrfToken)
            .send({}),
        ]);
        expect(start1.status).toBe(200);
        expect(start2.status).toBe(200);
        expect(start1.body.id).toBe(start2.body.id);
        const attemptId: string = start1.body.id;

        // 4B. Read-only attempts overview detects existing IN_PROGRESS attempt cleanly
        const overviewRes = await request(app.getHttpServer())
          .get('/api/v1/personality/assessment/attempts')
          .set('Cookie', alice.cookie)
          .expect(200);
        expect(overviewRes.body.activeAttempt.id).toBe(attemptId);
        expect(overviewRes.body.latestCompletedAttempt).toBeNull();

        // 5. Attempt-bound questionnaire endpoint returns exact v1 (weight-free)
        const aqRes = await request(app.getHttpServer())
          .get(`/api/v1/personality/assessment/attempts/${attemptId}/questionnaire`)
          .set('Cookie', alice.cookie)
          .expect(200);
        expect(aqRes.body.questionnaire.id).toBe(qRes.body.questionnaire.id);
        expect(JSON.stringify(aqRes.body)).not.toContain('scoreValue');

        // 6. CREATED -> UNCHANGED -> UPDATED lifecycle
        const createdAns = await request(app.getHttpServer())
          .post(`/api/v1/personality/assessment/attempts/${attemptId}/answers`)
          .set('Origin', origin)
          .set('Cookie', alice.cookie)
          .set('X-CSRF-Token', alice.csrfToken)
          .send({ questionId: likertQ.id, likertValue: 4 })
          .expect(200);
        expect(createdAns.body.changeStatus).toBe('CREATED');
        expect(createdAns.body.updated).toBe(false);
        expect(createdAns.body.progress.completionPercent).toBe(10);

        const repeatAns = await request(app.getHttpServer())
          .post(`/api/v1/personality/assessment/attempts/${attemptId}/answers`)
          .set('Origin', origin)
          .set('Cookie', alice.cookie)
          .set('X-CSRF-Token', alice.csrfToken)
          .send({ questionId: likertQ.id, likertValue: 4 })
          .expect(200);
        expect(repeatAns.body.changeStatus).toBe('UNCHANGED');
        expect(repeatAns.body.updated).toBe(false);

        const updatedAns = await request(app.getHttpServer())
          .post(`/api/v1/personality/assessment/attempts/${attemptId}/answers`)
          .set('Origin', origin)
          .set('Cookie', alice.cookie)
          .set('X-CSRF-Token', alice.csrfToken)
          .send({ questionId: likertQ.id, likertValue: 5 })
          .expect(200);
        expect(updatedAns.body.changeStatus).toBe('UPDATED');
        expect(updatedAns.body.updated).toBe(true);
        expect(updatedAns.body.answer.likertValue).toBe(5);

        // 7. Concurrent answer writes on same (attemptId, questionId) produce exactly 1 row
        const [c1, c2] = await Promise.all([
          request(app.getHttpServer())
            .post(`/api/v1/personality/assessment/attempts/${attemptId}/answers`)
            .set('Origin', origin)
            .set('Cookie', alice.cookie)
            .set('X-CSRF-Token', alice.csrfToken)
            .send({ questionId: singleQ.id, selectedOptionId: singleQ.options[0]!.id }),
          request(app.getHttpServer())
            .post(`/api/v1/personality/assessment/attempts/${attemptId}/answers`)
            .set('Origin', origin)
            .set('Cookie', alice.cookie)
            .set('X-CSRF-Token', alice.csrfToken)
            .send({ questionId: singleQ.id, selectedOptionId: singleQ.options[1]!.id }),
        ]);
        expect(c1.status).toBe(200);
        expect(c2.status).toBe(200);
        expect(
          await prisma.assessmentAnswer.count({
            where: { attemptId, questionId: singleQ.id },
          }),
        ).toBe(1);

        // 8. MULTI_CHOICE unordered repeat detection
        const mc1 = await request(app.getHttpServer())
          .post(`/api/v1/personality/assessment/attempts/${attemptId}/answers`)
          .set('Origin', origin)
          .set('Cookie', alice.cookie)
          .set('X-CSRF-Token', alice.csrfToken)
          .send({
            questionId: multiQ.id,
            selectedOptionIds: [multiQ.options[0]!.id, multiQ.options[1]!.id],
          })
          .expect(200);
        expect(mc1.body.changeStatus).toBe('CREATED');

        const mcRepeat = await request(app.getHttpServer())
          .post(`/api/v1/personality/assessment/attempts/${attemptId}/answers`)
          .set('Origin', origin)
          .set('Cookie', alice.cookie)
          .set('X-CSRF-Token', alice.csrfToken)
          .send({
            questionId: multiQ.id,
            selectedOptionIds: [multiQ.options[1]!.id, multiQ.options[0]!.id],
          })
          .expect(200);
        expect(mcRepeat.body.changeStatus).toBe('UNCHANGED');

        // 9. Foreign option ID & scoreValue injection rejected (400)
        await request(app.getHttpServer())
          .post(`/api/v1/personality/assessment/attempts/${attemptId}/answers`)
          .set('Origin', origin)
          .set('Cookie', alice.cookie)
          .set('X-CSRF-Token', alice.csrfToken)
          .send({ questionId: singleQ.id, selectedOptionId: multiQ.options[0]!.id })
          .expect(400);

        await request(app.getHttpServer())
          .post(`/api/v1/personality/assessment/attempts/${attemptId}/answers`)
          .set('Origin', origin)
          .set('Cookie', alice.cookie)
          .set('X-CSRF-Token', alice.csrfToken)
          .send({ questionId: likertQ.id, likertValue: 3, scoreValue: 99 })
          .expect(400);

        // 10. Answer remaining questions -> verify 100% progress & readyToComplete = true
        for (const q of questions) {
          if (q.id === likertQ.id || q.id === singleQ.id || q.id === multiQ.id) continue;
          const body =
            q.questionType === 'LIKERT_5'
              ? { questionId: q.id, likertValue: 3 }
              : q.questionType === 'SINGLE_CHOICE'
                ? { questionId: q.id, selectedOptionId: q.options[0]!.id }
                : { questionId: q.id, selectedOptionIds: [q.options[0]!.id] };
          await request(app.getHttpServer())
            .post(`/api/v1/personality/assessment/attempts/${attemptId}/answers`)
            .set('Origin', origin)
            .set('Cookie', alice.cookie)
            .set('X-CSRF-Token', alice.csrfToken)
            .send(body)
            .expect(200);
        }

        const progRes = await request(app.getHttpServer())
          .get(`/api/v1/personality/assessment/attempts/${attemptId}/progress`)
          .set('Cookie', alice.cookie)
          .expect(200);
        expect(progRes.body.progress).toEqual({
          totalCount: 10,
          requiredCount: 10,
          answeredCount: 10,
          answeredRequiredCount: 10,
          remainingRequiredCount: 0,
          optionalCount: 0,
          answeredOptionalCount: 0,
          completionPercent: 100,
          readyToComplete: true,
        });
        expect(JSON.stringify(progRes.body)).not.toContain('likertValue');

        // 11. Cross-user IDOR rejection across all owner routes (404)
        await request(app.getHttpServer())
          .get(`/api/v1/personality/assessment/attempts/${attemptId}`)
          .set('Cookie', bob.cookie)
          .expect(404);
        await request(app.getHttpServer())
          .get(`/api/v1/personality/assessment/attempts/${attemptId}/progress`)
          .set('Cookie', bob.cookie)
          .expect(404);
        await request(app.getHttpServer())
          .get(`/api/v1/personality/assessment/attempts/${attemptId}/questionnaire`)
          .set('Cookie', bob.cookie)
          .expect(404);
        await request(app.getHttpServer())
          .post(`/api/v1/personality/assessment/attempts/${attemptId}/answers`)
          .set('Origin', origin)
          .set('Cookie', bob.cookie)
          .set('X-CSRF-Token', bob.csrfToken)
          .send({ questionId: likertQ.id, likertValue: 1 })
          .expect(404);

        // 12. DB CHECK constraint rejects invalid selection bounds (min > max)
        const dim = await prisma.personalityDimension.findFirstOrThrow();
        await expect(
          prisma.assessmentQuestion.create({
            data: {
              id: randomUUID(),
              questionnaireId: draft.id,
              dimensionId: dim.id,
              questionKey: 'bad_bounds',
              prompt: 'Invalid bounds test prompt.',
              questionType: 'MULTI_CHOICE',
              displayOrder: 1,
              minSelections: 3,
              maxSelections: 2,
            },
          }),
        ).rejects.toThrow();

        // 13. Consent withdrawal blocks reads AND writes (403, zero answers exposed!)
        await prisma.userConsent.create({
          data: {
            userId: alice.userId,
            consentType: 'PERSONALITY_ASSESSMENT_DATA_USE',
            policyVersion: '2027-01-v1',
            granted: false,
          },
        });
        await request(app.getHttpServer())
          .get(`/api/v1/personality/assessment/attempts/${attemptId}`)
          .set('Cookie', alice.cookie)
          .expect(403);
        await request(app.getHttpServer())
          .get(`/api/v1/personality/assessment/attempts/${attemptId}/progress`)
          .set('Cookie', alice.cookie)
          .expect(403);
        await request(app.getHttpServer())
          .get(`/api/v1/personality/assessment/attempts/${attemptId}/questionnaire`)
          .set('Cookie', alice.cookie)
          .expect(403);
        await request(app.getHttpServer())
          .post(`/api/v1/personality/assessment/attempts/${attemptId}/answers`)
          .set('Origin', origin)
          .set('Cookie', alice.cookie)
          .set('X-CSRF-Token', alice.csrfToken)
          .send({ questionId: likertQ.id, likertValue: 2 })
          .expect(403);

        // 14. Re-grant consent -> test completion lifecycle, concurrent completion, immutability, and result privacy!
        await prisma.userConsent.create({
          data: {
            userId: alice.userId,
            consentType: 'PERSONALITY_ASSESSMENT_DATA_USE',
            policyVersion: '2027-01-v1',
            granted: true,
          },
        });

        // Spoofed score / algorithmVersion rejected on complete (400 strict body)
        await request(app.getHttpServer())
          .post(`/api/v1/personality/assessment/attempts/${attemptId}/complete`)
          .set('Origin', origin)
          .set('Cookie', alice.cookie)
          .set('X-CSRF-Token', alice.csrfToken)
          .send({ algorithmVersion: 'fake-v99', dimensionScores: { social_energy: 100 } })
          .expect(400);

        // Non-owner cannot complete or read result (404)
        await request(app.getHttpServer())
          .post(`/api/v1/personality/assessment/attempts/${attemptId}/complete`)
          .set('Origin', origin)
          .set('Cookie', bob.cookie)
          .set('X-CSRF-Token', bob.csrfToken)
          .send({})
          .expect(404);
        await request(app.getHttpServer())
          .get(`/api/v1/personality/assessment/attempts/${attemptId}/result`)
          .set('Cookie', alice.cookie)
          .expect(404); // Not yet completed

        // Concurrent completion requests serialize cleanly via FOR UPDATE -> exactly 1 result row!
        const [comp1, comp2] = await Promise.all([
          request(app.getHttpServer())
            .post(`/api/v1/personality/assessment/attempts/${attemptId}/complete`)
            .set('Origin', origin)
            .set('Cookie', alice.cookie)
            .set('X-CSRF-Token', alice.csrfToken)
            .send({}),
          request(app.getHttpServer())
            .post(`/api/v1/personality/assessment/attempts/${attemptId}/complete`)
            .set('Origin', origin)
            .set('Cookie', alice.cookie)
            .set('X-CSRF-Token', alice.csrfToken)
            .send({}),
        ]);
        expect(comp1.status).toBe(200);
        expect(comp2.status).toBe(200);
        const flags = [comp1.body.alreadyCompleted, comp2.body.alreadyCompleted].sort();
        expect(flags).toEqual([false, true]);
        expect(comp1.body.result.dimensionScores).toEqual(comp2.body.result.dimensionScores);
        expect(comp1.body.result.algorithmVersion).toBe('v1.0.0');
        expect(Object.keys(comp1.body.result.dimensionScores).sort()).toEqual([
          'communication_style',
          'curiosity_openness',
          'empathy_collaboration',
          'planning_structure',
          'social_energy',
        ]);
        expect(await prisma.assessmentResult.count({ where: { attemptId } })).toBe(1);

        // Owner retrieves result; verify zero weights/answers/reverseScored leaked
        const resultRes = await request(app.getHttpServer())
          .get(`/api/v1/personality/assessment/attempts/${attemptId}/result`)
          .set('Cookie', alice.cookie)
          .expect(200);
        const resJson = JSON.stringify(resultRes.body);
        expect(resJson).not.toContain('scoreValue');
        expect(resJson).not.toContain('scoringWeight');
        expect(resJson).not.toContain('reverseScored');
        expect(resJson).not.toContain('likertValue');
        expect(resJson).not.toContain('selectedOptionId');

        // Non-owner cannot read result (404)
        await request(app.getHttpServer())
          .get(`/api/v1/personality/assessment/attempts/${attemptId}/result`)
          .set('Cookie', bob.cookie)
          .expect(404);

        // DB-level immutability trigger prevents silent tampering of historical AssessmentResult
        await expect(
          prisma.assessmentResult.update({
            where: {
              attemptId_algorithmVersion: { attemptId, algorithmVersion: 'v1.0.0' },
            },
            data: { dimensionScores: { communication_style: 99 } },
          }),
        ).rejects.toThrow();

        // Completed attempt rejects new answers (409) & abandon (409)
        await request(app.getHttpServer())
          .post(`/api/v1/personality/assessment/attempts/${attemptId}/answers`)
          .set('Origin', origin)
          .set('Cookie', alice.cookie)
          .set('X-CSRF-Token', alice.csrfToken)
          .send({ questionId: likertQ.id, likertValue: 2 })
          .expect(409);

        await request(app.getHttpServer())
          .post(`/api/v1/personality/assessment/attempts/${attemptId}/abandon`)
          .set('Origin', origin)
          .set('Cookie', alice.cookie)
          .set('X-CSRF-Token', alice.csrfToken)
          .send({})
          .expect(409);

        const doneProg = await request(app.getHttpServer())
          .get(`/api/v1/personality/assessment/attempts/${attemptId}/progress`)
          .set('Cookie', alice.cookie)
          .expect(200);
        expect(doneProg.body.progress.readyToComplete).toBe(false);

        await expect(
          prisma.assessmentAnswer.update({
            where: { attemptId_questionId: { attemptId, questionId: likertQ.id } },
            data: { likertValue: 1 },
          }),
        ).rejects.toThrow();

        // Test incomplete completion rejection (400) + explicit abandon lifecycle (Bob)
        const bobStart = await request(app.getHttpServer())
          .post('/api/v1/personality/assessment/attempts')
          .set('Origin', origin)
          .set('Cookie', bob.cookie)
          .set('X-CSRF-Token', bob.csrfToken)
          .send({})
          .expect(200);
        const bobAttemptId: string = bobStart.body.id;

        await request(app.getHttpServer())
          .post(`/api/v1/personality/assessment/attempts/${bobAttemptId}/complete`)
          .set('Origin', origin)
          .set('Cookie', bob.cookie)
          .set('X-CSRF-Token', bob.csrfToken)
          .send({})
          .expect(400);

        const ab1 = await request(app.getHttpServer())
          .post(`/api/v1/personality/assessment/attempts/${bobAttemptId}/abandon`)
          .set('Origin', origin)
          .set('Cookie', bob.cookie)
          .set('X-CSRF-Token', bob.csrfToken)
          .send({})
          .expect(200);
        expect(ab1.body.alreadyAbandoned).toBe(false);

        const ab2 = await request(app.getHttpServer())
          .post(`/api/v1/personality/assessment/attempts/${bobAttemptId}/abandon`)
          .set('Origin', origin)
          .set('Cookie', bob.cookie)
          .set('X-CSRF-Token', bob.csrfToken)
          .send({})
          .expect(200);
        expect(ab2.body.alreadyAbandoned).toBe(true);

        await request(app.getHttpServer())
          .post(`/api/v1/personality/assessment/attempts/${bobAttemptId}/complete`)
          .set('Origin', origin)
          .set('Cookie', bob.cookie)
          .set('X-CSRF-Token', bob.csrfToken)
          .send({})
          .expect(409);

        // Consent withdrawal blocks reading stored completed result (403)
        await prisma.userConsent.create({
          data: {
            userId: alice.userId,
            consentType: 'PERSONALITY_ASSESSMENT_DATA_USE',
            policyVersion: '2027-01-v1',
            granted: false,
          },
        });
        await request(app.getHttpServer())
          .get(`/api/v1/personality/assessment/attempts/${attemptId}/result`)
          .set('Cookie', alice.cookie)
          .expect(403);

        // 14B. Step 4 Internal Compatibility Service integration test against real PG17 results!
        const compatibilityService = app.get(PersonalityCompatibilityService);
        // Create a fresh completed attempt for Carol (reusing Bob was abandoned)
        const carol = await seedAndLogin('crl', true);
        const cStart = await request(app.getHttpServer())
          .post('/api/v1/personality/assessment/attempts')
          .set('Origin', origin)
          .set('Cookie', carol.cookie)
          .set('X-CSRF-Token', carol.csrfToken)
          .send({})
          .expect(200);
        const cAttemptId: string = cStart.body.id;
        for (const q of questions) {
          const body =
            q.questionType === 'LIKERT_5'
              ? { questionId: q.id, likertValue: 3 }
              : q.questionType === 'SINGLE_CHOICE'
                ? { questionId: q.id, selectedOptionId: q.options[0]!.id }
                : { questionId: q.id, selectedOptionIds: [q.options[0]!.id] };
          await request(app.getHttpServer())
            .post(`/api/v1/personality/assessment/attempts/${cAttemptId}/answers`)
            .set('Origin', origin)
            .set('Cookie', carol.cookie)
            .set('X-CSRF-Token', carol.csrfToken)
            .send(body)
            .expect(200);
        }
        await request(app.getHttpServer())
          .post(`/api/v1/personality/assessment/attempts/${cAttemptId}/complete`)
          .set('Origin', origin)
          .set('Cookie', carol.cookie)
          .set('X-CSRF-Token', carol.csrfToken)
          .send({})
          .expect(200);

        // Alice currently has consent withdrawn -> MUST fail!
        expect(
          await compatibilityService.calculatePairCompatibility(alice.userId, carol.userId),
        ).toEqual({ compatible: false, reason: 'USER_A_CONSENT_MISSING' });

        // Re-grant Alice's consent -> succeeds ephemerally & symmetrically!
        await prisma.userConsent.create({
          data: {
            userId: alice.userId,
            consentType: 'PERSONALITY_ASSESSMENT_DATA_USE',
            policyVersion: '2027-01-v1',
            granted: true,
          },
        });
        const compAC = await compatibilityService.calculatePairCompatibility(
          alice.userId,
          carol.userId,
        );
        const compCA = await compatibilityService.calculatePairCompatibility(
          carol.userId,
          alice.userId,
        );
        expect(compAC.compatible).toBe(true);
        expect(compAC).toEqual(compCA);
        if (compAC.compatible) {
          expect(compAC.indicator.overallScore).toBeGreaterThanOrEqual(0);
          expect(compAC.indicator.overallScore).toBeLessThanOrEqual(100);
          expect(compAC.indicator.commonDimensionCount).toBe(5);
          expect(compAC.indicator.compatibilityAlgorithmVersion).toBe('v1.0.0');
          expect(JSON.stringify(compAC.indicator)).not.toContain('dimensionScores');
        }

        // Block between Alice and Carol immediately blocks compatibility calculation
        await prisma.userBlock.create({
          data: { blockerUserId: alice.userId, blockedUserId: carol.userId },
        });
        expect(
          await compatibilityService.calculatePairCompatibility(alice.userId, carol.userId),
        ).toEqual({ compatible: false, reason: 'BLOCKED' });
        await prisma.userBlock.deleteMany({
          where: { blockerUserId: alice.userId, blockedUserId: carol.userId },
        });

        // 15. Public profile never exposes assessment data
        const profRes = await request(app.getHttpServer())
          .get(`/api/v1/profiles/${alice.handle}`)
          .expect(404);
        expect(JSON.stringify(profRes.body)).not.toContain(attemptId);

        // 16. Published questionnaire immutability trigger rejects direct mutation
        await expect(
          prisma.assessmentQuestionnaire.update({
            where: { id: qRes.body.questionnaire.id },
            data: { title: 'Tampered' },
          }),
        ).rejects.toThrow();

        // 17. Audit trail logged start, complete, abandon & consent denials without raw answers/scores
        expect(
          await prisma.auditLog.count({
            where: {
              actorUserId: alice.userId,
              action: 'PERSONALITY_ASSESSMENT_STARTED',
              targetId: attemptId,
            },
          }),
        ).toBe(1);
        expect(
          await prisma.auditLog.count({
            where: {
              actorUserId: alice.userId,
              action: 'PERSONALITY_ASSESSMENT_COMPLETED',
              targetId: attemptId,
            },
          }),
        ).toBe(1);
        expect(
          await prisma.auditLog.count({
            where: {
              actorUserId: bob.userId,
              action: 'PERSONALITY_ASSESSMENT_ABANDONED',
              targetId: bobAttemptId,
            },
          }),
        ).toBe(1);
        expect(
          await prisma.auditLog.count({
            where: {
              actorUserId: alice.userId,
              action: 'PERSONALITY_ASSESSMENT_CONSENT_DENIED',
            },
          }),
        ).toBeGreaterThanOrEqual(5);
      } finally {
        await prisma.assessmentQuestionnaire.delete({ where: { id: draft.id } }).catch(() => {});
      }
    });
  },
);
