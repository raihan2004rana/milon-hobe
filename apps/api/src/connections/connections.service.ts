import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'crypto';
import {
  AUTH_LIMITS,
  computeExactAgeYearsUtc,
  EXCLUSIVE_CONNECTION_CONFIG,
  EXCLUSIVE_CONNECTION_DISCLAIMER,
  isValidExclusiveConnectionTransition,
  type ConnectionBySessionResponse,
  type ConnectionListResponse,
  type ConnectionPeerSummary,
  type ExclusiveConnectionDto,
  type ExclusiveConnectionStatus,
} from '@milon-hobe/shared';
import { AuditService } from '../audit/audit.service';
import { BlocksService } from '../blocks/blocks.service';
import { PrismaService } from '../database/prisma.service';

interface LockedConnectionRow {
  id: string;
  matching_session_id: string;
  user_a_id: string;
  user_b_id: string;
  initiator_user_id: string;
  recipient_user_id: string;
  status: ExclusiveConnectionStatus;
  expires_at: Date;
}

const REQUIRED_PLATFORM_CONSENTS = ['TERMS', 'PRIVACY_POLICY', 'AGE_18_ATTESTATION'] as const;

function canonicalPair(a: string, b: string): [string, string] {
  return a < b ? [a, b] : [b, a];
}

function addDays(base: Date, days: number): Date {
  return new Date(base.getTime() + days * 24 * 60 * 60 * 1000);
}

const CONNECTION_SELECT = {
  id: true,
  matchingSessionId: true,
  userAId: true,
  userBId: true,
  initiatorUserId: true,
  recipientUserId: true,
  status: true,
  activatedAt: true,
  declinedAt: true,
  cancelledAt: true,
  endedAt: true,
  expiresAt: true,
  createdAt: true,
  updatedAt: true,
} as const;

type ConnectionRow = Prisma.ExclusiveConnectionGetPayload<{ select: typeof CONNECTION_SELECT }>;

