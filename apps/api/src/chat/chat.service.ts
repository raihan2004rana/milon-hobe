import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'crypto';
import {
  CHAT_LIMITS,
  CHAT_PRIVACY_NOTICE,
  suggestDeterministicPriority,
  type ChatReactionEmoji,
  type ConversationStatus,
  type ConversationSummaryDto,
  type EditMessageRequest,
  type ListConversationsQuery,
  type ListMessagesQuery,
  type MessageDeliveryState,
  type MessageDto,
  type MessageReactionSummaryDto,
  type MessageType,
  type PaginatedMessagesResponse,
  type ReportConversationRequest,
  type SendMessageRequest,
  type UpdateConversationPreferencesRequest,
  type UserReportSummaryDto,
} from '@milon-hobe/shared';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../database/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { ChatRedisService } from './chat-redis.service';

function canonicalPair(a: string, b: string): [string, string] {
  return a < b ? [a, b] : [b, a];
}

function encodeCursor(createdAt: Date, id: string): string {
  return Buffer.from(`${createdAt.toISOString()}|${id}`, 'utf8').toString('base64url');
}

function decodeCursor(cursor: string): { createdAt: Date; id: string } | null {
  try {
    const raw = Buffer.from(cursor, 'base64url').toString('utf8');
    const sep = raw.indexOf('|');
    if (sep <= 0) return null;
    const iso = raw.slice(0, sep);
    const id = raw.slice(sep + 1);
    const date = new Date(iso);
    if (
      Number.isNaN(date.getTime()) ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)
    ) {
      return null;
    }
    return { createdAt: date, id };
  } catch {
    return null;
  }
}

