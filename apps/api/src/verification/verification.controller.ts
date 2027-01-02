import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Req,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { RequestWithMeta } from '../common/middleware/request-id.middleware';
import { z } from 'zod';
import {
  CreateVerificationRequestSchema,
  ReviewVerificationRequestSchema,
  VerificationEmptyActionSchema,
  VerificationIdParamSchema,
  type CreateVerificationRequest,
  type ModerationVerificationItemDto,
  type ReviewVerificationRequest,
  type VerificationEmptyAction,
  type VerificationIdParam,
  type VerificationOverviewResponse,
  type VerificationRequestDto,
  type VerificationStatus,
} from '@milon-hobe/shared';
import {
  CurrentUser,
  Public,
  Roles,
  type AuthPrincipal,
} from '../common/decorators/auth.decorators';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { VerificationService } from './verification.service';

const OptionalEmptyActionSchema = VerificationEmptyActionSchema.default({});

const WebhookProviderParamSchema = z.strictObject({
  providerId: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9_-]{1,32}$/),
});

const WebhookBodySchema = z.strictObject({
  providerRef: z.string().trim().min(1).max(128),
  outcome: z.enum(['VERIFIED', 'REJECTED', 'REQUIRES_RESUBMISSION', 'EXPIRED']),
  rejectionReasonCategory: z.string().trim().max(64).optional(),
});

@Controller()
export class VerificationController {
  constructor(private readonly verificationService: VerificationService) {}

  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Get('verification/status')
  async getStatus(@CurrentUser() user: AuthPrincipal): Promise<VerificationOverviewResponse> {
    return this.verificationService.getOverview(user.userId);
  }

  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Get('verification/age-status')
  async getAgeStatus(@CurrentUser() user: AuthPrincipal): Promise<{
    adultEligibilityStatus: VerificationOverviewResponse['adultEligibilityStatus'];
    ageStatus: VerificationStatus;
  }> {
    const overview = await this.verificationService.getOverview(user.userId);
    return {
      adultEligibilityStatus: overview.adultEligibilityStatus,
      ageStatus: overview.ageStatus,
    };
  }

  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('verification/requests')
  @HttpCode(HttpStatus.CREATED)
  async createRequest(
    @CurrentUser() user: AuthPrincipal,
    @Body(new ZodValidationPipe(CreateVerificationRequestSchema)) body: CreateVerificationRequest,
    @Req() req: RequestWithMeta,
  ): Promise<VerificationRequestDto> {
    return this.verificationService.createRequest(user.userId, body.verificationType, req.ip);
  }

  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Get('verification/requests/:id')
  async getRequestById(
    @CurrentUser() user: AuthPrincipal,
    @Param(new ZodValidationPipe(VerificationIdParamSchema)) params: VerificationIdParam,
  ): Promise<VerificationRequestDto> {
    return this.verificationService.getRequestById(user.userId, params.id);
  }

  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('verification/requests/:id/cancel')
  @HttpCode(HttpStatus.OK)
  async cancelRequest(
    @CurrentUser() user: AuthPrincipal,
    @Param(new ZodValidationPipe(VerificationIdParamSchema)) params: VerificationIdParam,
    @Body(new ZodValidationPipe(OptionalEmptyActionSchema)) _body: VerificationEmptyAction,
    @Req() req: RequestWithMeta,
  ): Promise<VerificationRequestDto> {
    return this.verificationService.cancelRequest(user.userId, params.id, req.ip);
  }

  @Public()
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Post('verification/webhooks/:providerId')
  @HttpCode(HttpStatus.OK)
  async handleWebhook(
    @Param(new ZodValidationPipe(WebhookProviderParamSchema)) params: { providerId: string },
    @Body(new ZodValidationPipe(WebhookBodySchema)) body: z.infer<typeof WebhookBodySchema>,
    @Headers('x-mh-timestamp') timestampHeader: string | undefined,
    @Headers('x-mh-signature') signatureHeader: string | undefined,
    @Req() req: RequestWithMeta,
  ): Promise<{ accepted: boolean; status: VerificationStatus }> {
    if (!req.rawBody || req.rawBody.length === 0) {
      throw new BadRequestException('Exact raw request body is required for webhook verification');
    }
    const rawPayload = req.rawBody.toString('utf8');
    return this.verificationService.handleWebhookCallback({
      providerId: params.providerId,
      timestampHeader,
      signatureHeader,
      rawPayload,
      body,
      ipAddress: req.ip,
    });
  }

  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Roles('MODERATOR', 'TRUST_SAFETY_REVIEWER', 'ADMIN', 'SUPER_ADMIN')
  @Get('moderation/verifications')
  async listModerationVerifications(): Promise<ModerationVerificationItemDto[]> {
    return this.verificationService.listModerationVerifications();
  }

  @Throttle({ default: { limit: 15, ttl: 60_000 } })
  @Roles('TRUST_SAFETY_REVIEWER', 'ADMIN', 'SUPER_ADMIN')
  @Post('moderation/verifications/:id/review')
  @HttpCode(HttpStatus.OK)
  async reviewVerification(
    @CurrentUser() user: AuthPrincipal,
    @Param(new ZodValidationPipe(VerificationIdParamSchema)) params: VerificationIdParam,
    @Body(new ZodValidationPipe(ReviewVerificationRequestSchema)) body: ReviewVerificationRequest,
    @Req() req: RequestWithMeta,
  ): Promise<VerificationRequestDto> {
    return this.verificationService.reviewVerification(user.userId, params.id, body, req.ip);
  }
}
