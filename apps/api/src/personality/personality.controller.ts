import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post, Req } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
import {
  AbandonAssessmentAttemptRequestSchema,
  AssessmentAttemptIdParamSchema,
  CompleteAssessmentAttemptRequestSchema,
  GenerateMatchingInsightRequestSchema,
  GeneratePersonalityInsightRequestSchema,
  MatchingSessionIdParamSchema,
  StartAssessmentAttemptRequestSchema,
  SubmitAssessmentAnswerRequestSchema,
  type AbandonAssessmentAttemptRequest,
  type AbandonAssessmentAttemptResponse,
  type AssessmentAttemptDetailResponse,
  type AssessmentAttemptIdParam,
  type AssessmentAttemptProgressResponse,
  type AssessmentAttemptsOverviewResponse,
  type AssessmentAttemptSummaryDto,
  type AssessmentResultSummaryDto,
  type CompleteAssessmentAttemptRequest,
  type CompleteAssessmentAttemptResponse,
  type CurrentQuestionnaireResponse,
  type GenerateMatchingInsightRequest,
  type GeneratePersonalityInsightRequest,
  type MatchingInsightResponse,
  type MatchingSessionIdParam,
  type PersonalityInsightResponse,
  type StartAssessmentAttemptRequest,
  type SubmitAssessmentAnswerRequest,
  type SubmitAssessmentAnswerResponse,
} from '@milon-hobe/shared';
import { CurrentUser, type AuthPrincipal } from '../common/decorators/auth.decorators';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { MatchingInsightService } from './matching-insight.service';
import { PersonalityInsightService } from './personality-insight.service';
import { PersonalityService } from './personality.service';

const OptionalStartAttemptBodySchema = StartAssessmentAttemptRequestSchema.default({});
const OptionalCompleteBodySchema = CompleteAssessmentAttemptRequestSchema.default({});
const OptionalAbandonBodySchema = AbandonAssessmentAttemptRequestSchema.default({});
const OptionalPersonalityInsightBodySchema = GeneratePersonalityInsightRequestSchema.default({});
const OptionalMatchingInsightBodySchema = GenerateMatchingInsightRequestSchema.default({});

