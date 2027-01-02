import { z } from 'zod';
import {
  ALLOWED_CHAT_REACTIONS,
  CHAT_LIMITS,
  CONVERSATION_STATUSES,
  MESSAGE_DELIVERY_STATES,
  MESSAGE_TYPES,
  NOTIFICATION_TYPES,
  PRESENCE_STATES,
} from '../constants/chat';
import { SAFETY_LIMITS, SAFETY_REPORT_CATEGORIES } from '../constants/safety';

const DISALLOWED_CONTROL_CHAR_REGEX = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;

export const SafeMessageContentSchema = z
  .string()
  .refine(
    (value) => !DISALLOWED_CONTROL_CHAR_REGEX.test(value),
    'Message contains disallowed control characters',
  )
  .transform((value) => value.replace(/\r\n/g, '\n').trim())
  .refine((value) => value.length > 0, 'Message cannot be empty or whitespace-only')
  .refine(
    (value) => value.length <= CHAT_LIMITS.maxMessageLength,
    `Message cannot exceed ${CHAT_LIMITS.maxMessageLength} characters`,
  );

export const ConversationIdParamSchema = z.strictObject({
  conversationId: z.string().uuid('Invalid conversation ID'),
});
export type ConversationIdParam = z.infer<typeof ConversationIdParamSchema>;

export const ConversationMessageParamSchema = z.strictObject({
  conversationId: z.string().uuid('Invalid conversation ID'),
  messageId: z.string().uuid('Invalid message ID'),
});
export type ConversationMessageParam = z.infer<typeof ConversationMessageParamSchema>;

export const ConversationReactionParamSchema = z.strictObject({
  conversationId: z.string().uuid('Invalid conversation ID'),
  messageId: z.string().uuid('Invalid message ID'),
  reaction: z.enum(ALLOWED_CHAT_REACTIONS),
});
export type ConversationReactionParam = z.infer<typeof ConversationReactionParamSchema>;

export const NotificationIdParamSchema = z.strictObject({
  notificationId: z.string().uuid('Invalid notification ID'),
});
export type NotificationIdParam = z.infer<typeof NotificationIdParamSchema>;

export const CreateConversationRequestSchema = z.strictObject({
  exclusiveConnectionId: z.string().uuid('Invalid exclusive connection ID'),
});
export type CreateConversationRequest = z.infer<typeof CreateConversationRequestSchema>;

export const ListConversationsQuerySchema = z.strictObject({
  includeArchived: z.enum(['true', 'false']).optional(),
  limit: z.coerce.number().int().min(1).max(CHAT_LIMITS.maxConversationsPageSize).optional(),
});
export type ListConversationsQuery = z.infer<typeof ListConversationsQuerySchema>;

export const ListMessagesQuerySchema = z.strictObject({
  cursor: z.string().trim().min(1).max(200).optional(),
  limit: z.coerce.number().int().min(1).max(CHAT_LIMITS.maxMessagesPageSize).optional(),
});
export type ListMessagesQuery = z.infer<typeof ListMessagesQuerySchema>;

export const SendMessageRequestSchema = z.strictObject({
  clientMessageId: z.string().trim().min(8).max(64),
  content: SafeMessageContentSchema,
});
export type SendMessageRequest = z.infer<typeof SendMessageRequestSchema>;

export const EditMessageRequestSchema = z.strictObject({
  content: SafeMessageContentSchema,
});
export type EditMessageRequest = z.infer<typeof EditMessageRequestSchema>;

export const AddReactionRequestSchema = z.strictObject({
  reaction: z.enum(ALLOWED_CHAT_REACTIONS),
});
export type AddReactionRequest = z.infer<typeof AddReactionRequestSchema>;

export const MarkConversationReadRequestSchema = z.strictObject({
  lastReadMessageId: z.string().uuid('Invalid message ID'),
});
export type MarkConversationReadRequest = z.infer<typeof MarkConversationReadRequestSchema>;

export const UpdateConversationPreferencesSchema = z
  .strictObject({
    muted: z.boolean().optional(),
    archived: z.boolean().optional(),
  })
  .refine((data) => data.muted !== undefined || data.archived !== undefined, {
    message: 'At least one preference field is required',
  });
export type UpdateConversationPreferencesRequest = z.infer<
  typeof UpdateConversationPreferencesSchema
>;

export const UpdatePresencePrivacySchema = z.strictObject({
  showPresenceStatus: z.boolean(),
});
export type UpdatePresencePrivacyRequest = z.infer<typeof UpdatePresencePrivacySchema>;

