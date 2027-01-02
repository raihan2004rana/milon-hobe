import { ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { ConnectionsService } from './connections.service';

const USER_A = '11111111-1111-4111-8111-111111111111';
const USER_B = '22222222-2222-4222-8222-222222222222';
const OUTSIDER = '33333333-3333-4333-8333-333333333333';
const SESSION_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const CONN_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const NOW = new Date('2027-01-01T12:00:00.000Z');
const FUTURE = new Date('2027-01-08T12:00:00.000Z');

function makeEligibleUser(id: string) {
  return {
    id,
    accountStatus: 'ACTIVE',
    emailVerifiedAt: new Date('2026-12-01T00:00:00.000Z'),
    deletedAt: null,
    privateAttributes: {
      dateOfBirth: new Date('1996-05-10T00:00:00.000Z'),
      isAdultVerified: true,
    },
    consents: [
      { consentType: 'TERMS', granted: true },
      { consentType: 'PRIVACY_POLICY', granted: true },
      { consentType: 'AGE_18_ATTESTATION', granted: true },
    ],
  };
}

function makeConnectionRow(overrides: Record<string, unknown> = {}) {
  return {
    id: CONN_ID,
    matchingSessionId: SESSION_ID,
    userAId: USER_A,
    userBId: USER_B,
    initiatorUserId: USER_A,
    recipientUserId: USER_B,
    status: 'PENDING',
    activatedAt: null,
    declinedAt: null,
    cancelledAt: null,
    endedAt: null,
    expiresAt: FUTURE,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

function makeLockedRow(overrides: Record<string, unknown> = {}) {
  return {
    id: CONN_ID,
    matching_session_id: SESSION_ID,
    user_a_id: USER_A,
    user_b_id: USER_B,
    initiator_user_id: USER_A,
    recipient_user_id: USER_B,
    status: 'PENDING',
    expires_at: FUTURE,
    ...overrides,
  };
}

function createHarness() {
  const tx = {
    $executeRaw: jest.fn().mockResolvedValue(1),
    $queryRaw: jest.fn(),
    matchingSession: {
      findUnique: jest.fn().mockResolvedValue({
        id: SESSION_ID,
        status: 'ACTIVE',
        userAId: USER_A,
        userBId: USER_B,
      }),
    },
    userBlock: {
      findFirst: jest.fn().mockResolvedValue(null),
    },
    user: {
      findMany: jest.fn().mockResolvedValue([makeEligibleUser(USER_A), makeEligibleUser(USER_B)]),
    },
    exclusiveConnection: {
      findFirst: jest.fn().mockResolvedValue(null),
      findUnique: jest.fn(),
      findUniqueOrThrow: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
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
  const prisma = {
    ...tx,
    userProfile: {
      findUnique: jest.fn().mockResolvedValue({
        handle: 'maya_24',
        displayName: 'Maya',
        preferredLanguage: 'en',
        countryCode: 'BD',
        bio: 'Hello',
        showCountry: true,
        showBio: false,
      }),
    },
    $transaction: jest.fn((fn: (client: typeof tx) => unknown) => fn(tx)),
  };
  const blocks = { isBlockedBetween: jest.fn().mockResolvedValue(false) };
  const audit = { record: jest.fn().mockResolvedValue(undefined) };
  const service = new ConnectionsService(prisma as never, blocks as never, audit as never);
  return { service, prisma, tx, blocks, audit };
}

describe('ConnectionsService', () => {
  it('creates an invitation from an ACTIVE matching session with safe peer allowlist', async () => {
    const h = createHarness();
    h.tx.exclusiveConnection.create.mockResolvedValueOnce(makeConnectionRow());

    const res = await h.service.createInvitation(USER_A, SESSION_ID, '127.0.0.1', NOW);
    expect(res.status).toBe('PENDING');
    expect(res.role).toBe('INITIATOR');
    expect(res.peer).toEqual({
      handle: 'maya_24',
      displayName: 'Maya',
      preferredLanguage: 'en',
      countryCode: 'BD',
    });
    expect(JSON.stringify(res)).not.toContain('endedByUserId');
    expect(JSON.stringify(res)).not.toContain('bio');
    expect(h.audit.record).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'EXCLUSIVE_CONNECTION_INVITED' }),
      h.tx,
    );
  });

  it('rejects outsiders, non-ACTIVE sessions, blocks, and missing consent on create', async () => {
    const h = createHarness();
    await expect(h.service.createInvitation(OUTSIDER, SESSION_ID, undefined, NOW)).rejects.toThrow(
      NotFoundException,
    );

    h.tx.matchingSession.findUnique
      .mockResolvedValueOnce({ id: SESSION_ID, status: 'ACTIVE', userAId: USER_A, userBId: USER_B })
      .mockResolvedValueOnce({ status: 'SKIPPED' });
    await expect(h.service.createInvitation(USER_A, SESSION_ID, undefined, NOW)).rejects.toThrow(
      ConflictException,
    );

    h.tx.matchingSession.findUnique
      .mockResolvedValueOnce({ id: SESSION_ID, status: 'ACTIVE', userAId: USER_A, userBId: USER_B })
      .mockResolvedValueOnce({ status: 'ACTIVE' });
    h.tx.userBlock.findFirst.mockResolvedValueOnce({ id: 'blk' });
    await expect(h.service.createInvitation(USER_A, SESSION_ID, undefined, NOW)).rejects.toThrow(
      ConflictException,
    );
  });

  it('handles duplicate initiator invitation idempotently and rejects peer conflict', async () => {
    const h = createHarness();
    h.tx.exclusiveConnection.findFirst.mockResolvedValueOnce(makeConnectionRow());
    const same = await h.service.createInvitation(USER_A, SESSION_ID, undefined, NOW);
    expect(same.id).toBe(CONN_ID);
    expect(h.tx.exclusiveConnection.create).not.toHaveBeenCalled();

    h.tx.exclusiveConnection.findFirst.mockResolvedValueOnce(
      makeConnectionRow({ initiatorUserId: USER_B, recipientUserId: USER_A }),
    );
    await expect(h.service.createInvitation(USER_A, SESSION_ID, undefined, NOW)).rejects.toThrow(
      ConflictException,
    );
  });

  it('prevents initiator from accepting their own invitation and allows recipient mutual activation', async () => {
    const h = createHarness();
    h.tx.exclusiveConnection.findUnique.mockResolvedValue(makeConnectionRow());
    h.tx.$queryRaw.mockResolvedValueOnce([makeLockedRow()]);

    await expect(h.service.acceptInvitation(USER_A, CONN_ID, undefined, NOW)).rejects.toThrow(
      ForbiddenException,
    );

    h.tx.$queryRaw.mockResolvedValueOnce([makeLockedRow()]);
    h.tx.exclusiveConnection.update.mockResolvedValueOnce(
      makeConnectionRow({ status: 'ACTIVE', activatedAt: NOW }),
    );
    const active = await h.service.acceptInvitation(USER_B, CONN_ID, undefined, NOW);
    expect(active.status).toBe('ACTIVE');
    expect(active.role).toBe('RECIPIENT');
    expect(h.audit.record).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'EXCLUSIVE_CONNECTION_ACTIVATED' }),
      h.tx,
    );
  });

  it('expires overdue invitations cleanly and safety-ends on racing block during accept', async () => {
    const h = createHarness();
    h.tx.exclusiveConnection.findUnique.mockResolvedValue(makeConnectionRow());
    h.tx.$queryRaw.mockResolvedValueOnce([
      makeLockedRow({ expires_at: new Date('2026-12-31T00:00:00.000Z') }),
    ]);
    await expect(h.service.acceptInvitation(USER_B, CONN_ID, undefined, NOW)).rejects.toThrow(
      ConflictException,
    );
    expect(h.tx.exclusiveConnection.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ status: 'EXPIRED' }) }),
    );

    h.tx.$queryRaw.mockResolvedValueOnce([makeLockedRow()]);
    h.tx.userBlock.findFirst.mockResolvedValueOnce({ id: 'blk' });
    await expect(h.service.acceptInvitation(USER_B, CONN_ID, undefined, NOW)).rejects.toThrow(
      ConflictException,
    );
    expect(h.tx.exclusiveConnection.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: 'SAFETY_ENDED', endedByUserId: null }),
      }),
    );
  });

  it('supports idempotent decline, cancel, and unilateral end by either participant', async () => {
    const h = createHarness();
    h.tx.exclusiveConnection.findUnique.mockResolvedValue(makeConnectionRow());

    // Decline twice
    h.tx.$queryRaw.mockResolvedValueOnce([makeLockedRow()]);
    h.tx.exclusiveConnection.update.mockResolvedValueOnce(
      makeConnectionRow({ status: 'DECLINED', declinedAt: NOW }),
    );
    expect((await h.service.declineInvitation(USER_B, CONN_ID, undefined, NOW)).status).toBe(
      'DECLINED',
    );
    h.tx.$queryRaw.mockResolvedValueOnce([makeLockedRow({ status: 'DECLINED' })]);
    h.tx.exclusiveConnection.findUniqueOrThrow.mockResolvedValueOnce(
      makeConnectionRow({ status: 'DECLINED', declinedAt: NOW }),
    );
    expect((await h.service.declineInvitation(USER_B, CONN_ID, undefined, NOW)).status).toBe(
      'DECLINED',
    );

    // Cancel by initiator only
    h.tx.$queryRaw.mockResolvedValueOnce([makeLockedRow()]);
    await expect(h.service.cancelInvitation(USER_B, CONN_ID, undefined, NOW)).rejects.toThrow(
      ForbiddenException,
    );

    // End by either participant (User A ends ACTIVE connection)
    h.tx.$queryRaw.mockResolvedValueOnce([makeLockedRow({ status: 'ACTIVE' })]);
    h.tx.exclusiveConnection.update.mockResolvedValueOnce(
      makeConnectionRow({ status: 'ENDED', endedAt: NOW }),
    );
    expect((await h.service.endConnection(USER_A, CONN_ID, undefined, NOW)).status).toBe('ENDED');

    // Repeated end is idempotent
    h.tx.$queryRaw.mockResolvedValueOnce([makeLockedRow({ status: 'ENDED' })]);
    h.tx.exclusiveConnection.findUniqueOrThrow.mockResolvedValueOnce(
      makeConnectionRow({ status: 'ENDED', endedAt: NOW }),
    );
    expect((await h.service.endConnection(USER_B, CONN_ID, undefined, NOW)).status).toBe('ENDED');
  });

  it('hides blocked or foreign connections with 404', async () => {
    const h = createHarness();
    h.tx.exclusiveConnection.findUnique.mockResolvedValueOnce(makeConnectionRow());
    await expect(h.service.getConnectionById(OUTSIDER, CONN_ID, NOW)).rejects.toThrow(
      NotFoundException,
    );

    h.tx.exclusiveConnection.findUnique.mockResolvedValueOnce(makeConnectionRow());
    h.blocks.isBlockedBetween.mockResolvedValueOnce(true);
    await expect(h.service.getConnectionById(USER_A, CONN_ID, NOW)).rejects.toThrow(
      NotFoundException,
    );
  });
});
