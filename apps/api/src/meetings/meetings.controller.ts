import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Req,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
import {
  CreateMeetingRequestSchema,
  MeetingEmptyActionSchema,
  MeetingIdParamSchema,
  MeetingLocationShareRequestSchema,
  RequestContactNotificationSchema,
  ScheduleMeetingRequestSchema,
  UpdateMeetingPreferencesRequestSchema,
  type CreateMeetingRequest,
  type MeetingCheckInResponse,
  type MeetingEmptyAction,
  type MeetingIdParam,
  type MeetingLocationShareRequest,
  type MeetingPreferencesDto,
  type MeetingRequestDto,
  type RequestContactNotificationRequest,
  type ScheduleMeetingRequest,
  type UpdateMeetingPreferencesRequest,
} from '@milon-hobe/shared';
import { CurrentUser, type AuthPrincipal } from '../common/decorators/auth.decorators';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { MeetingsService } from './meetings.service';

const OptionalEmptyActionSchema = MeetingEmptyActionSchema.default({});

@Controller('meetings')
export class MeetingsController {
  constructor(private readonly meetingsService: MeetingsService) {}

  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Get('features')
  getFeatureFlags(): {
    locationSharingEnabled: boolean;
    emergencyNotificationsEnabled: boolean;
  } {
    return this.meetingsService.getFeatureFlags();
  }

  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Get('preferences')
  async getPreferences(@CurrentUser() user: AuthPrincipal): Promise<MeetingPreferencesDto> {
    return this.meetingsService.getPreferences(user.userId);
  }

  @Throttle({ default: { limit: 15, ttl: 60_000 } })
  @Patch('preferences')
  async updatePreferences(
    @CurrentUser() user: AuthPrincipal,
    @Body(new ZodValidationPipe(UpdateMeetingPreferencesRequestSchema))
    body: UpdateMeetingPreferencesRequest,
  ): Promise<MeetingPreferencesDto> {
    return this.meetingsService.updatePreferences(user.userId, body);
  }

  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Get()
  async listMyMeetings(@CurrentUser() user: AuthPrincipal): Promise<MeetingRequestDto[]> {
    return this.meetingsService.listMyMeetings(user.userId);
  }

  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('requests')
  @HttpCode(HttpStatus.CREATED)
  async createMeetingRequest(
    @CurrentUser() user: AuthPrincipal,
    @Body(new ZodValidationPipe(CreateMeetingRequestSchema)) body: CreateMeetingRequest,
    @Req() req: Request,
  ): Promise<MeetingRequestDto> {
    return this.meetingsService.createMeetingRequest(user.userId, body, req.ip);
  }

  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Get(':id')
  async getMeetingById(
    @CurrentUser() user: AuthPrincipal,
    @Param(new ZodValidationPipe(MeetingIdParamSchema)) params: MeetingIdParam,
  ): Promise<MeetingRequestDto> {
    return this.meetingsService.getMeetingById(user.userId, params.id);
  }

  @Throttle({ default: { limit: 15, ttl: 60_000 } })
  @Post(':id/accept')
  @HttpCode(HttpStatus.OK)
  async acceptMeeting(
    @CurrentUser() user: AuthPrincipal,
    @Param(new ZodValidationPipe(MeetingIdParamSchema)) params: MeetingIdParam,
    @Body(new ZodValidationPipe(OptionalEmptyActionSchema)) _body: MeetingEmptyAction,
    @Req() req: Request,
  ): Promise<MeetingRequestDto> {
    return this.meetingsService.acceptMeeting(user.userId, params.id, req.ip);
  }

  @Throttle({ default: { limit: 15, ttl: 60_000 } })
  @Post(':id/decline')
  @HttpCode(HttpStatus.OK)
  async declineMeeting(
    @CurrentUser() user: AuthPrincipal,
    @Param(new ZodValidationPipe(MeetingIdParamSchema)) params: MeetingIdParam,
    @Body(new ZodValidationPipe(OptionalEmptyActionSchema)) _body: MeetingEmptyAction,
    @Req() req: Request,
  ): Promise<MeetingRequestDto> {
    return this.meetingsService.declineMeeting(user.userId, params.id, req.ip);
  }

  @Throttle({ default: { limit: 15, ttl: 60_000 } })
  @Post(':id/cancel')
  @HttpCode(HttpStatus.OK)
  async cancelMeeting(
    @CurrentUser() user: AuthPrincipal,
    @Param(new ZodValidationPipe(MeetingIdParamSchema)) params: MeetingIdParam,
    @Body(new ZodValidationPipe(OptionalEmptyActionSchema)) _body: MeetingEmptyAction,
    @Req() req: Request,
  ): Promise<MeetingRequestDto> {
    return this.meetingsService.cancelMeeting(user.userId, params.id, req.ip);
  }

  @Throttle({ default: { limit: 15, ttl: 60_000 } })
  @Post(':id/schedule')
  @HttpCode(HttpStatus.OK)
  async scheduleMeeting(
    @CurrentUser() user: AuthPrincipal,
    @Param(new ZodValidationPipe(MeetingIdParamSchema)) params: MeetingIdParam,
    @Body(new ZodValidationPipe(ScheduleMeetingRequestSchema)) body: ScheduleMeetingRequest,
    @Req() req: Request,
  ): Promise<MeetingRequestDto> {
    return this.meetingsService.scheduleMeeting(user.userId, params.id, body, req.ip);
  }

