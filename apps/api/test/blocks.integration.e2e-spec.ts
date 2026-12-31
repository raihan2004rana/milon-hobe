import { Test, TestingModule } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { BlockedUsersResponseSchema } from '@milon-hobe/shared';
import { AppModule } from '../src/app.module';
import { BlocksService } from '../src/blocks/blocks.service';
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

describeWithDb('BlocksModule Integration (real PostgreSQL: milon_hobe_test)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let blocksService: BlocksService;
  const mailCapture = new CaptureMailSender();
  const origin = 'http://localhost:3000';

  const aliceEmail = 'blk_alice@example.com';
  const aliceHandle = 'blk_alice_01';
  const bobEmail = 'blk_bob@example.com';
  const bobHandle = 'blk_bob_01';
  const carolEmail = 'blk_carol@example.com';
  const carolHandle = 'blk_carol_01';
  const pass = 'quiet cedar lantern 2026';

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
    blocksService = app.get(BlocksService);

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

  it('enforces auth, CSRF, strict schemas, ownership, bidirectional checks, ordering, allowlisting, and audit events', async () => {
    // 1. Unauthenticated requests rejected
    await request(app.getHttpServer()).get('/api/v1/blocks').expect(401);
    await request(app.getHttpServer())
      .post('/api/v1/blocks')
      .set('Origin', origin)
      .send({ handle: bobHandle })
      .expect(401);

    const alice = await registerAndLogin(aliceEmail, aliceHandle, 'Alice Blk');
    const bob = await registerAndLogin(bobEmail, bobHandle, 'Bob Blk');
    const carol = await registerAndLogin(carolEmail, carolHandle, 'Carol Blk');

    // 2. CSRF protection on mutations
    await request(app.getHttpServer())
      .post('/api/v1/blocks')
      .set('Origin', origin)
      .set('Cookie', alice.cookie)
      .send({ handle: bobHandle })
      .expect(403);

    // 3. Reject unexpected fields (no caller-supplied blockerUserId)
    await request(app.getHttpServer())
      .post('/api/v1/blocks')
      .set('Origin', origin)
      .set('Cookie', alice.cookie)
      .set('X-CSRF-Token', alice.csrf)
      .send({ handle: bobHandle, blockerUserId: carol.userId })
      .expect(400);

    // 4. Reject self-block and nonexistent handle
    await request(app.getHttpServer())
      .post('/api/v1/blocks')
      .set('Origin', origin)
      .set('Cookie', alice.cookie)
      .set('X-CSRF-Token', alice.csrf)
      .send({ handle: aliceHandle })
      .expect(400);

    await request(app.getHttpServer())
      .post('/api/v1/blocks')
      .set('Origin', origin)
      .set('Cookie', alice.cookie)
      .set('X-CSRF-Token', alice.csrf)
      .send({ handle: 'nonexistent_user_99' })
      .expect(404);

    // 5. Alice blocks Bob (and idempotently repeats)
    const firstBlock = await request(app.getHttpServer())
      .post('/api/v1/blocks')
      .set('Origin', origin)
      .set('Cookie', alice.cookie)
      .set('X-CSRF-Token', alice.csrf)
      .send({ handle: bobHandle })
      .expect(201);
    expect(firstBlock.body.handle).toBe(bobHandle);
    expect(firstBlock.body.displayName).toBe('Bob Blk');
    expect(firstBlock.body.blockedUserId).toBeUndefined();

    const dupBlock = await request(app.getHttpServer())
      .post('/api/v1/blocks')
      .set('Origin', origin)
      .set('Cookie', alice.cookie)
      .set('X-CSRF-Token', alice.csrf)
      .send({ handle: bobHandle })
      .expect(201);
    expect(dupBlock.body.blockedAt).toBe(firstBlock.body.blockedAt);

    // 6. Alice also blocks Carol; list respects ordering, limit, and strict allowlist
    await request(app.getHttpServer())
      .post('/api/v1/blocks')
      .set('Origin', origin)
      .set('Cookie', alice.cookie)
      .set('X-CSRF-Token', alice.csrf)
      .send({ handle: carolHandle })
      .expect(201);

    const listAll = await request(app.getHttpServer())
      .get('/api/v1/blocks')
      .set('Cookie', alice.cookie)
      .expect(200);
    expect(BlockedUsersResponseSchema.safeParse(listAll.body).success).toBe(true);
    expect(listAll.body.items.map((i: { handle: string }) => i.handle)).toEqual([
      carolHandle,
      bobHandle,
    ]);

    const listOne = await request(app.getHttpServer())
      .get('/api/v1/blocks?limit=1')
      .set('Cookie', alice.cookie)
      .expect(200);
    expect(listOne.body.items).toHaveLength(1);
    expect(listOne.body.items[0].handle).toBe(carolHandle);

    // Invalid query rejected strictly
    await request(app.getHttpServer())
      .get('/api/v1/blocks?limit=500')
      .set('Cookie', alice.cookie)
      .expect(400);
    await request(app.getHttpServer())
      .get('/api/v1/blocks?extra=1')
      .set('Cookie', alice.cookie)
      .expect(400);

    // 7. Bidirectional block check works in both directions and false for unrelated users
    expect(await blocksService.isBlockedBetween(alice.userId, bob.userId)).toBe(true);
    expect(await blocksService.isBlockedBetween(bob.userId, alice.userId)).toBe(true);
    expect(await blocksService.isBlockedBetween(bob.userId, carol.userId)).toBe(false);

    // 8. Carol cannot delete Alice's block on Bob (ownership / IDOR protection)
    await request(app.getHttpServer())
      .delete(`/api/v1/blocks/${bobHandle}`)
      .set('Origin', origin)
      .set('Cookie', carol.cookie)
      .set('X-CSRF-Token', carol.csrf)
      .expect(404);
    expect(await blocksService.isBlockedBetween(alice.userId, bob.userId)).toBe(true);

    // 9. Alice unblocks Bob; repeating returns 404
    await request(app.getHttpServer())
      .delete(`/api/v1/blocks/${bobHandle}`)
      .set('Origin', origin)
      .set('Cookie', alice.cookie)
      .set('X-CSRF-Token', alice.csrf)
      .expect(200);
    expect(await blocksService.isBlockedBetween(alice.userId, bob.userId)).toBe(false);

    await request(app.getHttpServer())
      .delete(`/api/v1/blocks/${bobHandle}`)
      .set('Origin', origin)
      .set('Cookie', alice.cookie)
      .set('X-CSRF-Token', alice.csrf)
      .expect(404);

    // 10. Audit events recorded accurately (2 created — no dup on retry — and 1 removed)
    const auditRows = await prisma.auditLog.findMany({
      where: {
        actorUserId: alice.userId,
        action: { in: ['USER_BLOCK_CREATED', 'USER_BLOCK_REMOVED'] },
      },
      select: { action: true, metadata: true },
    });
    expect(auditRows.filter((r) => r.action === 'USER_BLOCK_CREATED')).toHaveLength(2);
    expect(auditRows.filter((r) => r.action === 'USER_BLOCK_REMOVED')).toHaveLength(1);
  });
});
