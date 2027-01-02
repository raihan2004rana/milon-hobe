import { Controller, Get, HttpCode, HttpStatus, Param, Post, Query } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { z } from 'zod';
import {
  CHAT_LIMITS,
  NotificationIdParamSchema,
  type NotificationDto,
  type NotificationIdParam,
  type NotificationListResponse,
} from '@milon-hobe/shared';
import { CurrentUser, type AuthPrincipal } from '../common/decorators/auth.decorators';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { NotificationsService } from './notifications.service';

const ListNotificationsQuerySchema = z.strictObject({
  limit: z.coerce.number().int().min(1).max(CHAT_LIMITS.maxNotificationsPageSize).optional(),
});

@Controller('notifications')
export class NotificationsController {
  constructor(private readonly notificationsService: NotificationsService) {}

  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Get()
  async listOwn(
    @CurrentUser() user: AuthPrincipal,
    @Query(new ZodValidationPipe(ListNotificationsQuerySchema)) query: { limit?: number },
  ): Promise<NotificationListResponse> {
    return this.notificationsService.listOwn(user.userId, query.limit);
  }

  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Post('read-all')
  @HttpCode(HttpStatus.OK)
  async markAllRead(@CurrentUser() user: AuthPrincipal): Promise<{ updatedCount: number }> {
    return this.notificationsService.markAllRead(user.userId);
  }

  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Post(':notificationId/read')
  @HttpCode(HttpStatus.OK)
  async markRead(
    @CurrentUser() user: AuthPrincipal,
    @Param(new ZodValidationPipe(NotificationIdParamSchema)) params: NotificationIdParam,
  ): Promise<NotificationDto> {
    return this.notificationsService.markRead(user.userId, params.notificationId);
  }
}