export const ReportConversationRequestSchema = z.strictObject({
  category: z.enum(SAFETY_REPORT_CATEGORIES),
  messageId: z.string().uuid('Invalid message ID').optional(),
  description: z.string().trim().max(SAFETY_LIMITS.descriptionMaxLength).optional(),
});
export type ReportConversationRequest = z.infer<typeof ReportConversationRequestSchema>;

// WebSocket event payload schemas
export const WsConversationRoomSchema = z.strictObject({
  conversationId: z.string().uuid(),
});

export const WsSendMessageSchema = z.strictObject({
  conversationId: z.string().uuid(),
  clientMessageId: z.string().trim().min(8).max(64),
  content: SafeMessageContentSchema,
});

export const WsMarkReadSchema = z.strictObject({
  conversationId: z.string().uuid(),
  lastReadMessageId: z.string().uuid(),
});

export const WsAckDeliveredSchema = z.strictObject({
  conversationId: z.string().uuid(),
  messageId: z.string().uuid(),
});

export const WsReactSchema = z.strictObject({
  conversationId: z.string().uuid(),
  messageId: z.string().uuid(),
  reaction: z.enum(ALLOWED_CHAT_REACTIONS),
});

export const WsPresenceUpdateSchema = z.strictObject({});

// Response DTO schemas
export const MessageReactionSummarySchema = z.strictObject({
  reaction: z.enum(ALLOWED_CHAT_REACTIONS),
  count: z.number().int().min(1),
  reactedByMe: z.boolean(),
});
export type MessageReactionSummaryDto = z.infer<typeof MessageReactionSummarySchema>;

export const MessageDtoSchema = z.strictObject({
  id: z.string().uuid(),
  conversationId: z.string().uuid(),
  clientMessageId: z.string().nullable(),
  senderRole: z.enum(['SELF', 'PEER', 'SYSTEM']),
  messageType: z.enum(MESSAGE_TYPES),
  content: z.string().nullable(),
  isDeleted: z.boolean(),
  deliveryState: z.enum(MESSAGE_DELIVERY_STATES),
  reactions: z.array(MessageReactionSummarySchema),
  createdAt: z.string().datetime(),
  editedAt: z.string().datetime().nullable(),
  deletedAt: z.string().datetime().nullable(),
});
export type MessageDto = z.infer<typeof MessageDtoSchema>;

export const ConversationPeerPresenceSchema = z.strictObject({
  state: z.enum(PRESENCE_STATES),
  lastActiveAt: z.string().datetime().nullable(),
});
export type ConversationPeerPresenceDto = z.infer<typeof ConversationPeerPresenceSchema>;

export const ConversationSummaryDtoSchema = z.strictObject({
  id: z.string().uuid(),
  exclusiveConnectionId: z.string().uuid(),
  status: z.enum(CONVERSATION_STATUSES),
  canSend: z.boolean(),
  isBlocked: z.boolean(),
  peer: z.strictObject({
    handle: z.string(),
    displayName: z.string(),
    presence: ConversationPeerPresenceSchema,
  }),
  lastMessagePreview: z.string().nullable(),
  lastMessageAt: z.string().datetime().nullable(),
  unreadCount: z.number().int().min(0),
  muted: z.boolean(),
  archived: z.boolean(),
  peerLastReadMessageId: z.string().uuid().nullable(),
  peerLastDeliveredMessageId: z.string().uuid().nullable(),
  privacyNotice: z.string(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
  endedAt: z.string().datetime().nullable(),
});
export type ConversationSummaryDto = z.infer<typeof ConversationSummaryDtoSchema>;

export const PaginatedMessagesResponseSchema = z.strictObject({
  items: z.array(MessageDtoSchema),
  nextCursor: z.string().nullable(),
  hasMore: z.boolean(),
});
export type PaginatedMessagesResponse = z.infer<typeof PaginatedMessagesResponseSchema>;

export const NotificationDtoSchema = z.strictObject({
  id: z.string().uuid(),
  notificationType: z.enum(NOTIFICATION_TYPES),
  conversationId: z.string().uuid().nullable(),
  title: z.string(),
  isRead: z.boolean(),
  readAt: z.string().datetime().nullable(),
  createdAt: z.string().datetime(),
});
export type NotificationDto = z.infer<typeof NotificationDtoSchema>;

export const NotificationListResponseSchema = z.strictObject({
  items: z.array(NotificationDtoSchema),
  unreadCount: z.number().int().min(0),
});
export type NotificationListResponse = z.infer<typeof NotificationListResponseSchema>;
