import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post, Req } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
import {
  ConnectionEmptyActionRequestSchema,
  ConnectionIdParamSchema,
  ConnectionSessionIdParamSchema,
  CreateConnectionInvitationRequestSchema,
  type ConnectionBySessionResponse,
  type ConnectionEmptyActionRequest,
  type ConnectionIdParam,
  type ConnectionListResponse,
  type ConnectionSessionIdParam,
  type CreateConnectionInvitationRequest,
  type ExclusiveConnectionDto,
} from '@milon-hobe/shared';
import { CurrentUser, type AuthPrincipal } from '../common/decorators/auth.decorators';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { ConnectionsService } from './connections.service';

const OptionalEmptyActionSchema = ConnectionEmptyActionRequestSchema.default({});

@Controller('connections')
export class ConnectionsController {
  constructor(private readonly connectionsService: ConnectionsService) {}

  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Get()
  async listConnections(@CurrentUser() user: AuthPrincipal): Promise<ConnectionListResponse> {
    return this.connectionsService.listConnections(user.userId);
  }

  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Get('session/:sessionId')
  async getBySession(
    @CurrentUser() user: AuthPrincipal,
    @Param(new ZodValidationPipe(ConnectionSessionIdParamSchema))
    params: ConnectionSessionIdParam,
  ): Promise<ConnectionBySessionResponse> {
    return this.connectionsService.getConnectionBySession(user.userId, params.sessionId);
  }

  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Get(':id')
  async getById(
    @CurrentUser() user: AuthPrincipal,
    @Param(new ZodValidationPipe(ConnectionIdParamSchema))
    params: ConnectionIdParam,
  ): Promise<ExclusiveConnectionDto> {
    return this.connectionsService.getConnectionById(user.userId, params.id);
  }

  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('invitations')
  @HttpCode(HttpStatus.CREATED)
  async createInvitation(
    @CurrentUser() user: AuthPrincipal,
    @Body(new ZodValidationPipe(CreateConnectionInvitationRequestSchema))
    body: CreateConnectionInvitationRequest,
    @Req() req: Request,
  ): Promise<ExclusiveConnectionDto> {
    return this.connectionsService.createInvitation(user.userId, body.matchingSessionId, req.ip);
  }

  @Throttle({ default: { limit: 15, ttl: 60_000 } })
  @Post('invitations/:id/accept')
  @HttpCode(HttpStatus.OK)
  async acceptInvitation(
    @CurrentUser() user: AuthPrincipal,
    @Param(new ZodValidationPipe(ConnectionIdParamSchema))
    params: ConnectionIdParam,
    @Body(new ZodValidationPipe(OptionalEmptyActionSchema))
    _body: ConnectionEmptyActionRequest,
    @Req() req: Request,
  ): Promise<ExclusiveConnectionDto> {
    return this.connectionsService.acceptInvitation(user.userId, params.id, req.ip);
  }

  @Throttle({ default: { limit: 15, ttl: 60_000 } })
  @Post('invitations/:id/decline')
  @HttpCode(HttpStatus.OK)
  async declineInvitation(
    @CurrentUser() user: AuthPrincipal,
    @Param(new ZodValidationPipe(ConnectionIdParamSchema))
    params: ConnectionIdParam,
    @Body(new ZodValidationPipe(OptionalEmptyActionSchema))
    _body: ConnectionEmptyActionRequest,
    @Req() req: Request,
  ): Promise<ExclusiveConnectionDto> {
    return this.connectionsService.declineInvitation(user.userId, params.id, req.ip);
  }

  @Throttle({ default: { limit: 15, ttl: 60_000 } })
  @Post('invitations/:id/cancel')
  @HttpCode(HttpStatus.OK)
  async cancelInvitation(
    @CurrentUser() user: AuthPrincipal,
    @Param(new ZodValidationPipe(ConnectionIdParamSchema))
    params: ConnectionIdParam,
    @Body(new ZodValidationPipe(OptionalEmptyActionSchema))
    _body: ConnectionEmptyActionRequest,
    @Req() req: Request,
  ): Promise<ExclusiveConnectionDto> {
    return this.connectionsService.cancelInvitation(user.userId, params.id, req.ip);
  }

  @Throttle({ default: { limit: 15, ttl: 60_000 } })
  @Post(':id/end')
  @HttpCode(HttpStatus.OK)
  async endConnection(
    @CurrentUser() user: AuthPrincipal,
    @Param(new ZodValidationPipe(ConnectionIdParamSchema))
    params: ConnectionIdParam,
    @Body(new ZodValidationPipe(OptionalEmptyActionSchema))
    _body: ConnectionEmptyActionRequest,
    @Req() req: Request,
  ): Promise<ExclusiveConnectionDto> {
    return this.connectionsService.endConnection(user.userId, params.id, req.ip);
  }
}
