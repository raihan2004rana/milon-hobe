import { Test, TestingModule } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import cookieParser from 'cookie-parser';
import { randomUUID } from 'crypto';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { PasswordService } from '../src/auth/password.service';
import { PrismaService } from '../src/database/prisma.service';
import { MAIL_SENDER, type MailMessage, type MailSender } from '../src/mail/mail-sender.interface';
import { computeProviderAttestationHash } from '../src/verification/verification.service';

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

function canonicalPair(a: string, b: string): [string, string] {
  return a < b ? [a, b] : [b, a];
}

describeWithDb(
  'Phase 08 — Verification Trust Boundary & Consent-Based Meetings (real PostgreSQL 17)',
  () => {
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
      const email = `p8_${tag}_${suffix}@example.com`;
      const handle = `p8_${tag}_${suffix}`;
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
              displayName: `P8 ${tag}`,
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
              dateOfBirth: new Date('1995-03-15T00:00:00.000Z'),
              isAdultVerified: true,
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

    async function seedTrustedAdultAgeRow(
      userId: string,
      expiresAt: Date | null = new Date(Date.now() + 30 * 86_400_000),
      verificationType:
        'ADULT_AGE_VERIFICATION' | 'IDENTITY_VERIFICATION' = 'ADULT_AGE_VERIFICATION',
    ): Promise<string> {
      const id = randomUUID();
      const now = new Date();
      const providerId = 'test_fixture_provider';
      const providerRef = `fixture_${id}`;
      const attestationHash = computeProviderAttestationHash({
        requestId: id,
        userId,
        verificationType,
        providerId,
        providerRef,
        providerVerifiedAt: now,
      });
      await prisma.verificationRequest.create({
        data: {
          id,
          userId,
          verificationType,
          status: 'VERIFIED',
          providerId,
          providerRef,
          providerVerifiedAt: now,
          providerAttestationHash: attestationHash,
          verifiedAt: now,
          expiresAt,
        },
      });
      return id;
    }

    async function seedActiveExclusiveConnection(
      aId: string,
      bId: string,
      status: 'PENDING' | 'ACTIVE' = 'ACTIVE',
    ): Promise<string> {
      const [minId, maxId] = canonicalPair(aId, bId);
      const now = new Date();
      const session = await prisma.matchingSession.create({
        data: {
          id: randomUUID(),
          userAId: minId,
          userBId: maxId,
          status: 'ACTIVE',
          userAAcceptedAt: now,
          userBAcceptedAt: now,
          matchedAt: now,
          activatedAt: now,
          expiresAt: new Date(now.getTime() + 600_000),
        },
        select: { id: true },
      });
      const conn = await prisma.exclusiveConnection.create({
        data: {
          id: randomUUID(),
          matchingSessionId: session.id,
          userAId: minId,
          userBId: maxId,
          initiatorUserId: aId,
          recipientUserId: bId,
          status,
          initiatorAcceptedAt: now,
          recipientAcceptedAt: status === 'ACTIVE' ? now : null,
          activatedAt: status === 'ACTIVE' ? now : null,
          expiresAt: new Date(now.getTime() + 7 * 86_400_000),
        },
        select: { id: true },
      });
      return conn.id;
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
      app.setGlobalPrefix('api/v1', { exclude: ['health', 'health/live', 'health/ready'] });
      await app.init();
      prisma = app.get(PrismaService);
    });

    afterAll(async () => {
      if (createdUserIds.length > 0) {
        await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
      }
      await app.close();
    });

    it('blocks providerless VERIFIED approvals at API and PostgreSQL DB layers while keeping rejection, RBAC & >30 overview accurate', async () => {
      const alice = await seedAndLogin('v_alice');
      const reviewer = await seedAndLogin('v_rev', 'TRUST_SAFETY_REVIEWER');

      const statusRes = await request(app.getHttpServer())
        .get('/api/v1/verification/status')
        .set('Cookie', alice.cookie)
        .expect(200);
      expect(statusRes.body.adultEligibilityStatus).toBe('SELF_DECLARED_UNVERIFIED');
      expect(statusRes.body.availability.providerConfigured).toBe(false);

      // Without consent -> 400
      await request(app.getHttpServer())
        .post('/api/v1/verification/requests')
        .set('Origin', origin)
        .set('Cookie', alice.cookie)
        .set('x-csrf-token', alice.csrfToken)
        .send({ verificationType: 'IDENTITY_VERIFICATION' })
        .expect(400);

      // With consent, unconfigured provider -> honest 503
      await request(app.getHttpServer())
        .post('/api/v1/users/me/consents')
        .set('Origin', origin)
        .set('Cookie', alice.cookie)
        .set('x-csrf-token', alice.csrfToken)
        .send({
          consentType: 'IDENTITY_VERIFICATION_DATA_PROCESSING',
          policyVersion: '2027-01-v1',
          granted: true,
        })
        .expect(201);

      await request(app.getHttpServer())
        .post('/api/v1/verification/requests')
        .set('Origin', origin)
        .set('Cookie', alice.cookie)
        .set('x-csrf-token', alice.csrfToken)
        .send({ verificationType: 'IDENTITY_VERIFICATION' })
        .expect(503);

      // Ordinary user cannot list moderation verifications -> 403
      await request(app.getHttpServer())
        .get('/api/v1/moderation/verifications')
        .set('Cookie', alice.cookie)
        .expect(403);

      // Self-review forbidden -> 403
      const selfReq = await prisma.verificationRequest.create({
        data: {
          id: randomUUID(),
          userId: reviewer.userId,
          verificationType: 'IDENTITY_VERIFICATION',
          status: 'PENDING',
        },
        select: { id: true },
      });
      await request(app.getHttpServer())
        .post(`/api/v1/moderation/verifications/${selfReq.id}/review`)
        .set('Origin', origin)
        .set('Cookie', reviewer.cookie)
        .set('x-csrf-token', reviewer.csrfToken)
        .send({ decision: 'VERIFIED' })
        .expect(403);

      // Independent reviewer CANNOT approve providerless request -> 503
      const aliceReq = await prisma.verificationRequest.create({
        data: {
          id: randomUUID(),
          userId: alice.userId,
          verificationType: 'ADULT_AGE_VERIFICATION',
          status: 'PENDING',
        },
        select: { id: true },
      });
      await request(app.getHttpServer())
        .post(`/api/v1/moderation/verifications/${aliceReq.id}/review`)
        .set('Origin', origin)
        .set('Cookie', reviewer.cookie)
        .set('x-csrf-token', reviewer.csrfToken)
        .send({ decision: 'VERIFIED' })
        .expect(503);

      // DB CHECK & trigger block direct transition to VERIFIED without attestation
      await expect(
        prisma.verificationRequest.update({
          where: { id: aliceReq.id },
          data: { status: 'VERIFIED', verifiedAt: new Date() },
        }),
      ).rejects.toThrow();

      // Metadata list exposes hasProviderEvidence=false, canApprove=false
      const listRes = await request(app.getHttpServer())
        .get('/api/v1/moderation/verifications')
        .set('Cookie', reviewer.cookie)
        .expect(200);
      const item = listRes.body.find((r: { id: string }) => r.id === aliceReq.id);
      expect(item).toBeDefined();
      expect(item.hasProviderEvidence).toBe(false);
      expect(item.canApprove).toBe(false);

      // Reviewer CAN still reject providerless request
      await request(app.getHttpServer())
        .post(`/api/v1/moderation/verifications/${aliceReq.id}/review`)
        .set('Origin', origin)
        .set('Cookie', reviewer.cookie)
        .set('x-csrf-token', reviewer.csrfToken)
        .send({ decision: 'REJECTED', rejectionReasonCategory: 'DOCUMENT_UNREADABLE' })
        .expect(200);

      // DB trigger prevents reactivating REJECTED verification
      await expect(
        prisma.verificationRequest.update({
          where: { id: aliceReq.id },
          data: { status: 'VERIFIED' },
        }),
      ).rejects.toThrow();

      // Add a valid provider-attested ADULT_AGE_VERIFICATION row + 32 newer IDENTITY rows
      const ageId = await seedTrustedAdultAgeRow(alice.userId);
      const baseTime = Date.now() + 10_000;
      for (let i = 0; i < 32; i++) {
        await prisma.verificationRequest.create({
          data: {
            id: randomUUID(),
            userId: alice.userId,
            verificationType: 'IDENTITY_VERIFICATION',
            status: 'CANCELLED',
            cancelledAt: new Date(baseTime + i * 1000),
            createdAt: new Date(baseTime + i * 1000),
          },
        });
      }
      const over30Res = await request(app.getHttpServer())
        .get('/api/v1/verification/status')
        .set('Cookie', alice.cookie)
        .expect(200);
      expect(over30Res.body.adultEligibilityStatus).toBe('TRUSTED_VERIFIED');
      expect(over30Res.body.ageStatus).toBe('VERIFIED');
      expect(over30Res.body.identityStatus).toBe('CANCELLED');
      expect(over30Res.body.requests).toHaveLength(30);

      // DB trigger blocks mutating provider_attestation_hash once recorded
      await expect(
        prisma.verificationRequest.update({
          where: { id: ageId },
          data: { providerAttestationHash: '0'.repeat(64) },
        }),
      ).rejects.toThrow();
    });

    it('blocks SELF_DECLARED_UNVERIFIED and IDENTITY-only users from meetings, then succeeds with trusted adult age attestation', async () => {
      const alice = await seedAndLogin('m_alice');
      const bob = await seedAndLogin('m_bob');
      const outsider = await seedAndLogin('m_out');

      // Grant meeting consent for Alice
      await request(app.getHttpServer())
        .post('/api/v1/users/me/consents')
        .set('Origin', origin)
        .set('Cookie', alice.cookie)
        .set('x-csrf-token', alice.csrfToken)
        .send({
          consentType: 'MEETING_DATA_PROCESSING',
          policyVersion: '2027-01-v1',
          granted: true,
        })
        .expect(201);

      const connId = await seedActiveExclusiveConnection(alice.userId, bob.userId, 'PENDING');
      // Pending exclusive connection -> 409
      await request(app.getHttpServer())
        .post('/api/v1/meetings/requests')
        .set('Origin', origin)
        .set('Cookie', alice.cookie)
        .set('x-csrf-token', alice.csrfToken)
        .send({ exclusiveConnectionId: connId, meetingType: 'COFFEE_OR_TEA' })
        .expect(409);

      // Upgrade to ACTIVE connection (still SELF_DECLARED_UNVERIFIED) -> 503 fail closed!
      const activeNow = new Date();
      await prisma.exclusiveConnection.update({
        where: { id: connId },
        data: {
          status: 'ACTIVE',
          initiatorAcceptedAt: activeNow,
          recipientAcceptedAt: activeNow,
          activatedAt: activeNow,
        },
      });
      await request(app.getHttpServer())
        .post('/api/v1/meetings/requests')
        .set('Origin', origin)
        .set('Cookie', alice.cookie)
        .set('x-csrf-token', alice.csrfToken)
        .send({ exclusiveConnectionId: connId, meetingType: 'COFFEE_OR_TEA' })
        .expect(503);

      // IDENTITY_VERIFICATION alone must NOT enable meetings
      await seedTrustedAdultAgeRow(alice.userId, null, 'IDENTITY_VERIFICATION');
      await seedTrustedAdultAgeRow(bob.userId, null, 'IDENTITY_VERIFICATION');
      await request(app.getHttpServer())
        .post('/api/v1/meetings/requests')
        .set('Origin', origin)
        .set('Cookie', alice.cookie)
        .set('x-csrf-token', alice.csrfToken)
        .send({ exclusiveConnectionId: connId, meetingType: 'COFFEE_OR_TEA' })
        .expect(503);

      // Seed valid provider-attested ADULT_AGE_VERIFICATION fixtures for both participants
      await seedTrustedAdultAgeRow(alice.userId);
      const bobAgeId = await seedTrustedAdultAgeRow(bob.userId);

      // Concurrent duplicate requests return same live row
      const [r1, r2] = await Promise.all([
        request(app.getHttpServer())
          .post('/api/v1/meetings/requests')
          .set('Origin', origin)
          .set('Cookie', alice.cookie)
          .set('x-csrf-token', alice.csrfToken)
          .send({ exclusiveConnectionId: connId, meetingType: 'COFFEE_OR_TEA' }),
        request(app.getHttpServer())
          .post('/api/v1/meetings/requests')
          .set('Origin', origin)
          .set('Cookie', alice.cookie)
          .set('x-csrf-token', alice.csrfToken)
          .send({ exclusiveConnectionId: connId, meetingType: 'COFFEE_OR_TEA' }),
      ]);
      expect(r1.status).toBe(201);
      expect(r2.status).toBe(201);
      expect(r1.body.id).toBe(r2.body.id);
      const meetingId = r1.body.id as string;

      // Outsider IDOR blocked -> 404
      await request(app.getHttpServer())
        .get(`/api/v1/meetings/${meetingId}`)
        .set('Cookie', outsider.cookie)
        .expect(404);

      // Alice cannot accept her own request -> 403
      await request(app.getHttpServer())
        .post(`/api/v1/meetings/${meetingId}/accept`)
        .set('Origin', origin)
        .set('Cookie', alice.cookie)
        .set('x-csrf-token', alice.csrfToken)
        .send({})
        .expect(403);

      // Bob accepts
      const accRes = await request(app.getHttpServer())
        .post(`/api/v1/meetings/${meetingId}/accept`)
        .set('Origin', origin)
        .set('Cookie', bob.cookie)
        .set('x-csrf-token', bob.csrfToken)
        .send({})
        .expect(200);
      expect(accRes.body.status).toBe('ACCEPTED');

      // Alice proposes schedule -> still ACCEPTED until Bob confirms
      const futureIso = new Date(Date.now() + 2 * 86_400_000).toISOString();
      const schedRes = await request(app.getHttpServer())
        .post(`/api/v1/meetings/${meetingId}/schedule`)
        .set('Origin', origin)
        .set('Cookie', alice.cookie)
        .set('x-csrf-token', alice.csrfToken)
        .send({ proposedTime: futureIso, proposedVenueLabel: 'Central Library Cafe' })
        .expect(200);
      expect(schedRes.body.status).toBe('ACCEPTED');

      // Bob confirms -> SCHEDULED
      const confRes = await request(app.getHttpServer())
        .post(`/api/v1/meetings/${meetingId}/confirm`)
        .set('Origin', origin)
        .set('Cookie', bob.cookie)
        .set('x-csrf-token', bob.csrfToken)
        .send({})
        .expect(200);
      expect(confRes.body.status).toBe('SCHEDULED');

      // Revoking Bob's age verification blocks further scheduling changes
      await prisma.verificationRequest.update({
        where: { id: bobAgeId },
        data: { status: 'EXPIRED', revokedAt: new Date() },
      });
      await request(app.getHttpServer())
        .post(`/api/v1/meetings/${meetingId}/schedule`)
        .set('Origin', origin)
        .set('Cookie', alice.cookie)
        .set('x-csrf-token', alice.csrfToken)
        .send({ proposedTime: futureIso, proposedVenueLabel: 'Different Cafe' })
        .expect(503);

      // Location sharing disabled -> honest 503 after consent
      await request(app.getHttpServer())
        .post('/api/v1/users/me/consents')
        .set('Origin', origin)
        .set('Cookie', alice.cookie)
        .set('x-csrf-token', alice.csrfToken)
        .send({
          consentType: 'LOCATION_SHARING',
          policyVersion: '2027-01-v1',
          granted: true,
        })
        .expect(201);
      await request(app.getHttpServer())
        .post(`/api/v1/meetings/${meetingId}/location-share`)
        .set('Origin', origin)
        .set('Cookie', alice.cookie)
        .set('x-csrf-token', alice.csrfToken)
        .send({ approxLabel: 'Library Plaza', durationMinutes: 60 })
        .expect(503);

      // Emergency contact strictly owner-only & masked
      await request(app.getHttpServer())
        .post('/api/v1/users/me/consents')
        .set('Origin', origin)
        .set('Cookie', alice.cookie)
        .set('x-csrf-token', alice.csrfToken)
        .send({
          consentType: 'EMERGENCY_CONTACT_DATA_PROCESSING',
          policyVersion: '2027-01-v1',
          granted: true,
        })
        .expect(201);
      const ecRes = await request(app.getHttpServer())
        .post('/api/v1/emergency-contacts')
        .set('Origin', origin)
        .set('Cookie', alice.cookie)
        .set('x-csrf-token', alice.csrfToken)
        .send({ label: 'Sister', contactMethod: 'EMAIL', contactValue: 'sister.safe@example.com' })
        .expect(201);
      expect(ecRes.body.maskedValue).toBe('si***@example.com');

      const bobEc = await request(app.getHttpServer())
        .get('/api/v1/emergency-contacts')
        .set('Cookie', bob.cookie)
        .expect(200);
      expect(bobEc.body).toEqual([]);

      // Manual safety notification logs NOT_SENT_PROVIDER_DISABLED honestly
      await request(app.getHttpServer())
        .post('/api/v1/users/me/consents')
        .set('Origin', origin)
        .set('Cookie', alice.cookie)
        .set('x-csrf-token', alice.csrfToken)
        .send({
          consentType: 'SAFETY_NOTIFICATION_AUTHORIZATION',
          policyVersion: '2027-01-v1',
          granted: true,
        })
        .expect(201);
      const notifyRes = await request(app.getHttpServer())
        .post(`/api/v1/meetings/${meetingId}/notify-contact`)
        .set('Origin', origin)
        .set('Cookie', alice.cookie)
        .set('x-csrf-token', alice.csrfToken)
        .send({ emergencyContactId: ecRes.body.id, confirmManualAuthorization: true })
        .expect(201);
      expect(notifyRes.body.deliveryStatus).toBe('NOT_SENT_PROVIDER_DISABLED');

      // Check-in & complete still work even after peer verification expiration (safe exit)
      await request(app.getHttpServer())
        .post(`/api/v1/meetings/${meetingId}/check-in`)
        .set('Origin', origin)
        .set('Cookie', alice.cookie)
        .set('x-csrf-token', alice.csrfToken)
        .send({})
        .expect(201);
      const compRes = await request(app.getHttpServer())
        .post(`/api/v1/meetings/${meetingId}/complete`)
        .set('Origin', origin)
        .set('Cookie', bob.cookie)
        .set('x-csrf-token', bob.csrfToken)
        .send({})
        .expect(200);
      expect(compRes.body.status).toBe('COMPLETED');
    });

    it('safety-cancels meetings on block & blocks terminal reactivation', async () => {
      const a = await seedAndLogin('s_a');
      const b = await seedAndLogin('s_b');
      await seedTrustedAdultAgeRow(a.userId);
      await seedTrustedAdultAgeRow(b.userId);
      const connId = await seedActiveExclusiveConnection(a.userId, b.userId, 'ACTIVE');

      await request(app.getHttpServer())
        .post('/api/v1/users/me/consents')
        .set('Origin', origin)
        .set('Cookie', a.cookie)
        .set('x-csrf-token', a.csrfToken)
        .send({
          consentType: 'MEETING_DATA_PROCESSING',
          policyVersion: '2027-01-v1',
          granted: true,
        })
        .expect(201);

      const mRes = await request(app.getHttpServer())
        .post('/api/v1/meetings/requests')
        .set('Origin', origin)
        .set('Cookie', a.cookie)
        .set('x-csrf-token', a.csrfToken)
        .send({ exclusiveConnectionId: connId, meetingType: 'WALK_IN_PUBLIC_PARK' })
        .expect(201);
      const meetingId = mRes.body.id as string;

      await request(app.getHttpServer())
        .post('/api/v1/blocks')
        .set('Origin', origin)
        .set('Cookie', b.cookie)
        .set('x-csrf-token', b.csrfToken)
        .send({ handle: a.handle })
        .expect(201);

      const afterBlock = await prisma.meetingRequest.findUniqueOrThrow({
        where: { id: meetingId },
      });
      expect(afterBlock.status).toBe('SAFETY_CANCELLED');

      await expect(
        prisma.meetingRequest.update({
          where: { id: meetingId },
          data: { status: 'SCHEDULED' },
        }),
      ).rejects.toThrow();
    });

    it('safety-cancels meetings and deletes emergency contacts on account soft-delete', async () => {
      const u1 = await seedAndLogin('d_u1');
      const u2 = await seedAndLogin('d_u2');
      await seedTrustedAdultAgeRow(u1.userId);
      await seedTrustedAdultAgeRow(u2.userId);
      const connId = await seedActiveExclusiveConnection(u1.userId, u2.userId, 'ACTIVE');

      await prisma.userConsent.createMany({
        data: [
          {
            userId: u1.userId,
            consentType: 'MEETING_DATA_PROCESSING',
            policyVersion: '2027-01-v1',
            granted: true,
          },
          {
            userId: u1.userId,
            consentType: 'EMERGENCY_CONTACT_DATA_PROCESSING',
            policyVersion: '2027-01-v1',
            granted: true,
          },
        ],
      });
      const mRes = await request(app.getHttpServer())
        .post('/api/v1/meetings/requests')
        .set('Origin', origin)
        .set('Cookie', u1.cookie)
        .set('x-csrf-token', u1.csrfToken)
        .send({ exclusiveConnectionId: connId, meetingType: 'MEAL_PUBLIC_VENUE' })
        .expect(201);
      await prisma.emergencyContact.create({
        data: {
          id: randomUUID(),
          userId: u1.userId,
          label: 'Friend',
          contactMethod: 'PHONE',
          contactValue: '+1 555 987 6543',
        },
      });

      await request(app.getHttpServer())
        .delete('/api/v1/users/me')
        .set('Origin', origin)
        .set('Cookie', u1.cookie)
        .set('x-csrf-token', u1.csrfToken)
        .send({ password: pass })
        .expect(200);

      const meetingAfter = await prisma.meetingRequest.findUniqueOrThrow({
        where: { id: mRes.body.id },
      });
      expect(meetingAfter.status).toBe('SAFETY_CANCELLED');
      const remainingContacts = await prisma.emergencyContact.count({
        where: { userId: u1.userId },
      });
      expect(remainingContacts).toBe(0);
    });
  },
);
