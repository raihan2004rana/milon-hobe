import { Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  ConnectedSocket,
  MessageBody,
  OnGatewayConnection,
  OnGatewayDisconnect,
  OnGatewayInit,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import { randomUUID } from 'crypto';
import type { Server, Socket } from 'socket.io';
import {
  CHAT_LIMITS,
  CHAT_WS_EVENTS,
  WsAckDeliveredSchema,
  WsConversationRoomSchema,
  WsMarkReadSchema,
  WsPresenceUpdateSchema,
  WsReactSchema,
  WsSendMessageSchema,
} from '@milon-hobe/shared';
import { sha256Hex } from '../common/utils/crypto.util';
import { PrismaService } from '../database/prisma.service';
import { ChatRedisService, type ChatPubSubEnvelope } from './chat-redis.service';
import { ChatService } from './chat.service';

interface SocketAuthData {
  userId: string;
  sessionId: string;
  socketKey: string;
}

function parseCookieHeader(cookieHeader: string | undefined, name: string): string | null {
  if (!cookieHeader) return null;
  const prefix = `${name}=`;
  for (const part of cookieHeader.split(';')) {
    const trimmed = part.trim();
    if (trimmed.startsWith(prefix)) {
      return decodeURIComponent(trimmed.slice(prefix.length));
    }
  }
  return null;
}

function conversationRoom(conversationId: string): string {
  return `conv:${conversationId}`;
}

function userRoom(userId: string): string {
  return `user:${userId}`;
}

@WebSocketGateway({
  path: '/socket.io',
  cors: {
    origin: true,
    credentials: true,
  },
})
export class ChatGateway
  implements OnGatewayInit, OnGatewayConnection, OnGatewayDisconnect, OnModuleInit
{
  @WebSocketServer()
  server!: Server;

  private readonly logger = new Logger(ChatGateway.name);
  private readonly sessionCookieName: string;
  private readonly allowedOrigins: Set<string>;
  private readonly maxConnectionsPerUser: number;
  private readonly instanceId = randomUUID().slice(0, 8);

  constructor(
    private readonly prisma: PrismaService,
    private readonly chatService: ChatService,
    private readonly chatRedis: ChatRedisService,
    config: ConfigService,
  ) {
    this.sessionCookieName = config.get<string>('SESSION_COOKIE_NAME') ?? 'mh_session';
    const webOrigin = config.get<string>('WEB_ORIGIN') ?? 'http://localhost:3000';
    const extraOrigins = (config.get<string>('CHAT_ALLOWED_ORIGINS') ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    this.allowedOrigins = new Set([webOrigin, ...extraOrigins]);
    this.maxConnectionsPerUser =
      config.get<number>('CHAT_MAX_CONNECTIONS_PER_USER') ?? CHAT_LIMITS.maxConnectionsPerUser;
  }

  onModuleInit(): void {
    this.chatRedis.onEvent((event) => {
      void this.handlePubSubEvent(event);
    });
  }

  afterInit(server: Server): void {
    server.use((client: Socket, next) => {
      void this.authenticateHandshake(client)
        .then((errMsg) => {
          if (errMsg) {
            next(new Error(errMsg));
          } else {
            next();
          }
        })
        .catch(() => next(new Error('UNAUTHORIZED')));
    });
  }

  private async authenticateHandshake(client: Socket): Promise<string | null> {
    if (!this.chatService.isEnabled()) {
      return 'CHAT_DISABLED';
    }

    // Strict Origin check.
    const origin = client.handshake.headers.origin;
    if (origin && !this.allowedOrigins.has(origin)) {
      return 'ORIGIN_REJECTED';
    }

    // Reject tokens in URL query parameters to prevent credential leakage in logs/referers.
    if (
      client.handshake.query &&
      ('token' in client.handshake.query || 'session' in client.handshake.query)
    ) {
      return 'QUERY_TOKEN_REJECTED';
    }

    const token = parseCookieHeader(client.handshake.headers.cookie, this.sessionCookieName);
    if (!token || token.length < 24 || token.length > 256) {
      return 'UNAUTHORIZED';
    }

    const session = await this.prisma.session.findUnique({
      where: { tokenHash: sha256Hex(token) },
      select: {
        id: true,
        userId: true,
        revokedAt: true,
        expiresAt: true,
        user: { select: { accountStatus: true, deletedAt: true } },
      },
    });

    const now = new Date();
    if (
      !session ||
      session.revokedAt !== null ||
      session.expiresAt <= now ||
      session.user.deletedAt !== null ||
      session.user.accountStatus !== 'ACTIVE'
    ) {
      return 'UNAUTHORIZED';
    }

    const socketKey = `${this.instanceId}:${session.id}:${client.id}`;
    const regResult = await this.chatRedis.tryRegisterSocket(
      session.userId,
      socketKey,
      this.maxConnectionsPerUser,
      now,
    );
    if (regResult === 'LIMIT_REACHED') {
      return 'MAX_CONNECTIONS_REACHED';
    }
    if (regResult === 'REDIS_UNAVAILABLE') {
      return 'REALTIME_UNAVAILABLE';
    }

    const authData: SocketAuthData = {
      userId: session.userId,
      sessionId: session.id,
      socketKey,
    };
    client.data.auth = authData;
    return null;
  }

  async handleConnection(client: Socket): Promise<void> {
    const auth = this.getAuth(client);
    if (!auth) {
      client.disconnect(true);
      return;
    }
    await client.join(userRoom(auth.userId));
    await this.chatRedis.publish({ type: 'presence_changed', userId: auth.userId });
  }

  async handleDisconnect(client: Socket): Promise<void> {
    const auth = client.data?.auth as SocketAuthData | undefined;
    if (!auth) return;

    await this.chatRedis.markSessionOffline(auth.userId, auth.socketKey, new Date());
    await this.chatRedis.publish({ type: 'presence_changed', userId: auth.userId });
  }

  @SubscribeMessage(CHAT_WS_EVENTS.join)
  async onJoin(
    @ConnectedSocket() client: Socket,
    @MessageBody() payload: unknown,
  ): Promise<{ ok: boolean; reason?: string }> {
    const auth = this.getAuth(client);
    const parsed = WsConversationRoomSchema.safeParse(payload);
    if (!auth || !parsed.success) {
      return { ok: false, reason: 'INVALID_REQUEST' };
    }

    const access = await this.chatService.canAccessConversationRealtime(
      auth.userId,
      parsed.data.conversationId,
    );
    if (!access.allowed) {
      client.emit(CHAT_WS_EVENTS.unavailable, {
        conversationId: parsed.data.conversationId,
        reason: access.status ?? 'UNAUTHORIZED',
      });
      return { ok: false, reason: 'UNAUTHORIZED' };
    }

    await client.join(conversationRoom(parsed.data.conversationId));
    client.emit(CHAT_WS_EVENTS.ready, { conversationId: parsed.data.conversationId });
    return { ok: true };
  }

  @SubscribeMessage(CHAT_WS_EVENTS.leave)
  async onLeave(
    @ConnectedSocket() client: Socket,
    @MessageBody() payload: unknown,
  ): Promise<{ ok: boolean }> {
    const auth = this.getAuth(client);
    const parsed = WsConversationRoomSchema.safeParse(payload);
    if (!auth || !parsed.success) return { ok: false };
    await client.leave(conversationRoom(parsed.data.conversationId));
    await this.chatRedis.setTyping(parsed.data.conversationId, auth.userId, false);
    return { ok: true };
  }

  @SubscribeMessage(CHAT_WS_EVENTS.sendMessage)
  async onSendMessage(
    @ConnectedSocket() client: Socket,
    @MessageBody() payload: unknown,
  ): Promise<{ ok: boolean; messageId?: string; duplicate?: boolean; error?: string }> {
    const auth = this.getAuth(client);
    const parsed = WsSendMessageSchema.safeParse(payload);
    if (!auth || !parsed.success) {
      return { ok: false, error: 'Invalid message payload' };
    }

    try {
      const result = await this.chatService.sendMessage(
        auth.userId,
        parsed.data.conversationId,
        {
          clientMessageId: parsed.data.clientMessageId,
          content: parsed.data.content,
        },
        client.handshake.address,
      );
      client.emit(CHAT_WS_EVENTS.messageAck, {
        conversationId: parsed.data.conversationId,
        clientMessageId: parsed.data.clientMessageId,
        messageId: result.message.id,
        deliveryState: 'SENT',
        duplicate: result.duplicate,
        createdAt: result.message.createdAt,
      });
      return {
        ok: true,
        messageId: result.message.id,
        duplicate: result.duplicate,
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unable to send message';
      client.emit(CHAT_WS_EVENTS.error, {
        conversationId: parsed.data.conversationId,
        clientMessageId: parsed.data.clientMessageId,
        message,
      });
      return { ok: false, error: message };
    }
  }

  @SubscribeMessage(CHAT_WS_EVENTS.markRead)
  async onMarkRead(
    @ConnectedSocket() client: Socket,
    @MessageBody() payload: unknown,
  ): Promise<{ ok: boolean }> {
    const auth = this.getAuth(client);
    const parsed = WsMarkReadSchema.safeParse(payload);
    if (!auth || !parsed.success) return { ok: false };
    try {
      await this.chatService.markRead(
        auth.userId,
        parsed.data.conversationId,
        parsed.data.lastReadMessageId,
      );
      return { ok: true };
    } catch {
      return { ok: false };
    }
  }

  @SubscribeMessage(CHAT_WS_EVENTS.ackDelivered)
  async onAckDelivered(
    @ConnectedSocket() client: Socket,
    @MessageBody() payload: unknown,
  ): Promise<{ ok: boolean }> {
    const auth = this.getAuth(client);
    const parsed = WsAckDeliveredSchema.safeParse(payload);
    if (!auth || !parsed.success) return { ok: false };
    const ok = await this.chatService.ackDelivered(
      auth.userId,
      parsed.data.conversationId,
      parsed.data.messageId,
    );
    return { ok };
  }

  @SubscribeMessage(CHAT_WS_EVENTS.typingStart)
  async onTypingStart(
    @ConnectedSocket() client: Socket,
    @MessageBody() payload: unknown,
  ): Promise<void> {
    await this.handleTyping(client, payload, true);
  }

  @SubscribeMessage(CHAT_WS_EVENTS.typingStop)
  async onTypingStop(
    @ConnectedSocket() client: Socket,
    @MessageBody() payload: unknown,
  ): Promise<void> {
    await this.handleTyping(client, payload, false);
  }

  private async handleTyping(client: Socket, payload: unknown, isTyping: boolean): Promise<void> {
    const auth = this.getAuth(client);
    const parsed = WsConversationRoomSchema.safeParse(payload);
    if (!auth || !parsed.success) return;

    if (isTyping) {
      const allowed = await this.chatRedis.allowTypingEvent(
        parsed.data.conversationId,
        auth.userId,
        1_500,
      );
      if (!allowed) {
        return;
      }
    }

    const access = await this.chatService.canAccessConversationRealtime(
      auth.userId,
      parsed.data.conversationId,
    );
    if (!access.allowed) return;

    await this.chatRedis.setTyping(parsed.data.conversationId, auth.userId, isTyping);
    await this.chatRedis.publish({
      type: 'typing',
      conversationId: parsed.data.conversationId,
      userId: auth.userId,
      isTyping,
    });
  }

  @SubscribeMessage(CHAT_WS_EVENTS.react)
  async onReact(
    @ConnectedSocket() client: Socket,
    @MessageBody() payload: unknown,
  ): Promise<{ ok: boolean }> {
    const auth = this.getAuth(client);
    const parsed = WsReactSchema.safeParse(payload);
    if (!auth || !parsed.success) return { ok: false };
    try {
      await this.chatService.addReaction(
        auth.userId,
        parsed.data.conversationId,
        parsed.data.messageId,
        parsed.data.reaction,
      );
      return { ok: true };
    } catch {
      return { ok: false };
    }
  }

  @SubscribeMessage(CHAT_WS_EVENTS.unreact)
  async onUnreact(
    @ConnectedSocket() client: Socket,
    @MessageBody() payload: unknown,
  ): Promise<{ ok: boolean }> {
    const auth = this.getAuth(client);
    const parsed = WsReactSchema.safeParse(payload);
    if (!auth || !parsed.success) return { ok: false };
    try {
      await this.chatService.removeReaction(
        auth.userId,
        parsed.data.conversationId,
        parsed.data.messageId,
        parsed.data.reaction,
      );
      return { ok: true };
    } catch {
      return { ok: false };
    }
  }

  @SubscribeMessage(CHAT_WS_EVENTS.presenceHeartbeat)
  async onPresenceHeartbeat(
    @ConnectedSocket() client: Socket,
    @MessageBody() payload: unknown,
  ): Promise<{ ok: boolean }> {
    const auth = this.getAuth(client);
    const parsed = WsPresenceUpdateSchema.safeParse(payload ?? {});
    if (!auth || !parsed.success) return { ok: false };
    await this.chatRedis.markSessionOnline(auth.userId, auth.socketKey, new Date());
    return { ok: true };
  }

  private async handlePubSubEvent(event: ChatPubSubEnvelope): Promise<void> {
    if (!this.server) return;
    try {
      switch (event.type) {
        case 'message': {
          this.server.to(userRoom(event.recipientUserId)).emit(CHAT_WS_EVENTS.message, {
            id: event.messageId,
            conversationId: event.conversationId,
            senderRole: 'PEER',
            messageType: event.messageType,
            content: event.content,
            isDeleted: false,
            deliveryState: 'SENT',
            reactions: [],
            createdAt: event.createdAt,
            editedAt: null,
            deletedAt: null,
          });
          this.server.to(userRoom(event.senderUserId)).emit(CHAT_WS_EVENTS.message, {
            id: event.messageId,
            conversationId: event.conversationId,
            clientMessageId: event.clientMessageId,
            senderRole: 'SELF',
            messageType: event.messageType,
            content: event.content,
            isDeleted: false,
            deliveryState: 'SENT',
            reactions: [],
            createdAt: event.createdAt,
            editedAt: null,
            deletedAt: null,
          });
          break;
        }
        case 'message_updated':
          this.server
            .to(conversationRoom(event.conversationId))
            .emit(CHAT_WS_EVENTS.messageUpdated, {
              conversationId: event.conversationId,
              messageId: event.messageId,
              content: event.content,
              editedAt: event.editedAt,
            });
          break;
        case 'message_deleted':
          this.server
            .to(conversationRoom(event.conversationId))
            .emit(CHAT_WS_EVENTS.messageDeleted, {
              conversationId: event.conversationId,
              messageId: event.messageId,
              deletedAt: event.deletedAt,
            });
          break;
        case 'reaction_changed':
          this.server
            .to(conversationRoom(event.conversationId))
            .emit(CHAT_WS_EVENTS.messageUpdated, {
              conversationId: event.conversationId,
              messageId: event.messageId,
              reactionRefresh: true,
            });
          break;
        case 'read': {
          const room = conversationRoom(event.conversationId);
          const sockets = await this.server.in(room).fetchSockets();
          for (const sock of sockets) {
            const auth = sock.data?.auth as SocketAuthData | undefined;
            if (auth && auth.userId !== event.readerUserId) {
              sock.emit(CHAT_WS_EVENTS.read, {
                conversationId: event.conversationId,
                lastReadMessageId: event.lastReadMessageId,
                readAt: event.readAt,
              });
            }
          }
          break;
        }
        case 'delivered': {
          const room = conversationRoom(event.conversationId);
          const sockets = await this.server.in(room).fetchSockets();
          for (const sock of sockets) {
            const auth = sock.data?.auth as SocketAuthData | undefined;
            if (auth && auth.userId !== event.recipientUserId) {
              sock.emit(CHAT_WS_EVENTS.delivered, {
                conversationId: event.conversationId,
                messageId: event.messageId,
              });
            }
          }
          break;
        }
        case 'typing': {
          const room = conversationRoom(event.conversationId);
          const sockets = await this.server.in(room).fetchSockets();
          for (const sock of sockets) {
            const auth = sock.data?.auth as SocketAuthData | undefined;
            if (auth && auth.userId !== event.userId) {
              sock.emit(CHAT_WS_EVENTS.typing, {
                conversationId: event.conversationId,
                isTyping: event.isTyping,
              });
            }
          }
          break;
        }
        case 'conversation_ended': {
          const room = conversationRoom(event.conversationId);
          this.server.to(room).emit(CHAT_WS_EVENTS.unavailable, {
            conversationId: event.conversationId,
            reason: event.reason,
          });
          this.server.in(room).socketsLeave(room);
          break;
        }
        case 'presence_changed': {
          this.server.to(userRoom(event.userId)).emit(CHAT_WS_EVENTS.presence, {
            selfUpdated: true,
          });
          // Notify peers in active conversations so online/hidden updates push live without reload.
          const activeConvs = await this.prisma.conversation.findMany({
            where: {
              status: 'ACTIVE',
              OR: [{ participantAId: event.userId }, { participantBId: event.userId }],
            },
            select: { participantAId: true, participantBId: true },
          });
          for (const c of activeConvs) {
            const peerId = c.participantAId === event.userId ? c.participantBId : c.participantAId;
            this.server.to(userRoom(peerId)).emit(CHAT_WS_EVENTS.presence, {
              peerUpdated: true,
            });
          }
          break;
        }
      }
    } catch (error) {
      this.logger.warn(
        `Failed to fan out chat event (${event.type}): ${error instanceof Error ? error.name : 'Error'}`,
      );
    }
  }

  private getAuth(client: Socket): SocketAuthData | null {
    return (client.data?.auth as SocketAuthData | undefined) ?? null;
  }
}
