import { Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import {
  CHAT_LIMITS,
  type NotificationDto,
  type NotificationListResponse,
  type NotificationType,
} from '@milon-hobe/shared';
import { PrismaService } from '../database/prisma.service';

const NOTIFICATION_SELECT = {
  id: true,
  notificationType: true,
  conversationId: true,
  title: true,
  readAt: true,
  createdAt: true,
} as const;

@Injectable()
export class NotificationsService {
  constructor(private readonly prisma: PrismaService) {}

  async createSafeNotification(
    input: {
      userId: string;
      notificationType: NotificationType;
      conversationId?: string | null;
      messageId?: string | null;
      title: string;
    },
    tx?: Prisma.TransactionClient,
  ): Promise<void> {
    const client = tx ?? this.prisma;
    const safeTitle = input.title.trim().slice(0, 120);
    // Respect conversation-level mute for message/reaction notifications.
    if (
      input.conversationId &&
      (input.notificationType === 'NEW_MESSAGE' || input.notificationType === 'MESSAGE_REACTION')
    ) {
      const member = await client.conversationParticipant.findUnique({
        where: {
          conversationId_userId: {
            conversationId: input.conversationId,
            userId: input.userId,
          },
        },
        select: { mutedAt: true },
      });
      if (member?.mutedAt) {
        return;
      }
    }

    await client.notification.createMany({
      data: [
        {
          userId: input.userId,
          notificationType: input.notificationType,
          conversationId: input.conversationId ?? null,
          messageId: input.messageId ?? null,
          title: safeTitle,
        },
      ],
      skipDuplicates: true,
    });
  }

  async listOwn(userId: string, limit?: number): Promise<NotificationListResponse> {
    const safeLimit = Math.min(
      Math.max(limit ?? CHAT_LIMITS.defaultNotificationsPageSize, 1),
      CHAT_LIMITS.maxNotificationsPageSize,
    );

    const [rows, unreadCount] = await Promise.all([
      this.prisma.notification.findMany({
        where: { userId },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: safeLimit,
        select: NOTIFICATION_SELECT,
      }),
      this.prisma.notification.count({
        where: { userId, readAt: null },
      }),
    ]);

    return {
      items: rows.map((row) => this.mapDto(row)),
      unreadCount,
    };
  }

  async markRead(
    userId: string,
    notificationId: string,
    now: Date = new Date(),
  ): Promise<NotificationDto> {
    const existing = await this.prisma.notification.findFirst({
      where: { id: notificationId, userId },
      select: NOTIFICATION_SELECT,
    });

    if (!existing) {
      throw new NotFoundException('Notification not found');
    }

    if (existing.readAt) {
      return this.mapDto(existing);
    }

    const updated = await this.prisma.notification.update({
      where: { id: existing.id },
      data: { readAt: now },
      select: NOTIFICATION_SELECT,
    });

    return this.mapDto(updated);
  }

  async markAllRead(userId: string, now: Date = new Date()): Promise<{ updatedCount: number }> {
    const res = await this.prisma.notification.updateMany({
      where: { userId, readAt: null },
      data: { readAt: now },
    });
    return { updatedCount: res.count };
  }

  private mapDto(row: {
    id: string;
    notificationType: string;
    conversationId: string | null;
    title: string;
    readAt: Date | null;
    createdAt: Date;
  }): NotificationDto {
    return {
      id: row.id,
      notificationType: row.notificationType as NotificationType,
      conversationId: row.conversationId,
      title: row.title,
      isRead: row.readAt !== null,
      readAt: row.readAt ? row.readAt.toISOString() : null,
      createdAt: row.createdAt.toISOString(),
    };
  }
}
