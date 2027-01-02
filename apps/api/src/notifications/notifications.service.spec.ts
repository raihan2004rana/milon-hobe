import { NotFoundException } from '@nestjs/common';
import { NotificationsService } from './notifications.service';

const USER_A = '11111111-1111-4111-8111-111111111111';
const CONV_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const NOTIF_ID = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const NOW = new Date('2027-01-02T10:00:00.000Z');

describe('NotificationsService', () => {
  it('suppresses NEW_MESSAGE notification when conversation is muted', async () => {
    const prisma = {
      conversationParticipant: { findUnique: jest.fn().mockResolvedValue({ mutedAt: NOW }) },
      notification: { createMany: jest.fn() },
    };
    const service = new NotificationsService(prisma as never);
    await service.createSafeNotification({
      userId: USER_A,
      notificationType: 'NEW_MESSAGE',
      conversationId: CONV_ID,
      messageId: 'msg-1',
      title: 'New message received',
    });
    expect(prisma.notification.createMany).not.toHaveBeenCalled();
  });

  it('enforces owner-only markRead', async () => {
    const prisma = {
      notification: { findFirst: jest.fn().mockResolvedValue(null) },
    };
    const service = new NotificationsService(prisma as never);
    await expect(service.markRead(USER_A, NOTIF_ID, NOW)).rejects.toBeInstanceOf(NotFoundException);
  });
});
