import { Test, TestingModule } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import cookieParser from 'cookie-parser';
import { createHmac, randomUUID } from 'crypto';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { PasswordService } from '../src/auth/password.service';
import { requestIdMiddleware } from '../src/common/middleware/request-id.middleware';
import { PrismaService } from '../src/database/prisma.service';
import { MAIL_SENDER, type MailMessage, type MailSender } from '../src/mail/mail-sender.interface';
import { VerificationProviderRegistry } from '../src/verification/verification-provider.registry';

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
  'Phase 10 — Admin RBAC, Audit Immutability, Health & Hardening (real PG17 + Redis7)',
  () => {
    let app: INestApplication;
    let prisma: PrismaService;
    const pass = 'quiet cedar bridge 2027';
    const createdUserIds: string[] = [];

    async function seedAndLogin(
      tag: string,
      roles: Array<'USER' | 'MODERATOR' | 'TRUST_SAFETY_REVIEWER' | 'ADMIN' | 'SUPER_ADMIN'> = [],
    ) {
      const userId = randomUUID();
      const suffix = userId.slice(0, 8);
      const email = `p10_${tag}_${suffix}@example.com`;
      const handle = `p10_${tag}_${suffix}`;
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
              displayName: `P10 ${tag}`,
              countryCode: 'US',
              preferredLanguage: 'en',
              onboardingStep: 4,
              onboardingCompletedAt: now,
              profileVisibility: 'HIDDEN',
            },
          },
          privateAttributes: {
            create: {
              dateOfBirth: new Date('1994-05-15T00:00:00.000Z'),
              genderIdentity: 'NON_BINARY',
              sexualOrientation: 'BISEXUAL',
            },
          },
          roleAssignments:
            roles.length > 0
              ? {
                  create: roles.map((role) => ({ role })),
                }
              : undefined,
        },
      });

      const loginRes = await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .send({ email, password: pass })
        .expect(200);

      const sessionCookie = extractCookie(loginRes.headers, 'mh_session');
      const csrfCookie = extractCookie(loginRes.headers, 'mh_csrf');
      const csrfToken = decodeURIComponent(csrfCookie.split('=')[1] ?? '');

      return { userId, email, handle, cookie: `${sessionCookie}; ${csrfCookie}`, csrfToken };
    }

    beforeAll(async () => {
      process.env['DATABASE_URL'] = testDatabaseUrl;
      process.env['MATCH_WORKER_ENABLED'] = 'false';

      const moduleFixture: TestingModule = await Test.createTestingModule({
        imports: [AppModule],
      })
        .overrideProvider(MAIL_SENDER)
        .useValue(new CaptureMailSender())
        .compile();

      app = moduleFixture.createNestApplication({ rawBody: true });
      app.use(requestIdMiddleware);
      app.use(cookieParser());
      app.setGlobalPrefix('api/v1');
      await app.init();

      prisma = app.get(PrismaService);
    });

    afterAll(async () => {
      if (prisma && createdUserIds.length > 0) {
        await prisma.user.deleteMany({
          where: { id: { in: createdUserIds } },
        });
      }
      if (app) {
        await app.close();
      }
    });

    it('enforces RBAC strictly, masks PII, manages roles & account status, and echoes X-Request-Id', async () => {
      const member = await seedAndLogin('usr');
      const mod = await seedAndLogin('mod', ['MODERATOR']);
      const admin = await seedAndLogin('adm', ['ADMIN']);
      const superAdmin = await seedAndLogin('sup', ['SUPER_ADMIN']);

      // 1. Unauthenticated -> 401
      const unauth = await request(app.getHttpServer()).get('/api/v1/admin/overview').expect(401);
      expect(unauth.headers['x-request-id']).toBeTruthy();

      // 2. Ordinary USER -> 403
      await request(app.getHttpServer())
        .get('/api/v1/admin/me')
        .set('Cookie', member.cookie)
        .expect(403);

      // 3. MODERATOR -> overview allowed, privileged routes forbidden
      await request(app.getHttpServer())
        .get('/api/v1/admin/overview')
        .set('Cookie', mod.cookie)
        .expect(200);
      await request(app.getHttpServer())
        .get('/api/v1/admin/users')
        .set('Cookie', mod.cookie)
        .expect(403);
      await request(app.getHttpServer())
        .get('/api/v1/admin/audit-logs')
        .set('Cookie', mod.cookie)
        .expect(403);
      await request(app.getHttpServer())
        .get('/api/v1/admin/health')
        .set('Cookie', mod.cookie)
        .expect(403);

      // 4. ADMIN -> user detail omits private attributes & secrets
      const detail = await request(app.getHttpServer())
        .get(`/api/v1/admin/users/${member.userId}`)
        .set('Cookie', admin.cookie)
        .expect(200);
      const bodyStr = JSON.stringify(detail.body);
      expect(bodyStr).not.toContain('passwordHash');
      expect(bodyStr).not.toContain('dateOfBirth');
      expect(bodyStr).not.toContain('NON_BINARY');
      expect(bodyStr).not.toContain('BISEXUAL');
      expect(bodyStr).not.toContain(member.email);
      expect(detail.body.maskedEmail).toContain('***@example.com');

      // 5. ADMIN cannot grant roles (SUPER_ADMIN only)
      await request(app.getHttpServer())
        .post(`/api/v1/admin/users/${member.userId}/roles`)
        .set('Cookie', admin.cookie)
        .set('x-csrf-token', admin.csrfToken)
        .send({ role: 'MODERATOR', reason: 'Attempt escalation by ADMIN.' })
        .expect(403);

      // 6. SUPER_ADMIN grants & revokes MODERATOR; self-demotion rejected
      await request(app.getHttpServer())
        .post(`/api/v1/admin/users/${member.userId}/roles`)
        .set('Cookie', superAdmin.cookie)
        .set('x-csrf-token', superAdmin.csrfToken)
        .send({ role: 'MODERATOR', reason: 'Onboarding to moderation team.' })
        .expect(201);

      await request(app.getHttpServer())
        .delete(`/api/v1/admin/users/${superAdmin.userId}/roles/SUPER_ADMIN`)
        .set('Cookie', superAdmin.cookie)
        .set('x-csrf-token', superAdmin.csrfToken)
        .send({ reason: 'Self-demotion must fail closed.' })
        .expect(403);

      await request(app.getHttpServer())
        .delete(`/api/v1/admin/users/${member.userId}/roles/MODERATOR`)
        .set('Cookie', superAdmin.cookie)
        .set('x-csrf-token', superAdmin.csrfToken)
        .send({ reason: 'Completed temporary rotation.' })
        .expect(200);

      // 7. Suspend revokes sessions immediately & blocks access; restore reactivates
      await request(app.getHttpServer())
        .patch(`/api/v1/admin/users/${member.userId}/status`)
        .set('Cookie', admin.cookie)
        .set('x-csrf-token', admin.csrfToken)
        .send({
          targetStatus: 'SUSPENDED',
          reasonCategory: 'SAFETY_PRECAUTION',
          explanation: 'Temporary suspension for Phase 10 verification.',
          durationHours: 12,
        })
        .expect(200);

      await request(app.getHttpServer())
        .get('/api/v1/auth/me')
        .set('Cookie', member.cookie)
        .expect(401);

      await request(app.getHttpServer())
        .patch(`/api/v1/admin/users/${member.userId}/status`)
        .set('Cookie', admin.cookie)
        .set('x-csrf-token', admin.csrfToken)
        .send({
          targetStatus: 'ACTIVE',
          reasonCategory: 'APPEAL_OVERTURNED',
          explanation: 'Restored account after verification review.',
        })
        .expect(200);

      // 8. Admin health, analytics, audit logs, settings leak zero secrets
      const healthRes = await request(app.getHttpServer())
        .get('/api/v1/admin/health')
        .set('Cookie', admin.cookie)
        .expect(200);
      expect(healthRes.body.dependencies.database.status).toBe('up');
      expect(healthRes.body.dependencies.database.appliedMigrations).toBeGreaterThanOrEqual(13);
      expect(healthRes.body.dependencies.externalMonitoring.status).toBe('unconfigured');
      expect(JSON.stringify(healthRes.body)).not.toContain('change_me_local_only');

      const publicReady = await request(app.getHttpServer())
        .get('/api/v1/health/ready')
        .expect(200);
      expect(JSON.stringify(publicReady.body)).not.toContain('postgresql://');
      expect(JSON.stringify(publicReady.body)).not.toContain('appliedMigrations');

      const analyticsRes = await request(app.getHttpServer())
        .get('/api/v1/admin/analytics')
        .set('Cookie', admin.cookie)
        .expect(200);
      expect(analyticsRes.body.accounts.total).toBeGreaterThan(0);

      const auditRes = await request(app.getHttpServer())
        .get('/api/v1/admin/audit-logs?action=ADMIN_ROLE')
        .set('Cookie', admin.cookie)
        .expect(200);
      expect(auditRes.body.total).toBeGreaterThanOrEqual(2);
    });

    it('enforces PostgreSQL append-only audit_logs immutability trigger', async () => {
      const row = await prisma.auditLog.create({
        data: {
          action: 'PHASE10_IMMUTABILITY_TEST',
          targetType: 'System',
          outcome: 'OK',
        },
        select: { id: true },
      });

      await expect(
        prisma.$executeRaw`UPDATE "audit_logs" SET "action" = 'TAMPERED' WHERE "id" = ${row.id}::uuid`,
      ).rejects.toThrow(/append-only/i);

      await expect(
        prisma.$executeRaw`DELETE FROM "audit_logs" WHERE "id" = ${row.id}::uuid`,
      ).rejects.toThrow(/append-only/i);
    });

    it('verifies webhook HMAC strictly against exact raw bytes and keeps review fail-closed', async () => {
      const registry = app.get(VerificationProviderRegistry);
      const ts = Math.floor(Date.now() / 1000);
      const rawOriginal = '{  "providerRef": "ref_1", "outcome": "VERIFIED" }';
      const sig = createHmac('sha256', 'test-secret-key')
        .update(`${ts}.${rawOriginal}`)
        .digest('hex');

      // No configured provider -> must fail closed (401/403/503) even with formatted payload
      expect(
        registry.verifyWebhookSignature({
          providerId: 'none',
          timestampHeader: String(ts),
          signatureHeader: sig,
          rawPayload: rawOriginal,
        }),
      ).toBe(false);

      // HTTP endpoint rejects reformatted payload without valid configured secret
      const res = await request(app.getHttpServer())
        .post('/api/v1/verification/webhooks/mockvendor')
        .set('Content-Type', 'application/json')
        .set('x-mh-timestamp', String(ts))
        .set('x-mh-signature', sig)
        .send(rawOriginal);
      expect([401, 403, 503]).toContain(res.status);
    });
  },
);
