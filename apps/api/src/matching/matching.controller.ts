import { Body, Controller, Get, HttpCode, HttpStatus, Post, Query, Req } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
import {
  MatchingHistoryQuerySchema,
  MatchingSessionActionRequestSchema,
  type MatchingActionResponse,
  type MatchingHistoryQuery,
  type MatchingHistoryResponse,
  type MatchingSessionActionRequest,
  type MatchingStatusResponse,
} from '@milon-hobe/shared';
import { CurrentUser, type AuthPrincipal } from '../common/decorators/auth.decorators';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { MatchingHistoryService } from './matching-history.service';
import { MatchingSessionService } from './matching-session.service';

@Controller('matching')
export class MatchingController {
  constructor(
    private readonly sessionService: MatchingSessionService,
    private readonly historyService: MatchingHistoryService,
  ) {}

  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @Get('status')
  async getStatus(@CurrentUser() user: AuthPrincipal): Promise<MatchingStatusResponse> {
    return this.sessionService.getStatus(user.userId);
  }

  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Post('accept')
  @HttpCode(HttpStatus.OK)
  async accept(
    @CurrentUser() user: AuthPrincipal,
    @Body(new ZodValidationPipe(MatchingSessionActionRequestSchema))
    body: MatchingSessionActionRequest,
    @Req() req: Request,
  ): Promise<MatchingActionResponse> {
    return this.sessionService.acceptSession(user.userId, body.sessionId, req.ip);
  }

  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Post('skip')
  @HttpCode(HttpStatus.OK)
  async skip(
    @CurrentUser() user: AuthPrincipal,
    @Body(new ZodValidationPipe(MatchingSessionActionRequestSchema))
    body: MatchingSessionActionRequest,
    @Req() req: Request,
  ): Promise<MatchingActionResponse> {
    return this.sessionService.skipSession(user.userId, body.sessionId, req.ip);
  }

  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Post('disconnect')
  @HttpCode(HttpStatus.OK)
  async disconnect(
    @CurrentUser() user: AuthPrincipal,
    @Body(new ZodValidationPipe(MatchingSessionActionRequestSchema))
    body: MatchingSessionActionRequest,
    @Req() req: Request,
  ): Promise<MatchingActionResponse> {
    return this.sessionService.disconnectSession(user.userId, body.sessionId, req.ip);
  }

  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Get('history')
  async getHistory(
    @CurrentUser() user: AuthPrincipal,
    @Query(new ZodValidationPipe(MatchingHistoryQuerySchema)) query: MatchingHistoryQuery,
  ): Promise<MatchingHistoryResponse> {
    return this.historyService.getHistoryForUser(user.userId, query);
  }
}
