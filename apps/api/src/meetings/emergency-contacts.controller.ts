import {
  Body,
  Controller,
  Delete,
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
  CreateEmergencyContactRequestSchema,
  MeetingIdParamSchema,
  UpdateEmergencyContactRequestSchema,
  type CreateEmergencyContactRequest,
  type EmergencyContactDto,
  type MeetingIdParam,
  type UpdateEmergencyContactRequest,
} from '@milon-hobe/shared';
import { CurrentUser, type AuthPrincipal } from '../common/decorators/auth.decorators';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { EmergencyContactsService } from './emergency-contacts.service';

@Controller('emergency-contacts')
export class EmergencyContactsController {
  constructor(private readonly emergencyContactsService: EmergencyContactsService) {}

  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Get()
  async listOwn(@CurrentUser() user: AuthPrincipal): Promise<EmergencyContactDto[]> {
    return this.emergencyContactsService.listOwn(user.userId);
  }

  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post()
  @HttpCode(HttpStatus.CREATED)
  async createOwn(
    @CurrentUser() user: AuthPrincipal,
    @Body(new ZodValidationPipe(CreateEmergencyContactRequestSchema))
    body: CreateEmergencyContactRequest,
    @Req() req: Request,
  ): Promise<EmergencyContactDto> {
    return this.emergencyContactsService.createOwn(user.userId, body, req.ip);
  }

  @Throttle({ default: { limit: 15, ttl: 60_000 } })
  @Patch(':id')
  async updateOwn(
    @CurrentUser() user: AuthPrincipal,
    @Param(new ZodValidationPipe(MeetingIdParamSchema)) params: MeetingIdParam,
    @Body(new ZodValidationPipe(UpdateEmergencyContactRequestSchema))
    body: UpdateEmergencyContactRequest,
    @Req() req: Request,
  ): Promise<EmergencyContactDto> {
    return this.emergencyContactsService.updateOwn(user.userId, params.id, body, req.ip);
  }

  @Throttle({ default: { limit: 15, ttl: 60_000 } })
  @Delete(':id')
  @HttpCode(HttpStatus.OK)
  async deleteOwn(
    @CurrentUser() user: AuthPrincipal,
    @Param(new ZodValidationPipe(MeetingIdParamSchema)) params: MeetingIdParam,
    @Req() req: Request,
  ): Promise<{ deleted: true }> {
    return this.emergencyContactsService.deleteOwn(user.userId, params.id, req.ip);
  }
}
