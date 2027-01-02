import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Redis from 'ioredis';
import { CHAT_LIMITS, type ConversationPeerPresenceDto } from '@milon-hobe/shared';

export const CHAT_EVENTS_CHANNEL = 'mh:v1:chat:events';

const REGISTER_SOCKET_LUA = `
local key = KEYS[1]
local nowSec = tonumber(ARGV[1])
local expiryScore = tonumber(ARGV[2])
local member = ARGV[3]
local maxConns = tonumber(ARGV[4])
local keyTtl = tonumber(ARGV[5])

redis.call('ZREMRANGEBYSCORE', key, '-inf', nowSec)
local exists = redis.call('ZSCORE', key, member)
if not exists then
  local count = redis.call('ZCARD', key)
  if count >= maxConns then
    return 0
  end
end
redis.call('ZADD', key, expiryScore, member)
redis.call('EXPIRE', key, keyTtl)
return 1
`;

export type ChatPubSubEnvelope =
  | {
      type: 'message';
      conversationId: string;
      messageId: string;
      senderUserId: string;
      recipientUserId: string;
      clientMessageId: string | null;
      messageType: 'TEXT' | 'SYSTEM';
      content: string;
      createdAt: string;
    }
  | {
      type: 'message_updated';
      conversationId: string;
      messageId: string;
      content: string;
      editedAt: string;
    }
  | {
      type: 'message_deleted';
      conversationId: string;
      messageId: string;
      deletedAt: string;
    }
  | {
      type: 'reaction_changed';
      conversationId: string;
      messageId: string;
    }
  | {
      type: 'read';
      conversationId: string;
      readerUserId: string;
      lastReadMessageId: string;
      readAt: string;
    }
  | {
      type: 'delivered';
      conversationId: string;
      recipientUserId: string;
      messageId: string;
    }
  | {
      type: 'typing';
      conversationId: string;
      userId: string;
      isTyping: boolean;
    }
  | {
      type: 'conversation_ended';
      conversationId: string;
      reason: 'ENDED' | 'SAFETY_ENDED' | 'BLOCKED';
      userAId: string;
      userBId: string;
    }
  | {
      type: 'presence_changed';
      userId: string;
    };

export function roundLastActiveToBucket(date: Date): string {
  const bucketMs = CHAT_LIMITS.lastActiveBucketSeconds * 1000;
  return new Date(Math.floor(date.getTime() / bucketMs) * bucketMs).toISOString();
}

