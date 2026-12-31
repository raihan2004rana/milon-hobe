import { Injectable } from '@nestjs/common';
import {
  AUTH_LIMITS,
  computeExactAgeYearsUtc,
  type ConnectionCategory,
  type GenderIdentity,
} from '@milon-hobe/shared';
import { BlocksService } from '../blocks/blocks.service';
import { PrismaService } from '../database/prisma.service';
import {
  MatchingPreferencesService,
  type MatchingCandidateProfile,
} from './matching-preferences.service';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const REQUIRED_BASE_CONSENTS = ['TERMS', 'PRIVACY_POLICY', 'AGE_18_ATTESTATION'] as const;

export type IneligibilityReason =
  | 'INVALID_USER_ID'
  | 'USER_NOT_FOUND'
  | 'ACCOUNT_INACTIVE'
  | 'EMAIL_UNVERIFIED'
  | 'ONBOARDING_INCOMPLETE'
  | 'MISSING_PROFILE_OR_PREFERENCES'
  | 'RANDOM_MATCHING_DISABLED'
  | 'ACTIVE_MATCH_SLOT_EXISTS'
  | 'REQUIRED_CONSENT_MISSING'
  | 'INVALID_DATE_OF_BIRTH'
  | 'UNDERAGE'
  | 'AGE_OUT_OF_RANGE';

export type IndividualEligibilityResult =
  | { eligible: true; candidate: MatchingCandidateProfile }
  | { eligible: false; reason: IneligibilityReason };

export type PairEligibilityReason =
  'SAME_USER' | 'USER_A_INELIGIBLE' | 'USER_B_INELIGIBLE' | 'BLOCKED' | 'PREFERENCES_INCOMPATIBLE';

export interface PairEligibilityResult {
  eligible: boolean;
  reason?: PairEligibilityReason;
}

interface ConsentRow {
  consentType: string;
  granted: boolean;
  recordedAt: Date;
  id: string;
}

function buildLatestConsentMap(rows: ConsentRow[]): Map<string, boolean> {
  // Rows are pre-sorted DESC by recordedAt, id so the first row seen per type is latest.
  const latest = new Map<string, boolean>();
  for (const row of rows) {
    if (!latest.has(row.consentType)) {
      latest.set(row.consentType, row.granted);
    }
  }
  return latest;
}

