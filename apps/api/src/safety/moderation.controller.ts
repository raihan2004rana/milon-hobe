import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
import {
  AddModerationNoteRequestSchema,
  ApplyModerationActionRequestSchema,
  AssignReportRequestSchema,
  ModerationQueueQuerySchema,
  ReviewAppealRequestSchema,
  SafetyEntityIdParamSchema,
  UpdateReportStatusRequestSchema,
  type AddModerationNoteRequest,
  type ApplyModerationActionRequest,
  type AssignReportRequest,
  type ModerationActionStatus,
  type ModerationActionType,
  type ModerationAppealStatus,
  type ModerationOverviewDto,
  type ModerationQueueQuery,
  type ModeratorAppealItemDto,
  type ModeratorReportDetailDto,
  type ModeratorReportQueueItemDto,
  type ReviewAppealRequest,
  type SafetyEntityIdParam,
  type SafetyReportPriority,
  type SafetyReportStatus,
  type UpdateReportStatusRequest,
} from '@milon-hobe/shared';
import { CurrentUser, Roles, type AuthPrincipal } from '../common/decorators/auth.decorators';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { ModerationService } from './moderation.service';

const OptionalAssignSchema = AssignReportRequestSchema.default({});

@Controller('moderation')
@Roles('MODERATOR', 'TRUST_SAFETY_REVIEWER', 'ADMIN', 'SUPER_ADMIN')
export class ModerationController {
  constructor(private readonly moderationService: ModerationService) {}

  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Get('overview')
  async getOverview(): Promise<ModerationOverviewDto> {
    return this.moderationService.getOverview();
  }

  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Get('reports')
  async listReports(
    @Query(new ZodValidationPipe(ModerationQueueQuerySchema)) query: ModerationQueueQuery,
  ): Promise<ModeratorReportQueueItemDto[]> {
    return this.moderationService.listReportQueue(query);
  }

  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Get('reports/:id')
  async getReportDetail(
    @CurrentUser() user: AuthPrincipal,
    @Param(new ZodValidationPipe(SafetyEntityIdParamSchema)) params: SafetyEntityIdParam,
    @Req() req: Request,
  ): Promise<ModeratorReportDetailDto> {
    return this.moderationService.getReportDetail(user.userId, params.id, req.ip);
  }

  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Post('reports/:id/assign')
  @HttpCode(HttpStatus.OK)
  async assignReport(
    @CurrentUser() user: AuthPrincipal,
    @Param(new ZodValidationPipe(SafetyEntityIdParamSchema)) params: SafetyEntityIdParam,
    @Body(new ZodValidationPipe(OptionalAssignSchema)) body: AssignReportRequest,
    @Req() req: Request,
  ): Promise<{ assignedToHandle: string | null; status: SafetyReportStatus }> {
    return this.moderationService.assignReport(user.userId, params.id, body.assigneeUserId, req.ip);
  }

  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Patch('reports/:id/status')
  async updateStatus(
    @CurrentUser() user: AuthPrincipal,
    @Param(new ZodValidationPipe(SafetyEntityIdParamSchema)) params: SafetyEntityIdParam,
    @Body(new ZodValidationPipe(UpdateReportStatusRequestSchema)) body: UpdateReportStatusRequest,
    @Req() req: Request,
  ): Promise<{ id: string; status: SafetyReportStatus; priority: SafetyReportPriority }> {
    return this.moderationService.updateReportStatus(user.userId, params.id, body, req.ip);
  }

  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Post('reports/:id/notes')
  @HttpCode(HttpStatus.CREATED)
  async addNote(
    @CurrentUser() user: AuthPrincipal,
    @Param(new ZodValidationPipe(SafetyEntityIdParamSchema)) params: SafetyEntityIdParam,
    @Body(new ZodValidationPipe(AddModerationNoteRequestSchema)) body: AddModerationNoteRequest,
    @Req() req: Request,
  ): Promise<{ id: string; content: string; createdAt: string }> {
    return this.moderationService.addInternalNote(user.userId, params.id, body, req.ip);
  }

  @Throttle({ default: { limit: 15, ttl: 60_000 } })
  @Post('reports/:id/actions')
  @HttpCode(HttpStatus.CREATED)
  async applyAction(
    @CurrentUser() user: AuthPrincipal,
    @Param(new ZodValidationPipe(SafetyEntityIdParamSchema)) params: SafetyEntityIdParam,
    @Body(new ZodValidationPipe(ApplyModerationActionRequestSchema))
    body: ApplyModerationActionRequest,
    @Req() req: Request,
  ): Promise<{ id: string; actionType: ModerationActionType; status: ModerationActionStatus }> {
    if (
      body.actionType === 'PERMANENT_SUSPENSION' &&
      !user.roles.some(
        (role) => role === 'TRUST_SAFETY_REVIEWER' || role === 'ADMIN' || role === 'SUPER_ADMIN',
      )
    ) {
      throw new ForbiddenException(
        'Permanent suspension requires TRUST_SAFETY_REVIEWER or ADMIN privileges',
      );
    }
    return this.moderationService.applyEnforcementAction(user.userId, params.id, body, req.ip);
  }

  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Roles('TRUST_SAFETY_REVIEWER', 'ADMIN', 'SUPER_ADMIN')
  @Get('appeals')
  async listAppeals(): Promise<ModeratorAppealItemDto[]> {
    return this.moderationService.listAppeals();
  }

  @Throttle({ default: { limit: 15, ttl: 60_000 } })
  @Roles('TRUST_SAFETY_REVIEWER', 'ADMIN', 'SUPER_ADMIN')
  @Post('appeals/:id/review')
  @HttpCode(HttpStatus.OK)
  async reviewAppeal(
    @CurrentUser() user: AuthPrincipal,
    @Param(new ZodValidationPipe(SafetyEntityIdParamSchema)) params: SafetyEntityIdParam,
    @Body(new ZodValidationPipe(ReviewAppealRequestSchema)) body: ReviewAppealRequest,
    @Req() req: Request,
  ): Promise<{ id: string; status: ModerationAppealStatus }> {
    return this.moderationService.reviewAppeal(user.userId, params.id, body, req.ip);
  }
}
