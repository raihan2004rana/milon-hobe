import { describe, expect, it } from 'vitest';
import {
  formatDeliveryLabel,
  formatPresenceLabel,
  reconcileMessageList,
  type UiMessage,
} from './chat-utils';

describe('chat-utils', () => {
  it('never conflates HIDDEN presence with OFFLINE', () => {
    expect(formatPresenceLabel({ state: 'HIDDEN', lastActiveAt: null })).toBeNull();
    expect(formatPresenceLabel({ state: 'ONLINE', lastActiveAt: null })).toBe('Online');
    expect(formatPresenceLabel({ state: 'OFFLINE', lastActiveAt: null })).toBe('Offline');
  });

  it('formats delivery states cleanly', () => {
    expect(formatDeliveryLabel('SENT')).toBe('Sent');
    expect(formatDeliveryLabel('DELIVERED')).toBe('Delivered');
    expect(formatDeliveryLabel('READ')).toBe('Read');
    expect(formatDeliveryLabel('SENT', 'failed')).toBe('Failed to send');
  });

  it('reconciles optimistic message by clientMessageId without duplicates', () => {
    const optimistic: UiMessage = {
      id: 'client-1',
      conversationId: 'conv-1',
      clientMessageId: 'client-1',
      senderRole: 'SELF',
      messageType: 'TEXT',
      content: 'hello',
      isDeleted: false,
      deliveryState: 'SENT',
      reactions: [],
      createdAt: '2027-01-02T10:00:00.000Z',
      editedAt: null,
      deletedAt: null,
      localStatus: 'sending',
    };
    const saved = { ...optimistic, id: 'server-uuid-1', localStatus: undefined };
    const next = reconcileMessageList([optimistic], saved);
    expect(next).toHaveLength(1);
    expect(next[0]!.id).toBe('server-uuid-1');
  });
});
