import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { BlockedUserItem, BlockedUsersResponse } from '@milon-hobe/shared';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../database/prisma.service';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

@Injectable()
export class BlocksService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /**
   * Idempotently creates a block from blockerUserId -> targetHandle.
   * Deliberately does NOT modify matching sessions or active slots (handled in a later step).
   */
  async blockByHandle(
    blockerUserId: string,
    rawHandle: string,
    ipAddress?: string,
  ): Promise<BlockedUserItem> {
    const normalizedHandle = rawHandle.trim().toLowerCase();
    const target = await this.prisma.userProfile.findFirst({
      where: {
        handle: normalizedHandle,
        user: { deletedAt: null },
      },
      select: {
        userId: true,
        handle: true,
        displayName: true,
      },
    });

    if (!target) {
      throw new NotFoundException('User not found');
    }

    if (target.userId === blockerUserId) {
      throw new BadRequestException('You cannot block yourself');
    }

    const [minId, maxId] =
      blockerUserId < target.userId
        ? [blockerUserId, target.userId]
        : [target.userId, blockerUserId];
    const now = new Date();

    try {
      const created = await this.prisma.$transaction(async (tx) => {
        // Canonical advisory lock (namespace 601) serializes block creation against
        // concurrent exclusive connection invitations and acceptances.
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${minId}, 601))`;
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${maxId}, 601))`;

        const block = await tx.userBlock.create({
          data: {
            blockerUserId,
            blockedUserId: target.userId,
          },
          select: {
            createdAt: true,
          },
        });

        // Safety-terminate any live PENDING/ACTIVE exclusive connection without leaking who blocked.
        await tx.exclusiveConnection.updateMany({
          where: {
            userAId: minId,
            userBId: maxId,
            status: { in: ['PENDING', 'ACTIVE'] },
          },
          data: {
            status: 'SAFETY_ENDED',
            endedAt: now,
            endedByUserId: null,
          },
        });

        // Safety-cancel any live meeting requests & revoke active location shares for this pair.
        await tx.meetingRequest.updateMany({
          where: {
            userAId: minId,
            userBId: maxId,
            status: { in: ['PENDING', 'ACCEPTED', 'SCHEDULED'] },
          },
          data: {
            status: 'SAFETY_CANCELLED',
            cancelledAt: now,
          },
        });
        await tx.meetingLocationShare.updateMany({
          where: {
            OR: [
              { ownerUserId: minId, recipientUserId: maxId },
              { ownerUserId: maxId, recipientUserId: minId },
            ],
            revokedAt: null,
          },
          data: { revokedAt: now },
        });

        await tx.conversation.updateMany({
          where: {
            participantAId: minId,
            participantBId: maxId,
            status: 'ACTIVE',
          },
          data: {
            status: 'SAFETY_ENDED',
            endedAt: now,
          },
        });

        return block;
      });

      await this.audit.record({
        actorUserId: blockerUserId,
        action: 'USER_BLOCK_CREATED',
        targetType: 'user_block',
        targetId: target.userId,
        metadata: { outcome: 'blocked' },
        ipAddress,
      });

      return {
        handle: target.handle,
        displayName: target.displayName,
        blockedAt: created.createdAt.toISOString(),
      };
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        await this.prisma.exclusiveConnection.updateMany({
          where: {
            userAId: minId,
            userBId: maxId,
            status: { in: ['PENDING', 'ACTIVE'] },
          },
          data: {
            status: 'SAFETY_ENDED',
            endedAt: now,
            endedByUserId: null,
          },
        });
        await this.prisma.meetingRequest.updateMany({
          where: {
            userAId: minId,
            userBId: maxId,
            status: { in: ['PENDING', 'ACCEPTED', 'SCHEDULED'] },
          },
          data: {
            status: 'SAFETY_CANCELLED',
            cancelledAt: now,
          },
        });
        await this.prisma.meetingLocationShare.updateMany({
          where: {
            OR: [
              { ownerUserId: minId, recipientUserId: maxId },
              { ownerUserId: maxId, recipientUserId: minId },
            ],
            revokedAt: null,
          },
          data: { revokedAt: now },
        });
        await this.prisma.conversation.updateMany({
          where: {
            participantAId: minId,
            participantBId: maxId,
            status: 'ACTIVE',
          },
          data: {
            status: 'SAFETY_ENDED',
            endedAt: now,
          },
        });
        const existing = await this.prisma.userBlock.findUnique({
          where: {
            blockerUserId_blockedUserId: {
              blockerUserId,
              blockedUserId: target.userId,
            },
          },
          select: { createdAt: true },
        });
        if (existing) {
          return {
            handle: target.handle,
            displayName: target.displayName,
            blockedAt: existing.createdAt.toISOString(),
          };
        }
      }
      throw error;
    }
  }

  /**
   * Removes a block owned strictly by blockerUserId.
   * Returns 404 consistently if target or block does not exist (no cross-user leak).
   */
  async unblockByHandle(
    blockerUserId: string,
    rawHandle: string,
    ipAddress?: string,
  ): Promise<{ message: string }> {
    const normalizedHandle = rawHandle.trim().toLowerCase();
    const target = await this.prisma.userProfile.findUnique({
      where: { handle: normalizedHandle },
      select: { userId: true },
    });

    if (!target) {
      throw new NotFoundException('Block not found');
    }

    const deleted = await this.prisma.userBlock.deleteMany({
      where: {
        blockerUserId,
        blockedUserId: target.userId,
      },
    });

    if (deleted.count === 0) {
      throw new NotFoundException('Block not found');
    }

    await this.audit.record({
      actorUserId: blockerUserId,
      action: 'USER_BLOCK_REMOVED',
      targetType: 'user_block',
      targetId: target.userId,
      metadata: { outcome: 'unblocked' },
      ipAddress,
    });

    return { message: 'User unblocked.' };
  }

  /**
   * Returns a bounded, deterministically ordered allowlist of users blocked by blockerUserId.
   */
  async listBlockedUsers(blockerUserId: string, limit = 50): Promise<BlockedUsersResponse> {
    const safeLimit = Math.min(Math.max(limit, 1), 100);
    const rows = await this.prisma.userBlock.findMany({
      where: {
        blockerUserId,
        blocked: {
          profile: { isNot: null },
        },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: safeLimit,
      select: {
        createdAt: true,
        blocked: {
          select: {
            profile: {
              select: {
                handle: true,
                displayName: true,
              },
            },
          },
        },
      },
    });

    const items: BlockedUserItem[] = [];
    for (const row of rows) {
      if (row.blocked.profile) {
        items.push({
          handle: row.blocked.profile.handle,
          displayName: row.blocked.profile.displayName,
          blockedAt: row.createdAt.toISOString(),
        });
      }
    }

    return { items };
  }

  /**
   * Reusable bidirectional block check for future matching eligibility.
   * Returns true if userA blocked userB OR userB blocked userA.
   * Safely returns false for self-comparisons or malformed non-UUID inputs.
   */
  async isBlockedBetween(userAId: string, userBId: string): Promise<boolean> {
    if (!UUID_REGEX.test(userAId) || !UUID_REGEX.test(userBId) || userAId === userBId) {
      return false;
    }

    const record = await this.prisma.userBlock.findFirst({
      where: {
        OR: [
          { blockerUserId: userAId, blockedUserId: userBId },
          { blockerUserId: userBId, blockedUserId: userAId },
        ],
      },
      select: { id: true },
    });

    return record !== null;
  }
}
