import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post, Req } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
import {
  CreateSafetyReportRequestSchema,
  SafetyEntityIdParamSchema,
  SubmitAppealRequestSchema,
  type CreateSafetyReportRequest,
  type SafetyEntityIdParam,
  type SubmitAppealRequest,
  type UserAppealDto,
  type UserEnforcementNoticeDto,
  type UserReportSummaryDto,
} from '@milon-hobe/shared';
import { CurrentUser, type AuthPrincipal } from '../common/decorators/auth.decorators';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { SafetyService } from './safety.service';

@Controller('safety')
export class SafetyController {
  constructor(private readonly safetyService: SafetyService) {}

  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('reports')
  @HttpCode(HttpStatus.CREATED)
  async createReport(
    @CurrentUser() user: AuthPrincipal,
    @Body(new ZodValidationPipe(CreateSafetyReportRequestSchema))
    body: CreateSafetyReportRequest,
    @Req() req: Request,
  ): Promise<UserReportSummaryDto> {
    return this.safetyService.createReport(user.userId, body, req.ip);
  }

  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Get('reports')
  async listMyReports(@CurrentUser() user: AuthPrincipal): Promise<UserReportSummaryDto[]> {
    return this.safetyService.listMyReports(user.userId);
  }

  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Get('reports/:id')
  async getMyReport(
    @CurrentUser() user: AuthPrincipal,
    @Param(new ZodValidationPipe(SafetyEntityIdParamSchema)) params: SafetyEntityIdParam,
  ): Promise<UserReportSummaryDto> {
    return this.safetyService.getMyReportById(user.userId, params.id);
  }

  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Get('enforcement-notices')
  async listMyEnforcementNotices(
    @CurrentUser() user: AuthPrincipal,
  ): Promise<UserEnforcementNoticeDto[]> {
    return this.safetyService.listMyEnforcementNotices(user.userId);
  }

  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post('appeals')
  @HttpCode(HttpStatus.CREATED)
  async submitAppeal(
    @CurrentUser() user: AuthPrincipal,
    @Body(new ZodValidationPipe(SubmitAppealRequestSchema)) body: SubmitAppealRequest,
    @Req() req: Request,
  ): Promise<UserAppealDto> {
    return this.safetyService.submitAppeal(user.userId, body, req.ip);
  }

  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Get('appeals')
  async listMyAppeals(@CurrentUser() user: AuthPrincipal): Promise<UserAppealDto[]> {
    return this.safetyService.listMyAppeals(user.userId);
  }

  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Get('appeals/:id')
  async getMyAppeal(
    @CurrentUser() user: AuthPrincipal,
    @Param(new ZodValidationPipe(SafetyEntityIdParamSchema)) params: SafetyEntityIdParam,
  ): Promise<UserAppealDto> {
    return this.safetyService.getMyAppealById(user.userId, params.id);
  }
}
