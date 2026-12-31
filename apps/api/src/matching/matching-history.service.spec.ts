import { BadRequestException } from '@nestjs/common';
import type { PrismaService } from '../database/prisma.service';
import { MatchingHistoryService } from './matching-history.service';

const USER_A = '00000000-0000-4000-8000-000000000001';
const USER_B = '00000000-0000-4000-8000-000000000002';
const HIST_1 = '10000000-0000-4000-8000-000000000001';
const HIST_2 = '10000000-0000-4000-8000-000000000002';
const SESS_1 = '20000000-0000-4000-8000-000000000001';
const SESS_2 = '20000000-0000-4000-8000-000000000002';

function makeMocks() {
  const prisma = {
    matchingHistory: {
      findFirst: jest.fn(),
      findMany: jest.fn(),
    },
  };
  const service = new MatchingHistoryService(prisma as unknown as PrismaService);
  return { prisma, service };
}

describe('MatchingHistoryService', () => {
  it('returns empty list when user has no history', async () => {
    const { prisma, service } = makeMocks();
    prisma.matchingHistory.findMany.mockResolvedValue([]);

    await expect(service.getHistoryForUser(USER_A)).resolves.toEqual({
      items: [],
      nextCursor: null,
    });
  });

  it('returns allowlisted peer fields with deterministic ordering and cursor pagination', async () => {
    const { prisma, service } = makeMocks();
    const t1 = new Date('2026-12-31T08:00:00.000Z');
    const t2 = new Date('2026-12-30T08:00:00.000Z');

    prisma.matchingHistory.findMany.mockResolvedValue([
      {
        id: HIST_1,
        sessionId: SESS_1,
        userAId: USER_A,
        userBId: USER_B,
        outcome: 'DISCONNECTED',
        endedAt: t1,
        userA: { profile: { handle: 'alice_01', displayName: 'Alice' } },
        userB: { profile: { handle: 'bob_01', displayName: 'Bob' } },
      },
      {
        id: HIST_2,
        sessionId: SESS_2,
        userAId: USER_A,
        userBId: USER_B,
        outcome: 'SKIPPED',
        endedAt: t2,
        userA: { profile: { handle: 'alice_01', displayName: 'Alice' } },
        userB: { profile: { handle: 'bob_01', displayName: 'Bob' } },
      },
    ]);

    const res = await service.getHistoryForUser(USER_A, { limit: 1 });
    expect(prisma.matchingHistory.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        orderBy: [{ endedAt: 'desc' }, { id: 'desc' }],
        take: 2,
      }),
    );
    expect(res).toEqual({
      items: [
        {
          sessionId: SESS_1,
          outcome: 'DISCONNECTED',
          endedAt: t1.toISOString(),
          peerHandle: 'bob_01',
          peerDisplayName: 'Bob',
        },
      ],
      nextCursor: HIST_1,
    });
    const raw = res.items[0] as Record<string, unknown>;
    expect(raw['endedByUserId']).toBeUndefined();
    expect(raw['userAId']).toBeUndefined();
    expect(raw['userBId']).toBeUndefined();
  });

  it('rejects invalid query limits, unexpected query keys, and unowned cursors', async () => {
    const { prisma, service } = makeMocks();

    await expect(service.getHistoryForUser(USER_A, { limit: 999 })).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await expect(service.getHistoryForUser(USER_A, { userId: USER_B })).rejects.toBeInstanceOf(
      BadRequestException,
    );

    prisma.matchingHistory.findFirst.mockResolvedValueOnce(null);
    await expect(service.getHistoryForUser(USER_A, { cursor: HIST_1 })).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });
});
