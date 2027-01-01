import { ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'crypto';
import {
  isValidMatchingTransition,
  type InterestCategory,
  type MatchingActionResponse,
  type MatchingPeerCard,
  type MatchingSessionStatus,
  type MatchingStatusResponse,
} from '@milon-hobe/shared';
import { AuditService } from '../audit/audit.service';
import { BlocksService } from '../blocks/blocks.service';
import { PrismaService } from '../database/prisma.service';
import { MATCH_QUEUE_CONFIG } from './matching-queue.constants';
import { MatchingQueueService } from './matching-queue.service';

interface LockedSessionRow {
  id: string;
  status: MatchingSessionStatus;
  user_a_id: string;
  user_b_id: string | null;
  user_a_accepted_at: Date | null;
  user_b_accepted_at: Date | null;
  expires_at: Date;
  matched_at: Date | null;
  activated_at: Date | null;
  ended_at: Date | null;
}

const NON_RETRYABLE_PG_ERRORS = new Set(['P2002', 'P2003', 'P2025']);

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
export class MatchingSessionService {
  private readonly logger = new Logger(MatchingSessionService.name);
  private readonly cooldownSeconds: number;

  constructor(
    private readonly prisma: PrismaService,
    private readonly blocks: BlocksService,
    private readonly queueService: MatchingQueueService,
    private readonly audit: AuditService,
    config: ConfigService,
  ) {
    this.cooldownSeconds = config.get<number>('MATCH_COOLDOWN_SECONDS') ?? 3600;
  }

  /**
   * Returns the authenticated user's current matching lifecycle status.
   * For MATCH_FOUND, ACCEPTED, and ACTIVE sessions, includes ONLY the allowlisted safe peer card.
   * Never exposes internal user IDs, email, DOB, gender identity, sexual orientation,
   * private preferences, consents, reservation IDs, or Redis keys.
   */
  async getStatus(userId: string, now: Date = new Date()): Promise<MatchingStatusResponse> {
    const slot = await this.prisma.userActiveMatchingSlot.findUnique({
      where: { userId },
      select: {
        session: {
          select: {
            id: true,
            status: true,
            userAId: true,
            userBId: true,
            userAAcceptedAt: true,
            userBAcceptedAt: true,
            expiresAt: true,
          },
        },
      },
    });

    if (!slot) {
      return { state: 'IDLE' };
    }

    const session = slot.session;
    const isParticipant = session.userAId === userId || session.userBId === userId;
    if (!isParticipant) {
      return { state: 'IDLE' };
    }

    const status = session.status as MatchingSessionStatus;
    if (
      status !== 'WAITING' &&
      status !== 'MATCH_FOUND' &&
      status !== 'ACCEPTED' &&
      status !== 'ACTIVE'
    ) {
      return { state: 'IDLE' };
    }

    // Lazily expire an overdue MATCH_FOUND / ACCEPTED proposal so clients are never stuck.
    if ((status === 'MATCH_FOUND' || status === 'ACCEPTED') && session.expiresAt <= now) {
      await this.expireOverdueProposal(session.id, userId, now);
      return { state: 'IDLE' };
    }

    if (status === 'WAITING') {
      if (session.expiresAt <= now) {
        return { state: 'IDLE' };
      }
      // Refresh WAITING heartbeat (throttled to 20s in DB; never extends 600s expiresAt).
      // Cannot resurrect CANCELLED/EXPIRED sessions because refreshTicketHeartbeat verifies PG state.
      try {
        const stillWaiting = await this.queueService.refreshTicketHeartbeat(
          userId,
          session.id,
          now,
        );
        if (!stillWaiting) {
          return { state: 'IDLE' };
        }
      } catch (error) {
        this.logger.warn(
          'Heartbeat refresh skipped during status read; durable PG state preserved.',
          error instanceof Error ? error.message : String(error),
        );
      }
      return {
        state: 'WAITING',
        sessionId: session.id,
        expiresAt: session.expiresAt.toISOString(),
        selfAccepted: false,
        peerAccepted: false,
      };
    }

    const isUserA = session.userAId === userId;
    const selfAccepted = isUserA
      ? session.userAAcceptedAt !== null
      : session.userBAcceptedAt !== null;
    const peerAccepted = isUserA
      ? session.userBAcceptedAt !== null
      : session.userAAcceptedAt !== null;
    const peerUserId = isUserA ? session.userBId : session.userAId;

    const peer = peerUserId ? await this.buildSafePeerCard(peerUserId) : undefined;

    return {
      state: status,
      sessionId: session.id,
      expiresAt: session.expiresAt.toISOString(),
      selfAccepted,
      peerAccepted,
      ...(peer ? { peer } : {}),
    };
  }

  /**
   * Accepts a MATCH_FOUND / ACCEPTED session for the authenticated participant.
   * Transitions to ACTIVE strictly after BOTH participants accept.
   * Idempotent for repeated acceptance by the same participant.
   */
  async acceptSession(
    userId: string,
    sessionId: string,
    ipAddress?: string,
    now: Date = new Date(),
  ): Promise<MatchingActionResponse> {
    const participants = await this.loadParticipantsForLock(sessionId, userId);

    const outcome = await this.runWithRetry(async () =>
      this.prisma.$transaction(async (tx) => {
        await this.acquireParticipantLocks(tx, participants.userAId, participants.userBId);
        const row = await this.lockSession(tx, sessionId);

        if (!row || (row.user_a_id !== userId && row.user_b_id !== userId)) {
          throw new NotFoundException('Matching session not found');
        }

        const isUserA = row.user_a_id === userId;
        const alreadyAccepted = isUserA
          ? row.user_a_accepted_at !== null
          : row.user_b_accepted_at !== null;

        // Idempotent repeated accept when already ACCEPTED by caller or already ACTIVE.
        if (row.status === 'ACTIVE' || (row.status === 'ACCEPTED' && alreadyAccepted)) {
          return {
            kind: 'OK' as const,
            response: {
              sessionId: row.id,
              status: row.status,
              expiresAt: row.expires_at.toISOString(),
            },
          };
        }

        if (row.status !== 'MATCH_FOUND' && row.status !== 'ACCEPTED') {
          return {
            kind: 'INVALID_STATE' as const,
            message: 'Matching session cannot be accepted in its current state',
          };
        }

        if (!row.user_b_id) {
          return {
            kind: 'INVALID_STATE' as const,
            message: 'Matching session is missing a peer participant',
          };
        }

        // Expire overdue proposal atomically and commit cleanly before returning 409.
        if (row.expires_at <= now) {
          await this.terminateProposalLocked(tx, row, 'EXPIRED', 'ACCEPT_TIMEOUT', null, now);
          await this.audit.record(
            {
              actorUserId: null,
              action: 'MATCH_SESSION_EXPIRED',
              targetType: 'MatchingSession',
              targetId: row.id,
              metadata: { reason: 'ACCEPT_TIMEOUT', outcome: 'EXPIRED' },
              ipAddress,
            },
            tx,
          );
          return {
            kind: 'EXPIRED' as const,
            pair: [row.user_a_id, row.user_b_id] as [string, string],
          };
        }

        // Never activate if a block was created after MATCH_FOUND (neutral error message).
        const blocked = await this.blocks.isBlockedBetween(row.user_a_id, row.user_b_id);
        if (blocked) {
          await this.terminateProposalLocked(tx, row, 'SKIPPED', 'USER_BLOCKED', null, now);
          await this.audit.record(
            {
              actorUserId: null,
              action: 'MATCH_SESSION_SKIPPED',
              targetType: 'MatchingSession',
              targetId: row.id,
              metadata: { reason: 'USER_BLOCKED', outcome: 'SKIPPED' },
              ipAddress,
            },
            tx,
          );
          return {
            kind: 'BLOCKED' as const,
            pair: [row.user_a_id, row.user_b_id] as [string, string],
          };
        }

        const otherAccepted = isUserA
          ? row.user_b_accepted_at !== null
          : row.user_a_accepted_at !== null;
        const nextStatus: MatchingSessionStatus = otherAccepted ? 'ACTIVE' : 'ACCEPTED';

        if (!isValidMatchingTransition(row.status, nextStatus)) {
          return {
            kind: 'INVALID_STATE' as const,
            message: 'Invalid matching session transition',
          };
        }

        await tx.matchingSession.update({
          where: { id: row.id },
          data: {
            status: nextStatus,
            ...(isUserA ? { userAAcceptedAt: now } : { userBAcceptedAt: now }),
            ...(nextStatus === 'ACTIVE' ? { activatedAt: now } : {}),
            lastHeartbeatAt: now,
          },
        });

        await tx.matchingEvent.create({
          data: {
            id: randomUUID(),
            sessionId: row.id,
            actorUserId: userId,
            eventType: 'ACCEPTED',
          },
        });

        await this.audit.record(
          {
            actorUserId: userId,
            action: 'MATCH_SESSION_ACCEPTED',
            targetType: 'MatchingSession',
            targetId: row.id,
            metadata: { outcome: nextStatus },
            ipAddress,
          },
          tx,
        );

        if (nextStatus === 'ACTIVE') {
          await tx.$executeRaw`
            INSERT INTO "matching_events" ("id", "session_id", "actor_user_id", "event_type")
            VALUES (${randomUUID()}::uuid, ${row.id}::uuid, NULL, 'ACTIVATED'::"MatchingEventType")
            ON CONFLICT ("session_id", "event_type")
            WHERE "event_type" IN ('MATCH_CREATED', 'ACTIVATED')
            DO NOTHING
          `;

          await this.audit.record(
            {
              actorUserId: null,
              action: 'MATCH_SESSION_ACTIVATED',
              targetType: 'MatchingSession',
              targetId: row.id,
              metadata: { outcome: 'ACTIVE' },
              ipAddress,
            },
            tx,
          );
        }

        return {
          kind: 'OK' as const,
          response: {
            sessionId: row.id,
            status: nextStatus,
            expiresAt: row.expires_at.toISOString(),
          },
        };
      }),
    );

    if (outcome.kind === 'EXPIRED') {
      await this.setCooldownBestEffort(outcome.pair[0], outcome.pair[1]);
      throw new ConflictException('Matching proposal has expired');
    }
    if (outcome.kind === 'BLOCKED') {
      await this.setCooldownBestEffort(outcome.pair[0], outcome.pair[1]);
      throw new ConflictException('Match is no longer available');
    }
    if (outcome.kind === 'INVALID_STATE') {
      throw new ConflictException(outcome.message);
    }

    return outcome.response;
  }

  /**
   * Skips a MATCH_FOUND or ACCEPTED proposal atomically, releasing BOTH active slots
   * and recording terminal history + cooldown. Idempotent if already SKIPPED.
   */
  async skipSession(
    userId: string,
    sessionId: string,
    ipAddress?: string,
    now: Date = new Date(),
  ): Promise<MatchingActionResponse> {
    const participants = await this.loadParticipantsForLock(sessionId, userId);

    const outcome = await this.runWithRetry(async () =>
      this.prisma.$transaction(async (tx) => {
        await this.acquireParticipantLocks(tx, participants.userAId, participants.userBId);
        const row = await this.lockSession(tx, sessionId);

        if (!row || (row.user_a_id !== userId && row.user_b_id !== userId)) {
          throw new NotFoundException('Matching session not found');
        }

        if (row.status === 'SKIPPED') {
          return {
            kind: 'OK' as const,
            pair: null,
            response: {
              sessionId: row.id,
              status: 'SKIPPED' as const,
            },
          };
        }

        if (!isValidMatchingTransition(row.status, 'SKIPPED') || !row.user_b_id) {
          return {
            kind: 'INVALID_STATE' as const,
            message: 'Matching session cannot be skipped in its current state',
          };
        }

        await this.terminateProposalLocked(tx, row, 'SKIPPED', 'USER_SKIPPED', userId, now);

        await this.audit.record(
          {
            actorUserId: userId,
            action: 'MATCH_SESSION_SKIPPED',
            targetType: 'MatchingSession',
            targetId: row.id,
            metadata: { reason: 'USER_SKIPPED', outcome: 'SKIPPED' },
            ipAddress,
          },
          tx,
        );

        return {
          kind: 'OK' as const,
          pair: [row.user_a_id, row.user_b_id] as [string, string],
          response: {
            sessionId: row.id,
            status: 'SKIPPED' as const,
          },
        };
      }),
    );

    if (outcome.kind === 'INVALID_STATE') {
      throw new ConflictException(outcome.message);
    }

    if (outcome.pair) {
      await this.setCooldownBestEffort(outcome.pair[0], outcome.pair[1]);
    }

    return outcome.response;
  }

  /**
   * Disconnects an ACTIVE session atomically, releasing BOTH active slots
   * and recording terminal history + cooldown. Idempotent if already DISCONNECTED.
   */
  async disconnectSession(
    userId: string,
    sessionId: string,
    ipAddress?: string,
    now: Date = new Date(),
  ): Promise<MatchingActionResponse> {
    const participants = await this.loadParticipantsForLock(sessionId, userId);

    const outcome = await this.runWithRetry(async () =>
      this.prisma.$transaction(async (tx) => {
        await this.acquireParticipantLocks(tx, participants.userAId, participants.userBId);
        const row = await this.lockSession(tx, sessionId);

        if (!row || (row.user_a_id !== userId && row.user_b_id !== userId)) {
          throw new NotFoundException('Matching session not found');
        }

        if (row.status === 'DISCONNECTED') {
          return {
            kind: 'OK' as const,
            pair: null,
            response: {
              sessionId: row.id,
              status: 'DISCONNECTED' as const,
            },
          };
        }

        if (!isValidMatchingTransition(row.status, 'DISCONNECTED') || !row.user_b_id) {
          return {
            kind: 'INVALID_STATE' as const,
            message: 'Only active matching sessions can be disconnected',
          };
        }

        await this.terminateProposalLocked(
          tx,
          row,
          'DISCONNECTED',
          'USER_DISCONNECTED',
          userId,
          now,
        );

        await this.audit.record(
          {
            actorUserId: userId,
            action: 'MATCH_SESSION_DISCONNECTED',
            targetType: 'MatchingSession',
            targetId: row.id,
            metadata: { reason: 'USER_DISCONNECTED', outcome: 'DISCONNECTED' },
            ipAddress,
          },
          tx,
        );

        return {
          kind: 'OK' as const,
          pair: [row.user_a_id, row.user_b_id] as [string, string],
          response: {
            sessionId: row.id,
            status: 'DISCONNECTED' as const,
          },
        };
      }),
    );

    if (outcome.kind === 'INVALID_STATE') {
      throw new ConflictException(outcome.message);
    }

    if (outcome.pair) {
      await this.setCooldownBestEffort(outcome.pair[0], outcome.pair[1]);
    }

    return outcome.response;
  }

  /**
   * Builds a strictly allowlisted safe peer card from UserProfile.
   * Respects showCountry, showBio, and showInterests flags regardless of public
   * profileVisibility (since random matching opt-in is independent of public visibility).
   */
  async buildSafePeerCard(peerUserId: string): Promise<MatchingPeerCard | undefined> {
    const profile = await this.prisma.userProfile.findUnique({
      where: { userId: peerUserId },
      select: {
        userId: true,
        handle: true,
        displayName: true,
        preferredLanguage: true,
        countryCode: true,
        bio: true,
        showCountry: true,
        showBio: true,
        showInterests: true,
      },
    });

    if (!profile) {
      return undefined;
    }

    const card: MatchingPeerCard = {
      handle: profile.handle,
      displayName: profile.displayName,
      preferredLanguage: profile.preferredLanguage,
    };

    if (profile.showCountry) {
      card.countryCode = profile.countryCode;
    }
    if (profile.showBio) {
      card.bio = profile.bio;
    }
    if (profile.showInterests) {
      const interestRows = await this.prisma.userInterest.findMany({
        where: { userId: profile.userId, interest: { isActive: true } },
        orderBy: [{ interest: { category: 'asc' } }, { interest: { sortOrder: 'asc' } }],
        select: { interest: { select: { slug: true, label: true, category: true } } },
      });
      card.interests = interestRows.map((row) => ({
        slug: row.interest.slug,
        label: row.interest.label,
        category: row.interest.category as InterestCategory,
      }));
    }

    return card;
  }

  private async expireOverdueProposal(sessionId: string, userId: string, now: Date): Promise<void> {
    const participants = await this.loadParticipantsForLock(sessionId, userId).catch(() => null);
    if (!participants) {
      return;
    }

    const pair = await this.runWithRetry(async () =>
      this.prisma.$transaction(async (tx) => {
        await this.acquireParticipantLocks(tx, participants.userAId, participants.userBId);
        const row = await this.lockSession(tx, sessionId);
        if (
          !row ||
          (row.status !== 'MATCH_FOUND' && row.status !== 'ACCEPTED') ||
          row.expires_at > now ||
          !row.user_b_id
        ) {
          return null;
        }
        await this.terminateProposalLocked(tx, row, 'EXPIRED', 'ACCEPT_TIMEOUT', null, now);
        await this.audit.record(
          {
            actorUserId: null,
            action: 'MATCH_SESSION_EXPIRED',
            targetType: 'MatchingSession',
            targetId: row.id,
            metadata: { reason: 'ACCEPT_TIMEOUT', outcome: 'EXPIRED' },
          },
          tx,
        );
        return [row.user_a_id, row.user_b_id] as [string, string];
      }),
    );

    if (pair) {
      await this.setCooldownBestEffort(pair[0], pair[1]);
    }
  }

  private async loadParticipantsForLock(
    sessionId: string,
    callerUserId: string,
  ): Promise<{ userAId: string; userBId: string | null }> {
    const session = await this.prisma.matchingSession.findUnique({
      where: { id: sessionId },
      select: { userAId: true, userBId: true },
    });

    if (!session || (session.userAId !== callerUserId && session.userBId !== callerUserId)) {
      throw new NotFoundException('Matching session not found');
    }

    return { userAId: session.userAId, userBId: session.userBId };
  }

  private async acquireParticipantLocks(
    tx: Prisma.TransactionClient,
    userAId: string,
    userBId: string | null,
  ): Promise<void> {
    const ids = userBId ? (userAId < userBId ? [userAId, userBId] : [userBId, userAId]) : [userAId];

    for (const id of ids) {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${id}, 0))`;
    }
  }

  private async lockSession(
    tx: Prisma.TransactionClient,
    sessionId: string,
  ): Promise<LockedSessionRow | null> {
    const rows = await tx.$queryRaw<LockedSessionRow[]>`
      SELECT
        "id",
        "status",
        "user_a_id",
        "user_b_id",
        "user_a_accepted_at",
        "user_b_accepted_at",
        "expires_at",
        "matched_at",
        "activated_at",
        "ended_at"
      FROM "matching_sessions"
      WHERE "id" = ${sessionId}::uuid
      FOR UPDATE
    `;
    return rows[0] ?? null;
  }

  private async terminateProposalLocked(
    tx: Prisma.TransactionClient,
    row: LockedSessionRow,
    terminalStatus: 'SKIPPED' | 'DISCONNECTED' | 'EXPIRED',
    endReason: 'USER_SKIPPED' | 'USER_DISCONNECTED' | 'USER_BLOCKED' | 'ACCEPT_TIMEOUT',
    endedByUserId: string | null,
    now: Date,
  ): Promise<void> {
    await tx.matchingSession.update({
      where: { id: row.id },
      data: {
        status: terminalStatus,
        endReason,
        endedByUserId,
        endedAt: now,
      },
    });

    await tx.userActiveMatchingSlot.deleteMany({
      where: { sessionId: row.id },
    });

    await tx.matchingEvent.create({
      data: {
        id: randomUUID(),
        sessionId: row.id,
        actorUserId: endedByUserId,
        eventType: terminalStatus,
      },
    });

    if (row.user_b_id) {
      const [minId, maxId] =
        row.user_a_id < row.user_b_id
          ? [row.user_a_id, row.user_b_id]
          : [row.user_b_id, row.user_a_id];
      const cooldownUntil = new Date(now.getTime() + this.cooldownSeconds * 1000);

      await tx.$executeRaw`
        INSERT INTO "matching_history" (
          "id", "session_id", "user_a_id", "user_b_id", "outcome", "ended_at", "cooldown_until"
        )
        VALUES (
          ${randomUUID()}::uuid,
          ${row.id}::uuid,
          ${minId}::uuid,
          ${maxId}::uuid,
          ${terminalStatus}::"MatchingSessionStatus",
          ${now},
          ${cooldownUntil}
        )
        ON CONFLICT ("session_id") DO NOTHING
      `;
    }
  }

  private async setCooldownBestEffort(userAId: string, userBId: string): Promise<void> {
    try {
      await this.queueService.setPairCooldown(userAId, userBId);
    } catch (error) {
      this.logger.warn(
        'Failed to write Redis pair cooldown; PostgreSQL matching_history remains authoritative.',
        error instanceof Error ? error.message : String(error),
      );
    }
  }

  private async runWithRetry<T>(fn: () => Promise<T>): Promise<T> {
    let lastError: unknown;
    for (let attempt = 1; attempt <= MATCH_QUEUE_CONFIG.maxTxRetries; attempt += 1) {
      try {
        return await fn();
      } catch (error) {
        lastError = error;
        if (attempt < MATCH_QUEUE_CONFIG.maxTxRetries && isTransientDbError(error)) {
          await sleep(MATCH_QUEUE_CONFIG.txRetryBaseDelayMs * 2 ** (attempt - 1));
          continue;
        }
        throw error;
      }
    }
    throw lastError;
  }
}
