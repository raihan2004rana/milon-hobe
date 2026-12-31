import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Req,
  Res,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import {
  CompleteOnboardingRequestSchema,
  DeleteAccountRequestSchema,
  RecordConsentRequestSchema,
  UpdateConnectionPreferencesRequestSchema,
  UpdateLanguagesRequestSchema,
  UpdateOnboardingStepRequestSchema,
  UpdatePrivateAttributesRequestSchema,
  UpdateProfileRequestSchema,
  UpdateVisibilityRequestSchema,
  type CompleteOnboardingRequest,
  type DeleteAccountRequest,
  type RecordConsentRequest,
  type UpdateConnectionPreferencesRequest,
  type UpdateLanguagesRequest,
  type UpdateOnboardingStepRequest,
  type UpdatePrivateAttributesRequest,
  type UpdateProfileRequest,
  type UpdateVisibilityRequest,
  type UserLanguageItem,
} from '@milon-hobe/shared';
import { SessionService, type SessionListItem } from '../auth/session.service';
import { CurrentUser, type AuthPrincipal } from '../common/decorators/auth.decorators';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import {
  PreferencesService,
  type ConnectionPreferencesView,
  type ExtendedOwnProfileView,
  type OnboardingStatusView,
  type VisibilityView,
} from './preferences.service';
import {
  UsersService,
  type ConsentView,
  type OwnPrivateAttributesView,
  type OwnProfileView,
} from './users.service';

@Controller('users/me')
export class MeController {
  constructor(
    private readonly usersService: UsersService,
    private readonly preferencesService: PreferencesService,
    private readonly sessionService: SessionService,
  ) {}

  @Get('sessions')
  async listSessions(@CurrentUser() user: AuthPrincipal): Promise<SessionListItem[]> {
    return this.sessionService.listActiveSessions(user.userId, user.sessionId);
  }

  @Delete('sessions/:id')
  @HttpCode(HttpStatus.OK)
  async revokeSession(
    @CurrentUser() user: AuthPrincipal,
    @Param('id', new ParseUUIDPipe({ version: '4' })) sessionId: string,
  ): Promise<{ message: string }> {
    await this.sessionService.revokeSession(sessionId, user.userId);
    return { message: 'Session revoked.' };
  }

  @Get('profile')
  async getProfile(
    @CurrentUser() user: AuthPrincipal,
  ): Promise<ExtendedOwnProfileView | OwnProfileView> {
    const extended = await this.preferencesService.getExtendedOwnProfile(user.userId);
    return extended ?? this.usersService.getOwnProfile(user.userId);
  }

  @Patch('profile')
  async updateProfile(
    @CurrentUser() user: AuthPrincipal,
    @Body(new ZodValidationPipe(UpdateProfileRequestSchema)) body: UpdateProfileRequest,
  ): Promise<OwnProfileView> {
    return this.usersService.updateOwnProfile(user.userId, body);
  }

  @Patch('visibility')
  async updateVisibility(
    @CurrentUser() user: AuthPrincipal,
    @Body(new ZodValidationPipe(UpdateVisibilityRequestSchema)) body: UpdateVisibilityRequest,
    @Req() req: Request,
  ): Promise<VisibilityView> {
    return this.preferencesService.updateVisibility(user.userId, body, req.ip);
  }

  @Get('languages')
  async getLanguages(@CurrentUser() user: AuthPrincipal): Promise<UserLanguageItem[]> {
    return this.preferencesService.getLanguages(user.userId);
  }

  @Put('languages')
  async updateLanguages(
    @CurrentUser() user: AuthPrincipal,
    @Body(new ZodValidationPipe(UpdateLanguagesRequestSchema)) body: UpdateLanguagesRequest,
    @Req() req: Request,
  ): Promise<UserLanguageItem[]> {
    return this.preferencesService.replaceLanguages(user.userId, body, req.ip);
  }

  @Get('preferences')
  async getPreferences(@CurrentUser() user: AuthPrincipal): Promise<ConnectionPreferencesView> {
    return this.preferencesService.getConnectionPreferences(user.userId);
  }

  @Patch('preferences')
  async updatePreferences(
    @CurrentUser() user: AuthPrincipal,
    @Body(new ZodValidationPipe(UpdateConnectionPreferencesRequestSchema))
    body: UpdateConnectionPreferencesRequest,
    @Req() req: Request,
  ): Promise<ConnectionPreferencesView> {
    return this.preferencesService.updateConnectionPreferences(user.userId, body, req.ip);
  }

  @Get('onboarding')
  async getOnboarding(@CurrentUser() user: AuthPrincipal): Promise<OnboardingStatusView> {
    return this.preferencesService.getOnboardingStatus(user.userId);
  }

  @Post('onboarding/step')
  @HttpCode(HttpStatus.OK)
  async saveOnboardingStep(
    @CurrentUser() user: AuthPrincipal,
    @Body(new ZodValidationPipe(UpdateOnboardingStepRequestSchema))
    body: UpdateOnboardingStepRequest,
    @Req() req: Request,
  ): Promise<OnboardingStatusView> {
    return this.preferencesService.saveOnboardingStep(user.userId, body.step, req.ip);
  }

  @Post('onboarding/complete')
  @HttpCode(HttpStatus.OK)
  async completeOnboarding(
    @CurrentUser() user: AuthPrincipal,
    @Body(new ZodValidationPipe(CompleteOnboardingRequestSchema))
    body: CompleteOnboardingRequest,
    @Req() req: Request,
  ): Promise<OnboardingStatusView> {
    return this.preferencesService.completeOnboarding(user.userId, body.profileVisibility, req.ip);
  }

  @Get('private-attributes')
  async getPrivateAttributes(
    @CurrentUser() user: AuthPrincipal,
  ): Promise<OwnPrivateAttributesView> {
    return this.usersService.getOwnPrivateAttributes(user.userId);
  }

  @Patch('private-attributes')
  async updatePrivateAttributes(
    @CurrentUser() user: AuthPrincipal,
    @Body(new ZodValidationPipe(UpdatePrivateAttributesRequestSchema))
    body: UpdatePrivateAttributesRequest,
    @Req() req: Request,
  ): Promise<OwnPrivateAttributesView> {
    return this.usersService.updateOwnPrivateAttributes(user.userId, body, req.ip);
  }

  @Get('consents')
  async listConsents(@CurrentUser() user: AuthPrincipal): Promise<ConsentView[]> {
    return this.usersService.listConsents(user.userId);
  }

  @Post('consents')
  @HttpCode(HttpStatus.CREATED)
  async recordConsent(
    @CurrentUser() user: AuthPrincipal,
    @Body(new ZodValidationPipe(RecordConsentRequestSchema)) body: RecordConsentRequest,
    @Req() req: Request,
  ): Promise<ConsentView> {
    return this.usersService.recordConsent(user.userId, body, req.ip);
  }

  @Throttle({ default: { limit: 3, ttl: 15 * 60 * 1000 } })
  @Delete()
  @HttpCode(HttpStatus.OK)
  async deleteAccount(
    @CurrentUser() user: AuthPrincipal,
    @Body(new ZodValidationPipe(DeleteAccountRequestSchema)) body: DeleteAccountRequest,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<{ message: string }> {
    const result = await this.usersService.softDeleteAccount(user.userId, body, req.ip);
    this.sessionService.clearSessionCookie(res);
    return result;
  }
}