@Controller('personality')
export class PersonalityController {
  constructor(
    private readonly personalityService: PersonalityService,
    private readonly personalityInsightService: PersonalityInsightService,
    private readonly matchingInsightService: MatchingInsightService,
  ) {}

  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Get('questionnaire/current')
  async getCurrentQuestionnaire(): Promise<CurrentQuestionnaireResponse> {
    return this.personalityService.getCurrentQuestionnaire();
  }

  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Get('assessment/attempts')
  async getAttemptsOverview(
    @CurrentUser() user: AuthPrincipal,
    @Req() req: Request,
  ): Promise<AssessmentAttemptsOverviewResponse> {
    return this.personalityService.getAttemptsOverview(user.userId, req.ip);
  }

  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('assessment/attempts')
  @HttpCode(HttpStatus.OK)
  async startAttempt(
    @CurrentUser() user: AuthPrincipal,
    @Body(new ZodValidationPipe(OptionalStartAttemptBodySchema))
    body: StartAssessmentAttemptRequest,
    @Req() req: Request,
  ): Promise<AssessmentAttemptSummaryDto> {
    return this.personalityService.startAttempt(user.userId, body, req.ip);
  }

  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Get('assessment/attempts/:id')
  async getAttempt(
    @CurrentUser() user: AuthPrincipal,
    @Param(new ZodValidationPipe(AssessmentAttemptIdParamSchema))
    params: AssessmentAttemptIdParam,
    @Req() req: Request,
  ): Promise<AssessmentAttemptDetailResponse> {
    return this.personalityService.getAttemptById(user.userId, params.id, req.ip);
  }

  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Get('assessment/attempts/:id/progress')
  async getAttemptProgress(
    @CurrentUser() user: AuthPrincipal,
    @Param(new ZodValidationPipe(AssessmentAttemptIdParamSchema))
    params: AssessmentAttemptIdParam,
    @Req() req: Request,
  ): Promise<AssessmentAttemptProgressResponse> {
    return this.personalityService.getAttemptProgress(user.userId, params.id, req.ip);
  }

  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Get('assessment/attempts/:id/questionnaire')
  async getAttemptQuestionnaire(
    @CurrentUser() user: AuthPrincipal,
    @Param(new ZodValidationPipe(AssessmentAttemptIdParamSchema))
    params: AssessmentAttemptIdParam,
    @Req() req: Request,
  ): Promise<CurrentQuestionnaireResponse> {
    return this.personalityService.getQuestionnaireForAttempt(user.userId, params.id, req.ip);
  }

  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @Post('assessment/attempts/:id/answers')
  @HttpCode(HttpStatus.OK)
  async submitAnswer(
    @CurrentUser() user: AuthPrincipal,
    @Param(new ZodValidationPipe(AssessmentAttemptIdParamSchema))
    params: AssessmentAttemptIdParam,
    @Body(new ZodValidationPipe(SubmitAssessmentAnswerRequestSchema))
    body: SubmitAssessmentAnswerRequest,
    @Req() req: Request,
  ): Promise<SubmitAssessmentAnswerResponse> {
    return this.personalityService.submitAnswer(user.userId, params.id, body, req.ip);
  }

  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('assessment/attempts/:id/complete')
  @HttpCode(HttpStatus.OK)
  async completeAttempt(
    @CurrentUser() user: AuthPrincipal,
    @Param(new ZodValidationPipe(AssessmentAttemptIdParamSchema))
    params: AssessmentAttemptIdParam,
    @Body(new ZodValidationPipe(OptionalCompleteBodySchema))
    _body: CompleteAssessmentAttemptRequest,
    @Req() req: Request,
  ): Promise<CompleteAssessmentAttemptResponse> {
    return this.personalityService.completeAttempt(user.userId, params.id, req.ip);
  }

  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('assessment/attempts/:id/abandon')
  @HttpCode(HttpStatus.OK)
  async abandonAttempt(
    @CurrentUser() user: AuthPrincipal,
    @Param(new ZodValidationPipe(AssessmentAttemptIdParamSchema))
    params: AssessmentAttemptIdParam,
    @Body(new ZodValidationPipe(OptionalAbandonBodySchema))
    _body: AbandonAssessmentAttemptRequest,
    @Req() req: Request,
  ): Promise<AbandonAssessmentAttemptResponse> {
    return this.personalityService.abandonAttempt(user.userId, params.id, req.ip);
  }

  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Get('assessment/attempts/:id/result')
  async getAttemptResult(
    @CurrentUser() user: AuthPrincipal,
    @Param(new ZodValidationPipe(AssessmentAttemptIdParamSchema))
    params: AssessmentAttemptIdParam,
    @Req() req: Request,
  ): Promise<AssessmentResultSummaryDto> {
    return this.personalityService.getAttemptResult(user.userId, params.id, req.ip);
  }

  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('assessment/attempts/:id/insights')
  @HttpCode(HttpStatus.OK)
  async generateAttemptInsights(
    @CurrentUser() user: AuthPrincipal,
    @Param(new ZodValidationPipe(AssessmentAttemptIdParamSchema))
    params: AssessmentAttemptIdParam,
    @Body(new ZodValidationPipe(OptionalPersonalityInsightBodySchema))
    _body: GeneratePersonalityInsightRequest,
    @Req() req: Request,
  ): Promise<PersonalityInsightResponse> {
    return this.personalityInsightService.generateIndividualInsight(user.userId, params.id, req.ip);
  }

  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('matching/sessions/:sessionId/insights')
  @HttpCode(HttpStatus.OK)
  async generateMatchingSessionInsights(
    @CurrentUser() user: AuthPrincipal,
    @Param(new ZodValidationPipe(MatchingSessionIdParamSchema))
    params: MatchingSessionIdParam,
    @Body(new ZodValidationPipe(OptionalMatchingInsightBodySchema))
    _body: GenerateMatchingInsightRequest,
    @Req() req: Request,
  ): Promise<MatchingInsightResponse> {
    return this.matchingInsightService.generateSessionMatchingInsight(
      user.userId,
      params.sessionId,
      req.ip,
    );
  }
}