@Injectable()
export class ConnectionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly blocks: BlocksService,
    private readonly audit: AuditService,
  ) {}

  async createInvitation(
    callerUserId: string,
    matchingSessionId: string,
    ipAddress?: string,
    now: Date = new Date(),
  ): Promise<ExclusiveConnectionDto> {
    const session = await this.prisma.matchingSession.findUnique({
      where: { id: matchingSessionId },
      select: { id: true, status: true, userAId: true, userBId: true },
    });

    if (
      !session ||
      !session.userBId ||
      (session.userAId !== callerUserId && session.userBId !== callerUserId)
    ) {
      throw new NotFoundException('Matching session not found');
    }

    const peerUserId = session.userAId === callerUserId ? session.userBId : session.userAId;
    const [userAId, userBId] = canonicalPair(callerUserId, peerUserId);

    const outcome = await this.prisma.$transaction(async (tx) => {
      await this.acquirePairLocks(tx, userAId, userBId);

      // Re-verify matching session eligibility inside transaction.
      const freshSession = await tx.matchingSession.findUnique({
        where: { id: matchingSessionId },
        select: { status: true },
      });
      if (!freshSession || freshSession.status !== 'ACTIVE') {
        throw new ConflictException(
          'Exclusive connection invitations require an active matching session',
        );
      }

      const blocked = await this.isBlockedTx(tx, userAId, userBId);
      if (blocked) {
        throw new ConflictException('Unable to create an invitation for this connection');
      }

      await this.assertParticipantsEligibleTx(tx, userAId, userBId, now);

      // Expire any overdue pending invitation for this pair before checking live uniqueness.
      await this.expireStalePendingForPairTx(tx, userAId, userBId, now);

      const existing = await tx.exclusiveConnection.findFirst({
        where: {
          userAId,
          userBId,
          status: { in: ['PENDING', 'ACTIVE'] },
        },
        select: CONNECTION_SELECT,
      });

      if (existing) {
        if (existing.status === 'ACTIVE') {
          throw new ConflictException(
            'An exclusive connection is already active with this participant',
          );
        }
        if (existing.initiatorUserId === callerUserId) {
          // Idempotent retry by the same initiator.
          return { row: existing, created: false };
        }
        throw new ConflictException(
          'An invitation from this participant is already awaiting your response',
        );
      }

      const created = await tx.exclusiveConnection.create({
        data: {
          id: randomUUID(),
          matchingSessionId: session.id,
          userAId,
          userBId,
          initiatorUserId: callerUserId,
          recipientUserId: peerUserId,
          status: 'PENDING',
          initiatorAcceptedAt: now,
          expiresAt: addDays(now, EXCLUSIVE_CONNECTION_CONFIG.invitationTtlDays),
        },
        select: CONNECTION_SELECT,
      });

      await this.audit.record(
        {
          actorUserId: callerUserId,
          action: 'EXCLUSIVE_CONNECTION_INVITED',
          targetType: 'ExclusiveConnection',
          targetId: created.id,
          metadata: { outcome: 'PENDING' },
          ipAddress,
        },
        tx,
      );

      return { row: created, created: true };
    });

    const peer = await this.buildSafePeerSummary(peerUserId);
    return this.mapDto(outcome.row, callerUserId, peer);
  }

  async acceptInvitation(
    callerUserId: string,
    connectionId: string,
    ipAddress?: string,
    now: Date = new Date(),
  ): Promise<ExclusiveConnectionDto> {
    const initial = await this.loadAuthorizedConnection(connectionId, callerUserId);
    const peerUserId = initial.userAId === callerUserId ? initial.userBId : initial.userAId;

    const outcome = await this.prisma.$transaction(async (tx) => {
      await this.acquirePairLocks(tx, initial.userAId, initial.userBId);
      const row = await this.lockConnection(tx, connectionId);

      if (!row || (row.user_a_id !== callerUserId && row.user_b_id !== callerUserId)) {
        throw new NotFoundException('Connection invitation not found');
      }

      if (row.recipient_user_id !== callerUserId) {
        throw new ForbiddenException('Only the recipient can accept this invitation');
      }

      // Check block first so a racing block never leaves an unauthorized ACTIVE connection.
      const blocked = await this.isBlockedTx(tx, row.user_a_id, row.user_b_id);
      if (blocked) {
        if (row.status === 'PENDING' || row.status === 'ACTIVE') {
          await tx.exclusiveConnection.update({
            where: { id: row.id },
            data: { status: 'SAFETY_ENDED', endedAt: now, endedByUserId: null },
          });
        }
        return { kind: 'BLOCKED' as const };
      }

      if (row.status === 'ACTIVE') {
        const current = await tx.exclusiveConnection.findUniqueOrThrow({
          where: { id: row.id },
          select: CONNECTION_SELECT,
        });
        return { kind: 'OK' as const, row: current };
      }

      if (row.status !== 'PENDING') {
        return {
          kind: 'CONFLICT' as const,
          message: 'This invitation can no longer be accepted',
        };
      }

      if (row.expires_at <= now) {
        await tx.exclusiveConnection.update({
          where: { id: row.id },
          data: { status: 'EXPIRED', endedAt: now },
        });
        return {
          kind: 'CONFLICT' as const,
          message: 'This invitation has expired',
        };
      }

      const freshSession = await tx.matchingSession.findUnique({
        where: { id: row.matching_session_id },
        select: { status: true },
      });
      if (!freshSession || freshSession.status !== 'ACTIVE') {
        return {
          kind: 'CONFLICT' as const,
          message: 'The associated matching session is no longer active',
        };
      }

      await this.assertParticipantsEligibleTx(tx, row.user_a_id, row.user_b_id, now);

      if (!isValidExclusiveConnectionTransition(row.status, 'ACTIVE')) {
        return {
          kind: 'CONFLICT' as const,
          message: 'Invalid connection state transition',
        };
      }

      const updated = await tx.exclusiveConnection.update({
        where: { id: row.id },
        data: {
          status: 'ACTIVE',
          recipientAcceptedAt: now,
          activatedAt: now,
        },
        select: CONNECTION_SELECT,
      });

      await this.audit.record(
        {
          actorUserId: callerUserId,
          action: 'EXCLUSIVE_CONNECTION_ACTIVATED',
          targetType: 'ExclusiveConnection',
          targetId: updated.id,
          metadata: { outcome: 'ACTIVE' },
          ipAddress,
        },
        tx,
      );

      return { kind: 'OK' as const, row: updated };
    });

    if (outcome.kind === 'BLOCKED') {
      throw new ConflictException('This invitation is no longer available');
    }
    if (outcome.kind === 'CONFLICT') {
      throw new ConflictException(outcome.message);
    }

    const peer = await this.buildSafePeerSummary(peerUserId);
    return this.mapDto(outcome.row, callerUserId, peer);
  }

  async declineInvitation(
    callerUserId: string,
    connectionId: string,
    ipAddress?: string,
    now: Date = new Date(),
  ): Promise<ExclusiveConnectionDto> {
    const initial = await this.loadAuthorizedConnection(connectionId, callerUserId);
    const peerUserId = initial.userAId === callerUserId ? initial.userBId : initial.userAId;

    const updated = await this.prisma.$transaction(async (tx) => {
      await this.acquirePairLocks(tx, initial.userAId, initial.userBId);
      const row = await this.lockConnection(tx, connectionId);

      if (!row || (row.user_a_id !== callerUserId && row.user_b_id !== callerUserId)) {
        throw new NotFoundException('Connection invitation not found');
      }

      if (row.recipient_user_id !== callerUserId) {
        throw new ForbiddenException('Only the recipient can decline this invitation');
      }

      if (row.status === 'DECLINED') {
        return tx.exclusiveConnection.findUniqueOrThrow({
          where: { id: row.id },
          select: CONNECTION_SELECT,
        });
      }

      if (!isValidExclusiveConnectionTransition(row.status, 'DECLINED')) {
        throw new ConflictException('This invitation can no longer be declined');
      }

      const next = await tx.exclusiveConnection.update({
        where: { id: row.id },
        data: { status: 'DECLINED', declinedAt: now },
        select: CONNECTION_SELECT,
      });

      await this.audit.record(
        {
          actorUserId: callerUserId,
          action: 'EXCLUSIVE_CONNECTION_DECLINED',
          targetType: 'ExclusiveConnection',
          targetId: next.id,
          metadata: { outcome: 'DECLINED' },
          ipAddress,
        },
        tx,
      );

      return next;
    });

    const peer = await this.buildSafePeerSummary(peerUserId);
    return this.mapDto(updated, callerUserId, peer);
  }

  async cancelInvitation(
    callerUserId: string,
    connectionId: string,
    ipAddress?: string,
    now: Date = new Date(),
  ): Promise<ExclusiveConnectionDto> {
    const initial = await this.loadAuthorizedConnection(connectionId, callerUserId);
    const peerUserId = initial.userAId === callerUserId ? initial.userBId : initial.userAId;

    const updated = await this.prisma.$transaction(async (tx) => {
      await this.acquirePairLocks(tx, initial.userAId, initial.userBId);
      const row = await this.lockConnection(tx, connectionId);

      if (!row || (row.user_a_id !== callerUserId && row.user_b_id !== callerUserId)) {
        throw new NotFoundException('Connection invitation not found');
      }

      if (row.initiator_user_id !== callerUserId) {
        throw new ForbiddenException('Only the initiator can cancel this invitation');
      }

      if (row.status === 'CANCELLED') {
        return tx.exclusiveConnection.findUniqueOrThrow({
          where: { id: row.id },
          select: CONNECTION_SELECT,
        });
      }

      if (!isValidExclusiveConnectionTransition(row.status, 'CANCELLED')) {
        throw new ConflictException('This invitation can no longer be cancelled');
      }

      const next = await tx.exclusiveConnection.update({
        where: { id: row.id },
        data: { status: 'CANCELLED', cancelledAt: now },
        select: CONNECTION_SELECT,
      });

      await this.audit.record(
        {
          actorUserId: callerUserId,
          action: 'EXCLUSIVE_CONNECTION_CANCELLED',
          targetType: 'ExclusiveConnection',
          targetId: next.id,
          metadata: { outcome: 'CANCELLED' },
          ipAddress,
        },
        tx,
      );

      return next;
    });

    const peer = await this.buildSafePeerSummary(peerUserId);
    return this.mapDto(updated, callerUserId, peer);
  }

  async endConnection(
    callerUserId: string,
    connectionId: string,
    ipAddress?: string,
    now: Date = new Date(),
  ): Promise<ExclusiveConnectionDto> {
    const initial = await this.loadAuthorizedConnection(connectionId, callerUserId);
    const peerUserId = initial.userAId === callerUserId ? initial.userBId : initial.userAId;

    const updated = await this.prisma.$transaction(async (tx) => {
      await this.acquirePairLocks(tx, initial.userAId, initial.userBId);
      const row = await this.lockConnection(tx, connectionId);

      if (!row || (row.user_a_id !== callerUserId && row.user_b_id !== callerUserId)) {
        throw new NotFoundException('Connection not found');
      }

      // Idempotent repeat termination; also never blocks leaving a SAFETY_ENDED connection.
      if (row.status === 'ENDED' || row.status === 'SAFETY_ENDED') {
        return tx.exclusiveConnection.findUniqueOrThrow({
          where: { id: row.id },
          select: CONNECTION_SELECT,
        });
      }

      if (!isValidExclusiveConnectionTransition(row.status, 'ENDED')) {
        throw new ConflictException('Only active connections can be ended');
      }

      const next = await tx.exclusiveConnection.update({
        where: { id: row.id },
        data: { status: 'ENDED', endedAt: now, endedByUserId: callerUserId },
        select: CONNECTION_SELECT,
      });

      await tx.meetingRequest.updateMany({
        where: {
          exclusiveConnectionId: row.id,
          status: { in: ['PENDING', 'ACCEPTED', 'SCHEDULED'] },
        },
        data: {
          status: 'SAFETY_CANCELLED',
          cancelledAt: now,
        },
      });
      await tx.meetingLocationShare.updateMany({
        where: {
          meeting: { exclusiveConnectionId: row.id },
          revokedAt: null,
        },
        data: { revokedAt: now },
      });
      await tx.conversation.updateMany({
        where: {
          exclusiveConnectionId: row.id,
          status: 'ACTIVE',
        },
        data: {
          status: 'ENDED',
          endedAt: now,
        },
      });

      await this.audit.record(
        {
          actorUserId: callerUserId,
          action: 'EXCLUSIVE_CONNECTION_ENDED',
          targetType: 'ExclusiveConnection',
          targetId: next.id,
          metadata: { outcome: 'ENDED' },
          ipAddress,
        },
        tx,
      );

      return next;
    });

    const peer = await this.buildSafePeerSummary(peerUserId);
    return this.mapDto(updated, callerUserId, peer);
  }

  async getConnectionById(
    callerUserId: string,
    connectionId: string,
    now: Date = new Date(),
  ): Promise<ExclusiveConnectionDto> {
    const row = await this.prisma.exclusiveConnection.findUnique({
      where: { id: connectionId },
      select: CONNECTION_SELECT,
    });

    if (!row || (row.userAId !== callerUserId && row.userBId !== callerUserId)) {
      throw new NotFoundException('Connection not found');
    }

    const peerUserId = row.userAId === callerUserId ? row.userBId : row.userAId;
    const blocked = await this.blocks.isBlockedBetween(callerUserId, peerUserId);
    if (blocked) {
      throw new NotFoundException('Connection not found');
    }

    const effectiveRow = await this.lazilyExpireRow(row, now);
    const peer = await this.buildSafePeerSummary(peerUserId);
    return this.mapDto(effectiveRow, callerUserId, peer);
  }

  async getConnectionBySession(
    callerUserId: string,
    matchingSessionId: string,
    now: Date = new Date(),
  ): Promise<ConnectionBySessionResponse> {
    const session = await this.prisma.matchingSession.findUnique({
      where: { id: matchingSessionId },
      select: { id: true, userAId: true, userBId: true },
    });

    if (
      !session ||
      !session.userBId ||
      (session.userAId !== callerUserId && session.userBId !== callerUserId)
    ) {
      throw new NotFoundException('Matching session not found');
    }

    const peerUserId = session.userAId === callerUserId ? session.userBId : session.userAId;
    if (await this.blocks.isBlockedBetween(callerUserId, peerUserId)) {
      return { connection: null };
    }

    const row = await this.prisma.exclusiveConnection.findFirst({
      where: { matchingSessionId: session.id },
      orderBy: { createdAt: 'desc' },
      select: CONNECTION_SELECT,
    });

    if (!row) {
      return { connection: null };
    }

    const effectiveRow = await this.lazilyExpireRow(row, now);
    const peer = await this.buildSafePeerSummary(peerUserId);
    return { connection: this.mapDto(effectiveRow, callerUserId, peer) };
  }

  async listConnections(
    callerUserId: string,
    now: Date = new Date(),
  ): Promise<ConnectionListResponse> {
    const rows = await this.prisma.exclusiveConnection.findMany({
      where: {
        OR: [{ userAId: callerUserId }, { userBId: callerUserId }],
      },
      orderBy: { updatedAt: 'desc' },
      take: EXCLUSIVE_CONNECTION_CONFIG.maxListLimit,
      select: CONNECTION_SELECT,
    });

    const invitationsIncoming: ExclusiveConnectionDto[] = [];
    const invitationsOutgoing: ExclusiveConnectionDto[] = [];
    const activeConnections: ExclusiveConnectionDto[] = [];
    const pastConnections: ExclusiveConnectionDto[] = [];

    for (const rawRow of rows) {
      const peerUserId = rawRow.userAId === callerUserId ? rawRow.userBId : rawRow.userAId;
      if (await this.blocks.isBlockedBetween(callerUserId, peerUserId)) {
        continue;
      }

      const row = await this.lazilyExpireRow(rawRow, now);
      const peer = await this.buildSafePeerSummary(peerUserId);
      const dto = this.mapDto(row, callerUserId, peer);

      if (dto.status === 'ACTIVE') {
        activeConnections.push(dto);
      } else if (dto.status === 'PENDING' && dto.role === 'RECIPIENT') {
        invitationsIncoming.push(dto);
      } else if (dto.status === 'PENDING' && dto.role === 'INITIATOR') {
        invitationsOutgoing.push(dto);
      } else {
        pastConnections.push(dto);
      }
    }

    return {
      invitationsIncoming,
      invitationsOutgoing,
      activeConnections,
      pastConnections,
    };
  }

  private async lazilyExpireRow(row: ConnectionRow, now: Date): Promise<ConnectionRow> {
    if (row.status !== 'PENDING' || row.expiresAt > now) {
      return row;
    }
    return this.prisma.exclusiveConnection.update({
      where: { id: row.id },
      data: { status: 'EXPIRED', endedAt: now },
      select: CONNECTION_SELECT,
    });
  }

  private async loadAuthorizedConnection(
    connectionId: string,
    callerUserId: string,
  ): Promise<{ userAId: string; userBId: string }> {
    const row = await this.prisma.exclusiveConnection.findUnique({
      where: { id: connectionId },
      select: { userAId: true, userBId: true },
    });
    if (!row || (row.userAId !== callerUserId && row.userBId !== callerUserId)) {
      throw new NotFoundException('Connection not found');
    }
    return row;
  }

  private async acquirePairLocks(
    tx: Prisma.TransactionClient,
    userAId: string,
    userBId: string,
  ): Promise<void> {
    const [minId, maxId] = canonicalPair(userAId, userBId);
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${minId}, 601))`;
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${maxId}, 601))`;
  }

  private async lockConnection(
    tx: Prisma.TransactionClient,
    connectionId: string,
  ): Promise<LockedConnectionRow | null> {
    const rows = await tx.$queryRaw<LockedConnectionRow[]>`
      SELECT
        "id",
        "matching_session_id",
        "user_a_id",
        "user_b_id",
        "initiator_user_id",
        "recipient_user_id",
        "status",
        "expires_at"
      FROM "exclusive_connections"
      WHERE "id" = ${connectionId}::uuid
      FOR UPDATE
    `;
    return rows[0] ?? null;
  }

  private async isBlockedTx(
    tx: Prisma.TransactionClient,
    userAId: string,
    userBId: string,
  ): Promise<boolean> {
    const block = await tx.userBlock.findFirst({
      where: {
        OR: [
          { blockerUserId: userAId, blockedUserId: userBId },
          { blockerUserId: userBId, blockedUserId: userAId },
        ],
      },
      select: { id: true },
    });
    return block !== null;
  }

  private async expireStalePendingForPairTx(
    tx: Prisma.TransactionClient,
    userAId: string,
    userBId: string,
    now: Date,
  ): Promise<void> {
    await tx.exclusiveConnection.updateMany({
      where: {
        userAId,
        userBId,
        status: 'PENDING',
        expiresAt: { lte: now },
      },
      data: {
        status: 'EXPIRED',
        endedAt: now,
      },
    });
  }

  private async assertParticipantsEligibleTx(
    tx: Prisma.TransactionClient,
    userAId: string,
    userBId: string,
    now: Date,
  ): Promise<void> {
    const users = await tx.user.findMany({
      where: { id: { in: [userAId, userBId] } },
      select: {
        id: true,
        accountStatus: true,
        emailVerifiedAt: true,
        deletedAt: true,
        privateAttributes: {
          select: { dateOfBirth: true, isAdultVerified: true },
        },
        consents: {
          where: { consentType: { in: [...REQUIRED_PLATFORM_CONSENTS] } },
          orderBy: [{ recordedAt: 'desc' }, { id: 'desc' }],
          select: { consentType: true, granted: true },
        },
      },
    });

    if (users.length !== 2) {
      throw new ConflictException('Both participants must be eligible for an exclusive connection');
    }

    for (const user of users) {
      if (
        user.deletedAt !== null ||
        user.accountStatus !== 'ACTIVE' ||
        user.emailVerifiedAt === null ||
        !user.privateAttributes
      ) {
        throw new ConflictException('Both participants must have active verified accounts');
      }

      const ageYears = computeExactAgeYearsUtc(user.privateAttributes.dateOfBirth, now);
      if (
        ageYears === null ||
        ageYears < AUTH_LIMITS.minAgeYears ||
        ageYears > AUTH_LIMITS.maxAgeYears ||
        !user.privateAttributes.isAdultVerified
      ) {
        throw new ConflictException(
          'Exclusive connections require verified adult (18+) eligibility',
        );
      }

      const latestConsent = new Map<string, boolean>();
      for (const c of user.consents) {
        if (!latestConsent.has(c.consentType)) {
          latestConsent.set(c.consentType, c.granted);
        }
      }
      for (const reqType of REQUIRED_PLATFORM_CONSENTS) {
        if (latestConsent.get(reqType) !== true) {
          throw new ConflictException('Required platform consents are not active for this pair');
        }
      }
    }
  }

  private async buildSafePeerSummary(peerUserId: string): Promise<ConnectionPeerSummary> {
    const profile = await this.prisma.userProfile.findUnique({
      where: { userId: peerUserId },
      select: {
        handle: true,
        displayName: true,
        preferredLanguage: true,
        countryCode: true,
        bio: true,
        showCountry: true,
        showBio: true,
      },
    });

    if (!profile) {
      return {
        handle: 'member',
        displayName: 'Milon Hobe member',
        preferredLanguage: 'en',
      };
    }

    const summary: ConnectionPeerSummary = {
      handle: profile.handle,
      displayName: profile.displayName,
      preferredLanguage: profile.preferredLanguage,
    };
    if (profile.showCountry) {
      summary.countryCode = profile.countryCode;
    }
    if (profile.showBio) {
      summary.bio = profile.bio;
    }
    return summary;
  }

  private mapDto(
    row: ConnectionRow,
    callerUserId: string,
    peer: ConnectionPeerSummary,
  ): ExclusiveConnectionDto {
    return {
      id: row.id,
      matchingSessionId: row.matchingSessionId,
      status: row.status as ExclusiveConnectionStatus,
      role: row.initiatorUserId === callerUserId ? 'INITIATOR' : 'RECIPIENT',
      peer,
      createdAt: row.createdAt.toISOString(),
      expiresAt: row.expiresAt.toISOString(),
      activatedAt: row.activatedAt ? row.activatedAt.toISOString() : null,
      declinedAt: row.declinedAt ? row.declinedAt.toISOString() : null,
      cancelledAt: row.cancelledAt ? row.cancelledAt.toISOString() : null,
      endedAt: row.endedAt ? row.endedAt.toISOString() : null,
      updatedAt: row.updatedAt.toISOString(),
      disclaimer: EXCLUSIVE_CONNECTION_DISCLAIMER,
    };
  }
}
