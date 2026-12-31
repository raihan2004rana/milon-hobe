import { BadRequestException, Injectable } from '@nestjs/common';
import {
  MatchingHistoryQuerySchema,
  type MatchingHistoryItem,
  type MatchingHistoryOutcome,
  type MatchingHistoryResponse,
} from '@milon-hobe/shared';
import { PrismaService } from '../database/prisma.service';

@Injectable()
export class MatchingHistoryService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Returns paginated, deterministically ordered matching history belonging strictly to userId.
   * Never selects or returns endedByUserId, internal user/history IDs, or private attributes.
   */
  async getHistoryForUser(
    userId: string,
    rawQuery: unknown = {},
  ): Promise<MatchingHistoryResponse> {
    const parsed = MatchingHistoryQuerySchema.safeParse(rawQuery);
    if (!parsed.success) {
      const message = parsed.error.issues.map((issue) => issue.message).join('; ');
      throw new BadRequestException(message || 'Invalid history query');
    }

    const { limit, cursor } = parsed.data;

    if (cursor) {
      const cursorRow = await this.prisma.matchingHistory.findFirst({
        where: {
          id: cursor,
          OR: [{ userAId: userId }, { userBId: userId }],
        },
        select: { id: true },
      });
      if (!cursorRow) {
        throw new BadRequestException('Invalid cursor');
      }
    }

    const rows = await this.prisma.matchingHistory.findMany({
      where: {
        OR: [{ userAId: userId }, { userBId: userId }],
      },
      orderBy: [{ endedAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      select: {
        id: true,
        sessionId: true,
        userAId: true,
        userBId: true,
        outcome: true,
        endedAt: true,
        userA: {
          select: {
            profile: {
              select: {
                handle: true,
                displayName: true,
              },
            },
          },
        },
        userB: {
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

    const hasMore = rows.length > limit;
    const pageRows = hasMore ? rows.slice(0, limit) : rows;
    const items: MatchingHistoryItem[] = pageRows.map((row) => {
      const peerProfile = row.userAId === userId ? row.userB.profile : row.userA.profile;
      return {
        sessionId: row.sessionId,
        outcome: row.outcome as MatchingHistoryOutcome,
        endedAt: row.endedAt.toISOString(),
        peerHandle: peerProfile?.handle ?? '',
        peerDisplayName: peerProfile?.displayName ?? '',
      };
    });

    const lastRow = pageRows[pageRows.length - 1];
    return {
      items,
      nextCursor: hasMore && lastRow ? lastRow.id : null,
    };
  }
}
