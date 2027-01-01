import {
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'crypto';
import { BlocksService } from '../blocks/blocks.service';
import { PrismaService } from '../database/prisma.service';
import { RedisService, type RedisClientLike } from '../redis/redis.service';
import { MatchingEligibilityService } from './matching-eligibility.service';
import {
  FINALIZE_RESERVATION_LUA,
  REMOVE_TICKET_IF_WAITING_LUA,
  RESERVE_PAIR_LUA,
  RESTORE_RESERVATION_LUA,
  SCAN_QUEUE_WINDOW_LUA,
  SET_WORKER_CURSOR_IF_OWNER_LUA,
} from './matching-lua.scripts';
import {
  assertValidUuid,
  canonicalPair,
  MATCH_QUEUE_CONFIG,
  MATCH_TICKET_SCHEMA_VERSION,
  MatchingRedisKeys,
} from './matching-queue.constants';

export interface EnqueueResult {
  sessionId: string;
  status: 'WAITING';
  expiresAt: Date;
  reused: boolean;
}

export interface DequeueResult {
  cancelled: boolean;
  sessionId?: string;
}

export interface QueueTicketSnapshot {
  sessionId: string;
  userId: string;
  enqueuedAt: number;
  ticketVersion: string;
  status: 'WAITING' | 'CLAIMING';
  claimId: string;
  claimExpiresAt: string;
}

export interface PairReservation {
  claimId: string;
  userAId: string;
  userBId: string;
  sessionAId: string;
  sessionBId: string;
  enqueuedA: number;
  enqueuedB: number;
  leaseExpiresAt: number;
}

export interface QueueCandidateEntry {
  userId: string;
  score: string;
}

export interface WorkerCursorState extends QueueCandidateEntry {
  anchorMid?: string;
  anchorStart?: string;
}

export interface QueueCandidateWindow {
  candidates: QueueCandidateEntry[];
  reachedEnd: boolean;
}

export type ReservePairResult =
  { reserved: true; reservation: PairReservation } | { reserved: false; reason: string };

export type CommitPairResult =
  | { committed: true; survivorSessionId: string; consumedSessionId: string }
  | { committed: false; reason: string };

const NON_RETRYABLE_PG_ERRORS = new Set([
  'P2002', // unique constraint violation after lock check
  'P2003', // foreign key violation
  'P2025', // record not found
]);

function isTransientDbError(error: unknown): boolean {
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (NON_RETRYABLE_PG_ERRORS.has(error.code)) {
      return false;
    }
    return error.code === 'P2034' || error.code === 'P1001' || error.code === 'P1008';
  }
  const message = error instanceof Error ? error.message : String(error);
  return message.includes('40P01') || message.includes('40001') || message.includes('deadlock');
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    timer.unref();
  });
}

