import { BadRequestException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { AuditService } from '../audit/audit.service';
import type { PrismaService } from '../database/prisma.service';
import { BlocksService } from './blocks.service';

const USER_A = '00000000-0000-4000-8000-000000000001';
const USER_B = '00000000-0000-4000-8000-000000000002';
const BLOCKED_AT = new Date('2026-12-31T08:45:00.000Z');

function makeMocks() {
  const prisma = {
    $executeRaw: jest.fn().mockResolvedValue(1),
    $transaction: jest.fn(),
    userProfile: {
      findFirst: jest.fn(),
      findUnique: jest.fn(),
    },
    userBlock: {
      create: jest.fn(),
      findUnique: jest.fn(),
      deleteMany: jest.fn(),
      findMany: jest.fn(),
      findFirst: jest.fn(),
    },
    exclusiveConnection: {
      updateMany: jest.fn().mockResolvedValue({ count: 0 }),
    },
    meetingRequest: {
      updateMany: jest.fn().mockResolvedValue({ count: 0 }),
    },
    meetingLocationShare: {
      updateMany: jest.fn().mockResolvedValue({ count: 0 }),
    },
    conversation: {
      updateMany: jest.fn().mockResolvedValue({ count: 0 }),
    },
  };
  prisma.$transaction.mockImplementation((fn: (tx: typeof prisma) => unknown) => fn(prisma));
  const audit = {
    record: jest.fn().mockResolvedValue(undefined),
  };
  const service = new BlocksService(
    prisma as unknown as PrismaService,
    audit as unknown as AuditService,
  );
  return { prisma, audit, service };
}

describe('BlocksService', () => {
  it('creates a block and records a non-PII audit event', async () => {
    const { prisma, audit, service } = makeMocks();
    prisma.userProfile.findFirst.mockResolvedValue({
      userId: USER_B,
      handle: 'bob_handle',
      displayName: 'Bob',
    });
    prisma.userBlock.create.mockResolvedValue({ createdAt: BLOCKED_AT });

    const result = await service.blockByHandle(USER_A, 'bob_handle', '203.0.113.1');

    expect(result).toEqual({
      handle: 'bob_handle',
      displayName: 'Bob',
      blockedAt: BLOCKED_AT.toISOString(),
    });
    expect(audit.record).toHaveBeenCalledWith({
      actorUserId: USER_A,
      action: 'USER_BLOCK_CREATED',
      targetType: 'user_block',
      targetId: USER_B,
      metadata: { outcome: 'blocked' },
      ipAddress: '203.0.113.1',
    });
    expect(prisma.exclusiveConnection.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          userAId: USER_A,
          userBId: USER_B,
          status: { in: ['PENDING', 'ACTIVE'] },
        }),
        data: expect.objectContaining({
          status: 'SAFETY_ENDED',
          endedByUserId: null,
        }),
      }),
    );
  });

  it('rejects self-blocking and nonexistent handles', async () => {
    const { prisma, audit, service } = makeMocks();
    prisma.userProfile.findFirst.mockResolvedValueOnce({
      userId: USER_A,
      handle: 'alice_handle',
      displayName: 'Alice',
    });
    await expect(service.blockByHandle(USER_A, 'alice_handle')).rejects.toBeInstanceOf(
      BadRequestException,
    );

    prisma.userProfile.findFirst.mockResolvedValueOnce(null);
    await expect(service.blockByHandle(USER_A, 'missing_user')).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(audit.record).not.toHaveBeenCalled();
  });

  it('handles duplicate blocks idempotently without duplicating audit events', async () => {
    const { prisma, audit, service } = makeMocks();
    prisma.userProfile.findFirst.mockResolvedValue({
      userId: USER_B,
      handle: 'bob_handle',
      displayName: 'Bob',
    });
    prisma.userBlock.create.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('Unique violation', {
        code: 'P2002',
        clientVersion: '7.10.1',
      }),
    );
    prisma.userBlock.findUnique.mockResolvedValue({ createdAt: BLOCKED_AT });

    const result = await service.blockByHandle(USER_A, 'bob_handle');

    expect(result).toEqual({
      handle: 'bob_handle',
      displayName: 'Bob',
      blockedAt: BLOCKED_AT.toISOString(),
    });
    expect(audit.record).not.toHaveBeenCalled();
  });

  it('unblocks strictly owned records and records audit event', async () => {
    const { prisma, audit, service } = makeMocks();
    prisma.userProfile.findUnique.mockResolvedValue({ userId: USER_B });
    prisma.userBlock.deleteMany.mockResolvedValue({ count: 1 });

    await expect(service.unblockByHandle(USER_A, 'bob_handle', '203.0.113.1')).resolves.toEqual({
      message: 'User unblocked.',
    });
    expect(prisma.userBlock.deleteMany).toHaveBeenCalledWith({
      where: { blockerUserId: USER_A, blockedUserId: USER_B },
    });
    expect(audit.record).toHaveBeenCalledWith({
      actorUserId: USER_A,
      action: 'USER_BLOCK_REMOVED',
      targetType: 'user_block',
      targetId: USER_B,
      metadata: { outcome: 'unblocked' },
      ipAddress: '203.0.113.1',
    });
  });

  it('returns 404 when unblocking nonexistent user or unowned block', async () => {
    const { prisma, audit, service } = makeMocks();
    prisma.userProfile.findUnique.mockResolvedValueOnce(null);
    await expect(service.unblockByHandle(USER_A, 'unknown_user')).rejects.toBeInstanceOf(
      NotFoundException,
    );

    prisma.userProfile.findUnique.mockResolvedValueOnce({ userId: USER_B });
    prisma.userBlock.deleteMany.mockResolvedValueOnce({ count: 0 });
    await expect(service.unblockByHandle(USER_A, 'bob_handle')).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(audit.record).not.toHaveBeenCalled();
  });

  it('lists blocked users with bounded limit and strict allowlist fields only', async () => {
    const { prisma, service } = makeMocks();
    prisma.userBlock.findMany.mockResolvedValue([
      {
        createdAt: BLOCKED_AT,
        blocked: {
          profile: {
            handle: 'bob_handle',
            displayName: 'Bob',
          },
        },
      },
    ]);

    const result = await service.listBlockedUsers(USER_A, 500);
    expect(prisma.userBlock.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        take: 100,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      }),
    );
    expect(result).toEqual({
      items: [
        {
          handle: 'bob_handle',
          displayName: 'Bob',
          blockedAt: BLOCKED_AT.toISOString(),
        },
      ],
    });
  });

  it('performs safe bidirectional block checks and handles invalid/self IDs', async () => {
    const { prisma, service } = makeMocks();

    expect(await service.isBlockedBetween(USER_A, USER_A)).toBe(false);
    expect(await service.isBlockedBetween('not-a-uuid', USER_B)).toBe(false);
    expect(prisma.userBlock.findFirst).not.toHaveBeenCalled();

    prisma.userBlock.findFirst.mockResolvedValueOnce({ id: 'some-block' });
    expect(await service.isBlockedBetween(USER_A, USER_B)).toBe(true);
    expect(prisma.userBlock.findFirst).toHaveBeenCalledWith({
      where: {
        OR: [
          { blockerUserId: USER_A, blockedUserId: USER_B },
          { blockerUserId: USER_B, blockedUserId: USER_A },
        ],
      },
      select: { id: true },
    });

    prisma.userBlock.findFirst.mockResolvedValueOnce(null);
    expect(await service.isBlockedBetween(USER_A, USER_B)).toBe(false);
  });
});
