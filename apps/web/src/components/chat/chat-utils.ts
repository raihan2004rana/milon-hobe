import type {
  ConversationPeerPresenceDto,
  MessageDeliveryState,
  MessageDto,
} from '@milon-hobe/shared';

export interface UiMessage extends MessageDto {
  localStatus?: 'sending' | 'failed';
  localError?: string;
}

export function formatChatTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export function formatChatDateSeparator(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const today = new Date();
  if (date.toDateString() === today.toDateString()) {
    return 'Today';
  }
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  if (date.toDateString() === yesterday.toDateString()) {
    return 'Yesterday';
  }
  return date.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}

export function formatPresenceLabel(presence: ConversationPeerPresenceDto): string | null {
  if (presence.state === 'HIDDEN') {
    return null;
  }
  if (presence.state === 'ONLINE') {
    return 'Online';
  }
  if (!presence.lastActiveAt) {
    return 'Offline';
  }
  const d = new Date(presence.lastActiveAt);
  if (Number.isNaN(d.getTime())) {
    return 'Offline';
  }
  return `Last active ${d.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}`;
}

export function formatDeliveryLabel(
  state: MessageDeliveryState,
  localStatus?: UiMessage['localStatus'],
): string {
  if (localStatus === 'sending') return 'Sending…';
  if (localStatus === 'failed') return 'Failed to send';
  switch (state) {
    case 'READ':
      return 'Read';
    case 'DELIVERED':
      return 'Delivered';
    default:
      return 'Sent';
  }
}

export function reconcileMessageList(existing: UiMessage[], incoming: MessageDto): UiMessage[] {
  const byIdIndex = existing.findIndex((m) => m.id === incoming.id);
  if (byIdIndex >= 0) {
    const next = existing.slice();
    next[byIdIndex] = { ...incoming };
    return next;
  }
  if (incoming.clientMessageId) {
    const byClientIndex = existing.findIndex(
      (m) => m.clientMessageId === incoming.clientMessageId && m.senderRole === 'SELF',
    );
    if (byClientIndex >= 0) {
      const next = existing.slice();
      next[byClientIndex] = { ...incoming };
      return next;
    }
  }
  return [...existing, { ...incoming }];
}

export function getSocketBaseUrl(apiUrl: string): string {
  try {
    return new URL(apiUrl).origin;
  } catch {
    return 'http://localhost:4000';
  }
}

export function generateClientMessageId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `msg-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export function describeChatError(error: unknown): string {
  if (error instanceof Error && error.message.trim().length > 0) {
    return error.message;
  }
  return 'Unable to complete chat action. Please try again.';
}

export function isMessageWithinEditWindow(
  createdAtIso: string,
  editWindowSeconds: number = 900,
  nowMs: number = Date.now(),
): boolean {
  const createdMs = Date.parse(createdAtIso);
  if (Number.isNaN(createdMs)) return false;
  return (nowMs - createdMs) / 1000 <= editWindowSeconds;
}