@Injectable()
export class MatchingQueueService {
  private readonly logger = new Logger(MatchingQueueService.name);
  private readonly cooldownSeconds: number;

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly eligibility: MatchingEligibilityService,
    private readonly blocks: BlocksService,
    config: ConfigService,
  ) {
    this.cooldownSeconds = config.get<number>('MATCH_COOLDOWN_SECONDS') ?? 3600;
  }

  private requireReadyRedis(): RedisClientLike {
    const client = this.redis.getClient();
    if (!client || this.redis.getStatus() !== 'ready') {
      throw new ServiceUnavailableException('Matching queue is temporarily unavailable');
    }
    return client;
  }

  /**
   * Two-phase queue entry:
   * 1. Persist durable PostgreSQL WAITING session + UserActiveMatchingSlot first.
   * 2. Create/refresh Redis operational ticket only after PG commit.
   * If Redis is unavailable after PG commit, the durable WAITING row is preserved
   * for automatic reconciliation and a controlled 503 is returned.
   */
  async enqueueUser(userId: string, now: Date = new Date()): Promise<EnqueueResult> {
    const safeUserId = assertValidUuid(userId, 'userId');

    // Fail fast if Redis is already known unavailable before mutating PG?
    // Wait: we check Redis availability after deciding whether we have an existing session,
    // OR check upfront so users don't pile up unqueued WAITING rows during a known outage.
    this.requireReadyRedis();

    const persisted = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${safeUserId}, 0))`;

      const existingSlot = await tx.userActiveMatchingSlot.findUnique({
        where: { userId: safeUserId },
        select: {
          sessionId: true,
          session: {
            select: {
              id: true,
              status: true,
              expiresAt: true,
              createdAt: true,
            },
          },
        },
      });

      if (existingSlot) {
        const { session } = existingSlot;
        if (session.status === 'WAITING' && session.expiresAt > now) {
          await tx.matchingSession.update({
            where: { id: session.id },
            data: { lastHeartbeatAt: now },
          });
          return {
            sessionId: session.id,
            expiresAt: session.expiresAt,
            enqueuedAtMs: session.createdAt.getTime(),
            reused: true,
          };
        }

        if (session.status === 'WAITING' && session.expiresAt <= now) {
          await tx.matchingSession.update({
            where: { id: session.id },
            data: { status: 'EXPIRED', endReason: 'QUEUE_TIMEOUT', endedAt: now },
          });
          await tx.userActiveMatchingSlot.delete({ where: { userId: safeUserId } });
          await tx.matchingEvent.create({
            data: {
              sessionId: session.id,
              actorUserId: safeUserId,
              eventType: 'EXPIRED',
            },
          });
        } else {
          throw new ConflictException('User already has an active matching session');
        }
      }

      const check = await this.eligibility.evaluateUserEligibility(safeUserId, now);
      if (!check.eligible) {
        throw new ForbiddenException(`User is not eligible for matching: ${check.reason}`);
      }

      const expiresAt = new Date(now.getTime() + MATCH_QUEUE_CONFIG.maxQueueWaitSeconds * 1000);
      const created = await tx.matchingSession.create({
        data: {
          status: 'WAITING',
          userAId: safeUserId,
          lastHeartbeatAt: now,
          expiresAt,
        },
        select: { id: true, expiresAt: true, createdAt: true },
      });

      await tx.userActiveMatchingSlot.create({
        data: {
          userId: safeUserId,
          sessionId: created.id,
        },
      });

      await tx.matchingEvent.create({
        data: {
          sessionId: created.id,
          actorUserId: safeUserId,
          eventType: 'ENQUEUED',
        },
      });

      return {
        sessionId: created.id,
        expiresAt: created.expiresAt,
        enqueuedAtMs: created.createdAt.getTime(),
        reused: false,
      };
    });

    try {
      await this.upsertWaitingTicket(safeUserId, persisted.sessionId, persisted.enqueuedAtMs);
    } catch (error) {
      this.logger.error(
        `Redis ticket creation failed after PG commit (session=${persisted.sessionId})`,
        error instanceof Error ? error.message : String(error),
      );
      throw new ServiceUnavailableException(
        'Matching queue is temporarily unavailable; your waiting state is saved for recovery.',
      );
    }

    return {
      sessionId: persisted.sessionId,
      status: 'WAITING',
      expiresAt: persisted.expiresAt,
      reused: persisted.reused,
    };
  }

  /**
   * Cancels the caller's WAITING session durably in PostgreSQL, then removes the Redis ticket.
   */
  async dequeueUser(userId: string, now: Date = new Date()): Promise<DequeueResult> {
    const safeUserId = assertValidUuid(userId, 'userId');

    const cancelledSessionId = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${safeUserId}, 0))`;

      const slot = await tx.userActiveMatchingSlot.findUnique({
        where: { userId: safeUserId },
        select: {
          sessionId: true,
          session: { select: { id: true, status: true } },
        },
      });

      if (!slot || slot.session.status !== 'WAITING') {
        return null;
      }

      const updated = await tx.matchingSession.updateMany({
        where: { id: slot.session.id, status: 'WAITING' },
        data: {
          status: 'CANCELLED',
          endedByUserId: safeUserId,
          endReason: 'USER_CANCELLED',
          endedAt: now,
        },
      });

      if (updated.count === 0) {
        return null;
      }

      await tx.userActiveMatchingSlot.deleteMany({ where: { userId: safeUserId } });
      await tx.matchingEvent.create({
        data: {
          sessionId: slot.session.id,
          actorUserId: safeUserId,
          eventType: 'CANCELLED',
        },
      });

      return slot.session.id;
    });

    if (!cancelledSessionId) {
      return { cancelled: false };
    }

    await this.removeTicketIfWaiting(safeUserId, cancelledSessionId);
    return { cancelled: true, sessionId: cancelledSessionId };
  }

  /**
   * Writes or refreshes a minimal, non-PII Redis WAITING ticket with 120s TTL.
   */
  async upsertWaitingTicket(
    userId: string,
    sessionId: string,
    enqueuedAtMs: number,
  ): Promise<void> {
    const client = this.requireReadyRedis();
    const safeUserId = assertValidUuid(userId, 'userId');
    const safeSessionId = assertValidUuid(sessionId, 'sessionId');
    const ticketKey = MatchingRedisKeys.ticket(safeUserId);

    await client.hset(
      ticketKey,
      'sessionId',
      safeSessionId,
      'userId',
      safeUserId,
      'enqueuedAt',
      String(enqueuedAtMs),
      'ticketVersion',
      MATCH_TICKET_SCHEMA_VERSION,
      'status',
      'WAITING',
      'claimId',
      '',
      'claimExpiresAt',
      '',
    );
    await client.expire(ticketKey, MATCH_QUEUE_CONFIG.ticketTtlSeconds);
    await client.zadd(MatchingRedisKeys.queue(), enqueuedAtMs, safeUserId);
  }

  async getTicket(userId: string): Promise<QueueTicketSnapshot | null> {
    const client = this.redis.getClient();
    if (!client || this.redis.getStatus() !== 'ready') {
      return null;
    }
    const raw = await client.hgetall(MatchingRedisKeys.ticket(userId));
    if (!raw['sessionId'] || !raw['userId']) {
      return null;
    }
    return {
      sessionId: raw['sessionId'],
      userId: raw['userId'],
      enqueuedAt: Number(raw['enqueuedAt'] ?? 0),
      ticketVersion: raw['ticketVersion'] ?? MATCH_TICKET_SCHEMA_VERSION,
      status: raw['status'] === 'CLAIMING' ? 'CLAIMING' : 'WAITING',
      claimId: raw['claimId'] ?? '',
      claimExpiresAt: raw['claimExpiresAt'] ?? '',
    };
  }

  /**
   * Refreshes heartbeat TTL ONLY after confirming PostgreSQL session remains valid WAITING.
   */
  async refreshTicketHeartbeat(
    userId: string,
    sessionId: string,
    now: Date = new Date(),
  ): Promise<boolean> {
    const safeUserId = assertValidUuid(userId, 'userId');
    const safeSessionId = assertValidUuid(sessionId, 'sessionId');

    const session = await this.prisma.matchingSession.findUnique({
      where: { id: safeSessionId },
      select: {
        id: true,
        userAId: true,
        status: true,
        expiresAt: true,
        lastHeartbeatAt: true,
        createdAt: true,
      },
    });

    if (
      !session ||
      session.userAId !== safeUserId ||
      session.status !== 'WAITING' ||
      session.expiresAt <= now
    ) {
      return false;
    }

    if (
      now.getTime() - session.lastHeartbeatAt.getTime() >=
      MATCH_QUEUE_CONFIG.heartbeatDbThrottleMs
    ) {
      await this.prisma.matchingSession.updateMany({
        where: { id: safeSessionId, status: 'WAITING' },
        data: { lastHeartbeatAt: now },
      });
    }

    const client = this.redis.getClient();
    if (!client || this.redis.getStatus() !== 'ready') {
      return true;
    }

    const currentTicket = await this.getTicket(safeUserId);
    if (currentTicket && currentTicket.status === 'CLAIMING') {
      // Do not overwrite an active reservation lease.
      await client.expire(
        MatchingRedisKeys.ticket(safeUserId),
        MATCH_QUEUE_CONFIG.ticketTtlSeconds,
      );
      return true;
    }

    await this.upsertWaitingTicket(safeUserId, safeSessionId, session.createdAt.getTime());
    return true;
  }

  /**
   * Best-effort ticket removal when not currently CLAIMING.
   */
  async removeTicketIfWaiting(userId: string, expectedSessionId = ''): Promise<string> {
    const client = this.redis.getClient();
    if (!client || this.redis.getStatus() !== 'ready') {
      return 'REDIS_UNAVAILABLE';
    }
    try {
      const result = await client.eval(
        REMOVE_TICKET_IF_WAITING_LUA,
        3,
        MatchingRedisKeys.queue(),
        MatchingRedisKeys.claiming(),
        MatchingRedisKeys.ticket(userId),
        assertValidUuid(userId, 'userId'),
        expectedSessionId ? assertValidUuid(expectedSessionId, 'sessionId') : '',
      );
      return String(result);
    } catch (error) {
      this.logger.warn(
        'Failed to remove Redis queue ticket; reconciliation will clean it up.',
        error instanceof Error ? error.message : String(error),
      );
      return 'ERROR';
    }
  }

  /**
   * Atomically reserves two distinct WAITING tickets using Lua script.
   */
  async reservePair(
    userAId: string,
    userBId: string,
    now: Date = new Date(),
  ): Promise<ReservePairResult> {
    const safeA = assertValidUuid(userAId, 'userAId');
    const safeB = assertValidUuid(userBId, 'userBId');
    if (safeA === safeB) {
      return { reserved: false, reason: 'SAME_USER' };
    }

    const client = this.requireReadyRedis();
    const claimId = randomUUID();
    const nowMs = now.getTime();
    const leaseExpiresMs = nowMs + MATCH_QUEUE_CONFIG.claimLeaseSeconds * 1000;

    const raw = (await client.eval(
      RESERVE_PAIR_LUA,
      5,
      MatchingRedisKeys.queue(),
      MatchingRedisKeys.claiming(),
      MatchingRedisKeys.ticket(safeA),
      MatchingRedisKeys.ticket(safeB),
      MatchingRedisKeys.reservation(claimId),
      safeA,
      safeB,
      claimId,
      String(nowMs),
      String(leaseExpiresMs),
      String(MATCH_QUEUE_CONFIG.claimLeaseSeconds),
      String(MATCH_QUEUE_CONFIG.reservationTerminalTtlSeconds),
    )) as string[];

    if (!Array.isArray(raw) || raw[0] !== 'OK') {
      return { reserved: false, reason: raw?.[1] ?? 'RESERVATION_FAILED' };
    }

    return {
      reserved: true,
      reservation: {
        claimId,
        userAId: safeA,
        userBId: safeB,
        sessionAId: raw[1] ?? '',
        sessionBId: raw[2] ?? '',
        enqueuedA: Number(raw[3] ?? nowMs),
        enqueuedB: Number(raw[4] ?? nowMs),
        leaseExpiresAt: leaseExpiresMs,
      },
    };
  }

  /**
   * Commits a reserved pair using the PostgreSQL survivor-merge protocol with bounded retries.
   * Redis finalization runs strictly AFTER PostgreSQL commit.
   * On PG failure, safely restores only still-WAITING tickets via Lua.
   */
  async commitReservedPair(
    reservation: PairReservation,
    now: Date = new Date(),
  ): Promise<CommitPairResult> {
    const [minId, maxId] = canonicalPair(reservation.userAId, reservation.userBId);
    const minSessionExpected =
      minId === reservation.userAId ? reservation.sessionAId : reservation.sessionBId;
    const maxSessionExpected =
      maxId === reservation.userAId ? reservation.sessionAId : reservation.sessionBId;

    let lastError: unknown;
    for (let attempt = 1; attempt <= MATCH_QUEUE_CONFIG.maxTxRetries; attempt += 1) {
      try {
        const outcome = await this.executeSurvivorMergeTx(
          minId,
          maxId,
          minSessionExpected,
          maxSessionExpected,
          now,
        );

        if (!outcome.committed) {
          await this.recoverFailedReservation(reservation);
          return outcome;
        }

        // PostgreSQL committed! Finalize Redis best-effort without rolling back PG.
        await this.finalizeReservation(reservation, now);
        return outcome;
      } catch (error) {
        lastError = error;
        if (attempt < MATCH_QUEUE_CONFIG.maxTxRetries && isTransientDbError(error)) {
          await sleep(MATCH_QUEUE_CONFIG.txRetryBaseDelayMs * 2 ** (attempt - 1));
          continue;
        }
        break;
      }
    }

    this.logger.error(
      `Survivor-merge PG transaction failed for claim=${reservation.claimId}; restoring valid tickets.`,
      lastError instanceof Error ? lastError.message : String(lastError),
    );
    await this.recoverFailedReservation(reservation);
    return { committed: false, reason: 'PG_TRANSACTION_FAILED' };
  }

  async attemptReserveAndMatch(
    userAId: string,
    userBId: string,
    now: Date = new Date(),
  ): Promise<CommitPairResult> {
    const reserved = await this.reservePair(userAId, userBId, now);
    if (!reserved.reserved) {
      return { committed: false, reason: reserved.reason };
    }
    return this.commitReservedPair(reserved.reservation, now);
  }

  /**
   * Idempotently finalizes a Redis reservation after PG commit.
   */
  async finalizeReservation(reservation: PairReservation, now: Date = new Date()): Promise<string> {
    const client = this.redis.getClient();
    if (!client || this.redis.getStatus() !== 'ready') {
      return 'REDIS_UNAVAILABLE';
    }
    try {
      const result = await client.eval(
        FINALIZE_RESERVATION_LUA,
        5,
        MatchingRedisKeys.queue(),
        MatchingRedisKeys.claiming(),
        MatchingRedisKeys.ticket(reservation.userAId),
        MatchingRedisKeys.ticket(reservation.userBId),
        MatchingRedisKeys.reservation(reservation.claimId),
        reservation.userAId,
        reservation.userBId,
        reservation.claimId,
        String(now.getTime()),
        String(MATCH_QUEUE_CONFIG.reservationTerminalTtlSeconds),
      );
      return String(result);
    } catch (error) {
      this.logger.warn(
        `Redis finalize failed for claim=${reservation.claimId}; reconciliation will finalize.`,
        error instanceof Error ? error.message : String(error),
      );
      return 'ERROR';
    }
  }

  /**
   * Safely releases a reservation and restores ONLY sessions PostgreSQL confirms remain WAITING.
   */
  async recoverFailedReservation(
    reservation: PairReservation,
    now: Date = new Date(),
  ): Promise<string> {
    const client = this.redis.getClient();
    if (!client || this.redis.getStatus() !== 'ready') {
      return 'REDIS_UNAVAILABLE';
    }

    let restoreA = false;
    let restoreB = false;

    try {
      const [sessionA, sessionB] = await Promise.all([
        this.prisma.matchingSession.findUnique({
          where: { id: reservation.sessionAId },
          select: { status: true, expiresAt: true },
        }),
        this.prisma.matchingSession.findUnique({
          where: { id: reservation.sessionBId },
          select: { status: true, expiresAt: true },
        }),
      ]);
      restoreA = sessionA?.status === 'WAITING' && sessionA.expiresAt > now;
      restoreB = sessionB?.status === 'WAITING' && sessionB.expiresAt > now;
    } catch (error) {
      // If PG is unreachable right now, do not delete tickets blindly; let lease expire for sweeper.
      this.logger.warn(
        `Cannot verify PG state while recovering claim=${reservation.claimId}`,
        error instanceof Error ? error.message : String(error),
      );
      return 'PG_UNAVAILABLE';
    }

    try {
      const result = await client.eval(
        RESTORE_RESERVATION_LUA,
        5,
        MatchingRedisKeys.queue(),
        MatchingRedisKeys.claiming(),
        MatchingRedisKeys.ticket(reservation.userAId),
        MatchingRedisKeys.ticket(reservation.userBId),
        MatchingRedisKeys.reservation(reservation.claimId),
        reservation.userAId,
        reservation.userBId,
        reservation.claimId,
        restoreA ? '1' : '0',
        restoreB ? '1' : '0',
        String(now.getTime()),
        String(MATCH_QUEUE_CONFIG.ticketTtlSeconds),
        String(MATCH_QUEUE_CONFIG.reservationTerminalTtlSeconds),
      );
      return String(result);
    } catch (error) {
      this.logger.warn(
        `Redis restore failed for claim=${reservation.claimId}`,
        error instanceof Error ? error.message : String(error),
      );
      return 'ERROR';
    }
  }

  async getWaitingCandidates(
    limit: number = MATCH_QUEUE_CONFIG.candidateWindowSize,
  ): Promise<string[]> {
    const client = this.redis.getClient();
    if (!client || this.redis.getStatus() !== 'ready') {
      return [];
    }
    const bounded = Math.max(1, Math.min(limit, MATCH_QUEUE_CONFIG.reconcileBatchSize));
    return client.zrange(MatchingRedisKeys.queue(), 0, bounded - 1);
  }

  /**
   * Reads a bounded FIFO candidate window starting strictly after the stored
   * (score, member) cursor, without advancing the cursor until processing finishes.
   */
  async getWaitingCandidateWindow(
    limit: number = MATCH_QUEUE_CONFIG.candidateWindowSize,
  ): Promise<QueueCandidateWindow> {
    const client = this.redis.getClient();
    if (!client || this.redis.getStatus() !== 'ready') {
      return { candidates: [], reachedEnd: true };
    }
    const bounded = Math.max(1, Math.min(limit, MATCH_QUEUE_CONFIG.reconcileBatchSize));
    const raw = (await client.eval(
      SCAN_QUEUE_WINDOW_LUA,
      2,
      MatchingRedisKeys.queue(),
      MatchingRedisKeys.workerCursor(),
      String(bounded),
    )) as string[];

    if (!Array.isArray(raw) || raw.length === 0) {
      return { candidates: [], reachedEnd: true };
    }

    const reachedEnd = raw[0] !== '0';
    const candidates: QueueCandidateEntry[] = [];
    for (let i = 1; i + 1 < raw.length; i += 2) {
      const userId = raw[i];
      const score = raw[i + 1];
      if (userId && score !== undefined) {
        candidates.push({ userId, score });
      }
    }
    return { candidates, reachedEnd };
  }

  /**
   * Atomically updates or clears the worker scan cursor ONLY if caller still owns lockKey.
   */
  async commitWorkerCursor(
    lockKey: string,
    ownerToken: string,
    nextCursor: WorkerCursorState | null,
  ): Promise<boolean> {
    const client = this.redis.getClient();
    if (!client || this.redis.getStatus() !== 'ready') {
      return false;
    }
    const res = nextCursor
      ? await client.eval(
          SET_WORKER_CURSOR_IF_OWNER_LUA,
          2,
          lockKey,
          MatchingRedisKeys.workerCursor(),
          ownerToken,
          'SET',
          nextCursor.score,
          assertValidUuid(nextCursor.userId, 'userId'),
          String(MATCH_QUEUE_CONFIG.workerCursorTtlSeconds),
          nextCursor.anchorMid ? assertValidUuid(nextCursor.anchorMid, 'anchorMid') : '',
          nextCursor.anchorStart ? assertValidUuid(nextCursor.anchorStart, 'anchorStart') : '',
        )
      : await client.eval(
          SET_WORKER_CURSOR_IF_OWNER_LUA,
          2,
          lockKey,
          MatchingRedisKeys.workerCursor(),
          ownerToken,
          'CLEAR',
          '',
          '',
          '0',
          '',
          '',
        );
    return Number(res) === 1;
  }

  async setPairCooldown(userAId: string, userBId: string): Promise<void> {
    const client = this.redis.getClient();
    if (!client || this.redis.getStatus() !== 'ready') {
      return;
    }
    await client.set(MatchingRedisKeys.cooldown(userAId, userBId), '1', 'EX', this.cooldownSeconds);
  }

  async isPairInCooldown(userAId: string, userBId: string): Promise<boolean> {
    const client = this.redis.getClient();
    if (client && this.redis.getStatus() === 'ready') {
      const redisHit = await client.get(MatchingRedisKeys.cooldown(userAId, userBId));
      if (redisHit !== null) {
        return true;
      }
    }

    const [minId, maxId] = canonicalPair(userAId, userBId);
    const dbHit = await this.prisma.matchingHistory.findFirst({
      where: {
        userAId: minId,
        userBId: maxId,
        cooldownUntil: { gt: new Date() },
      },
      select: { id: true },
    });
    return dbHit !== null;
  }

  private async executeSurvivorMergeTx(
    minId: string,
    maxId: string,
    minSessionId: string,
    maxSessionId: string,
    now: Date,
  ): Promise<CommitPairResult> {
    // Revalidate eligibility & blocks cleanly before acquiring long-lived row locks.
    const [blocked, pairCheck] = await Promise.all([
      this.blocks.isBlockedBetween(minId, maxId),
      this.eligibility.evaluatePairEligibility(minId, maxId, now, {
        allowedSessionAId: minSessionId,
        allowedSessionBId: maxSessionId,
      }),
    ]);

    if (blocked) {
      return { committed: false, reason: 'BLOCKED' };
    }
    if (!pairCheck.eligible) {
      return { committed: false, reason: pairCheck.reason ?? 'INELIGIBLE' };
    }

    const inCooldown = await this.isPairInCooldown(minId, maxId);
    if (inCooldown) {
      return { committed: false, reason: 'COOLDOWN' };
    }

    return this.prisma.$transaction(async (tx) => {
      // Ascending advisory locks guarantee deadlock-free acquisition.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${minId}, 0))`;
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${maxId}, 0))`;

      // Lock active slots in deterministic user_id order.
      const slots = await tx.$queryRaw<Array<{ user_id: string; session_id: string }>>`
        SELECT "user_id", "session_id"
        FROM "user_active_matching_slots"
        WHERE "user_id" IN (${minId}::uuid, ${maxId}::uuid)
        ORDER BY "user_id" ASC
        FOR UPDATE
      `;

      const minSlot = slots.find((row) => row.user_id === minId);
      const maxSlot = slots.find((row) => row.user_id === maxId);

      if (
        !minSlot ||
        !maxSlot ||
        minSlot.session_id !== minSessionId ||
        maxSlot.session_id !== maxSessionId
      ) {
        return { committed: false, reason: 'SLOT_STATE_CHANGED' };
      }

      const [firstSessionId, secondSessionId] =
        minSessionId < maxSessionId ? [minSessionId, maxSessionId] : [maxSessionId, minSessionId];

      const sessions = await tx.$queryRaw<
        Array<{
          id: string;
          status: string;
          user_a_id: string;
          user_b_id: string | null;
          expires_at: Date;
          created_at: Date;
        }>
      >`
        SELECT "id", "status", "user_a_id", "user_b_id", "expires_at", "created_at"
        FROM "matching_sessions"
        WHERE "id" IN (${firstSessionId}::uuid, ${secondSessionId}::uuid)
        ORDER BY "id" ASC
        FOR UPDATE
      `;

      const sessionMin = sessions.find((s) => s.id === minSessionId);
      const sessionMax = sessions.find((s) => s.id === maxSessionId);

      if (
        !sessionMin ||
        !sessionMax ||
        sessionMin.status !== 'WAITING' ||
        sessionMax.status !== 'WAITING' ||
        sessionMin.user_b_id !== null ||
        sessionMax.user_b_id !== null ||
        sessionMin.expires_at <= now ||
        sessionMax.expires_at <= now
      ) {
        return { committed: false, reason: 'SESSION_NO_LONGER_WAITING' };
      }

      // Deterministic survivor = older WAITING session (tie-break by smaller UUID).
      const minCreated = sessionMin.created_at.getTime();
      const maxCreated = sessionMax.created_at.getTime();
      const survivor =
        minCreated < maxCreated || (minCreated === maxCreated && sessionMin.id < sessionMax.id)
          ? sessionMin
          : sessionMax;
      const consumed = survivor.id === sessionMin.id ? sessionMax : sessionMin;

      // 1. Close consumed session FIRST so active partial unique indexes stay satisfied.
      await tx.matchingSession.update({
        where: { id: consumed.id },
        data: {
          status: 'CANCELLED',
          endReason: 'MERGED_INTO_MATCH',
          mergedIntoSessionId: survivor.id,
          endedAt: now,
        },
      });

      // 2. Promote survivor session to MATCH_FOUND with canonical participant order.
      const acceptExpiresAt = new Date(
        now.getTime() + MATCH_QUEUE_CONFIG.acceptTimeoutSeconds * 1000,
      );
      await tx.matchingSession.update({
        where: { id: survivor.id },
        data: {
          status: 'MATCH_FOUND',
          userAId: minId,
          userBId: maxId,
          userAAcceptedAt: null,
          userBAcceptedAt: null,
          matchedAt: now,
          lastHeartbeatAt: now,
          expiresAt: acceptExpiresAt,
        },
      });

      // 3. Point both active slots to survivor session.
      await tx.userActiveMatchingSlot.updateMany({
        where: { userId: { in: [minId, maxId] } },
        data: { sessionId: survivor.id },
      });

      // 4. Insert singleton MATCH_CREATED event (protected by partial unique index).
      await tx.$executeRaw`
        INSERT INTO "matching_events" ("id", "session_id", "actor_user_id", "event_type")
        VALUES (${randomUUID()}::uuid, ${survivor.id}::uuid, NULL, 'MATCH_CREATED'::"MatchingEventType")
        ON CONFLICT ("session_id", "event_type")
        WHERE "event_type" IN ('MATCH_CREATED', 'ACTIVATED')
        DO NOTHING
      `;

      return {
        committed: true,
        survivorSessionId: survivor.id,
        consumedSessionId: consumed.id,
      };
    });
  }
}
