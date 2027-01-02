export const CONVERSATION_STATUSES = ['ACTIVE', 'ENDED', 'SAFETY_ENDED'] as const;
export type ConversationStatus = (typeof CONVERSATION_STATUSES)[number];

export const MESSAGE_TYPES = ['TEXT', 'SYSTEM'] as const;
export type MessageType = (typeof MESSAGE_TYPES)[number];

export const MESSAGE_DELIVERY_STATES = ['SENT', 'DELIVERED', 'READ'] as const;
export type MessageDeliveryState = (typeof MESSAGE_DELIVERY_STATES)[number];

export const PRESENCE_STATES = ['ONLINE', 'OFFLINE', 'HIDDEN'] as const;
export type PresenceState = (typeof PRESENCE_STATES)[number];

export const ALLOWED_CHAT_REACTIONS = ['👍', '❤️', '😂', '😮', '😢', '🙏'] as const;
export type ChatReactionEmoji = (typeof ALLOWED_CHAT_REACTIONS)[number];

export const NOTIFICATION_TYPES = ['NEW_MESSAGE', 'MESSAGE_REACTION', 'CONNECTION_ACTIVE'] as const;
export type NotificationType = (typeof NOTIFICATION_TYPES)[number];

export const CHAT_LIMITS = {
  maxMessageLength: 2000,
  editWindowSeconds: 900, // 15 minutes
  maxReactionsPerMessage: 24,
  defaultMessagesPageSize: 30,
  maxMessagesPageSize: 50,
  defaultConversationsPageSize: 30,
  maxConversationsPageSize: 50,
  defaultNotificationsPageSize: 30,
  maxNotificationsPageSize: 50,
  maxPreviewLength: 80,
  presenceTtlSeconds: 60,
  typingTtlSeconds: 5,
  maxConnectionsPerUser: 5,
  lastActiveBucketSeconds: 300, // 5-minute rounded privacy precision
} as const;

export const CHAT_WS_EVENTS = {
  // Client -> Server
  join: 'conversation:join',
  leave: 'conversation:leave',
  sendMessage: 'message:send',
  markRead: 'message:read',
  ackDelivered: 'message:delivered',
  typingStart: 'typing:start',
  typingStop: 'typing:stop',
  react: 'message:react',
  unreact: 'message:unreact',
  presenceHeartbeat: 'presence:update',
  // Server -> Client
  ready: 'conversation:ready',
  message: 'conversation:message',
  messageAck: 'conversation:message:ack',
  messageUpdated: 'conversation:message:updated',
  messageDeleted: 'conversation:message:deleted',
  read: 'conversation:read',
  delivered: 'conversation:delivered',
  typing: 'conversation:typing',
  presence: 'conversation:presence',
  unavailable: 'conversation:unavailable',
  error: 'conversation:error',
} as const;

export const CHAT_PRIVACY_NOTICE =
  'Messages are stored on Milon Hobe servers to support message history, delivery status, and safety review. Messages are protected by access control and transport security in production; end-to-end encryption is not currently implemented.';