function compareMsgOrder(
  a: { createdAt: Date; id: string },
  b: { createdAt: Date; id: string },
): number {
  const diff = a.createdAt.getTime() - b.createdAt.getTime();
  if (diff !== 0) return diff;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

function buildPreview(content: string | null, deletedAt: Date | null): string | null {
  if (deletedAt) return 'Message deleted';
  if (!content) return null;
  const single = content.replace(/\s+/g, ' ').trim();
  if (single.length <= CHAT_LIMITS.maxPreviewLength) return single;
  return `${single.slice(0, CHAT_LIMITS.maxPreviewLength - 1)}…`;
}

function sanitizePlainText(raw: string | undefined, maxLength: number): string | null {
  if (!raw) return null;
  const trimmed = raw.trim().slice(0, maxLength);
  if (!trimmed) return null;
  if (/<\s*\/?\s*(script|iframe|object|embed|svg|img)\b|javascript:/i.test(trimmed)) {
    throw new BadRequestException('Input contains disallowed markup');
  }
  return trimmed;
}

const MESSAGE_SELECT = {
  id: true,
  conversationId: true,
  senderId: true,
  clientMessageId: true,
  messageType: true,
  content: true,
  editedAt: true,
  deletedAt: true,
  createdAt: true,
  reactions: {
    select: {
      reaction: true,
      userId: true,
    },
  },
} as const;

type MessageRow = Prisma.MessageGetPayload<{ select: typeof MESSAGE_SELECT }>;

@Injectable()
export class ChatService {
  private readonly chatEnabled: boolean;
  private readonly maxMessageLength: number;
  private readonly editWindowSeconds: number;

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
    private readonly chatRedis: ChatRedisService,
    config: ConfigService,
  ) {
    this.chatEnabled = config.get<boolean>('CHAT_ENABLED') ?? true;
    this.maxMessageLength =
      config.get<number>('CHAT_MAX_MESSAGE_LENGTH') ?? CHAT_LIMITS.maxMessageLength;
    this.editWindowSeconds =
      config.get<number>('CHAT_EDIT_WINDOW_SECONDS') ?? CHAT_LIMITS.editWindowSeconds;
  }

  isEnabled(): boolean {
    return this.chatEnabled;
  }

  private assertChatEnabled(): void {
    if (!this.chatEnabled) {
      throw new ServiceUnavailableException('Messaging is currently disabled by configuration.');
    }
  }

  async ensureConversationForConnection(
    callerUserId: string,
    exclusiveConnectionId: string,
    ipAddress?: string,
  ): Promise<ConversationSummaryDto> {
    this.assertChatEnabled();

    const conn = await this.prisma.exclusiveConnection.findUnique({
      where: { id: exclusiveConnectionId },
      select: { id: true, userAId: true, userBId: true, status: true },
    });
    if (!conn || (conn.userAId !== callerUserId && conn.userBId !== callerUserId)) {
      throw new NotFoundException('Exclusive connection not found');
    }

    const [minId, maxId] = canonicalPair(conn.userAId, conn.userBId);

    const conversationId = await this.prisma.$transaction(async (tx) => {
      await this.acquirePairLock(tx, minId, maxId);

      const freshConn = await tx.exclusiveConnection.findUnique({
        where: { id: conn.id },
        select: { id: true, status: true },
      });
      if (!freshConn || freshConn.status !== 'ACTIVE') {
        throw new ConflictException('Conversations require an ACTIVE exclusive connection');
      }

      if (await this.isBlockedTx(tx, minId, maxId)) {
        throw new ConflictException('Unable to open a conversation for this connection');
      }

      await this.assertActiveUsersTx(tx, minId, maxId);

      const existing = await tx.conversation.findUnique({
        where: { exclusiveConnectionId: conn.id },
        select: { id: true, status: true },
      });

      if (existing) {
        if (existing.status !== 'ACTIVE') {
          throw new ConflictException('This conversation is no longer active');
        }
        return existing.id;
      }

      const created = await tx.conversation.create({
        data: {
          id: randomUUID(),
          exclusiveConnectionId: conn.id,
          participantAId: minId,
          participantBId: maxId,
          status: 'ACTIVE',
          participants: {
            createMany: {
              data: [
                { id: randomUUID(), userId: minId },
                { id: randomUUID(), userId: maxId },
              ],
            },
          },
        },
        select: { id: true },
      });

      await this.audit.record(
        {
          actorUserId: callerUserId,
          action: 'CONVERSATION_CREATED',
          targetType: 'Conversation',
          targetId: created.id,
          metadata: { outcome: 'ACTIVE' },
          ipAddress,
        },
        tx,
      );

      return created.id;
    });

    return this.getConversationById(callerUserId, conversationId);
  }

  async listConversations(
    callerUserId: string,
    query: ListConversationsQuery = {},
  ): Promise<ConversationSummaryDto[]> {
    const includeArchived = query.includeArchived === 'true';
    const limit = Math.min(
      Math.max(query.limit ?? CHAT_LIMITS.defaultConversationsPageSize, 1),
      CHAT_LIMITS.maxConversationsPageSize,
    );

    const rows = await this.prisma.conversation.findMany({
      where: {
        OR: [{ participantAId: callerUserId }, { participantBId: callerUserId }],
        participants: {
          some: {
            userId: callerUserId,
            ...(includeArchived ? {} : { archivedAt: null }),
          },
        },
      },
      orderBy: [{ lastMessageAt: 'desc' }, { updatedAt: 'desc' }],
      take: limit,
      select: {
        id: true,
        exclusiveConnectionId: true,
        participantAId: true,
        participantBId: true,
        status: true,
        lastMessageAt: true,
        endedAt: true,
        createdAt: true,
        updatedAt: true,
        exclusiveConnection: { select: { status: true } },
        participants: {
          select: {
            userId: true,
            lastReadMessageId: true,
            lastDeliveredMessageId: true,
            mutedAt: true,
            archivedAt: true,
            lastReadMessage: { select: { createdAt: true, id: true } },
          },
        },
        messages: {
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          take: 1,
          select: { content: true, deletedAt: true, createdAt: true },
        },
      },
    });

    const results: ConversationSummaryDto[] = [];
    for (const row of rows) {
      const peerUserId =
        row.participantAId === callerUserId ? row.participantBId : row.participantAId;
      const dto = await this.buildSummaryDto(row, callerUserId, peerUserId);
      results.push(dto);
    }
    return results;
  }

  async getConversationById(
    callerUserId: string,
    conversationId: string,
  ): Promise<ConversationSummaryDto> {
    const row = await this.prisma.conversation.findUnique({
      where: { id: conversationId },
      select: {
        id: true,
        exclusiveConnectionId: true,
        participantAId: true,
        participantBId: true,
        status: true,
        lastMessageAt: true,
        endedAt: true,
        createdAt: true,
        updatedAt: true,
        exclusiveConnection: { select: { status: true } },
        participants: {
          select: {
            userId: true,
            lastReadMessageId: true,
            lastDeliveredMessageId: true,
            mutedAt: true,
            archivedAt: true,
            lastReadMessage: { select: { createdAt: true, id: true } },
          },
        },
        messages: {
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          take: 1,
          select: { content: true, deletedAt: true, createdAt: true },
        },
      },
    });

    if (!row || (row.participantAId !== callerUserId && row.participantBId !== callerUserId)) {
      throw new NotFoundException('Conversation not found');
    }

    const peerUserId =
      row.participantAId === callerUserId ? row.participantBId : row.participantAId;
    return this.buildSummaryDto(row, callerUserId, peerUserId);
  }

  async canAccessConversationRealtime(
    userId: string,
    conversationId: string,
  ): Promise<{ allowed: boolean; peerUserId: string | null; status: ConversationStatus | null }> {
    if (!this.chatEnabled) {
      return { allowed: false, peerUserId: null, status: null };
    }
    const conv = await this.prisma.conversation.findUnique({
      where: { id: conversationId },
      select: {
        participantAId: true,
        participantBId: true,
        status: true,
        exclusiveConnection: { select: { status: true } },
      },
    });
    if (!conv || (conv.participantAId !== userId && conv.participantBId !== userId)) {
      return { allowed: false, peerUserId: null, status: null };
    }
    const peerUserId = conv.participantAId === userId ? conv.participantBId : conv.participantAId;
    if (conv.status !== 'ACTIVE' || conv.exclusiveConnection.status !== 'ACTIVE') {
      return { allowed: false, peerUserId, status: conv.status as ConversationStatus };
    }
    const blocked = await this.isBlocked(conv.participantAId, conv.participantBId);
    if (blocked) {
      return { allowed: false, peerUserId, status: 'SAFETY_ENDED' };
    }
    const activeCount = await this.prisma.user.count({
      where: {
        id: { in: [conv.participantAId, conv.participantBId] },
        accountStatus: 'ACTIVE',
        deletedAt: null,
      },
    });
    if (activeCount !== 2) {
      return { allowed: false, peerUserId, status: 'SAFETY_ENDED' };
    }
    return { allowed: true, peerUserId, status: 'ACTIVE' };
  }

  async listMessages(
    callerUserId: string,
    conversationId: string,
    query: ListMessagesQuery = {},
  ): Promise<PaginatedMessagesResponse> {
    const conv = await this.prisma.conversation.findUnique({
      where: { id: conversationId },
      select: {
        id: true,
        participantAId: true,
        participantBId: true,
        participants: {
          select: {
            userId: true,
            lastReadMessage: { select: { createdAt: true, id: true } },
            lastDeliveredMessage: { select: { createdAt: true, id: true } },
          },
        },
      },
    });
    if (!conv || (conv.participantAId !== callerUserId && conv.participantBId !== callerUserId)) {
      throw new NotFoundException('Conversation not found');
    }

    const limit = Math.min(
      Math.max(query.limit ?? CHAT_LIMITS.defaultMessagesPageSize, 1),
      CHAT_LIMITS.maxMessagesPageSize,
    );

    let whereCursor: Prisma.MessageWhereInput = {};
    if (query.cursor) {
      const parsed = decodeCursor(query.cursor);
      if (!parsed) {
        throw new BadRequestException('Invalid pagination cursor');
      }
      whereCursor = {
        OR: [
          { createdAt: { lt: parsed.createdAt } },
          { createdAt: parsed.createdAt, id: { lt: parsed.id } },
        ],
      };
    }

    const rows = await this.prisma.message.findMany({
      where: {
        conversationId: conv.id,
        ...whereCursor,
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      select: MESSAGE_SELECT,
    });

    const hasMore = rows.length > limit;
    const pageRows = hasMore ? rows.slice(0, limit) : rows;
    const oldest = pageRows[pageRows.length - 1];
    const nextCursor = hasMore && oldest ? encodeCursor(oldest.createdAt, oldest.id) : null;

    const peerMember = conv.participants.find((p) => p.userId !== callerUserId);
    const peerReadCursor = peerMember?.lastReadMessage ?? null;
    const peerDeliveredCursor = peerMember?.lastDeliveredMessage ?? null;

    // Return oldest-to-newest inside page for natural chat rendering.
    const items = pageRows
      .slice()
      .reverse()
      .map((row) => this.mapMessageDto(row, callerUserId, peerReadCursor, peerDeliveredCursor));

    return { items, nextCursor, hasMore };
  }

  async sendMessage(
    callerUserId: string,
    conversationId: string,
    input: SendMessageRequest,
    ipAddress?: string,
    now: Date = new Date(),
  ): Promise<{ message: MessageDto; recipientUserId: string; duplicate: boolean }> {
    this.assertChatEnabled();
    if (input.content.length > this.maxMessageLength) {
      throw new BadRequestException(`Message cannot exceed ${this.maxMessageLength} characters`);
    }

    const initial = await this.prisma.conversation.findUnique({
      where: { id: conversationId },
      select: { id: true, participantAId: true, participantBId: true },
    });
    if (
      !initial ||
      (initial.participantAId !== callerUserId && initial.participantBId !== callerUserId)
    ) {
      throw new NotFoundException('Conversation not found');
    }

    const recipientUserId =
      initial.participantAId === callerUserId ? initial.participantBId : initial.participantAId;

    const result = await this.prisma.$transaction(async (tx) => {
      await this.acquirePairLock(tx, initial.participantAId, initial.participantBId);

      const freshConv = await tx.conversation.findUnique({
        where: { id: initial.id },
        select: {
          id: true,
          status: true,
          exclusiveConnection: { select: { status: true } },
        },
      });
      if (
        !freshConv ||
        freshConv.status !== 'ACTIVE' ||
        freshConv.exclusiveConnection.status !== 'ACTIVE'
      ) {
        throw new ConflictException('This conversation is no longer active');
      }

      if (await this.isBlockedTx(tx, initial.participantAId, initial.participantBId)) {
        throw new ConflictException('You cannot send messages in this conversation');
      }

      await this.assertActiveUsersTx(tx, initial.participantAId, initial.participantBId);

      // Idempotency: return existing message on duplicate clientMessageId for this sender/conversation.
      const existing = await tx.message.findFirst({
        where: {
          conversationId: initial.id,
          senderId: callerUserId,
          clientMessageId: input.clientMessageId,
        },
        select: MESSAGE_SELECT,
      });
      if (existing) {
        return { row: existing, duplicate: true };
      }

      const created = await tx.message.create({
        data: {
          id: randomUUID(),
          conversationId: initial.id,
          senderId: callerUserId,
          clientMessageId: input.clientMessageId,
          messageType: 'TEXT',
          content: input.content,
          createdAt: now,
        },
        select: MESSAGE_SELECT,
      });

      await tx.conversation.update({
        where: { id: initial.id },
        data: { lastMessageAt: now },
      });

      // Do NOT include message body inside notifications.
      await this.notifications.createSafeNotification(
        {
          userId: recipientUserId,
          notificationType: 'NEW_MESSAGE',
          conversationId: initial.id,
          messageId: created.id,
          title: 'New message received',
        },
        tx,
      );

      // Never log message body in audit log.
      await this.audit.record(
        {
          actorUserId: callerUserId,
          action: 'CHAT_MESSAGE_SENT',
          targetType: 'Conversation',
          targetId: initial.id,
          metadata: { outcome: 'SENT' },
          ipAddress,
        },
        tx,
      );

      return { row: created, duplicate: false };
    });

    const dto = this.mapMessageDto(result.row, callerUserId, null, null);

    if (!result.duplicate && result.row.deletedAt === null) {
      await this.chatRedis.publish({
        type: 'message',
        conversationId: initial.id,
        messageId: dto.id,
        senderUserId: callerUserId,
        recipientUserId,
        clientMessageId: dto.clientMessageId,
        messageType: 'TEXT',
        content: result.row.content,
        createdAt: dto.createdAt,
      });
      await this.chatRedis.setTyping(initial.id, callerUserId, false);
    }

    return { message: dto, recipientUserId, duplicate: result.duplicate };
  }

  async editMessage(
    callerUserId: string,
    conversationId: string,
    messageId: string,
    input: EditMessageRequest,
    now: Date = new Date(),
  ): Promise<MessageDto> {
    this.assertChatEnabled();
    if (input.content.length > this.maxMessageLength) {
      throw new BadRequestException(`Message cannot exceed ${this.maxMessageLength} characters`);
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      const conv = await tx.conversation.findUnique({
        where: { id: conversationId },
        select: {
          id: true,
          participantAId: true,
          participantBId: true,
          status: true,
          exclusiveConnection: { select: { status: true } },
        },
      });
      if (!conv || (conv.participantAId !== callerUserId && conv.participantBId !== callerUserId)) {
        throw new NotFoundException('Conversation not found');
      }
      if (conv.status !== 'ACTIVE' || conv.exclusiveConnection.status !== 'ACTIVE') {
        throw new ConflictException('This conversation is no longer active');
      }
      if (await this.isBlockedTx(tx, conv.participantAId, conv.participantBId)) {
        throw new ConflictException('Cannot edit messages in this conversation');
      }

      const msg = await tx.message.findFirst({
        where: { id: messageId, conversationId: conv.id },
        select: { id: true, senderId: true, messageType: true, deletedAt: true, createdAt: true },
      });
      if (!msg) {
        throw new NotFoundException('Message not found');
      }
      if (msg.senderId !== callerUserId) {
        throw new ForbiddenException('You can only edit your own messages');
      }
      if (msg.messageType !== 'TEXT' || msg.deletedAt !== null) {
        throw new ConflictException('This message can no longer be edited');
      }

      const ageSeconds = (now.getTime() - msg.createdAt.getTime()) / 1000;
      if (ageSeconds > this.editWindowSeconds) {
        throw new ConflictException('The edit window for this message has expired');
      }

      return tx.message.update({
        where: { id: msg.id },
        data: { content: input.content, editedAt: now },
        select: MESSAGE_SELECT,
      });
    });

    const dto = this.mapMessageDto(updated, callerUserId, null, null);
    await this.chatRedis.publish({
      type: 'message_updated',
      conversationId,
      messageId: dto.id,
      content: updated.content,
      editedAt: dto.editedAt ?? now.toISOString(),
    });
    return dto;
  }

  async deleteMessage(
    callerUserId: string,
    conversationId: string,
    messageId: string,
    now: Date = new Date(),
  ): Promise<MessageDto> {
    const updated = await this.prisma.$transaction(async (tx) => {
      const conv = await tx.conversation.findUnique({
        where: { id: conversationId },
        select: { id: true, participantAId: true, participantBId: true },
      });
      if (!conv || (conv.participantAId !== callerUserId && conv.participantBId !== callerUserId)) {
        throw new NotFoundException('Conversation not found');
      }

      const msg = await tx.message.findFirst({
        where: { id: messageId, conversationId: conv.id },
        select: { id: true, senderId: true, deletedAt: true },
      });
      if (!msg) {
        throw new NotFoundException('Message not found');
      }
      if (msg.senderId !== callerUserId) {
        throw new ForbiddenException('You can only delete your own messages');
      }
      if (msg.deletedAt !== null) {
        return tx.message.findUniqueOrThrow({ where: { id: msg.id }, select: MESSAGE_SELECT });
      }

      // Soft delete preserves row for authorized safety/moderation evidence while hiding content from peers.
      return tx.message.update({
        where: { id: msg.id },
        data: { deletedAt: now },
        select: MESSAGE_SELECT,
      });
    });

    const dto = this.mapMessageDto(updated, callerUserId, null, null);
    await this.chatRedis.publish({
      type: 'message_deleted',
      conversationId,
      messageId: dto.id,
      deletedAt: dto.deletedAt ?? now.toISOString(),
    });
    return dto;
  }

  async addReaction(
    callerUserId: string,
    conversationId: string,
    messageId: string,
    reaction: ChatReactionEmoji,
  ): Promise<MessageReactionSummaryDto[]> {
    const summary = await this.prisma.$transaction(async (tx) => {
      const conv = await tx.conversation.findUnique({
        where: { id: conversationId },
        select: {
          id: true,
          participantAId: true,
          participantBId: true,
          status: true,
          exclusiveConnection: { select: { status: true } },
        },
      });
      if (!conv || (conv.participantAId !== callerUserId && conv.participantBId !== callerUserId)) {
        throw new NotFoundException('Conversation not found');
      }
      if (conv.status !== 'ACTIVE' || conv.exclusiveConnection.status !== 'ACTIVE') {
        throw new ConflictException('This conversation is no longer active');
      }
      if (await this.isBlockedTx(tx, conv.participantAId, conv.participantBId)) {
        throw new ConflictException('Cannot react in this conversation');
      }

      const msg = await tx.message.findFirst({
        where: { id: messageId, conversationId: conv.id },
        select: { id: true, deletedAt: true, senderId: true },
      });
      if (!msg || msg.deletedAt !== null) {
        throw new NotFoundException('Message not found');
      }

      const count = await tx.messageReaction.count({ where: { messageId: msg.id } });
      if (count >= CHAT_LIMITS.maxReactionsPerMessage) {
        throw new ConflictException('Maximum reaction limit reached for this message');
      }

      await tx.messageReaction.upsert({
        where: {
          messageId_userId_reaction: {
            messageId: msg.id,
            userId: callerUserId,
            reaction,
          },
        },
        create: { id: randomUUID(), messageId: msg.id, userId: callerUserId, reaction },
        update: {},
      });

      const all = await tx.messageReaction.findMany({
        where: { messageId: msg.id },
        select: { reaction: true, userId: true },
      });
      return this.groupReactions(all, callerUserId);
    });

    await this.chatRedis.publish({ type: 'reaction_changed', conversationId, messageId });
    return summary;
  }

  async removeReaction(
    callerUserId: string,
    conversationId: string,
    messageId: string,
    reaction: ChatReactionEmoji,
  ): Promise<MessageReactionSummaryDto[]> {
    const summary = await this.prisma.$transaction(async (tx) => {
      const conv = await tx.conversation.findUnique({
        where: { id: conversationId },
        select: { id: true, participantAId: true, participantBId: true },
      });
      if (!conv || (conv.participantAId !== callerUserId && conv.participantBId !== callerUserId)) {
        throw new NotFoundException('Conversation not found');
      }

      const msg = await tx.message.findFirst({
        where: { id: messageId, conversationId: conv.id },
        select: { id: true },
      });
      if (!msg) {
        throw new NotFoundException('Message not found');
      }

      await tx.messageReaction.deleteMany({
        where: { messageId: msg.id, userId: callerUserId, reaction },
      });

      const all = await tx.messageReaction.findMany({
        where: { messageId: msg.id },
        select: { reaction: true, userId: true },
      });
      return this.groupReactions(all, callerUserId);
    });

    await this.chatRedis.publish({ type: 'reaction_changed', conversationId, messageId });
    return summary;
  }

  async markRead(
    callerUserId: string,
    conversationId: string,
    lastReadMessageId: string,
    now: Date = new Date(),
  ): Promise<{ lastReadMessageId: string; readAt: string }> {
    const outcome = await this.prisma.$transaction(async (tx) => {
      const conv = await tx.conversation.findUnique({
        where: { id: conversationId },
        select: { id: true, participantAId: true, participantBId: true },
      });
      if (!conv || (conv.participantAId !== callerUserId && conv.participantBId !== callerUserId)) {
        throw new NotFoundException('Conversation not found');
      }

      const targetMsg = await tx.message.findFirst({
        where: { id: lastReadMessageId, conversationId: conv.id },
        select: { id: true, createdAt: true },
      });
      if (!targetMsg) {
        throw new NotFoundException('Message not found in this conversation');
      }

      const member = await tx.conversationParticipant.findUniqueOrThrow({
        where: { conversationId_userId: { conversationId: conv.id, userId: callerUserId } },
        select: {
          id: true,
          lastReadMessageId: true,
          lastReadAt: true,
          lastReadMessage: { select: { id: true, createdAt: true } },
          lastDeliveredMessage: { select: { id: true, createdAt: true } },
        },
      });

      // Strictly monotonic read cursor: never move backwards.
      if (member.lastReadMessage && compareMsgOrder(targetMsg, member.lastReadMessage) <= 0) {
        return {
          advanced: false,
          lastReadMessageId: member.lastReadMessage.id,
          readAt: (member.lastReadAt ?? now).toISOString(),
        };
      }

      const advanceDelivered =
        !member.lastDeliveredMessage || compareMsgOrder(targetMsg, member.lastDeliveredMessage) > 0;

      await tx.conversationParticipant.update({
        where: { id: member.id },
        data: {
          lastReadMessageId: targetMsg.id,
          lastReadAt: now,
          ...(advanceDelivered ? { lastDeliveredMessageId: targetMsg.id } : {}),
        },
      });

      // Also mark conversation message notifications as read.
      await tx.notification.updateMany({
        where: {
          userId: callerUserId,
          conversationId: conv.id,
          readAt: null,
        },
        data: { readAt: now },
      });

      return {
        advanced: true,
        lastReadMessageId: targetMsg.id,
        readAt: now.toISOString(),
      };
    });

    if (outcome.advanced) {
      await this.chatRedis.publish({
        type: 'read',
        conversationId,
        readerUserId: callerUserId,
        lastReadMessageId: outcome.lastReadMessageId,
        readAt: outcome.readAt,
      });
    }

    return {
      lastReadMessageId: outcome.lastReadMessageId,
      readAt: outcome.readAt,
    };
  }

  async ackDelivered(
    callerUserId: string,
    conversationId: string,
    messageId: string,
  ): Promise<boolean> {
    const advanced = await this.prisma.$transaction(async (tx) => {
      const conv = await tx.conversation.findUnique({
        where: { id: conversationId },
        select: { id: true, participantAId: true, participantBId: true },
      });
      if (!conv || (conv.participantAId !== callerUserId && conv.participantBId !== callerUserId)) {
        return false;
      }

      const targetMsg = await tx.message.findFirst({
        where: { id: messageId, conversationId: conv.id },
        select: { id: true, createdAt: true },
      });
      if (!targetMsg) return false;

      const member = await tx.conversationParticipant.findUnique({
        where: { conversationId_userId: { conversationId: conv.id, userId: callerUserId } },
        select: {
          id: true,
          lastDeliveredMessage: { select: { id: true, createdAt: true } },
        },
      });
      if (!member) return false;

      if (
        member.lastDeliveredMessage &&
        compareMsgOrder(targetMsg, member.lastDeliveredMessage) <= 0
      ) {
        return false;
      }

      await tx.conversationParticipant.update({
        where: { id: member.id },
        data: { lastDeliveredMessageId: targetMsg.id },
      });
      return true;
    });

    if (advanced) {
      await this.chatRedis.publish({
        type: 'delivered',
        conversationId,
        recipientUserId: callerUserId,
        messageId,
      });
    }
    return advanced;
  }

  async updatePreferences(
    callerUserId: string,
    conversationId: string,
    input: UpdateConversationPreferencesRequest,
    now: Date = new Date(),
  ): Promise<ConversationSummaryDto> {
    const conv = await this.prisma.conversation.findUnique({
      where: { id: conversationId },
      select: { id: true, participantAId: true, participantBId: true },
    });
    if (!conv || (conv.participantAId !== callerUserId && conv.participantBId !== callerUserId)) {
      throw new NotFoundException('Conversation not found');
    }

    await this.prisma.conversationParticipant.update({
      where: { conversationId_userId: { conversationId: conv.id, userId: callerUserId } },
      data: {
        ...(input.muted !== undefined ? { mutedAt: input.muted ? now : null } : {}),
        ...(input.archived !== undefined ? { archivedAt: input.archived ? now : null } : {}),
      },
    });

    return this.getConversationById(callerUserId, conv.id);
  }

  async reportConversation(
    callerUserId: string,
    conversationId: string,
    input: ReportConversationRequest,
    ipAddress?: string,
  ): Promise<UserReportSummaryDto> {
    const conv = await this.prisma.conversation.findUnique({
      where: { id: conversationId },
      select: { id: true, participantAId: true, participantBId: true },
    });
    if (!conv || (conv.participantAId !== callerUserId && conv.participantBId !== callerUserId)) {
      throw new NotFoundException('Conversation not found');
    }

    const peerUserId =
      conv.participantAId === callerUserId ? conv.participantBId : conv.participantAId;
    const peerProfile = await this.prisma.userProfile.findUnique({
      where: { userId: peerUserId },
      select: { handle: true },
    });

    let evidenceType: 'CONVERSATION_REF' | 'MESSAGE_REF' = 'CONVERSATION_REF';
    let referenceId = conv.id;

    if (input.messageId) {
      const msg = await this.prisma.message.findFirst({
        where: { id: input.messageId, conversationId: conv.id },
        select: { id: true },
      });
      if (!msg) {
        throw new NotFoundException('Referenced message does not belong to this conversation');
      }
      evidenceType = 'MESSAGE_REF';
      referenceId = msg.id;
    }

    const description = sanitizePlainText(input.description, 1000);
    const priority = suggestDeterministicPriority(input.category);

    try {
      const created = await this.prisma.$transaction(async (tx) => {
        const report = await tx.safetyReport.create({
          data: {
            id: randomUUID(),
            reporterUserId: callerUserId,
            targetUserId: peerUserId,
            category: input.category,
            priority,
            status: 'SUBMITTED',
            description,
          },
          select: {
            id: true,
            category: true,
            status: true,
            description: true,
            createdAt: true,
            updatedAt: true,
          },
        });

        await tx.reportEvidenceRef.create({
          data: {
            id: randomUUID(),
            reportId: report.id,
            evidenceType,
            referenceId,
          },
        });

        await this.audit.record(
          {
            actorUserId: callerUserId,
            action: 'SAFETY_REPORT_SUBMITTED',
            targetType: 'SafetyReport',
            targetId: report.id,
            metadata: { outcome: evidenceType, reason: input.category },
            ipAddress,
          },
          tx,
        );

        return report;
      });

      return {
        id: created.id,
        targetHandle: peerProfile?.handle ?? 'member',
        category: created.category as UserReportSummaryDto['category'],
        status: created.status as UserReportSummaryDto['status'],
        hasDescription: Boolean(created.description),
        evidenceCount: 1,
        createdAt: created.createdAt.toISOString(),
        updatedAt: created.updatedAt.toISOString(),
      };
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException(
          'You already have an open report for this user under the same category',
        );
      }
      throw error;
    }
  }

  async updatePresencePrivacy(
    userId: string,
    showPresenceStatus: boolean,
  ): Promise<{ showPresenceStatus: boolean }> {
    await this.prisma.userProfile.update({
      where: { userId },
      data: { showPresenceStatus },
      select: { showPresenceStatus: true },
    });
    await this.chatRedis.publish({ type: 'presence_changed', userId });
    return { showPresenceStatus };
  }

  async getPresencePrivacy(userId: string): Promise<{ showPresenceStatus: boolean }> {
    const profile = await this.prisma.userProfile.findUnique({
      where: { userId },
      select: { showPresenceStatus: true },
    });
    return { showPresenceStatus: profile?.showPresenceStatus ?? true };
  }

  async notifyConversationEnded(
    conversationIds: string[],
    reason: 'ENDED' | 'SAFETY_ENDED' | 'BLOCKED',
    userAId: string,
    userBId: string,
  ): Promise<void> {
    for (const id of conversationIds) {
      await this.chatRedis.clearTypingForPair(id, userAId, userBId);
      await this.chatRedis.publish({
        type: 'conversation_ended',
        conversationId: id,
        reason,
        userAId,
        userBId,
      });
    }
  }

  private async buildSummaryDto(
    row: {
      id: string;
      exclusiveConnectionId: string;
      participantAId: string;
      participantBId: string;
      status: string;
      lastMessageAt: Date | null;
      endedAt: Date | null;
      createdAt: Date;
      updatedAt: Date;
      exclusiveConnection: { status: string };
      participants: Array<{
        userId: string;
        lastReadMessageId: string | null;
        lastDeliveredMessageId: string | null;
        mutedAt: Date | null;
        archivedAt: Date | null;
        lastReadMessage: { createdAt: Date; id: string } | null;
      }>;
      messages: Array<{ content: string; deletedAt: Date | null; createdAt: Date }>;
    },
    callerUserId: string,
    peerUserId: string,
  ): Promise<ConversationSummaryDto> {
    const [peerProfile, isBlocked] = await Promise.all([
      this.prisma.userProfile.findUnique({
        where: { userId: peerUserId },
        select: { handle: true, displayName: true, showPresenceStatus: true },
      }),
      this.isBlocked(row.participantAId, row.participantBId),
    ]);

    const selfMember = row.participants.find((p) => p.userId === callerUserId);
    const peerMember = row.participants.find((p) => p.userId === peerUserId);

    const unreadCount = await this.prisma.message.count({
      where: {
        conversationId: row.id,
        senderId: { not: callerUserId },
        deletedAt: null,
        ...(selfMember?.lastReadMessage
          ? {
              OR: [
                { createdAt: { gt: selfMember.lastReadMessage.createdAt } },
                {
                  createdAt: selfMember.lastReadMessage.createdAt,
                  id: { gt: selfMember.lastReadMessage.id },
                },
              ],
            }
          : {}),
      },
    });

    const presence = await this.chatRedis.getPeerPresence(
      peerUserId,
      peerProfile?.showPresenceStatus ?? false,
      isBlocked || row.status !== 'ACTIVE',
    );

    const lastMsg = row.messages[0] ?? null;
    const canSend =
      this.chatEnabled &&
      row.status === 'ACTIVE' &&
      row.exclusiveConnection.status === 'ACTIVE' &&
      !isBlocked;

    return {
      id: row.id,
      exclusiveConnectionId: row.exclusiveConnectionId,
      status: (isBlocked && row.status === 'ACTIVE'
        ? 'SAFETY_ENDED'
        : row.status) as ConversationStatus,
      canSend,
      isBlocked,
      peer: {
        handle: peerProfile?.handle ?? 'member',
        displayName: peerProfile?.displayName ?? 'Milon Hobe member',
        presence,
      },
      lastMessagePreview: lastMsg ? buildPreview(lastMsg.content, lastMsg.deletedAt) : null,
      lastMessageAt: row.lastMessageAt ? row.lastMessageAt.toISOString() : null,
      unreadCount,
      muted: Boolean(selfMember?.mutedAt),
      archived: Boolean(selfMember?.archivedAt),
      peerLastReadMessageId: peerMember?.lastReadMessageId ?? null,
      peerLastDeliveredMessageId: peerMember?.lastDeliveredMessageId ?? null,
      privacyNotice: CHAT_PRIVACY_NOTICE,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
      endedAt: row.endedAt ? row.endedAt.toISOString() : null,
    };
  }

  private mapMessageDto(
    row: MessageRow,
    callerUserId: string,
    peerReadCursor: { createdAt: Date; id: string } | null,
    peerDeliveredCursor: { createdAt: Date; id: string } | null,
  ): MessageDto {
    const isSelf = row.senderId === callerUserId;
    const isSystem = row.messageType === 'SYSTEM';
    const isDeleted = row.deletedAt !== null;

    let deliveryState: MessageDeliveryState = 'SENT';
    if (isSelf) {
      if (peerReadCursor && compareMsgOrder(row, peerReadCursor) <= 0) {
        deliveryState = 'READ';
      } else if (peerDeliveredCursor && compareMsgOrder(row, peerDeliveredCursor) <= 0) {
        deliveryState = 'DELIVERED';
      }
    }

    return {
      id: row.id,
      conversationId: row.conversationId,
      clientMessageId: isSelf ? row.clientMessageId : null,
      senderRole: isSystem ? 'SYSTEM' : isSelf ? 'SELF' : 'PEER',
      messageType: row.messageType as MessageType,
      content: isDeleted ? null : row.content,
      isDeleted,
      deliveryState,
      reactions: isDeleted ? [] : this.groupReactions(row.reactions, callerUserId),
      createdAt: row.createdAt.toISOString(),
      editedAt: row.editedAt ? row.editedAt.toISOString() : null,
      deletedAt: row.deletedAt ? row.deletedAt.toISOString() : null,
    };
  }

  private groupReactions(
    rows: Array<{ reaction: string; userId: string }>,
    callerUserId: string,
  ): MessageReactionSummaryDto[] {
    const map = new Map<string, { count: number; reactedByMe: boolean }>();
    for (const r of rows) {
      const current = map.get(r.reaction) ?? { count: 0, reactedByMe: false };
      current.count += 1;
      if (r.userId === callerUserId) {
        current.reactedByMe = true;
      }
      map.set(r.reaction, current);
    }
    return Array.from(map.entries()).map(([reaction, info]) => ({
      reaction: reaction as ChatReactionEmoji,
      count: info.count,
      reactedByMe: info.reactedByMe,
    }));
  }

  private async acquirePairLock(
    tx: Prisma.TransactionClient,
    userAId: string,
    userBId: string,
  ): Promise<void> {
    const [minId, maxId] = canonicalPair(userAId, userBId);
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${minId}, 901))`;
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${maxId}, 901))`;
  }

  private async isBlocked(userAId: string, userBId: string): Promise<boolean> {
    const row = await this.prisma.userBlock.findFirst({
      where: {
        OR: [
          { blockerUserId: userAId, blockedUserId: userBId },
          { blockerUserId: userBId, blockedUserId: userAId },
        ],
      },
      select: { id: true },
    });
    return row !== null;
  }

  private async isBlockedTx(
    tx: Prisma.TransactionClient,
    userAId: string,
    userBId: string,
  ): Promise<boolean> {
    const row = await tx.userBlock.findFirst({
      where: {
        OR: [
          { blockerUserId: userAId, blockedUserId: userBId },
          { blockerUserId: userBId, blockedUserId: userAId },
        ],
      },
      select: { id: true },
    });
    return row !== null;
  }

  private async assertActiveUsersTx(
    tx: Prisma.TransactionClient,
    userAId: string,
    userBId: string,
  ): Promise<void> {
    const count = await tx.user.count({
      where: {
        id: { in: [userAId, userBId] },
        accountStatus: 'ACTIVE',
        deletedAt: null,
      },
    });
    if (count !== 2) {
      throw new ConflictException('Both participants must have active accounts');
    }
  }
}
