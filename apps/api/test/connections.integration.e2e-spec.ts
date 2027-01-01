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

describeWithDb('Phase 06 — Exclusive Connections (real PostgreSQL 17)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const origin = 'http://localhost:3000';
  const pass = 'quiet cedar bridge 2027';
  const createdUserIds: string[] = [];
  const createdSessionIds: string[] = [];

  async function seedAndLogin(tag: string) {
    const userId = randomUUID();
    const suffix = userId.slice(0, 8);
    const email = `p6_${tag}_${suffix}@example.com`;
    const handle = `p6_${tag}_${suffix}`;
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
            displayName: `P6 ${tag}`,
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

  async function createActiveMatchSession(user1Id: string, user2Id: string): Promise<string> {
    const [userAId, userBId] = user1Id < user2Id ? [user1Id, user2Id] : [user2Id, user1Id];
    const id = randomUUID();
    const now = new Date();
    createdSessionIds.push(id);
    await prisma.matchingSession.create({
      data: {
        id,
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
    return id;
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

  it('enforces full lifecycle, mutual consent, concurrency, IDOR, blocks, and DB constraints', async () => {
    const alice = await seedAndLogin('ali');
    const bob = await seedAndLogin('bob');
    const carol = await seedAndLogin('crl');
    const sessionAB = await createActiveMatchSession(alice.userId, bob.userId);

    // 1. Auth, CSRF, and strict body validation
    await request(app.getHttpServer()).get('/api/v1/connections').expect(401);
    await request(app.getHttpServer())
      .post('/api/v1/connections/invitations')
      .set('Origin', origin)
      .set('Cookie', alice.cookie)
      .send({ matchingSessionId: sessionAB })
      .expect(403);
    await request(app.getHttpServer())
      .post('/api/v1/connections/invitations')
      .set('Origin', origin)
      .set('Cookie', alice.cookie)
      .set('X-CSRF-Token', alice.csrfToken)
      .send({ matchingSessionId: sessionAB, recipientUserId: bob.userId, status: 'ACTIVE' })
      .expect(400);

    // 2. Outsider cannot create an invitation from Alice/Bob's session
    await request(app.getHttpServer())
      .post('/api/v1/connections/invitations')
      .set('Origin', origin)
      .set('Cookie', carol.cookie)
      .set('X-CSRF-Token', carol.csrfToken)
      .send({ matchingSessionId: sessionAB })
      .expect(404);

    // 3. Concurrent simultaneous invitations from Alice & Bob produce AT MOST 1 live row
    const [invA, invB] = await Promise.all([
      request(app.getHttpServer())
        .post('/api/v1/connections/invitations')
        .set('Origin', origin)
        .set('Cookie', alice.cookie)
        .set('X-CSRF-Token', alice.csrfToken)
        .send({ matchingSessionId: sessionAB }),
      request(app.getHttpServer())
        .post('/api/v1/connections/invitations')
        .set('Origin', origin)
        .set('Cookie', bob.cookie)
        .set('X-CSRF-Token', bob.csrfToken)
        .send({ matchingSessionId: sessionAB }),
    ]);
    const statuses = [invA.status, invB.status].sort();
    expect(statuses).toEqual([201, 409]);

    const winnerRes = invA.status === 201 ? invA : invB;
    const initiator = invA.status === 201 ? alice : bob;
    const recipient = invA.status === 201 ? bob : alice;
    const connId: string = winnerRes.body.id;

    const [minId, maxId] =
      alice.userId < bob.userId ? [alice.userId, bob.userId] : [bob.userId, alice.userId];
    expect(
      await prisma.exclusiveConnection.count({
        where: { userAId: minId, userBId: maxId, status: { in: ['PENDING', 'ACTIVE'] } },
      }),
    ).toBe(1);

    // 4. Initiator cannot accept their own invitation (403)
    await request(app.getHttpServer())
      .post(`/api/v1/connections/invitations/${connId}/accept`)
      .set('Origin', origin)
      .set('Cookie', initiator.cookie)
      .set('X-CSRF-Token', initiator.csrfToken)
      .send({})
      .expect(403);

    // 5. Concurrent recipient accept retries activate cleanly & idempotently
    const [acc1, acc2] = await Promise.all([
      request(app.getHttpServer())
        .post(`/api/v1/connections/invitations/${connId}/accept`)
        .set('Origin', origin)
        .set('Cookie', recipient.cookie)
        .set('X-CSRF-Token', recipient.csrfToken)
        .send({}),
      request(app.getHttpServer())
        .post(`/api/v1/connections/invitations/${connId}/accept`)
        .set('Origin', origin)
        .set('Cookie', recipient.cookie)
        .set('X-CSRF-Token', recipient.csrfToken)
        .send({}),
    ]);
    expect(acc1.status).toBe(200);
    expect(acc2.status).toBe(200);
    expect(acc1.body.status).toBe('ACTIVE');
    expect(acc2.body.status).toBe('ACTIVE');
    expect(JSON.stringify(acc1.body)).not.toContain('genderIdentity');
    expect(JSON.stringify(acc1.body)).not.toContain('sexualOrientation');
    expect(JSON.stringify(acc1.body)).not.toContain('endedByUserId');

    // 6. Outsider cannot view or end connection (404)
    await request(app.getHttpServer())
      .get(`/api/v1/connections/${connId}`)
      .set('Cookie', carol.cookie)
      .expect(404);
    await request(app.getHttpServer())
      .post(`/api/v1/connections/${connId}/end`)
      .set('Origin', origin)
      .set('Cookie', carol.cookie)
      .set('X-CSRF-Token', carol.csrfToken)
      .send({})
      .expect(404);

    // 7. Simultaneous termination by BOTH users is atomic & idempotent
    const [end1, end2] = await Promise.all([
      request(app.getHttpServer())
        .post(`/api/v1/connections/${connId}/end`)
        .set('Origin', origin)
        .set('Cookie', alice.cookie)
        .set('X-CSRF-Token', alice.csrfToken)
        .send({}),
      request(app.getHttpServer())
        .post(`/api/v1/connections/${connId}/end`)
        .set('Origin', origin)
        .set('Cookie', bob.cookie)
        .set('X-CSRF-Token', bob.csrfToken)
        .send({}),
    ]);
    expect(end1.status).toBe(200);
    expect(end2.status).toBe(200);
    expect(end1.body.status).toBe('ENDED');
    expect(end2.body.status).toBe('ENDED');

    // 8. DB trigger prevents reactivating a terminal ENDED connection
    await expect(
      prisma.exclusiveConnection.update({
        where: { id: connId },
        data: { status: 'ACTIVE' },
      }),
    ).rejects.toThrow();

    // 9. New connection requires a fresh invitation; test DB unilateral-ACTIVE check too
    await expect(
      prisma.exclusiveConnection.create({
        data: {
          id: randomUUID(),
          matchingSessionId: sessionAB,
          userAId: maxId, // intentionally inverted
          userBId: minId,
          initiatorUserId: alice.userId,
          recipientUserId: bob.userId,
          status: 'PENDING',
          expiresAt: new Date(Date.now() + 60_000),
        },
      }),
    ).rejects.toThrow();

    // 10. Block immediately SAFETY_ENDs an active connection and hides it with 404
    const freshInv = await request(app.getHttpServer())
      .post('/api/v1/connections/invitations')
      .set('Origin', origin)
      .set('Cookie', alice.cookie)
      .set('X-CSRF-Token', alice.csrfToken)
      .send({ matchingSessionId: sessionAB })
      .expect(201);
    const freshId: string = freshInv.body.id;

    await request(app.getHttpServer())
      .post(`/api/v1/connections/invitations/${freshId}/accept`)
      .set('Origin', origin)
      .set('Cookie', bob.cookie)
      .set('X-CSRF-Token', bob.csrfToken)
      .send({})
      .expect(200);

    await request(app.getHttpServer())
      .post('/api/v1/blocks')
      .set('Origin', origin)
      .set('Cookie', alice.cookie)
      .set('X-CSRF-Token', alice.csrfToken)
      .send({ handle: bob.handle })
      .expect(201);

    const dbAfterBlock = await prisma.exclusiveConnection.findUniqueOrThrow({
      where: { id: freshId },
      select: { status: true, endedByUserId: true },
    });
    expect(dbAfterBlock.status).toBe('SAFETY_ENDED');
    expect(dbAfterBlock.endedByUserId).toBeNull();

    await request(app.getHttpServer())
      .get(`/api/v1/connections/${freshId}`)
      .set('Cookie', bob.cookie)
      .expect(404);

    // 11. Simultaneous accept/decline race resolves cleanly to ONE terminal/active state
    const dave = await seedAndLogin('dav');
    const sessionCD = await createActiveMatchSession(carol.userId, dave.userId);
    const invCD = await request(app.getHttpServer())
      .post('/api/v1/connections/invitations')
      .set('Origin', origin)
      .set('Cookie', carol.cookie)
      .set('X-CSRF-Token', carol.csrfToken)
      .send({ matchingSessionId: sessionCD })
      .expect(201);
    const cdId: string = invCD.body.id;

    const [rAcc, rDec] = await Promise.all([
      request(app.getHttpServer())
        .post(`/api/v1/connections/invitations/${cdId}/accept`)
        .set('Origin', origin)
        .set('Cookie', dave.cookie)
        .set('X-CSRF-Token', dave.csrfToken)
        .send({}),
      request(app.getHttpServer())
        .post(`/api/v1/connections/invitations/${cdId}/decline`)
        .set('Origin', origin)
        .set('Cookie', dave.cookie)
        .set('X-CSRF-Token', dave.csrfToken)
        .send({}),
    ]);
    expect([rAcc.status, rDec.status].sort()).toEqual([200, 409]);

    const finalCD = await prisma.exclusiveConnection.findUniqueOrThrow({
      where: { id: cdId },
      select: { status: true },
    });
    expect(['ACTIVE', 'DECLINED']).toContain(finalCD.status);

    // 12. Verify DB rejects unilateral ACTIVE without recipient_accepted_at/activated_at
    const eve = await seedAndLogin('eve');
    const frank = await seedAndLogin('frk');
    const sessionEF = await createActiveMatchSession(eve.userId, frank.userId);
    const [efMin, efMax] =
      eve.userId < frank.userId ? [eve.userId, frank.userId] : [frank.userId, eve.userId];
    await expect(
      prisma.exclusiveConnection.create({
        data: {
          id: randomUUID(),
          matchingSessionId: sessionEF,
          userAId: efMin,
          userBId: efMax,
          initiatorUserId: eve.userId,
          recipientUserId: frank.userId,
          status: 'ACTIVE',
          recipientAcceptedAt: null,
          activatedAt: null,
          expiresAt: new Date(Date.now() + 60_000),
        },
      }),
    ).rejects.toThrow();

    // 13. Verify account soft-delete safety-ends active connections cleanly
    const invEF = await request(app.getHttpServer())
      .post('/api/v1/connections/invitations')
      .set('Origin', origin)
      .set('Cookie', eve.cookie)
      .set('X-CSRF-Token', eve.csrfToken)
      .send({ matchingSessionId: sessionEF })
      .expect(201);
    const efId: string = invEF.body.id;

    await request(app.getHttpServer())
      .post(`/api/v1/connections/invitations/${efId}/accept`)
      .set('Origin', origin)
      .set('Cookie', frank.cookie)
      .set('X-CSRF-Token', frank.csrfToken)
      .send({})
      .expect(200);

    await request(app.getHttpServer())
      .delete('/api/v1/users/me')
      .set('Origin', origin)
      .set('Cookie', eve.cookie)
      .set('X-CSRF-Token', eve.csrfToken)
      .send({ password: pass })
      .expect(200);

    const afterDelete = await prisma.exclusiveConnection.findUniqueOrThrow({
      where: { id: efId },
      select: { status: true, endedByUserId: true },
    });
    expect(afterDelete.status).toBe('SAFETY_ENDED');
    expect(afterDelete.endedByUserId).toBeNull();
  });
});
