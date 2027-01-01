import { BadRequestException } from '@nestjs/common';
import { JoinMatchingQueueRequestSchema } from '@milon-hobe/shared';
import type { AuthPrincipal } from '../common/decorators/auth.decorators';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import type { MatchingHistoryService } from './matching-history.service';
import type { MatchingQueueService } from './matching-queue.service';
import type { MatchingSessionService } from './matching-session.service';
import { MatchingController } from './matching.controller';

const USER_ID = '00000000-0000-4000-8000-000000000001';
const SESSION_ID = '10000000-0000-4000-8000-000000000001';

const PRINCIPAL: AuthPrincipal = {
  userId: USER_ID,
  sessionId: '20000000-0000-4000-8000-000000000001',
  csrfTokenHash: 'abc',
  accountStatus: 'ACTIVE',
  emailVerified: true,
  roles: ['USER'],
};

describe('MatchingController (unit)', () => {
  it('delegates joinQueue strictly with authenticated userId and returns allowlisted response', async () => {
    const expiresAt = new Date('2027-01-01T00:10:00.000Z');
    const queueService = {
      enqueueUser: jest.fn().mockResolvedValue({
        sessionId: SESSION_ID,
        status: 'WAITING',
        expiresAt,
        reused: false,
      }),
      dequeueUser: jest.fn(),
    };
    const controller = new MatchingController(
      queueService as unknown as MatchingQueueService,
      {} as MatchingSessionService,
      {} as MatchingHistoryService,
    );

    const response = await controller.joinQueue(PRINCIPAL, {});
    expect(queueService.enqueueUser).toHaveBeenCalledWith(USER_ID);
    expect(response).toEqual({
      sessionId: SESSION_ID,
      status: 'WAITING',
      expiresAt: '2027-01-01T00:10:00.000Z',
    });
    expect(Object.keys(response).sort()).toEqual(['expiresAt', 'sessionId', 'status']);
  });

  it('delegates leaveQueue strictly with authenticated userId and omits sessionId when not cancelled', async () => {
    const queueService = {
      enqueueUser: jest.fn(),
      dequeueUser: jest
        .fn()
        .mockResolvedValueOnce({ cancelled: true, sessionId: SESSION_ID })
        .mockResolvedValueOnce({ cancelled: false }),
    };
    const controller = new MatchingController(
      queueService as unknown as MatchingQueueService,
      {} as MatchingSessionService,
      {} as MatchingHistoryService,
    );

    expect(await controller.leaveQueue(PRINCIPAL)).toEqual({
      cancelled: true,
      sessionId: SESSION_ID,
    });
    expect(await controller.leaveQueue(PRINCIPAL)).toEqual({ cancelled: false });
    expect(queueService.dequeueUser).toHaveBeenNthCalledWith(1, USER_ID);
    expect(queueService.dequeueUser).toHaveBeenNthCalledWith(2, USER_ID);
  });

  it('accepts empty or omitted body and rejects caller-supplied userId in queue validation pipe', () => {
    const pipe = new ZodValidationPipe(JoinMatchingQueueRequestSchema.default({}));
    expect(pipe.transform(undefined)).toEqual({});
    expect(pipe.transform({})).toEqual({});
    expect(() => pipe.transform({ userId: USER_ID })).toThrow(BadRequestException);
    expect(() => pipe.transform({ sexualOrientation: 'BISEXUAL' })).toThrow(BadRequestException);
  });
});