  @Throttle({ default: { limit: 15, ttl: 60_000 } })
  @Post(':id/confirm')
  @HttpCode(HttpStatus.OK)
  async confirmSchedule(
    @CurrentUser() user: AuthPrincipal,
    @Param(new ZodValidationPipe(MeetingIdParamSchema)) params: MeetingIdParam,
    @Body(new ZodValidationPipe(OptionalEmptyActionSchema)) _body: MeetingEmptyAction,
    @Req() req: Request,
  ): Promise<MeetingRequestDto> {
    return this.meetingsService.confirmSchedule(user.userId, params.id, req.ip);
  }

  @Throttle({ default: { limit: 15, ttl: 60_000 } })
  @Post(':id/complete')
  @HttpCode(HttpStatus.OK)
  async completeMeeting(
    @CurrentUser() user: AuthPrincipal,
    @Param(new ZodValidationPipe(MeetingIdParamSchema)) params: MeetingIdParam,
    @Body(new ZodValidationPipe(OptionalEmptyActionSchema)) _body: MeetingEmptyAction,
    @Req() req: Request,
  ): Promise<MeetingRequestDto> {
    return this.meetingsService.completeMeeting(user.userId, params.id, req.ip);
  }

  @Throttle({ default: { limit: 15, ttl: 60_000 } })
  @Get(':id/location-share')
  async getLocationShares(
    @CurrentUser() user: AuthPrincipal,
    @Param(new ZodValidationPipe(MeetingIdParamSchema)) params: MeetingIdParam,
  ): Promise<
    Array<{
      id: string;
      isOwner: boolean;
      approxLabel: string;
      expiresAt: string;
      createdAt: string;
    }>
  > {
    return this.meetingsService.getLocationShares(user.userId, params.id);
  }

  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post(':id/location-share')
  @HttpCode(HttpStatus.CREATED)
  async shareLocation(
    @CurrentUser() user: AuthPrincipal,
    @Param(new ZodValidationPipe(MeetingIdParamSchema)) params: MeetingIdParam,
    @Body(new ZodValidationPipe(MeetingLocationShareRequestSchema))
    body: MeetingLocationShareRequest,
    @Req() req: Request,
  ): Promise<{ id: string; approxLabel: string; expiresAt: string }> {
    return this.meetingsService.shareLocation(user.userId, params.id, body, req.ip);
  }

  @Throttle({ default: { limit: 15, ttl: 60_000 } })
  @Post(':id/location-share/revoke')
  @HttpCode(HttpStatus.OK)
  async revokeLocationShare(
    @CurrentUser() user: AuthPrincipal,
    @Param(new ZodValidationPipe(MeetingIdParamSchema)) params: MeetingIdParam,
    @Body(new ZodValidationPipe(OptionalEmptyActionSchema)) _body: MeetingEmptyAction,
    @Req() req: Request,
  ): Promise<{ revokedCount: number }> {
    return this.meetingsService.revokeLocationShare(user.userId, params.id, req.ip);
  }

  @Throttle({ default: { limit: 15, ttl: 60_000 } })
  @Post(':id/check-in')
  @HttpCode(HttpStatus.CREATED)
  async checkIn(
    @CurrentUser() user: AuthPrincipal,
    @Param(new ZodValidationPipe(MeetingIdParamSchema)) params: MeetingIdParam,
    @Body(new ZodValidationPipe(OptionalEmptyActionSchema)) _body: MeetingEmptyAction,
    @Req() req: Request,
  ): Promise<MeetingCheckInResponse> {
    return this.meetingsService.checkIn(user.userId, params.id, 'CHECK_IN', req.ip);
  }

  @Throttle({ default: { limit: 15, ttl: 60_000 } })
  @Post(':id/safe-completion')
  @HttpCode(HttpStatus.CREATED)
  async safeCompletion(
    @CurrentUser() user: AuthPrincipal,
    @Param(new ZodValidationPipe(MeetingIdParamSchema)) params: MeetingIdParam,
    @Body(new ZodValidationPipe(OptionalEmptyActionSchema)) _body: MeetingEmptyAction,
    @Req() req: Request,
  ): Promise<MeetingCheckInResponse> {
    return this.meetingsService.checkIn(user.userId, params.id, 'SAFE_COMPLETION', req.ip);
  }

  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post(':id/notify-contact')
  @HttpCode(HttpStatus.CREATED)
  async requestContactNotification(
    @CurrentUser() user: AuthPrincipal,
    @Param(new ZodValidationPipe(MeetingIdParamSchema)) params: MeetingIdParam,
    @Body(new ZodValidationPipe(RequestContactNotificationSchema))
    body: RequestContactNotificationRequest,
    @Req() req: Request,
  ): Promise<MeetingCheckInResponse> {
    return this.meetingsService.requestContactNotification(user.userId, params.id, body, req.ip);
  }
}