@Injectable()
export class MatchingEligibilityService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly blocksService: BlocksService,
    private readonly matchingPreferences: MatchingPreferencesService,
  ) {}

  /**
   * Evaluates whether a single user is eligible for random matching.
   * Explicitly independent of UserProfile.profileVisibility / isDiscoverable.
   * Structurally NEVER selects sexualOrientation, orientationSelfDescribe, or useOrientationForMatching.
   */
  async evaluateUserEligibility(
    userId: string,
    referenceDate: Date = new Date(),
    options?: { allowedActiveSessionId?: string },
  ): Promise<IndividualEligibilityResult> {
    if (!UUID_REGEX.test(userId)) {
      return { eligible: false, reason: 'INVALID_USER_ID' };
    }

    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        accountStatus: true,
        emailVerifiedAt: true,
        deletedAt: true,
        profile: {
          select: {
            countryCode: true,
            preferredLanguage: true,
            onboardingCompletedAt: true,
          },
        },
        connectionPreferences: {
          select: {
            allowRandomMatching: true,
            globalDiscovery: true,
            preferredCountryCodes: true,
            preferredLanguageCodes: true,
            preferredMinAge: true,
            preferredMaxAge: true,
            preferredGenderIdentities: true,
          },
        },
        privateAttributes: {
          select: {
            dateOfBirth: true,
            isAdultVerified: true,
            genderIdentity: true,
            useGenderForMatching: true,
            preferredConnectionCategories: true,
          },
        },
        languages: {
          select: {
            languageCode: true,
          },
        },
        activeMatchSlot: {
          select: {
            sessionId: true,
          },
        },
        consents: {
          orderBy: [{ recordedAt: 'desc' }, { id: 'desc' }],
          select: {
            id: true,
            consentType: true,
            granted: true,
            recordedAt: true,
          },
        },
      },
    });

    if (!user) {
      return { eligible: false, reason: 'USER_NOT_FOUND' };
    }

    if (user.deletedAt !== null || user.accountStatus !== 'ACTIVE') {
      return { eligible: false, reason: 'ACCOUNT_INACTIVE' };
    }

    if (user.emailVerifiedAt === null) {
      return { eligible: false, reason: 'EMAIL_UNVERIFIED' };
    }

    if (!user.profile || !user.privateAttributes || !user.connectionPreferences) {
      return { eligible: false, reason: 'MISSING_PROFILE_OR_PREFERENCES' };
    }

    const normalizedCountry = user.profile.countryCode.trim().toUpperCase();
    if (normalizedCountry.length !== 2) {
      return { eligible: false, reason: 'MISSING_PROFILE_OR_PREFERENCES' };
    }

    if (user.profile.onboardingCompletedAt === null) {
      return { eligible: false, reason: 'ONBOARDING_INCOMPLETE' };
    }

    if (!user.connectionPreferences.allowRandomMatching) {
      return { eligible: false, reason: 'RANDOM_MATCHING_DISABLED' };
    }

    if (
      user.activeMatchSlot !== null &&
      user.activeMatchSlot.sessionId !== options?.allowedActiveSessionId
    ) {
      return { eligible: false, reason: 'ACTIVE_MATCH_SLOT_EXISTS' };
    }

    const latestConsents = buildLatestConsentMap(user.consents);
    for (const requiredType of REQUIRED_BASE_CONSENTS) {
      if (latestConsents.get(requiredType) !== true) {
        return { eligible: false, reason: 'REQUIRED_CONSENT_MISSING' };
      }
    }

    const ageYears = computeExactAgeYearsUtc(user.privateAttributes.dateOfBirth, referenceDate);
    if (ageYears === null) {
      return { eligible: false, reason: 'INVALID_DATE_OF_BIRTH' };
    }
    if (ageYears < AUTH_LIMITS.minAgeYears || !user.privateAttributes.isAdultVerified) {
      return { eligible: false, reason: 'UNDERAGE' };
    }
    if (ageYears > AUTH_LIMITS.maxAgeYears) {
      return { eligible: false, reason: 'AGE_OUT_OF_RANGE' };
    }

    const spokenLanguages =
      user.languages.length > 0
        ? user.languages.map((row) => row.languageCode)
        : [user.profile.preferredLanguage];

    return {
      eligible: true,
      candidate: {
        ageYears,
        countryCode: normalizedCountry,
        spokenLanguages,
        globalDiscovery: user.connectionPreferences.globalDiscovery,
        preferredCountryCodes: user.connectionPreferences.preferredCountryCodes,
        preferredLanguageCodes: user.connectionPreferences.preferredLanguageCodes,
        preferredMinAge: user.connectionPreferences.preferredMinAge,
        preferredMaxAge: user.connectionPreferences.preferredMaxAge,
        preferredConnectionCategories: user.privateAttributes
          .preferredConnectionCategories as ConnectionCategory[],
        preferredGenderIdentities: user.connectionPreferences
          .preferredGenderIdentities as GenderIdentity[],
        genderIdentity: user.privateAttributes.genderIdentity as GenderIdentity | null,
        useGenderForMatching: user.privateAttributes.useGenderForMatching,
        hasMatchingDataConsent: latestConsents.get('MATCHING_DATA_USE') === true,
      },
    };
  }

  /**
   * Evaluates whether two users are mutually eligible to be paired.
   * Returns opaque reason codes — never leaks peer private attributes or block direction.
   */
  async evaluatePairEligibility(
    userAId: string,
    userBId: string,
    referenceDate: Date = new Date(),
    options?: { allowedSessionAId?: string; allowedSessionBId?: string },
  ): Promise<PairEligibilityResult> {
    if (userAId === userBId) {
      return { eligible: false, reason: 'SAME_USER' };
    }

    const [eligA, eligB, blocked] = await Promise.all([
      this.evaluateUserEligibility(userAId, referenceDate, {
        allowedActiveSessionId: options?.allowedSessionAId,
      }),
      this.evaluateUserEligibility(userBId, referenceDate, {
        allowedActiveSessionId: options?.allowedSessionBId,
      }),
      this.blocksService.isBlockedBetween(userAId, userBId),
    ]);

    if (!eligA.eligible) {
      return { eligible: false, reason: 'USER_A_INELIGIBLE' };
    }

    if (!eligB.eligible) {
      return { eligible: false, reason: 'USER_B_INELIGIBLE' };
    }

    if (blocked) {
      return { eligible: false, reason: 'BLOCKED' };
    }

    const compatibility = this.matchingPreferences.evaluateMutualCompatibility(
      eligA.candidate,
      eligB.candidate,
    );

    if (!compatibility.compatible) {
      return { eligible: false, reason: 'PREFERENCES_INCOMPATIBLE' };
    }

    return { eligible: true };
  }
}
