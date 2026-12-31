import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'crypto';
import { PrismaService } from '../database/prisma.service';
import { RedisService } from '../redis/redis.service';
import { RELEASE_LOCK_IF_OWNER_LUA } from './matching-lua.scripts';
import { MATCH_QUEUE_CONFIG, MatchingRedisKeys } from './matching-queue.constants';
import { MatchingQueueService, type PairReservation } from './matching-queue.service';

export interface ReconciliationSummary {
  skipped: boolean;
  expiredClaimsHandled: number;
  expiredWaitingSessions: number;
  rehydratedTickets: number;
  staleQueueEntriesRemoved: number;
}

@Injectable()
export class MatchingReconciliationService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(MatchingReconciliationService.name);
  private readonly autoStart: boolean;
  private timer: NodeJS.Timeout | null = null;
  private runningInProcess = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly queueService: MatchingQueueService,
    config: ConfigService,
  ) {
    this.autoStart = config.get<string>('NODE_ENV') !== 'test';
  }

  onModuleInit(): void {
    if (!this.autoStart) {
      return;
    }
    this.timer = setInterval(() => {
      void this.runCycle();
    }, MATCH_QUEUE_CONFIG.reconcileIntervalMs);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  /**
   * Acquires a bounded distributed Redis lock with unique owner token.
   */
  async acquireLock(lockKey: string, ttlMs: number): Promise<string | null> {
    const client = this.redis.getClient();
    if (!client || this.redis.getStatus() !== 'ready') {
      return null;
    }
    const ownerToken = randomUUID();
    const res = await client.set(lockKey, ownerToken, 'PX', ttlMs, 'NX');
    return res === 'OK' ? ownerToken : null;
  }

  /**
   * Releases the distributed lock ONLY if held by ownerToken (atomic Lua compare-and-delete).
   */
  async releaseLock(lockKey: string, ownerToken: string): Promise<boolean> {
    const client = this.redis.getClient();
    if (!client || this.redis.getStatus() !== 'ready') {
      return false;
    }
    const result = await client.eval(RELEASE_LOCK_IF_OWNER_LUA, 1, lockKey, ownerToken);
    return Number(result) === 1;
  }

  /**
   * Executes one bounded reconciliation pass guarded by in-process reentrancy flag
   * and distributed Redis leader lock. Safe to repeat and safe during Redis outages.
   */
  async runCycle(now: Date = new Date()): Promise<ReconciliationSummary> {
    const summary: ReconciliationSummary = {
      skipped: false,
      expiredClaimsHandled: 0,
      expiredWaitingSessions: 0,
      rehydratedTickets: 0,
      staleQueueEntriesRemoved: 0,
    };

    if (this.runningInProcess) {
      summary.skipped = true;
      return summary;
    }

    const client = this.redis.getClient();
    if (!client || this.redis.getStatus() !== 'ready') {
      summary.skipped = true;
      return summary;
    }

    this.runningInProcess = true;
    let ownerToken: string | null = null;
    const lockKey = MatchingRedisKeys.sweeperLock();

    try {
      ownerToken = await this.acquireLock(lockKey, MATCH_QUEUE_CONFIG.sweeperLockTtlMs);
      if (!ownerToken) {
        summary.skipped = true;
        return summary;
      }

      summary.expiredClaimsHandled = await this.reconcileExpiredClaims(now);
      const pgPass = await this.reconcileWaitingSessionsFromPg(now);
      summary.expiredWaitingSessions = pgPass.expired;
      summary.rehydratedTickets = pgPass.rehydrated;
      summary.staleQueueEntriesRemoved = await this.removeStaleQueueEntries();

      return summary;
    } catch (error) {
      this.logger.warn(
        'Reconciliation cycle encountered an error and will retry next tick.',
        error instanceof Error ? error.message : String(error),
      );
      return summary;
    } finally {
      if (ownerToken) {
        try {
          await this.releaseLock(lockKey, ownerToken);
        } catch {
          // Lock TTL ensures automatic release if Redis dropped mid-cycle.
        }
      }
      this.runningInProcess = false;
    }
  }

  private async reconcileExpiredClaims(now: Date): Promise<number> {
    const client = this.redis.getClient();
    if (!client || this.redis.getStatus() !== 'ready') {
      return 0;
    }

    const expiredUsers = await client.zrangebyscore(
      MatchingRedisKeys.claiming(),
      '-inf',
      now.getTime(),
      'LIMIT',
      0,
      MATCH_QUEUE_CONFIG.reconcileBatchSize,
    );

    let handled = 0;
    for (const userId of expiredUsers) {
      const ticket = await this.queueService.getTicket(userId);
      if (!ticket) {
        await client.zrem(MatchingRedisKeys.claiming(), userId);
        handled += 1;
        continue;
      }

      if (ticket.status === 'WAITING') {
        await client.zrem(MatchingRedisKeys.claiming(), userId);
        handled += 1;
        continue;
      }

      if (ticket.claimId) {
        const resRaw = await client.hgetall(MatchingRedisKeys.reservation(ticket.claimId));
        if (
          resRaw['userAId'] &&
          resRaw['userBId'] &&
          resRaw['sessionAId'] &&
          resRaw['sessionBId']
        ) {
          const reservation: PairReservation = {
            claimId: ticket.claimId,
            userAId: resRaw['userAId'],
            userBId: resRaw['userBId'],
            sessionAId: resRaw['sessionAId'],
            sessionBId: resRaw['sessionBId'],
            enqueuedA: Number(resRaw['enqueuedA'] ?? now.getTime()),
            enqueuedB: Number(resRaw['enqueuedB'] ?? now.getTime()),
            leaseExpiresAt: Number(resRaw['expiresAt'] ?? now.getTime()),
          };

          // Inspect authoritative PG states for both sessions.
          const sessions = await this.prisma.matchingSession.findMany({
            where: { id: { in: [reservation.sessionAId, reservation.sessionBId] } },
            select: { id: true, status: true, mergedIntoSessionId: true },
          });
          const committedMatch = sessions.some(
            (s) =>
              s.status === 'MATCH_FOUND' ||
              s.status === 'ACCEPTED' ||
              s.status === 'ACTIVE' ||
              s.mergedIntoSessionId !== null,
          );

          if (committedMatch) {
            await this.queueService.finalizeReservation(reservation, now);
          } else {
            await this.queueService.recoverFailedReservation(reservation, now);
          }
          handled += 1;
          continue;
        }
      }

      // Orphaned claim without reservation metadata: reconcile single user directly against PG.
      const pgSession = await this.prisma.matchingSession.findUnique({
        where: { id: ticket.sessionId },
        select: { id: true, userAId: true, status: true, expiresAt: true, createdAt: true },
      });

      if (
        pgSession &&
        pgSession.userAId === userId &&
        pgSession.status === 'WAITING' &&
        pgSession.expiresAt > now
      ) {
        await this.queueService.upsertWaitingTicket(
          userId,
          pgSession.id,
          pgSession.createdAt.getTime(),
        );
        await client.zrem(MatchingRedisKeys.claiming(), userId);
      } else {
        await client.del(MatchingRedisKeys.ticket(userId));
        await client.zrem(MatchingRedisKeys.claiming(), userId);
        await client.zrem(MatchingRedisKeys.queue(), userId);
      }
      handled += 1;
    }

    return handled;
  }

  private async reconcileWaitingSessionsFromPg(
    now: Date,
  ): Promise<{ expired: number; rehydrated: number }> {
    const heartbeatCutoff = new Date(now.getTime() - MATCH_QUEUE_CONFIG.ticketTtlSeconds * 1000);
    let cursorId: string | undefined;
    let expired = 0;
    let rehydrated = 0;

    while (true) {
      const batch = await this.prisma.matchingSession.findMany({
        where: { status: 'WAITING' },
        orderBy: { id: 'asc' },
        take: MATCH_QUEUE_CONFIG.reconcileBatchSize,
        ...(cursorId ? { cursor: { id: cursorId }, skip: 1 } : {}),
        select: {
          id: true,
          userAId: true,
          expiresAt: true,
          lastHeartbeatAt: true,
          createdAt: true,
        },
      });

      if (batch.length === 0) {
        break;
      }

      for (const session of batch) {
        if (session.expiresAt <= now || session.lastHeartbeatAt < heartbeatCutoff) {
          const didExpire = await this.expireWaitingSessionInPg(session.id, session.userAId, now);
          if (didExpire) {
            await this.queueService.removeTicketIfWaiting(session.userAId, session.id);
            expired += 1;
          }
          continue;
        }

        const existingTicket = await this.queueService.getTicket(session.userAId);
        if (!existingTicket || existingTicket.sessionId !== session.id) {
          await this.queueService.upsertWaitingTicket(
            session.userAId,
            session.id,
            session.createdAt.getTime(),
          );
          rehydrated += 1;
        } else if (existingTicket.status === 'WAITING') {
          const client = this.redis.getClient();
          const score = client
            ? await client.zscore(MatchingRedisKeys.queue(), session.userAId)
            : null;
          if (client && score === null) {
            await client.zadd(
              MatchingRedisKeys.queue(),
              session.createdAt.getTime(),
              session.userAId,
            );
            rehydrated += 1;
          }
        }
      }

      if (batch.length < MATCH_QUEUE_CONFIG.reconcileBatchSize) {
        break;
      }
      cursorId = batch[batch.length - 1]?.id;
    }

    return { expired, rehydrated };
  }

  private async expireWaitingSessionInPg(
    sessionId: string,
    userId: string,
    now: Date,
  ): Promise<boolean> {
    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.matchingSession.updateMany({
        where: { id: sessionId, status: 'WAITING' },
        data: {
          status: 'EXPIRED',
          endReason: 'QUEUE_TIMEOUT',
          endedAt: now,
        },
      });
      if (updated.count === 0) {
        return false;
      }
      await tx.userActiveMatchingSlot.deleteMany({
        where: { userId, sessionId },
      });
      await tx.matchingEvent.create({
        data: {
          sessionId,
          actorUserId: userId,
          eventType: 'EXPIRED',
        },
      });
      return true;
    });
  }

  private async removeStaleQueueEntries(): Promise<number> {
    const client = this.redis.getClient();
    if (!client || this.redis.getStatus() !== 'ready') {
      return 0;
    }

    const candidates = await client.zrange(
      MatchingRedisKeys.queue(),
      0,
      MATCH_QUEUE_CONFIG.reconcileBatchSize - 1,
    );

    let removed = 0;
    for (const userId of candidates) {
      const ticket = await this.queueService.getTicket(userId);
      if (!ticket) {
        await client.zrem(MatchingRedisKeys.queue(), userId);
        removed += 1;
        continue;
      }
      if (ticket.status === 'CLAIMING') {
        continue;
      }

      const pgSession = await this.prisma.matchingSession.findUnique({
        where: { id: ticket.sessionId },
        select: { status: true, userAId: true },
      });

      if (!pgSession || pgSession.status !== 'WAITING' || pgSession.userAId !== userId) {
        await this.queueService.removeTicketIfWaiting(userId, ticket.sessionId);
        removed += 1;
      }
    }

    return removed;
  }
}
