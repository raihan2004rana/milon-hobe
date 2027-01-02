import { describe, expect, it } from 'vitest';
import {
  AddReactionRequestSchema,
  CHAT_LIMITS,
  CreateConversationRequestSchema,
  MarkConversationReadRequestSchema,
  SendMessageRequestSchema,
  WsSendMessageSchema,
} from '../index';

describe('Phase 09 chat shared contracts', () => {
  it('validates clean text messages and rejects whitespace, control chars, oversize, and spoofing fields', () => {
    const ok = SendMessageRequestSchema.parse({
      clientMessageId: 'client-msg-1234',
      content: '  Hello world!\r\nSecond line  ',
    });
    expect(ok.content).toBe('Hello world!\nSecond line');

    expect(() =>
      SendMessageRequestSchema.parse({ clientMessageId: 'client-msg-1234', content: '   ' }),
    ).toThrow();

    expect(() =>
      SendMessageRequestSchema.parse({
        clientMessageId: 'client-msg-1234',
        content: 'bad\u0000text',
      }),
    ).toThrow();

    expect(() =>
      SendMessageRequestSchema.parse({
        clientMessageId: 'client-msg-1234',
        content: 'x'.repeat(CHAT_LIMITS.maxMessageLength + 1),
      }),
    ).toThrow();

    expect(() =>
      SendMessageRequestSchema.parse({
        clientMessageId: 'client-msg-1234',
        content: 'hi',
        senderId: '00000000-0000-4000-8000-000000000001',
      }),
    ).toThrow();
  });

  it('restricts reactions strictly to the predefined emoji allowlist', () => {
    expect(AddReactionRequestSchema.parse({ reaction: '👍' }).reaction).toBe('👍');
    expect(() => AddReactionRequestSchema.parse({ reaction: '<script>' })).toThrow();
    expect(() => AddReactionRequestSchema.parse({ reaction: '🚀' })).toThrow();
  });

  it('validates conversation, read cursor, and WebSocket message schemas strictly', () => {
    const uuid = '11111111-1111-4111-8111-111111111111';
    expect(CreateConversationRequestSchema.parse({ exclusiveConnectionId: uuid })).toEqual({
      exclusiveConnectionId: uuid,
    });
    expect(MarkConversationReadRequestSchema.parse({ lastReadMessageId: uuid })).toEqual({
      lastReadMessageId: uuid,
    });
    expect(
      WsSendMessageSchema.parse({
        conversationId: uuid,
        clientMessageId: 'ws-client-1234',
        content: 'Hi there',
      }).content,
    ).toBe('Hi there');
    expect(() =>
      WsSendMessageSchema.parse({
        conversationId: uuid,
        clientMessageId: 'ws-client-1234',
        content: 'Hi there',
        recipientId: uuid,
      }),
    ).toThrow();
  });
});
