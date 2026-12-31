import { Body, Controller, Get, Put, Req } from '@nestjs/common';
import type { Request } from 'express';
import {
  UpdateInterestsRequestSchema,
  type InterestItem,
  type UpdateInterestsRequest,
} from '@milon-hobe/shared';
import { CurrentUser, Public, type AuthPrincipal } from '../common/decorators/auth.decorators';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { InterestsService } from './interests.service';

@Controller()
export class InterestsController {
  constructor(private readonly interestsService: InterestsService) {}

  @Public()
  @Get('interests')
  async listCatalog(): Promise<InterestItem[]> {
    return this.interestsService.listCatalog();
  }

  @Get('users/me/interests')
  async getMyInterests(@CurrentUser() user: AuthPrincipal): Promise<InterestItem[]> {
    return this.interestsService.getUserInterests(user.userId);
  }

  @Put('users/me/interests')
  async updateMyInterests(
    @CurrentUser() user: AuthPrincipal,
    @Body(new ZodValidationPipe(UpdateInterestsRequestSchema)) body: UpdateInterestsRequest,
    @Req() req: Request,
  ): Promise<InterestItem[]> {
    return this.interestsService.replaceUserInterests(user.userId, body.slugs, req.ip);
  }
}
