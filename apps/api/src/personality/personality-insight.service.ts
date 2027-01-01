import { ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import {
  CURRENT_POLICY_VERSIONS,
  PERSONALITY_AI_PROMPT_VERSION,
  PERSONALITY_INSIGHT_DISCLAIMER,
  type PersonalityInsightResponse,
} from '@milon-hobe/shared';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../database/prisma.service';
import {
  redactProviderErrorForLog,
  validatePersonalityInsightJson,
} from './ai/ai-output.validator';
import { executeWithAbortTimeout } from './ai/ai-provider.interface';
import { AiProviderRegistry } from './ai/ai-provider.registry';
import {
  buildDeterministicPersonalityFallback,
  FALLBACK_TEMPLATE_VERSION,
} from './ai/deterministic-insight.fallback';
import {
  buildPersonalityBandPayload,
  PERSONALITY_SYSTEM_INSTRUCTION,
  serializeUntrustedDataPayload,
} from './ai/insight-payload.builder';

interface ConsentCheckResult {
  allowed: boolean;
  missingConsent?: 'PERSONALITY_ASSESSMENT_DATA_USE' | 'PERSONALITY_AI_INSIGHT_DATA_PROCESSING';
  accountInactive?: boolean;
}

/**
 * Ephemeral, owner-only individual personality reflection service.
 * - Requires active verified account + BOTH PERSONALITY_ASSESSMENT_DATA_USE and
 *   PERSONALITY_AI_INSIGHT_DATA_PROCESSING consents.
 * - Never sends raw answers, raw numeric scores, email, DOB, gender identity,
 *   sexual orientation, or location to any AI provider.
 * - Never persists or caches generated insights so consent withdrawal takes immediate effect.
 * - Clearly distinguishes AI_GENERATED from DETERMINISTIC_FALLBACK.
 */
@Injectable()
export class PersonalityInsightService {
  private readonly logger = new Logger(PersonalityInsightService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly providerRegistry: AiProviderRegistry,
  ) {}

  async generateIndividualInsight(
    userId: string,
    attemptId: string,
    ipAddress?: string,
  ): Promise<PersonalityInsightResponse> {
    await this.assertEligibleAndConsentedOrThrow(userId, attemptId, ipAddress);

    const attempt = await this.prisma.assessmentAttempt.findFirst({
      where: { id: attemptId, userId, status: 'COMPLETED' },
      select: {
        id: true,
        questionnaireVersion: true,
        questionnaire: { select: { key: true } },
        results: {
          where: { isLatestForAlgorithm: true },
          orderBy: { calculatedAt: 'desc' },
          take: 1,
          select: {
            algorithmVersion: true,
            dimensionScores: true,
          },
        },
      },
    });

    const storedResult = attempt?.results[0];
    if (!attempt || !storedResult) {
      throw new NotFoundException('Completed assessment result not found');
    }

    const numericScores: Record<string, number> = {};
    if (
      storedResult.dimensionScores &&
      typeof storedResult.dimensionScores === 'object' &&
      !Array.isArray(storedResult.dimensionScores)
    ) {
      for (const [k, v] of Object.entries(storedResult.dimensionScores)) {
        if (typeof v === 'number' && Number.isFinite(v)) {
          numericScores[k] = v;
        }
      }
    }

    const bandPayload = buildPersonalityBandPayload({
      questionnaireKey: attempt.questionnaire.key,
      questionnaireVersion: attempt.questionnaireVersion,
      scoringAlgorithmVersion: storedResult.algorithmVersion,
      dimensionScores: numericScores,
    });

    if (!bandPayload) {
      await this.audit.record({
        actorUserId: userId,
        action: 'PERSONALITY_AI_INSIGHT_UNAVAILABLE',
        targetType: 'AssessmentAttempt',
        targetId: attemptId,
        metadata: { reason: 'invalid_input', outcome: 'INVALID_INPUT' },
        ipAddress,
      });
      return {
        status: 'INVALID_INPUT',
        source: null,
        promptVersion: PERSONALITY_AI_PROMPT_VERSION,
        templateVersion: null,
        questionnaireKey: attempt.questionnaire.key,
        questionnaireVersion: attempt.questionnaireVersion,
        scoringAlgorithmVersion: storedResult.algorithmVersion,
        disclaimer: PERSONALITY_INSIGHT_DISCLAIMER,
        data: null,
        message: 'No valid dimension patterns are available to generate a reflection.',
      };
    }

    const runtime = this.providerRegistry.getRuntimeConfig();
    const provider = this.providerRegistry.resolveActiveProvider();

    if (provider) {
      const untrustedDataPayload = serializeUntrustedDataPayload(
        bandPayload,
        runtime.maxInputChars,
      );
      if (untrustedDataPayload) {
        try {
          const generation = await executeWithAbortTimeout(runtime.timeoutMs, (signal) =>
            provider.generateStructuredJson({
              purpose: 'PERSONALITY_REFLECTION',
              promptVersion: PERSONALITY_AI_PROMPT_VERSION,
              systemInstruction: PERSONALITY_SYSTEM_INSTRUCTION,
              untrustedDataPayload,
              maxOutputChars: runtime.maxOutputChars,
              timeoutMs: runtime.timeoutMs,
              signal,
            }),
          );

          const validated = validatePersonalityInsightJson(
            generation.rawText,
            runtime.maxOutputChars,
          );

          // TOCTOU safeguard: recheck active account & BOTH consents before returning output.
          await this.assertEligibleAndConsentedOrThrow(userId, attemptId, ipAddress);

          if (validated.ok) {
            await this.audit.record({
              actorUserId: userId,
              action: 'PERSONALITY_AI_INSIGHT_GENERATED',
              targetType: 'AssessmentAttempt',
              targetId: attemptId,
              metadata: { outcome: 'AI_GENERATED' },
              ipAddress,
            });
            return {
              status: 'AI_GENERATED',
              source: 'AI_GENERATED',
              promptVersion: PERSONALITY_AI_PROMPT_VERSION,
              templateVersion: null,
              questionnaireKey: bandPayload.questionnaireKey,
              questionnaireVersion: bandPayload.questionnaireVersion,
              scoringAlgorithmVersion: bandPayload.scoringAlgorithmVersion,
              disclaimer: PERSONALITY_INSIGHT_DISCLAIMER,
              data: validated.data,
              message: null,
            };
          }

          this.logger.warn(
            `External AI personality output rejected: ${validated.reason}; falling back safely.`,
          );
        } catch (error) {
          if (error instanceof ForbiddenException) {
            throw error;
          }
          this.logger.warn(
            `External AI personality generation failed (${redactProviderErrorForLog(error)}); falling back safely.`,
          );
        }
      }
    }

    // Recheck active account & BOTH consents before returning fallback output.
    await this.assertEligibleAndConsentedOrThrow(userId, attemptId, ipAddress);

    const fallbackOutput = buildDeterministicPersonalityFallback(bandPayload);
    const verifiedFallback = validatePersonalityInsightJson(
      JSON.stringify(fallbackOutput),
      runtime.maxOutputChars,
    );

    if (!verifiedFallback.ok) {
      await this.audit.record({
        actorUserId: userId,
        action: 'PERSONALITY_AI_INSIGHT_UNAVAILABLE',
        targetType: 'AssessmentAttempt',
        targetId: attemptId,
        metadata: { reason: verifiedFallback.reason, outcome: 'UNAVAILABLE' },
        ipAddress,
      });
      return {
        status: 'UNAVAILABLE',
        source: null,
        promptVersion: PERSONALITY_AI_PROMPT_VERSION,
        templateVersion: null,
        questionnaireKey: bandPayload.questionnaireKey,
        questionnaireVersion: bandPayload.questionnaireVersion,
        scoringAlgorithmVersion: bandPayload.scoringAlgorithmVersion,
        disclaimer: PERSONALITY_INSIGHT_DISCLAIMER,
        data: null,
        message: 'Personality reflections are temporarily unavailable.',
      };
    }

    const message = provider
      ? 'External AI inference was unavailable; returning a deterministic template-based reflection.'
      : 'External AI inference is not enabled or configured; returning a deterministic template-based reflection.';

    await this.audit.record({
      actorUserId: userId,
      action: 'PERSONALITY_AI_INSIGHT_GENERATED',
      targetType: 'AssessmentAttempt',
      targetId: attemptId,
      metadata: {
        outcome: 'DETERMINISTIC_FALLBACK',
        reason: provider ? 'provider_fallback' : 'provider_not_configured',
      },
      ipAddress,
    });

    return {
      status: 'DETERMINISTIC_FALLBACK',
      source: 'DETERMINISTIC_FALLBACK',
      promptVersion: PERSONALITY_AI_PROMPT_VERSION,
      templateVersion: FALLBACK_TEMPLATE_VERSION,
      questionnaireKey: bandPayload.questionnaireKey,
      questionnaireVersion: bandPayload.questionnaireVersion,
      scoringAlgorithmVersion: bandPayload.scoringAlgorithmVersion,
      disclaimer: PERSONALITY_INSIGHT_DISCLAIMER,
      data: verifiedFallback.data,
      message,
    };
  }

  private async checkEligibilityAndConsents(userId: string): Promise<ConsentCheckResult> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        accountStatus: true,
        emailVerifiedAt: true,
        deletedAt: true,
      },
    });

    if (
      !user ||
      user.deletedAt !== null ||
      user.accountStatus !== 'ACTIVE' ||
      !user.emailVerifiedAt
    ) {
      return { allowed: false, accountInactive: true };
    }

    const [assessmentConsent, aiConsent] = await Promise.all([
      this.prisma.userConsent.findFirst({
        where: { userId, consentType: 'PERSONALITY_ASSESSMENT_DATA_USE' },
        orderBy: [{ recordedAt: 'desc' }, { id: 'desc' }],
        select: { granted: true },
      }),
      this.prisma.userConsent.findFirst({
        where: { userId, consentType: 'PERSONALITY_AI_INSIGHT_DATA_PROCESSING' },
        orderBy: [{ recordedAt: 'desc' }, { id: 'desc' }],
        select: { granted: true },
      }),
    ]);

    if (assessmentConsent?.granted !== true) {
      return { allowed: false, missingConsent: 'PERSONALITY_ASSESSMENT_DATA_USE' };
    }
    if (aiConsent?.granted !== true) {
      return { allowed: false, missingConsent: 'PERSONALITY_AI_INSIGHT_DATA_PROCESSING' };
    }

    return { allowed: true };
  }

  private async assertEligibleAndConsentedOrThrow(
    userId: string,
    attemptId: string,
    ipAddress?: string,
  ): Promise<void> {
    const check = await this.checkEligibilityAndConsents(userId);
    if (check.allowed) {
      return;
    }

    if (check.accountInactive) {
      await this.audit.record({
        actorUserId: userId,
        action: 'PERSONALITY_AI_INSIGHT_CONSENT_DENIED',
        targetType: 'AssessmentAttempt',
        targetId: attemptId,
        metadata: { reason: 'account_inactive', outcome: 'BLOCKED_BY_CONSENT' },
        ipAddress,
      });
      throw new ForbiddenException('Active verified account is required for personality insights');
    }

    const missing = check.missingConsent ?? 'PERSONALITY_AI_INSIGHT_DATA_PROCESSING';
    await this.audit.record({
      actorUserId: userId,
      action: 'PERSONALITY_AI_INSIGHT_CONSENT_DENIED',
      targetType: 'AssessmentAttempt',
      targetId: attemptId,
      metadata: {
        consentType: missing,
        policyVersion: CURRENT_POLICY_VERSIONS[missing],
        reason: 'consent_missing',
        outcome: 'BLOCKED_BY_CONSENT',
      },
      ipAddress,
    });

    throw new ForbiddenException(`Active ${missing} consent is required to generate insights`);
  }
}
