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

    try {
      const created = await this.prisma.userBlock.create({
        data: {
          blockerUserId,
          blockedUserId: target.userId,
        },
        select: {
          createdAt: true,
        },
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
