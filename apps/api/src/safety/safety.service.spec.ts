import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { SafetyService } from './safety.service';

const REPORTER = '11111111-1111-4111-8111-111111111111';
const TARGET = '22222222-2222-4222-8222-222222222222';
const REPORT_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const ACTION_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const NOW = new Date('2027-01-01T12:00:00.000Z');

function createHarness() {
  const tx = {
    safetyReport: { create: jest.fn(), findMany: jest.fn(), findFirst: jest.fn() },
    reportEvidenceRef: { create: jest.fn() },
    moderationAction: {
      findMany: jest.fn(),
      findFirst: jest.fn(),
      updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      count: jest.fn().mockResolvedValue(0),
    },
    moderationAppeal: { create: jest.fn(), findMany: jest.fn(), findFirst: jest.fn() },
    user: { updateMany: jest.fn() },
  };
  const prisma = {
    ...tx,
    userProfile: { findFirst: jest.fn() },
    matchingSession: { findUnique: jest.fn() },
    exclusiveConnection: { findUnique: jest.fn() },
    $transaction: jest.fn((fn: (client: typeof tx) => unknown) => fn(tx)),
  };
  const audit = { record: jest.fn().mockResolvedValue(undefined) };
  const service = new SafetyService(prisma as never, audit as never);
  return { service, prisma, tx, audit };
}

describe('SafetyService', () => {
  it('submits a report with verified PROFILE_REF evidence and logs non-PII audit', async () => {
    const h = createHarness();
    h.prisma.userProfile.findFirst.mockResolvedValueOnce({ userId: TARGET, handle: 'target_u' });
    h.tx.safetyReport.create.mockResolvedValueOnce({
      id: REPORT_ID,
      category: 'HARASSMENT',
      status: 'SUBMITTED',
      description: 'Unwanted messages.',
      createdAt: NOW,
      updatedAt: NOW,
    });

    const res = await h.service.createReport(REPORTER, {
      targetHandle: 'target_u',
      category: 'HARASSMENT',
      description: 'Unwanted messages.',
      resourceType: 'PROFILE_REF',
      resourceId: TARGET,
    });

    expect(res.targetHandle).toBe('target_u');
    expect(res.evidenceCount).toBe(1);
    expect(h.audit.record).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'SAFETY_REPORT_SUBMITTED',
        metadata: expect.not.objectContaining({ description: 'Unwanted messages.' }),
      }),
      h.tx,
    );
  });

  it('rejects self-reports, disallowed markup, mismatched profile ref, and duplicate open reports', async () => {
    const h = createHarness();
    h.prisma.userProfile.findFirst.mockResolvedValueOnce({ userId: REPORTER, handle: 'self_u' });
    await expect(
      h.service.createReport(REPORTER, { targetHandle: 'self_u', category: 'SPAM' }),
    ).rejects.toThrow(BadRequestException);

    h.prisma.userProfile.findFirst.mockResolvedValueOnce({ userId: TARGET, handle: 'target_u' });
    await expect(
      h.service.createReport(REPORTER, {
        targetHandle: 'target_u',
        category: 'SPAM',
        description: '<script>alert(1)</script>',
      }),
    ).rejects.toThrow(BadRequestException);

    h.prisma.userProfile.findFirst.mockResolvedValueOnce({ userId: TARGET, handle: 'target_u' });
    await expect(
      h.service.createReport(REPORTER, {
        targetHandle: 'target_u',
        category: 'SPAM',
        resourceType: 'PROFILE_REF',
        resourceId: REPORTER,
      }),
    ).rejects.toThrow(BadRequestException);

    h.prisma.userProfile.findFirst.mockResolvedValueOnce({ userId: TARGET, handle: 'target_u' });
    h.tx.safetyReport.create.mockRejectedValueOnce(
      new Prisma.PrismaClientKnownRequestError('Duplicate open report', {
        code: 'P2002',
        clientVersion: '7.10.1',
      }),
    );
    await expect(
      h.service.createReport(REPORTER, { targetHandle: 'target_u', category: 'SPAM' }),
    ).rejects.toThrow(ConflictException);
  });

  it('blocks foreign report reads and ineligible appeal submissions', async () => {
    const h = createHarness();
    h.tx.safetyReport.findFirst.mockResolvedValueOnce(null);
    await expect(h.service.getMyReportById(TARGET, REPORT_ID)).rejects.toThrow(NotFoundException);

    h.tx.moderationAction.findFirst.mockResolvedValueOnce({
      id: ACTION_ID,
      actionType: 'NO_ACTION',
      status: 'ACTIVE',
    });
    await expect(h.service.submitAppeal(TARGET, { moderationActionId: ACTION_ID })).rejects.toThrow(
      ConflictException,
    );
  });
});
