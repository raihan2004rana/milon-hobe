import { ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import {
  CURRENT_POLICY_VERSIONS,
  MATCHING_AI_PROMPT_VERSION,
  MATCHING_INSIGHT_DISCLAIMER,
  type MatchingInsightResponse,
  type MatchingSessionStatus,
} from '@milon-hobe/shared';
import { AuditService } from '../audit/audit.service';
import { BlocksService } from '../blocks/blocks.service';
import { PrismaService } from '../database/prisma.service';
import { redactProviderErrorForLog, validateMatchingInsightJson } from './ai/ai-output.validator';
import { executeWithAbortTimeout } from './ai/ai-provider.interface';
import { AiProviderRegistry } from './ai/ai-provider.registry';
import {
  buildDeterministicMatchingFallback,
  FALLBACK_TEMPLATE_VERSION,
} from './ai/deterministic-insight.fallback';
import {
  buildMatchingBandPayload,
  MATCHING_SYSTEM_INSTRUCTION,
  serializeUntrustedDataPayload,
} from './ai/insight-payload.builder';
import { PersonalityCompatibilityService } from './personality-compatibility.service';

const ALLOWED_MATCH_STATUSES: ReadonlySet<MatchingSessionStatus> = new Set([
  'MATCH_FOUND',
  'ACCEPTED',
  'ACTIVE',
]);

const NON_REVEALING_UNAVAILABLE_MESSAGE =
  'Conversation insights are currently unavailable for this match.';

/**
 * Ephemeral, session-context-authorized pairwise matching explanation service.
 * - NO arbitrary user-to-user lookup: requires an existing MATCH_FOUND, ACCEPTED, or ACTIVE
 *   MatchingSession in which the caller is a participant.
 * - Reuses PersonalityCompatibilityService directly without altering any score.
 * - Requires BOTH participants to have active verified accounts, no block between them,
 *   and active PERSONALITY_ASSESSMENT_DATA_USE + PERSONALITY_AI_INSIGHT_DATA_PROCESSING consents.
 * - Returns an IDENTICAL non-revealing UNAVAILABLE response whenever any peer-side
 *   requirement fails (never leaks whether the peer withheld consent, lacks an assessment,
 *   or is blocked/ineligible).
 * - Never exposes raw dimension scores, overallScore, individual leanings, or sensitive attributes.
 */
@Injectable()
export class MatchingInsightService {
  private readonly logger = new Logger(MatchingInsightService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly blocks: BlocksService,
    private readonly compatibilityService: PersonalityCompatibilityService,
    private readonly providerRegistry: AiProviderRegistry,
    private readonly audit: AuditService,
  ) {}

  async generateSessionMatchingInsight(
    callerUserId: string,
    sessionId: string,
    ipAddress?: string,
  ): Promise<MatchingInsightResponse> {
    const session = await this.prisma.matchingSession.findUnique({
      where: { id: sessionId },
      select: {
        id: true,
        status: true,
        userAId: true,
        userBId: true,
      },
    });

    if (
      !session ||
      !session.userBId ||
      (session.userAId !== callerUserId && session.userBId !== callerUserId) ||
      !ALLOWED_MATCH_STATUSES.has(session.status as MatchingSessionStatus)
    ) {
      throw new NotFoundException('Matching session not found');
    }

    const peerUserId = session.userAId === callerUserId ? session.userBId : session.userAId;

    // 1. Check caller's OWN active account & consents first (reveals only caller's own state).
    await this.assertCallerEligibleAndConsentedOrThrow(callerUserId, session.id, ipAddress);

    // 2. Check bidirectional block & peer eligibility/consents (STRICTLY non-revealing).
    const pairReady = await this.arePairRequirementsMet(session.id, callerUserId, peerUserId);
    if (!pairReady) {
      return this.unavailableResponse(null);
    }

    // 3. Delegate strictly to existing deterministic compatibility service (unchanged formula).
    const compatibility = await this.compatibilityService.calculatePairCompatibility(
      session.userAId,
      session.userBId,
    );
    if (!compatibility.compatible) {
      return this.unavailableResponse(null);
    }

    const bandPayload = buildMatchingBandPayload({
      questionnaireKey: compatibility.indicator.questionnaireKey,
      questionnaireVersion: compatibility.indicator.questionnaireVersion,
      compatibilityAlgorithmVersion: compatibility.indicator.compatibilityAlgorithmVersion,
      commonDimensionCount: compatibility.indicator.commonDimensionCount,
      totalExpectedDimensions: compatibility.indicator.totalExpectedDimensions,
      dimensionSimilarities: compatibility.indicator.dimensionSimilarities,
    });

    if (!bandPayload) {
      return this.unavailableResponse(null);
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
              purpose: 'MATCHING_EXPLANATION',
              promptVersion: MATCHING_AI_PROMPT_VERSION,
              systemInstruction: MATCHING_SYSTEM_INSTRUCTION,
              untrustedDataPayload,
              maxOutputChars: runtime.maxOutputChars,
              timeoutMs: runtime.timeoutMs,
              signal,
            }),
          );

          const validated = validateMatchingInsightJson(generation.rawText, runtime.maxOutputChars);

          // TOCTOU recheck: session still active, no new block, BOTH users still consented & active.
          await this.assertCallerEligibleAndConsentedOrThrow(callerUserId, session.id, ipAddress);
          const stillPairReady = await this.arePairRequirementsMet(
            session.id,
            callerUserId,
            peerUserId,
          );
          if (!stillPairReady) {
            return this.unavailableResponse(null);
          }

          if (validated.ok) {
            await this.audit.record({
              actorUserId: callerUserId,
              action: 'MATCHING_AI_INSIGHT_GENERATED',
              targetType: 'MatchingSession',
              targetId: session.id,
              metadata: { outcome: 'AI_GENERATED' },
              ipAddress,
            });
            return {
              status: 'AI_GENERATED',
              source: 'AI_GENERATED',
              promptVersion: MATCHING_AI_PROMPT_VERSION,
              templateVersion: null,
              compatibilityAlgorithmVersion: bandPayload.compatibilityAlgorithmVersion,
              disclaimer: MATCHING_INSIGHT_DISCLAIMER,
              data: validated.data,
              message: null,
            };
          }

          this.logger.warn(
            `External AI matching output rejected: ${validated.reason}; falling back safely.`,
          );
        } catch (error) {
          if (error instanceof ForbiddenException) {
            throw error;
          }
          this.logger.warn(
            `External AI matching generation failed (${redactProviderErrorForLog(error)}); falling back safely.`,
          );
        }
      }
    }

    // TOCTOU recheck before returning fallback.
    await this.assertCallerEligibleAndConsentedOrThrow(callerUserId, session.id, ipAddress);
    const stillPairReady = await this.arePairRequirementsMet(session.id, callerUserId, peerUserId);
    if (!stillPairReady) {
      return this.unavailableResponse(null);
    }

    const fallbackOutput = buildDeterministicMatchingFallback(bandPayload);
    const verifiedFallback = validateMatchingInsightJson(
      JSON.stringify(fallbackOutput),
      runtime.maxOutputChars,
    );

    if (!verifiedFallback.ok) {
      return this.unavailableResponse(bandPayload.compatibilityAlgorithmVersion);
    }

    await this.audit.record({
      actorUserId: callerUserId,
      action: 'MATCHING_AI_INSIGHT_GENERATED',
      targetType: 'MatchingSession',
      targetId: session.id,
      metadata: {
        outcome: 'DETERMINISTIC_FALLBACK',
        reason: provider ? 'provider_fallback' : 'provider_not_configured',
      },
      ipAddress,
    });

    return {
      status: 'DETERMINISTIC_FALLBACK',
      source: 'DETERMINISTIC_FALLBACK',
      promptVersion: MATCHING_AI_PROMPT_VERSION,
      templateVersion: FALLBACK_TEMPLATE_VERSION,
      compatibilityAlgorithmVersion: bandPayload.compatibilityAlgorithmVersion,
      disclaimer: MATCHING_INSIGHT_DISCLAIMER,
      data: verifiedFallback.data,
      message: provider
        ? 'External AI inference was unavailable; returning deterministic template-based conversation notes.'
        : 'External AI inference is not enabled or configured; returning deterministic template-based conversation notes.',
    };
  }

  private unavailableResponse(
    compatibilityAlgorithmVersion: string | null,
  ): MatchingInsightResponse {
    return {
      status: 'UNAVAILABLE',
      source: null,
      promptVersion: MATCHING_AI_PROMPT_VERSION,
      templateVersion: null,
      compatibilityAlgorithmVersion,
      disclaimer: MATCHING_INSIGHT_DISCLAIMER,
      data: null,
      message: NON_REVEALING_UNAVAILABLE_MESSAGE,
    };
  }

  private async arePairRequirementsMet(
    sessionId: string,
    callerUserId: string,
    peerUserId: string,
  ): Promise<boolean> {
    const [freshSession, blocked, peerUser, peerAssessmentConsent, peerAiConsent] =
      await Promise.all([
        this.prisma.matchingSession.findUnique({
          where: { id: sessionId },
          select: { status: true, userAId: true, userBId: true },
        }),
        this.blocks.isBlockedBetween(callerUserId, peerUserId),
        this.prisma.user.findUnique({
          where: { id: peerUserId },
          select: { accountStatus: true, emailVerifiedAt: true, deletedAt: true },
        }),
        this.prisma.userConsent.findFirst({
          where: { userId: peerUserId, consentType: 'PERSONALITY_ASSESSMENT_DATA_USE' },
          orderBy: [{ recordedAt: 'desc' }, { id: 'desc' }],
          select: { granted: true },
        }),
        this.prisma.userConsent.findFirst({
          where: { userId: peerUserId, consentType: 'PERSONALITY_AI_INSIGHT_DATA_PROCESSING' },
          orderBy: [{ recordedAt: 'desc' }, { id: 'desc' }],
          select: { granted: true },
        }),
      ]);

    if (
      !freshSession ||
      !ALLOWED_MATCH_STATUSES.has(freshSession.status as MatchingSessionStatus) ||
      blocked ||
      !peerUser ||
      peerUser.deletedAt !== null ||
      peerUser.accountStatus !== 'ACTIVE' ||
      !peerUser.emailVerifiedAt ||
      peerAssessmentConsent?.granted !== true ||
      peerAiConsent?.granted !== true
    ) {
      return false;
    }

    return true;
  }

  private async assertCallerEligibleAndConsentedOrThrow(
    userId: string,
    sessionId: string,
    ipAddress?: string,
  ): Promise<void> {
    const [user, assessmentConsent, aiConsent] = await Promise.all([
      this.prisma.user.findUnique({
        where: { id: userId },
        select: { accountStatus: true, emailVerifiedAt: true, deletedAt: true },
      }),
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

    if (
      !user ||
      user.deletedAt !== null ||
      user.accountStatus !== 'ACTIVE' ||
      !user.emailVerifiedAt
    ) {
      throw new ForbiddenException('Active verified account is required for matching insights');
    }

    if (assessmentConsent?.granted !== true) {
      await this.audit.record({
        actorUserId: userId,
        action: 'MATCHING_AI_INSIGHT_CONSENT_DENIED',
        targetType: 'MatchingSession',
        targetId: sessionId,
        metadata: {
          consentType: 'PERSONALITY_ASSESSMENT_DATA_USE',
          policyVersion: CURRENT_POLICY_VERSIONS.PERSONALITY_ASSESSMENT_DATA_USE,
          reason: 'consent_missing',
          outcome: 'BLOCKED_BY_CONSENT',
        },
        ipAddress,
      });
      throw new ForbiddenException(
        'Active PERSONALITY_ASSESSMENT_DATA_USE consent is required to request matching insights',
      );
    }

    if (aiConsent?.granted !== true) {
      await this.audit.record({
        actorUserId: userId,
        action: 'MATCHING_AI_INSIGHT_CONSENT_DENIED',
        targetType: 'MatchingSession',
        targetId: sessionId,
        metadata: {
          consentType: 'PERSONALITY_AI_INSIGHT_DATA_PROCESSING',
          policyVersion: CURRENT_POLICY_VERSIONS.PERSONALITY_AI_INSIGHT_DATA_PROCESSING,
          reason: 'consent_missing',
          outcome: 'BLOCKED_BY_CONSENT',
        },
        ipAddress,
      });
      throw new ForbiddenException(
        'Active PERSONALITY_AI_INSIGHT_DATA_PROCESSING consent is required to request matching insights',
      );
    }
  }
}
