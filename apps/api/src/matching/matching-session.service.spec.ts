import { ConflictException, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import type { AuditService } from '../audit/audit.service';
import type { BlocksService } from '../blocks/blocks.service';
import type { PrismaService } from '../database/prisma.service';
import type { MatchingQueueService } from './matching-queue.service';
import { MatchingSessionService } from './matching-session.service';

const USER_A = '00000000-0000-4000-8000-000000000001';
const USER_B = '00000000-0000-4000-8000-000000000002';
const STRANGER = '00000000-0000-4000-8000-000000000009';
const SESSION_ID = '10000000-0000-4000-8000-000000000001';

function makeLockedRow(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    id: SESSION_ID,
    status: 'MATCH_FOUND',
    user_a_id: USER_A,
    user_b_id: USER_B,
    user_a_accepted_at: null,
    user_b_accepted_at: null,
    expires_at: new Date(Date.now() + 30_000),
    matched_at: new Date(),
    activated_at: null,
    ended_at: null,
    ...overrides,
  };
}

function makeHarness(lockedRow: Record<string, unknown> | null = makeLockedRow()) {
  const tx = {
    $executeRaw: jest.fn().mockResolvedValue(1),
    $queryRaw: jest.fn().mockResolvedValue(lockedRow ? [lockedRow] : []),
    matchingSession: {
      update: jest.fn().mockResolvedValue({}),
    },
    userActiveMatchingSlot: {
      deleteMany: jest.fn().mockResolvedValue({ count: 2 }),
    },
    matchingEvent: {
      create: jest.fn().mockResolvedValue({}),
    },
  };

  const prisma = {
    $transaction: jest.fn(async (cb: (client: typeof tx) => unknown) => cb(tx)),
    matchingSession: {
      findUnique: jest.fn().mockResolvedValue(
        lockedRow
          ? {
              userAId: lockedRow['user_a_id'],
              userBId: lockedRow['user_b_id'],
            }
          : null,
      ),
    },
    userActiveMatchingSlot: {
      findUnique: jest.fn().mockResolvedValue(null),
    },
    userProfile: {
      findUnique: jest.fn().mockResolvedValue(null),
    },
    userInterest: {
      findMany: jest.fn().mockResolvedValue([]),
    },
  };

  const blocks = {
    isBlockedBetween: jest.fn().mockResolvedValue(false),
  };

  const queueService = {
    setPairCooldown: jest.fn().mockResolvedValue(undefined),
    refreshTicketHeartbeat: jest.fn().mockResolvedValue(true),
  };

  const audit = {
    record: jest.fn().mockResolvedValue(undefined),
  };

  const config = {
    get: jest.fn((key: string) => (key === 'MATCH_COOLDOWN_SECONDS' ? 3600 : undefined)),
  };

  const service = new MatchingSessionService(
    prisma as unknown as PrismaService,
    blocks as unknown as BlocksService,
    queueService as unknown as MatchingQueueService,
    audit as unknown as AuditService,
    config as unknown as ConfigService,
  );

  return { service, prisma, tx, blocks, queueService, audit };
}

