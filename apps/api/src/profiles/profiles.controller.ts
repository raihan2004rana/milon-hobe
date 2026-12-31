import { Controller, Get, NotFoundException, Param, Query, Req } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
import { HANDLE_REGEX, type PublicProfileView } from '@milon-hobe/shared';
import { Public } from '../common/decorators/auth.decorators';
import { ProfilesService } from './profiles.service';

@Controller('profiles')
export class ProfilesController {
  constructor(private readonly profilesService: ProfilesService) {}

  @Public()
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Get('check-handle')
  async checkHandle(@Query('handle') handle: string | undefined): Promise<{ available: boolean }> {
    if (!handle) {
      return { available: false };
    }
    return this.profilesService.checkHandleAvailability(handle);
  }

  @Public()
  @Get(':handle')
  async getByHandle(
    @Param('handle') handle: string,
    @Req() req: Request,
  ): Promise<PublicProfileView> {
    if (!HANDLE_REGEX.test(handle)) {
      throw new NotFoundException('Profile not found');
    }
    const viewerAuthenticated = await this.profilesService.hasValidViewerSession(
      req.cookies as Record<string, unknown> | undefined,
    );
    return this.profilesService.getPublicProfileByHandle(handle, viewerAuthenticated);
  }
}
