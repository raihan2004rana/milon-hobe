import { ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { roundLastActiveToBucket } from './chat-redis.service';
import { ChatService } from './chat.service';

const USER_A = '11111111-1111-4111-8111-111111111111';
const USER_B = '22222222-2222-4222-8222-222222222222';
const OUTSIDER = '33333333-3333-4333-8333-333333333333';
const CONN_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const CONV_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const MSG_1 = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const MSG_2 = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const T1 = new Date('2027-01-02T10:00:00.000Z');
const T2 = new Date('2027-01-02T10:05:00.000Z');

function makeConfig(overrides: Record<string, unknown> = {}): ConfigService {
  const map: Record<string, unknown> = {
    CHAT_ENABLED: true,
    CHAT_MAX_MESSAGE_LENGTH: 2000,
    CHAT_EDIT_WINDOW_SECONDS: 900,
    ...overrides,
  };
  return { get: (k: string) => map[k] } as unknown as ConfigService;
}

describe('ChatService & ChatRedis helpers', () => {
  it('rounds lastActive timestamps to 5-minute privacy buckets', () => {
    const rounded = roundLastActiveToBucket(new Date('2027-01-02T10:07:42.123Z'));
    expect(rounded).toBe('2027-01-02T10:05:00.000Z');
  });

  it('rejects conversation creation if exclusive connection is not ACTIVE', async () => {
    const tx = {
      $executeRaw: jest.fn().mockResolvedValue(1),
      exclusiveConnection: {
        findUnique: jest.fn().mockResolvedValue({ id: CONN_ID, status: 'PENDING' }),
      },
    };
    const prisma = {
      exclusiveConnection: {
        findUnique: jest
          .fn()
          .mockResolvedValue({ id: CONN_ID, userAId: USER_A, userBId: USER_B, status: 'PENDING' }),
      },
      $transaction: jest.fn((fn: (c: typeof tx) => unknown) => fn(tx)),
    };
    const service = new ChatService(
      prisma as never,
      { record: jest.fn() } as never,
      { createSafeNotification: jest.fn() } as never,
      { publish: jest.fn(), setTyping: jest.fn() } as never,
      makeConfig(),
    );

    await expect(service.ensureConversationForConnection(USER_A, CONN_ID)).rejects.toBeInstanceOf(
      ConflictException,
    );
  });

  it('prevents non-participants from reading or sending messages (anti-IDOR)', async () => {
    const prisma = {
      conversation: {
        findUnique: jest.fn().mockResolvedValue({
          id: CONV_ID,
          participantAId: USER_A,
          participantBId: USER_B,
        }),
      },
    };
    const service = new ChatService(
      prisma as never,
      { record: jest.fn() } as never,
      { createSafeNotification: jest.fn() } as never,
      { publish: jest.fn(), setTyping: jest.fn() } as never,
      makeConfig(),
    );

    await expect(service.listMessages(OUTSIDER, CONV_ID)).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      service.sendMessage(OUTSIDER, CONV_ID, { clientMessageId: 'cid-12345', content: 'hi' }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('returns existing message idempotently on duplicate clientMessageId without duplicate notification or publish', async () => {
    const existingMsg = {
      id: MSG_1,
      conversationId: CONV_ID,
      senderId: USER_A,
      clientMessageId: 'cid-dup-1234',
      messageType: 'TEXT',
      content: 'Hello once',
      editedAt: null,
      deletedAt: null,
      createdAt: T1,
      reactions: [],
    };
    const tx = {
      $executeRaw: jest.fn().mockResolvedValue(1),
      conversation: {
        findUnique: jest.fn().mockResolvedValue({
          id: CONV_ID,
          status: 'ACTIVE',
          exclusiveConnection: { status: 'ACTIVE' },
        }),
      },
      userBlock: { findFirst: jest.fn().mockResolvedValue(null) },
      user: { count: jest.fn().mockResolvedValue(2) },
      message: { findFirst: jest.fn().mockResolvedValue(existingMsg), create: jest.fn() },
    };
    const prisma = {
      conversation: {
        findUnique: jest.fn().mockResolvedValue({
          id: CONV_ID,
          participantAId: USER_A,
          participantBId: USER_B,
        }),
      },
      $transaction: jest.fn((fn: (c: typeof tx) => unknown) => fn(tx)),
    };
    const notifications = { createSafeNotification: jest.fn() };
    const chatRedis = { publish: jest.fn(), setTyping: jest.fn() };
    const service = new ChatService(
      prisma as never,
      { record: jest.fn() } as never,
      notifications as never,
      chatRedis as never,
      makeConfig(),
    );

    const res = await service.sendMessage(USER_A, CONV_ID, {
      clientMessageId: 'cid-dup-1234',
      content: 'Hello once',
    });
    expect(res.duplicate).toBe(true);
    expect(res.message.id).toBe(MSG_1);
    expect(tx.message.create).not.toHaveBeenCalled();
    expect(notifications.createSafeNotification).not.toHaveBeenCalled();
    expect(chatRedis.publish).not.toHaveBeenCalled();
  });

  it('enforces owner-only edit/delete and edit window', async () => {
    const tx = {
      conversation: {
        findUnique: jest.fn().mockResolvedValue({
          id: CONV_ID,
          participantAId: USER_A,
          participantBId: USER_B,
          status: 'ACTIVE',
          exclusiveConnection: { status: 'ACTIVE' },
        }),
      },
      userBlock: { findFirst: jest.fn().mockResolvedValue(null) },
      message: {
        findFirst: jest.fn().mockResolvedValueOnce({
          id: MSG_1,
          senderId: USER_B,
          messageType: 'TEXT',
          deletedAt: null,
          createdAt: T1,
        }),
      },
    };
    const prisma = { $transaction: jest.fn((fn: (c: typeof tx) => unknown) => fn(tx)) };
    const service = new ChatService(
      prisma as never,
      { record: jest.fn() } as never,
      { createSafeNotification: jest.fn() } as never,
      { publish: jest.fn() } as never,
      makeConfig(),
    );

    await expect(
      service.editMessage(USER_A, CONV_ID, MSG_1, { content: 'hack' }, T2),
    ).rejects.toBeInstanceOf(ForbiddenException);

    // Edit window expired (>900s)
    tx.message.findFirst.mockResolvedValueOnce({
      id: MSG_1,
      senderId: USER_A,
      messageType: 'TEXT',
      deletedAt: null,
      createdAt: new Date(T2.getTime() - 1000 * 1000),
    });
    await expect(
      service.editMessage(USER_A, CONV_ID, MSG_1, { content: 'too late' }, T2),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('keeps read cursor strictly monotonic (never moves backwards)', async () => {
    const tx = {
      conversation: {
        findUnique: jest.fn().mockResolvedValue({
          id: CONV_ID,
          participantAId: USER_A,
          participantBId: USER_B,
        }),
      },
      message: {
        findFirst: jest.fn().mockResolvedValue({ id: MSG_1, createdAt: T1 }),
      },
      conversationParticipant: {
        findUniqueOrThrow: jest.fn().mockResolvedValue({
          id: 'part-1',
          lastReadMessageId: MSG_2,
          lastReadAt: T2,
          lastReadMessage: { id: MSG_2, createdAt: T2 },
          lastDeliveredMessage: { id: MSG_2, createdAt: T2 },
        }),
        update: jest.fn(),
      },
    };
    const prisma = { $transaction: jest.fn((fn: (c: typeof tx) => unknown) => fn(tx)) };
    const chatRedis = { publish: jest.fn() };
    const service = new ChatService(
      prisma as never,
      { record: jest.fn() } as never,
      { createSafeNotification: jest.fn() } as never,
      chatRedis as never,
      makeConfig(),
    );

    const res = await service.markRead(USER_A, CONV_ID, MSG_1, T2);
    expect(res.lastReadMessageId).toBe(MSG_2);
    expect(tx.conversationParticipant.update).not.toHaveBeenCalled();
    expect(chatRedis.publish).not.toHaveBeenCalled();
  });
});
