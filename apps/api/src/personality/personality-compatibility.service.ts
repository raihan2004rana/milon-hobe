import { Injectable } from '@nestjs/common';
import { AUTH_LIMITS, computeExactAgeYearsUtc } from '@milon-hobe/shared';
import { BlocksService } from '../blocks/blocks.service';
import { PrismaService } from '../database/prisma.service';
import {
  calculateCompatibilityIndicator,
  IncompatibleAssessmentVersionError,
  InsufficientCommonDimensionsError,
  InvalidCompatibilityConfigError,
  InvalidCompatibilityInputError,
  type CompatibilityIndicatorResult,
} from './personality-compatibility.engine';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type PairCompatibilityFailureReason =
  | 'INVALID_USER_ID'
  | 'SAME_USER'
  | 'USER_A_INELIGIBLE'
  | 'USER_B_INELIGIBLE'
  | 'USER_A_CONSENT_MISSING'
  | 'USER_B_CONSENT_MISSING'
  | 'USER_A_RESULT_MISSING'
  | 'USER_B_RESULT_MISSING'
  | 'BLOCKED'
  | 'INCOMPATIBLE_VERSION'
  | 'INSUFFICIENT_COMMON_DIMENSIONS'
  | 'INVALID_SCORING_DATA';

export type PairCompatibilityEvaluation =
  | { compatible: true; indicator: CompatibilityIndicatorResult }
  | { compatible: false; reason: PairCompatibilityFailureReason };

interface ParticipantCompatibilitySnapshot {
  eligible: boolean;
  hasConsent: boolean;
  result: {
    questionnaireKey: string;
    questionnaireVersion: number;
    personalityScoringAlgorithmVersion: string;
    dimensionScores: Record<string, number>;
  } | null;
}

/**
 * Trusted internal-only pairwise compatibility service (NO public controller endpoint).
 *
 * Designed strictly for dependency injection inside future server-side matching workflows.
 * - Performs ephemeral in-memory calculation only (no compatibility table or cache persisted).
 * - Requires BOTH participants to be active verified 18+ adults with active
 *   PERSONALITY_ASSESSMENT_DATA_USE consent and completed assessment results.
 * - Enforces bidirectional block exclusion via BlocksService.
 * - Never selects email, DOB exposure, gender identity, sexual orientation, or raw answers.
 * - Never returns or logs either participant's raw dimension scores.
 */
