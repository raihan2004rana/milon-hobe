import { Test, TestingModule } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import cookieParser from 'cookie-parser';
import { randomUUID } from 'crypto';
import { io, type Socket } from 'socket.io-client';
import request from 'supertest';
import { CHAT_WS_EVENTS } from '@milon-hobe/shared';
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

function canonicalPair(a: string, b: string): [string, string] {
  return a < b ? [a, b] : [b, a];
}

describeWithDb('Phase 09 — Advanced Communication & WebSocket (real PG17 + Redis7)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let serverUrl: string;
  const origin = 'http://localhost:3000';
  const pass = 'quiet cedar bridge 2027';
  const createdUserIds: string[] = [];
  const socketsToClose: Socket[] = [];

  async function seedAndLogin(tag: string) {
    const userId = randomUUID();
    const suffix = userId.slice(0, 8);
    const email = `p9_${tag}_${suffix}@example.com`;
    const handle = `p9_${tag}_${suffix}`;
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
            displayName: `P9 ${tag}`,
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

  async function seedConnection(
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
    process.env['REDIS_URL'] = process.env['REDIS_URL'] ?? 'redis://127.0.0.1:6380';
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
    await app.listen(0);
    const address = app.getHttpServer().address() as { port: number };
    serverUrl = `http://127.0.0.1:${address.port}`;
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    for (const s of socketsToClose) {
      s.disconnect();
    }
    if (createdUserIds.length > 0) {
      await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
    }
    await app.close();
  });

  it('enforces eligibility, concurrent conversation creation, messaging lifecycle, reactions, read receipts, notifications, presence privacy & reporting', async () => {
    const alice = await seedAndLogin('alice');
    const bob = await seedAndLogin('bob');
    const outsider = await seedAndLogin('out');

    // PENDING connection cannot create conversation -> 409
    const pendingConnId = await seedConnection(alice.userId, bob.userId, 'PENDING');
    await request(app.getHttpServer())
      .post('/api/v1/conversations')
      .set('Origin', origin)
      .set('Cookie', alice.cookie)
      .set('x-csrf-token', alice.csrfToken)
      .send({ exclusiveConnectionId: pendingConnId })
      .expect(409);

    // Upgrade to ACTIVE
    const now = new Date();
    await prisma.exclusiveConnection.update({
      where: { id: pendingConnId },
      data: {
        status: 'ACTIVE',
        initiatorAcceptedAt: now,
        recipientAcceptedAt: now,
        activatedAt: now,
      },
    });

    // Concurrent creation yields single conversation
    const [c1, c2] = await Promise.all([
      request(app.getHttpServer())
        .post('/api/v1/conversations')
        .set('Origin', origin)
        .set('Cookie', alice.cookie)
        .set('x-csrf-token', alice.csrfToken)
        .send({ exclusiveConnectionId: pendingConnId }),
      request(app.getHttpServer())
        .post('/api/v1/conversations')
        .set('Origin', origin)
        .set('Cookie', bob.cookie)
        .set('x-csrf-token', bob.csrfToken)
        .send({ exclusiveConnectionId: pendingConnId }),
    ]);
    expect(c1.status).toBe(200);
    expect(c2.status).toBe(200);
    expect(c1.body.id).toBe(c2.body.id);
    const convId = c1.body.id as string;

    // Outsider cannot read conversation -> 404
    await request(app.getHttpServer())
      .get(`/api/v1/conversations/${convId}`)
      .set('Cookie', outsider.cookie)
      .expect(404);

    // Sender spoofing rejected by strict Zod -> 400
    await request(app.getHttpServer())
      .post(`/api/v1/conversations/${convId}/messages`)
      .set('Origin', origin)
      .set('Cookie', alice.cookie)
      .set('x-csrf-token', alice.csrfToken)
      .send({
        clientMessageId: 'spoof-test-123',
        content: 'hello',
        senderId: bob.userId,
      })
      .expect(400);

    // Idempotent send
    const m1 = await request(app.getHttpServer())
      .post(`/api/v1/conversations/${convId}/messages`)
      .set('Origin', origin)
      .set('Cookie', alice.cookie)
      .set('x-csrf-token', alice.csrfToken)
      .send({ clientMessageId: 'idem-msg-0001', content: 'First message' })
      .expect(201);
    const m1Dup = await request(app.getHttpServer())
      .post(`/api/v1/conversations/${convId}/messages`)
      .set('Origin', origin)
      .set('Cookie', alice.cookie)
      .set('x-csrf-token', alice.csrfToken)
      .send({ clientMessageId: 'idem-msg-0001', content: 'First message' })
      .expect(201);
    expect(m1Dup.body.id).toBe(m1.body.id);

    // Bob receives safe notification (without message content!)
    const bobNotifs = await request(app.getHttpServer())
      .get('/api/v1/notifications')
      .set('Cookie', bob.cookie)
      .expect(200);
    expect(bobNotifs.body.unreadCount).toBe(1);
    expect(JSON.stringify(bobNotifs.body)).not.toContain('First message');

    // Alice cannot mark Bob's notification read
    await request(app.getHttpServer())
      .post(`/api/v1/notifications/${bobNotifs.body.items[0].id}/read`)
      .set('Origin', origin)
      .set('Cookie', alice.cookie)
      .set('x-csrf-token', alice.csrfToken)
      .send({})
      .expect(404);

    // Bob reacts -> unique & valid emoji
    const reactRes = await request(app.getHttpServer())
      .post(`/api/v1/conversations/${convId}/messages/${m1.body.id}/reactions`)
      .set('Origin', origin)
      .set('Cookie', bob.cookie)
      .set('x-csrf-token', bob.csrfToken)
      .send({ reaction: '❤️' })
      .expect(200);
    expect(reactRes.body.reactions).toEqual([{ reaction: '❤️', count: 1, reactedByMe: true }]);

    // Alice edits her own message; Bob cannot edit Alice's
    await request(app.getHttpServer())
      .patch(`/api/v1/conversations/${convId}/messages/${m1.body.id}`)
      .set('Origin', origin)
      .set('Cookie', bob.cookie)
      .set('x-csrf-token', bob.csrfToken)
      .send({ content: 'tamper' })
      .expect(403);
    const edited = await request(app.getHttpServer())
      .patch(`/api/v1/conversations/${convId}/messages/${m1.body.id}`)
      .set('Origin', origin)
      .set('Cookie', alice.cookie)
      .set('x-csrf-token', alice.csrfToken)
      .send({ content: 'First message edited' })
      .expect(200);
    expect(edited.body.content).toBe('First message edited');
    expect(edited.body.editedAt).toBeTruthy();

    // Presence privacy: HIDDEN is never conflated with OFFLINE
    await request(app.getHttpServer())
      .patch('/api/v1/users/me/presence-privacy')
      .set('Origin', origin)
      .set('Cookie', alice.cookie)
      .set('x-csrf-token', alice.csrfToken)
      .send({ showPresenceStatus: false })
      .expect(200);
    const bobView = await request(app.getHttpServer())
      .get(`/api/v1/conversations/${convId}`)
      .set('Cookie', bob.cookie)
      .expect(200);
    expect(bobView.body.peer.presence.state).toBe('HIDDEN');

    // Bob reports Alice's message (MESSAGE_REF)
    await request(app.getHttpServer())
      .post(`/api/v1/conversations/${convId}/report`)
      .set('Origin', origin)
      .set('Cookie', bob.cookie)
      .set('x-csrf-token', bob.csrfToken)
      .send({ category: 'HARASSMENT', messageId: m1.body.id, description: 'Test safety report' })
      .expect(201);

    // Soft-delete hides content from peer while preserving DB row for evidence
    await request(app.getHttpServer())
      .delete(`/api/v1/conversations/${convId}/messages/${m1.body.id}`)
      .set('Origin', origin)
      .set('Cookie', alice.cookie)
      .set('x-csrf-token', alice.csrfToken)
      .expect(200);
    const histAfterDelete = await request(app.getHttpServer())
      .get(`/api/v1/conversations/${convId}/messages`)
      .set('Cookie', bob.cookie)
      .expect(200);
    expect(histAfterDelete.body.items[0].isDeleted).toBe(true);
    expect(histAfterDelete.body.items[0].content).toBeNull();
    const rawRow = await prisma.message.findUniqueOrThrow({ where: { id: m1.body.id } });
    expect(rawRow.deletedAt).not.toBeNull();
  });

  it('authenticates WebSocket connections via HttpOnly cookie, delivers messages live, and blocks unauthorized access', async () => {
    const alice = await seedAndLogin('ws_a');
    const bob = await seedAndLogin('ws_b');
    const outsider = await seedAndLogin('ws_out');
    const connId = await seedConnection(alice.userId, bob.userId, 'ACTIVE');
    const convRes = await request(app.getHttpServer())
      .post('/api/v1/conversations')
      .set('Origin', origin)
      .set('Cookie', alice.cookie)
      .set('x-csrf-token', alice.csrfToken)
      .send({ exclusiveConnectionId: connId })
      .expect(200);
    const convId = convRes.body.id as string;

    // Query-token attempt must be rejected with connect_error
    const queryRejected = await new Promise<string>((resolve) => {
      const badSock = io(serverUrl, {
        path: '/socket.io',
        reconnection: false,
        query: { token: 'should-be-rejected' },
        transports: ['websocket'],
      });
      socketsToClose.push(badSock);
      badSock.on('connect_error', (err) => {
        badSock.disconnect();
        resolve(err.message);
      });
      badSock.on('connect', () => {
        badSock.disconnect();
        resolve('CONNECTED_UNEXPECTEDLY');
      });
    });
    expect(queryRejected).toBe('QUERY_TOKEN_REJECTED');

    const aSock = io(serverUrl, {
      path: '/socket.io',
      reconnection: false,
      extraHeaders: { Cookie: alice.cookie, Origin: origin },
      transports: ['websocket'],
    });
    const bSock = io(serverUrl, {
      path: '/socket.io',
      reconnection: false,
      extraHeaders: { Cookie: bob.cookie, Origin: origin },
      transports: ['websocket'],
    });
    const oSock = io(serverUrl, {
      path: '/socket.io',
      reconnection: false,
      extraHeaders: { Cookie: outsider.cookie, Origin: origin },
      transports: ['websocket'],
    });
    socketsToClose.push(aSock, bSock, oSock);

    await Promise.all([
      new Promise<void>((res) => aSock.on('connect', () => res())),
      new Promise<void>((res) => bSock.on('connect', () => res())),
      new Promise<void>((res) => oSock.on('connect', () => res())),
    ]);

    // Outsider cannot join room
    const outsiderJoin = await new Promise<{ ok: boolean }>((res) => {
      oSock.emit(CHAT_WS_EVENTS.join, { conversationId: convId }, (ack: { ok: boolean }) =>
        res(ack),
      );
    });
    expect(outsiderJoin.ok).toBe(false);

    // Alice & Bob join room
    await Promise.all([
      new Promise<void>((res) =>
        aSock.emit(CHAT_WS_EVENTS.join, { conversationId: convId }, () => res()),
      ),
      new Promise<void>((res) =>
        bSock.emit(CHAT_WS_EVENTS.join, { conversationId: convId }, () => res()),
      ),
    ]);

    const receivedByBob = new Promise<{ content: string; senderRole: string }>((res) => {
      bSock.on(CHAT_WS_EVENTS.message, (msg: { content: string; senderRole: string }) => res(msg));
    });

    aSock.emit(CHAT_WS_EVENTS.sendMessage, {
      conversationId: convId,
      clientMessageId: 'ws-live-msg-01',
      content: 'Live WebSocket hello!',
    });

    const delivered = await receivedByBob;
    expect(delivered.content).toBe('Live WebSocket hello!');
    expect(delivered.senderRole).toBe('PEER');

    // Blocking immediately terminates conversation and blocks sends
    await request(app.getHttpServer())
      .post('/api/v1/blocks')
      .set('Origin', origin)
      .set('Cookie', bob.cookie)
      .set('x-csrf-token', bob.csrfToken)
      .send({ handle: alice.handle })
      .expect(201);

    await request(app.getHttpServer())
      .post(`/api/v1/conversations/${convId}/messages`)
      .set('Origin', origin)
      .set('Cookie', alice.cookie)
      .set('x-csrf-token', alice.csrfToken)
      .send({ clientMessageId: 'after-block-01', content: 'should fail' })
      .expect(409);

    // DB trigger blocks reactivating a SAFETY_ENDED conversation
    await expect(
      prisma.conversation.update({
        where: { id: convId },
        data: { status: 'ACTIVE', endedAt: null },
      }),
    ).rejects.toThrow();
  });

  it('enforces distributed Redis socket cap, invalid-origin rejection, UUID-free typing, and cross-instance pub/sub delivery', async () => {
    const alice = await seedAndLogin('mi_a');
    const bob = await seedAndLogin('mi_b');
    const connId = await seedConnection(alice.userId, bob.userId, 'ACTIVE');
    const convRes = await request(app.getHttpServer())
      .post('/api/v1/conversations')
      .set('Origin', origin)
      .set('Cookie', alice.cookie)
      .set('x-csrf-token', alice.csrfToken)
      .send({ exclusiveConnectionId: connId })
      .expect(200);
    const convId = convRes.body.id as string;

    // Invalid Origin WebSocket rejected with connect_error
    const originRejected = await new Promise<string>((resolve) => {
      const evilOriginSock = io(serverUrl, {
        path: '/socket.io',
        reconnection: false,
        extraHeaders: { Cookie: alice.cookie, Origin: 'https://evil.example.com' },
        transports: ['websocket'],
      });
      socketsToClose.push(evilOriginSock);
      evilOriginSock.on('connect_error', (err) => {
        evilOriginSock.disconnect();
        resolve(err.message);
      });
      evilOriginSock.on('connect', () => {
        evilOriginSock.disconnect();
        resolve('CONNECTED_UNEXPECTEDLY');
      });
    });
    expect(originRejected).toBe('ORIGIN_REJECTED');

    // Boot a SECOND independent NestJS API instance sharing PG17 + Redis7
    const secondModule: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(MAIL_SENDER)
      .useValue(new CaptureMailSender())
      .compile();
    const app2 = secondModule.createNestApplication();
    app2.use(cookieParser());
    app2.setGlobalPrefix('api/v1', { exclude: ['health', 'health/live', 'health/ready'] });
    await app2.listen(0);
    const addr2 = app2.getHttpServer().address() as { port: number };
    const serverUrl2 = `http://127.0.0.1:${addr2.port}`;

    try {
      // Alice connects on instance 1, Bob connects on instance 2
      const aSock = io(serverUrl, {
        path: '/socket.io',
        reconnection: false,
        extraHeaders: { Cookie: alice.cookie, Origin: origin },
        transports: ['websocket'],
      });
      const bSock2 = io(serverUrl2, {
        path: '/socket.io',
        reconnection: false,
        extraHeaders: { Cookie: bob.cookie, Origin: origin },
        transports: ['websocket'],
      });
      socketsToClose.push(aSock, bSock2);

      await Promise.all([
        new Promise<void>((res) => aSock.on('connect', () => res())),
        new Promise<void>((res) => bSock2.on('connect', () => res())),
      ]);
      await Promise.all([
        new Promise<void>((res) =>
          aSock.emit(CHAT_WS_EVENTS.join, { conversationId: convId }, () => res()),
        ),
        new Promise<void>((res) =>
          bSock2.emit(CHAT_WS_EVENTS.join, { conversationId: convId }, () => res()),
        ),
      ]);

      // Typing event crosses instances via Redis and omits peer userId UUID
      const typingReceived = new Promise<Record<string, unknown>>((res) => {
        bSock2.once(CHAT_WS_EVENTS.typing, (p: Record<string, unknown>) => res(p));
      });
      aSock.emit(CHAT_WS_EVENTS.typingStart, { conversationId: convId });
      const typingPayload = await typingReceived;
      expect(typingPayload['isTyping']).toBe(true);
      expect(typingPayload['userId']).toBeUndefined();

      // Cross-instance message delivery (Alice on server1 -> Bob on server2 via Redis pub/sub)
      const crossMsgPromise = new Promise<{ content: string; senderRole: string }>((res) => {
        bSock2.once(CHAT_WS_EVENTS.message, (m: { content: string; senderRole: string }) => res(m));
      });
      aSock.emit(CHAT_WS_EVENTS.sendMessage, {
        conversationId: convId,
        clientMessageId: 'cross-inst-msg-1',
        content: 'Across instances!',
      });
      const crossMsg = await crossMsgPromise;
      expect(crossMsg.content).toBe('Across instances!');
      expect(crossMsg.senderRole).toBe('PEER');

      // Distributed per-user socket cap (CHAT_MAX_CONNECTIONS_PER_USER = 5 across instances!)
      const extraSockets: Socket[] = [];
      for (let i = 0; i < 4; i++) {
        const s = io(i % 2 === 0 ? serverUrl : serverUrl2, {
          path: '/socket.io',
          reconnection: false,
          extraHeaders: { Cookie: alice.cookie, Origin: origin },
          transports: ['websocket'],
        });
        extraSockets.push(s);
        socketsToClose.push(s);
        await new Promise<void>((res) => s.on('connect', () => res()));
      }

      // 6th socket MUST be rejected by Redis Lua cap even on instance 2!
      const rejectedSixth = await new Promise<string>((resolve) => {
        const sixth = io(serverUrl2, {
          path: '/socket.io',
          reconnection: false,
          extraHeaders: { Cookie: alice.cookie, Origin: origin },
          transports: ['websocket'],
        });
        socketsToClose.push(sixth);
        sixth.on('connect_error', (err) => {
          sixth.disconnect();
          resolve(err.message);
        });
        sixth.on('connect', () => {
          sixth.disconnect();
          resolve('CONNECTED_UNEXPECTEDLY');
        });
      });
      expect(rejectedSixth).toBe('MAX_CONNECTIONS_REACHED');

      for (const s of extraSockets) {
        s.disconnect();
      }
      aSock.disconnect();
      bSock2.disconnect();
    } finally {
      await app2.close();
    }
  }, 25_000);
});