describe('MatchingSessionService (unit)', () => {
  it('returns IDLE when user has no active matching slot without refreshing heartbeat', async () => {
    const { service, queueService } = makeHarness();
    expect(await service.getStatus(USER_A)).toEqual({ state: 'IDLE' });
    expect(queueService.refreshTicketHeartbeat).not.toHaveBeenCalled();
  });

  it('refreshes heartbeat for WAITING status and returns IDLE if session is no longer WAITING', async () => {
    const { service, prisma, queueService } = makeHarness();
    const future = new Date(Date.now() + 60_000);
    prisma.userActiveMatchingSlot.findUnique.mockResolvedValueOnce({
      session: {
        id: SESSION_ID,
        status: 'WAITING',
        userAId: USER_A,
        userBId: null,
        userAAcceptedAt: null,
        userBAcceptedAt: null,
        expiresAt: future,
      },
    });
    const waiting = await service.getStatus(USER_A);
    expect(waiting.state).toBe('WAITING');
    expect(queueService.refreshTicketHeartbeat).toHaveBeenCalledWith(
      USER_A,
      SESSION_ID,
      expect.any(Date),
    );

    // Cancelled/expired race: refreshTicketHeartbeat returns false -> never resurrect, return IDLE
    prisma.userActiveMatchingSlot.findUnique.mockResolvedValueOnce({
      session: {
        id: SESSION_ID,
        status: 'WAITING',
        userAId: USER_A,
        userBId: null,
        userAAcceptedAt: null,
        userBAcceptedAt: null,
        expiresAt: future,
      },
    });
    queueService.refreshTicketHeartbeat.mockResolvedValueOnce(false);
    expect(await service.getStatus(USER_A)).toEqual({ state: 'IDLE' });

    // Redis blip during heartbeat refresh still returns WAITING safely
    prisma.userActiveMatchingSlot.findUnique.mockResolvedValueOnce({
      session: {
        id: SESSION_ID,
        status: 'WAITING',
        userAId: USER_A,
        userBId: null,
        userAAcceptedAt: null,
        userBAcceptedAt: null,
        expiresAt: future,
      },
    });
    queueService.refreshTicketHeartbeat.mockRejectedValueOnce(new Error('Redis down'));
    expect((await service.getStatus(USER_A)).state).toBe('WAITING');
  });

  it('does not refresh heartbeat for MATCH_FOUND, ACCEPTED, or ACTIVE states', async () => {
    for (const status of ['MATCH_FOUND', 'ACCEPTED', 'ACTIVE'] as const) {
      const { service, prisma, queueService } = makeHarness();
      prisma.userActiveMatchingSlot.findUnique.mockResolvedValueOnce({
        session: {
          id: SESSION_ID,
          status,
          userAId: USER_A,
          userBId: USER_B,
          userAAcceptedAt: status === 'MATCH_FOUND' ? null : new Date(),
          userBAcceptedAt: status === 'ACTIVE' ? new Date() : null,
          expiresAt: new Date(Date.now() + 30_000),
        },
      });
      await service.getStatus(USER_A);
      expect(queueService.refreshTicketHeartbeat).not.toHaveBeenCalled();
    }
  });

  it('builds a strictly allowlisted peer card honoring show* flags without leaking private data', async () => {
    const { service, prisma } = makeHarness();
    prisma.userProfile.findUnique.mockResolvedValueOnce({
      userId: USER_B,
      handle: 'peer_one',
      displayName: 'Peer One',
      preferredLanguage: 'en',
      countryCode: 'BD',
      bio: 'Private bio',
      showCountry: false,
      showBio: false,
      showInterests: true,
    });
    prisma.userInterest.findMany.mockResolvedValueOnce([
      { interest: { slug: 'reading', label: 'Reading', category: 'BOOKS_LEARNING' } },
    ]);

    const card = await service.buildSafePeerCard(USER_B);
    expect(card).toEqual({
      handle: 'peer_one',
      displayName: 'Peer One',
      preferredLanguage: 'en',
      interests: [{ slug: 'reading', label: 'Reading', category: 'BOOKS_LEARNING' }],
    });
    expect(Object.keys(card ?? {})).not.toContain('countryCode');
    expect(Object.keys(card ?? {})).not.toContain('bio');
    expect(Object.keys(card ?? {})).not.toContain('userId');
    expect(Object.keys(card ?? {})).not.toContain('genderIdentity');
    expect(Object.keys(card ?? {})).not.toContain('sexualOrientation');
  });

  it('transitions MATCH_FOUND -> ACCEPTED on first participant accept without activating', async () => {
    const { service, tx, audit } = makeHarness(makeLockedRow({ status: 'MATCH_FOUND' }));
    const result = await service.acceptSession(USER_A, SESSION_ID, '127.0.0.1');

    expect(result.status).toBe('ACCEPTED');
    expect(tx.matchingSession.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: 'ACCEPTED',
          userAAcceptedAt: expect.any(Date),
        }),
      }),
    );
    expect(tx.matchingEvent.create).toHaveBeenCalledTimes(1);
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'MATCH_SESSION_ACCEPTED',
        actorUserId: USER_A,
        metadata: { outcome: 'ACCEPTED' },
      }),
      tx,
    );
  });

  it('is idempotent when first participant repeats accept', async () => {
    const { service, tx } = makeHarness(
      makeLockedRow({ status: 'ACCEPTED', user_a_accepted_at: new Date() }),
    );
    const result = await service.acceptSession(USER_A, SESSION_ID);

    expect(result.status).toBe('ACCEPTED');
    expect(tx.matchingSession.update).not.toHaveBeenCalled();
    expect(tx.matchingEvent.create).not.toHaveBeenCalled();
  });

  it('transitions ACCEPTED -> ACTIVE when second participant accepts and records singleton ACTIVATED event', async () => {
    const { service, tx, audit } = makeHarness(
      makeLockedRow({ status: 'ACCEPTED', user_a_accepted_at: new Date() }),
    );
    const result = await service.acceptSession(USER_B, SESSION_ID);

    expect(result.status).toBe('ACTIVE');
    expect(tx.matchingSession.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: 'ACTIVE',
          userBAcceptedAt: expect.any(Date),
          activatedAt: expect.any(Date),
        }),
      }),
    );
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'MATCH_SESSION_ACTIVATED' }),
      tx,
    );
    // Advisory locks (2) + lockSession queryRaw + ACTIVATED insert executeRaw
    expect(tx.$executeRaw).toHaveBeenCalledTimes(3);
  });

  it('rejects unrelated user with NotFoundException (no IDOR / existence leak)', async () => {
    const { service } = makeHarness(makeLockedRow());
    await expect(service.acceptSession(STRANGER, SESSION_ID)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    await expect(service.skipSession(STRANGER, SESSION_ID)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    await expect(service.disconnectSession(STRANGER, SESSION_ID)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('expires overdue proposal cleanly and throws ConflictException on late accept', async () => {
    const { service, tx, queueService } = makeHarness(
      makeLockedRow({ expires_at: new Date(Date.now() - 5_000) }),
    );

    await expect(service.acceptSession(USER_A, SESSION_ID)).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(tx.matchingSession.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: 'EXPIRED',
          endReason: 'ACCEPT_TIMEOUT',
        }),
      }),
    );
    expect(tx.userActiveMatchingSlot.deleteMany).toHaveBeenCalledWith({
      where: { sessionId: SESSION_ID },
    });
    expect(queueService.setPairCooldown).toHaveBeenCalledWith(USER_A, USER_B);
  });

  it('refuses activation when a block exists between peers and terminates neutrally', async () => {
    const { service, blocks, tx } = makeHarness(makeLockedRow({ status: 'ACCEPTED' }));
    blocks.isBlockedBetween.mockResolvedValueOnce(true);

    await expect(service.acceptSession(USER_B, SESSION_ID)).rejects.toThrow(
      'Match is no longer available',
    );
    expect(tx.matchingSession.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: 'SKIPPED',
          endReason: 'USER_BLOCKED',
        }),
      }),
    );
  });

  it('skips MATCH_FOUND atomically, releases both slots, sets cooldown, and is idempotent', async () => {
    const { service, tx, queueService } = makeHarness(makeLockedRow({ status: 'MATCH_FOUND' }));
    const skipped = await service.skipSession(USER_A, SESSION_ID);
    expect(skipped).toEqual({ sessionId: SESSION_ID, status: 'SKIPPED' });
    expect(tx.userActiveMatchingSlot.deleteMany).toHaveBeenCalledWith({
      where: { sessionId: SESSION_ID },
    });
    expect(queueService.setPairCooldown).toHaveBeenCalledWith(USER_A, USER_B);

    const repeat = makeHarness(makeLockedRow({ status: 'SKIPPED' }));
    const repeatRes = await repeat.service.skipSession(USER_B, SESSION_ID);
    expect(repeatRes).toEqual({ sessionId: SESSION_ID, status: 'SKIPPED' });
    expect(repeat.tx.matchingSession.update).not.toHaveBeenCalled();
  });

  it('rejects skip on ACTIVE session and allows disconnect only on ACTIVE', async () => {
    const active = makeHarness(
      makeLockedRow({
        status: 'ACTIVE',
        user_a_accepted_at: new Date(),
        user_b_accepted_at: new Date(),
        activated_at: new Date(),
      }),
    );
    await expect(active.service.skipSession(USER_A, SESSION_ID)).rejects.toBeInstanceOf(
      ConflictException,
    );

    const disconnected = await active.service.disconnectSession(USER_A, SESSION_ID);
    expect(disconnected).toEqual({ sessionId: SESSION_ID, status: 'DISCONNECTED' });
    expect(active.tx.userActiveMatchingSlot.deleteMany).toHaveBeenCalledWith({
      where: { sessionId: SESSION_ID },
    });
    expect(active.queueService.setPairCooldown).toHaveBeenCalledWith(USER_A, USER_B);

    const proposal = makeHarness(makeLockedRow({ status: 'MATCH_FOUND' }));
    await expect(proposal.service.disconnectSession(USER_A, SESSION_ID)).rejects.toBeInstanceOf(
      ConflictException,
    );
  });

  it('is idempotent on repeated disconnect without emitting duplicate events', async () => {
    const { service, tx } = makeHarness(
      makeLockedRow({ status: 'DISCONNECTED', ended_at: new Date() }),
    );
    const res = await service.disconnectSession(USER_B, SESSION_ID);
    expect(res).toEqual({ sessionId: SESSION_ID, status: 'DISCONNECTED' });
    expect(tx.matchingSession.update).not.toHaveBeenCalled();
    expect(tx.matchingEvent.create).not.toHaveBeenCalled();
  });

  it('retries explicitly transient Prisma transaction conflicts and succeeds', async () => {
    const { service, prisma } = makeHarness(makeLockedRow({ status: 'MATCH_FOUND' }));
    const transient = new Prisma.PrismaClientKnownRequestError('write conflict', {
      code: 'P2034',
      clientVersion: '7.10.1',
    });
    prisma.$transaction.mockRejectedValueOnce(transient);

    const result = await service.acceptSession(USER_A, SESSION_ID);
    expect(result.status).toBe('ACCEPTED');
    expect(prisma.$transaction).toHaveBeenCalledTimes(2);
  });
});