@Injectable()
export class PersonalityCompatibilityService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly blocksService: BlocksService,
  ) {}

  async calculatePairCompatibility(
    userAId: string,
    userBId: string,
    referenceDate: Date = new Date(),
  ): Promise<PairCompatibilityEvaluation> {
    if (!UUID_REGEX.test(userAId) || !UUID_REGEX.test(userBId)) {
      return { compatible: false, reason: 'INVALID_USER_ID' };
    }
    if (userAId.toLowerCase() === userBId.toLowerCase()) {
      return { compatible: false, reason: 'SAME_USER' };
    }

    const [blocked, snapA, snapB] = await Promise.all([
      this.blocksService.isBlockedBetween(userAId, userBId),
      this.loadParticipantSnapshot(userAId, referenceDate),
      this.loadParticipantSnapshot(userBId, referenceDate),
    ]);

    if (blocked) {
      return { compatible: false, reason: 'BLOCKED' };
    }
    if (!snapA.eligible) {
      return { compatible: false, reason: 'USER_A_INELIGIBLE' };
    }
    if (!snapB.eligible) {
      return { compatible: false, reason: 'USER_B_INELIGIBLE' };
    }
    if (!snapA.hasConsent) {
      return { compatible: false, reason: 'USER_A_CONSENT_MISSING' };
    }
    if (!snapB.hasConsent) {
      return { compatible: false, reason: 'USER_B_CONSENT_MISSING' };
    }
    if (!snapA.result) {
      return { compatible: false, reason: 'USER_A_RESULT_MISSING' };
    }
    if (!snapB.result) {
      return { compatible: false, reason: 'USER_B_RESULT_MISSING' };
    }

    try {
      const indicator = calculateCompatibilityIndicator(snapA.result, snapB.result);
      return { compatible: true, indicator };
    } catch (error) {
      if (error instanceof IncompatibleAssessmentVersionError) {
        return { compatible: false, reason: 'INCOMPATIBLE_VERSION' };
      }
      if (error instanceof InsufficientCommonDimensionsError) {
        return { compatible: false, reason: 'INSUFFICIENT_COMMON_DIMENSIONS' };
      }
      if (
        error instanceof InvalidCompatibilityConfigError ||
        error instanceof InvalidCompatibilityInputError
      ) {
        return { compatible: false, reason: 'INVALID_SCORING_DATA' };
      }
      throw error;
    }
  }

  private async loadParticipantSnapshot(
    userId: string,
    referenceDate: Date,
  ): Promise<ParticipantCompatibilitySnapshot> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        accountStatus: true,
        emailVerifiedAt: true,
        deletedAt: true,
        privateAttributes: {
          select: {
            dateOfBirth: true,
            isAdultVerified: true,
          },
        },
        consents: {
          where: { consentType: 'PERSONALITY_ASSESSMENT_DATA_USE' },
          orderBy: [{ recordedAt: 'desc' }, { id: 'desc' }],
          take: 1,
          select: { granted: true },
        },
        assessmentResults: {
          where: {
            isLatestForAlgorithm: true,
            attempt: { status: 'COMPLETED' },
          },
          orderBy: { calculatedAt: 'desc' },
          take: 1,
          select: {
            questionnaireVersion: true,
            algorithmVersion: true,
            dimensionScores: true,
            questionnaire: {
              select: { key: true },
            },
          },
        },
      },
    });

    if (
      !user ||
      user.deletedAt !== null ||
      user.accountStatus !== 'ACTIVE' ||
      user.emailVerifiedAt === null ||
      !user.privateAttributes
    ) {
      return { eligible: false, hasConsent: false, result: null };
    }

    const ageYears = computeExactAgeYearsUtc(user.privateAttributes.dateOfBirth, referenceDate);
    if (
      ageYears === null ||
      ageYears < AUTH_LIMITS.minAgeYears ||
      ageYears > AUTH_LIMITS.maxAgeYears ||
      !user.privateAttributes.isAdultVerified
    ) {
      return { eligible: false, hasConsent: false, result: null };
    }

    const hasConsent = user.consents[0]?.granted === true;
    const rawResult = user.assessmentResults[0];

    if (!rawResult) {
      return { eligible: true, hasConsent, result: null };
    }

    if (
      !rawResult.dimensionScores ||
      typeof rawResult.dimensionScores !== 'object' ||
      Array.isArray(rawResult.dimensionScores)
    ) {
      return {
        eligible: true,
        hasConsent,
        result: {
          questionnaireKey: rawResult.questionnaire.key,
          questionnaireVersion: rawResult.questionnaireVersion,
          personalityScoringAlgorithmVersion: rawResult.algorithmVersion,
          dimensionScores: { __invalid__: Number.NaN },
        },
      };
    }

    const dimensionScores: Record<string, number> = {};
    for (const [k, v] of Object.entries(rawResult.dimensionScores)) {
      if (typeof v !== 'number') {
        return {
          eligible: true,
          hasConsent,
          result: {
            questionnaireKey: rawResult.questionnaire.key,
            questionnaireVersion: rawResult.questionnaireVersion,
            personalityScoringAlgorithmVersion: rawResult.algorithmVersion,
            dimensionScores: { [k]: Number.NaN },
          },
        };
      }
      dimensionScores[k] = v;
    }

    return {
      eligible: true,
      hasConsent,
      result: {
        questionnaireKey: rawResult.questionnaire.key,
        questionnaireVersion: rawResult.questionnaireVersion,
        personalityScoringAlgorithmVersion: rawResult.algorithmVersion,
        dimensionScores,
      },
    };
  }
}