@Injectable()
export class ChatRedisService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ChatRedisService.name);
  private readonly redisUrl: string | undefined;
  private readonly presenceTtlSeconds: number;
  private readonly typingTtlSeconds: number;

  private pubClient: Redis | null = null;
  private subClient: Redis | null = null;
  private handler: ((event: ChatPubSubEnvelope) => void) | null = null;

  constructor(config: ConfigService) {
    this.redisUrl = config.get<string>('REDIS_URL');
    this.presenceTtlSeconds =
      config.get<number>('CHAT_PRESENCE_TTL_SECONDS') ?? CHAT_LIMITS.presenceTtlSeconds;
    this.typingTtlSeconds =
      config.get<number>('CHAT_TYPING_TTL_SECONDS') ?? CHAT_LIMITS.typingTtlSeconds;
  }

  onEvent(handler: (event: ChatPubSubEnvelope) => void): void {
    this.handler = handler;
  }

  async onModuleInit(): Promise<void> {
    if (!this.redisUrl) {
      this.logger.warn('REDIS_URL not configured; chat pub/sub & distributed presence disabled.');
      return;
    }
    try {
      this.pubClient = new Redis(this.redisUrl, {
        lazyConnect: true,
        maxRetriesPerRequest: 1,
        enableOfflineQueue: false,
        connectTimeout: 4_000,
      });
      this.subClient = new Redis(this.redisUrl, {
        lazyConnect: true,
        maxRetriesPerRequest: 1,
        enableOfflineQueue: false,
        connectTimeout: 4_000,
      });

      this.pubClient.on('error', () => {
        // Keep logs concise and avoid leaking connection details.
      });
      this.subClient.on('error', () => {
        // Handled gracefully by reconnect strategy.
      });

      await this.pubClient.connect();
      await this.subClient.connect();
      await this.subClient.subscribe(CHAT_EVENTS_CHANNEL);

      this.subClient.on('message', (channel: string, raw: string) => {
        if (channel !== CHAT_EVENTS_CHANNEL || !this.handler) {
          return;
        }
        try {
          const parsed = JSON.parse(raw) as ChatPubSubEnvelope;
          this.handler(parsed);
        } catch {
          this.logger.warn('Ignored malformed chat pub/sub event');
        }
      });
    } catch (error) {
      this.logger.warn(
        `Chat Redis unavailable at startup; persisted HTTP chat remains active (${error instanceof Error ? error.name : 'Error'}).`,
      );
      await this.safeClose();
    }
  }

  async onModuleDestroy(): Promise<void> {
    await this.safeClose();
  }

  private async safeClose(): Promise<void> {
    const pub = this.pubClient;
    const sub = this.subClient;
    this.pubClient = null;
    this.subClient = null;
    try {
      if (sub) {
        await sub.unsubscribe(CHAT_EVENTS_CHANNEL).catch(() => undefined);
        await sub.quit().catch(() => sub.disconnect(false));
      }
    } catch {
      // Ignore shutdown error.
    }
    try {
      if (pub) {
        await pub.quit().catch(() => pub.disconnect(false));
      }
    } catch {
      // Ignore shutdown error.
    }
  }

  private presenceKey(userId: string): string {
    return `mh:v1:chat:presence:${userId}`;
  }

  private lastActiveKey(userId: string): string {
    return `mh:v1:chat:last_active:${userId}`;
  }

  private typingKey(conversationId: string, userId: string): string {
    return `mh:v1:chat:typing:${conversationId}:${userId}`;
  }

  private typingThrottleKey(conversationId: string, userId: string): string {
    return `mh:v1:chat:typing_throttle:${conversationId}:${userId}`;
  }

  /**
   * Atomically enforces distributed per-user simultaneous WebSocket connection cap in Redis.
   * Lease-based (score = expiry epoch) so crashed instances self-heal automatically.
   * Returns 'ALLOWED' | 'LIMIT_REACHED' | 'REDIS_UNAVAILABLE'.
   */
  async tryRegisterSocket(
    userId: string,
    socketKey: string,
    maxConnections: number,
    now: Date = new Date(),
  ): Promise<'ALLOWED' | 'LIMIT_REACHED' | 'REDIS_UNAVAILABLE'> {
    if (!this.pubClient || this.pubClient.status !== 'ready') {
      return 'REDIS_UNAVAILABLE';
    }
    try {
      const pKey = this.presenceKey(userId);
      const lKey = this.lastActiveKey(userId);
      const nowSec = Math.floor(now.getTime() / 1000);
      const expiryScore = nowSec + this.presenceTtlSeconds;
      const result = await this.pubClient.eval(
        REGISTER_SOCKET_LUA,
        1,
        pKey,
        nowSec,
        expiryScore,
        socketKey,
        maxConnections,
        this.presenceTtlSeconds * 2,
      );
      if (Number(result) === 1) {
        await this.pubClient.set(lKey, roundLastActiveToBucket(now), 'EX', 60 * 60 * 24 * 7);
        return 'ALLOWED';
      }
      return 'LIMIT_REACHED';
    } catch {
      return 'REDIS_UNAVAILABLE';
    }
  }

  async allowTypingEvent(
    conversationId: string,
    userId: string,
    windowMs: number = 1_500,
  ): Promise<boolean> {
    if (!this.pubClient || this.pubClient.status !== 'ready') {
      return false;
    }
    try {
      const result = await this.pubClient.set(
        this.typingThrottleKey(conversationId, userId),
        '1',
        'PX',
        windowMs,
        'NX',
      );
      return result === 'OK';
    } catch {
      return false;
    }
  }

  async markSessionOnline(
    userId: string,
    sessionKey: string,
    now: Date = new Date(),
  ): Promise<boolean> {
    if (!this.pubClient || this.pubClient.status !== 'ready') {
      return false;
    }
    try {
      const pKey = this.presenceKey(userId);
      const lKey = this.lastActiveKey(userId);
      const expiryScore = Math.floor(now.getTime() / 1000) + this.presenceTtlSeconds;
      const nowSec = Math.floor(now.getTime() / 1000);
      await this.pubClient.zremrangebyscore(pKey, '-inf', nowSec);
      await this.pubClient.zadd(pKey, expiryScore, sessionKey);
      await this.pubClient.expire(pKey, this.presenceTtlSeconds * 2);
      await this.pubClient.set(lKey, roundLastActiveToBucket(now), 'EX', 60 * 60 * 24 * 7);
      return true;
    } catch {
      return false;
    }
  }

  async markSessionOffline(
    userId: string,
    sessionKey: string,
    now: Date = new Date(),
  ): Promise<boolean> {
    if (!this.pubClient || this.pubClient.status !== 'ready') {
      return false;
    }
    try {
      const pKey = this.presenceKey(userId);
      const lKey = this.lastActiveKey(userId);
      const nowSec = Math.floor(now.getTime() / 1000);
      await this.pubClient.zrem(pKey, sessionKey);
      await this.pubClient.zremrangebyscore(pKey, '-inf', nowSec);
      await this.pubClient.set(lKey, roundLastActiveToBucket(now), 'EX', 60 * 60 * 24 * 7);
      const remaining = await this.pubClient.zcard(pKey);
      return remaining === 0;
    } catch {
      return false;
    }
  }

  async getPeerPresence(
    peerUserId: string,
    peerShowsPresence: boolean,
    isBlocked: boolean,
    now: Date = new Date(),
  ): Promise<ConversationPeerPresenceDto> {
    // Privacy: never leak presence when hidden or blocked. Never conflate HIDDEN with OFFLINE.
    if (isBlocked || !peerShowsPresence) {
      return { state: 'HIDDEN', lastActiveAt: null };
    }
    if (!this.pubClient || this.pubClient.status !== 'ready') {
      return { state: 'OFFLINE', lastActiveAt: null };
    }
    try {
      const pKey = this.presenceKey(peerUserId);
      const lKey = this.lastActiveKey(peerUserId);
      const nowSec = Math.floor(now.getTime() / 1000);
      await this.pubClient.zremrangebyscore(pKey, '-inf', nowSec);
      const [activeCount, lastActive] = await Promise.all([
        this.pubClient.zcard(pKey),
        this.pubClient.get(lKey),
      ]);
      if (activeCount > 0) {
        return { state: 'ONLINE', lastActiveAt: null };
      }
      return { state: 'OFFLINE', lastActiveAt: lastActive };
    } catch {
      return { state: 'OFFLINE', lastActiveAt: null };
    }
  }

  async setTyping(conversationId: string, userId: string, isTyping: boolean): Promise<boolean> {
    if (!this.pubClient || this.pubClient.status !== 'ready') {
      return false;
    }
    try {
      const key = this.typingKey(conversationId, userId);
      if (isTyping) {
        await this.pubClient.set(key, '1', 'EX', this.typingTtlSeconds);
      } else {
        await this.pubClient.del(key);
      }
      return true;
    } catch {
      return false;
    }
  }

  async clearTypingForPair(
    conversationId: string,
    userAId: string,
    userBId: string,
  ): Promise<void> {
    if (!this.pubClient || this.pubClient.status !== 'ready') {
      return;
    }
    try {
      await this.pubClient.del(
        this.typingKey(conversationId, userAId),
        this.typingKey(conversationId, userBId),
      );
    } catch {
      // Ephemeral key expires automatically via TTL.
    }
  }

  async publish(event: ChatPubSubEnvelope): Promise<boolean> {
    if (!this.pubClient || this.pubClient.status !== 'ready') {
      return false;
    }
    try {
      await this.pubClient.publish(CHAT_EVENTS_CHANNEL, JSON.stringify(event));
      return true;
    } catch {
      return false;
    }
  }
}
