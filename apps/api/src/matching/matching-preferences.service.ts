import { Injectable } from '@nestjs/common';
import type { ConnectionCategory, GenderIdentity } from '@milon-hobe/shared';

/**
 * Minimal normalized snapshot used solely for server-side mutual preference evaluation.
 * Deliberately excludes sexualOrientation, email, handle, DOB, and internal PII.
 */
export interface MatchingCandidateProfile {
  ageYears: number;
  countryCode: string;
  spokenLanguages: string[];
  globalDiscovery: boolean;
  preferredCountryCodes: string[];
  preferredLanguageCodes: string[];
  preferredMinAge: number;
  preferredMaxAge: number | null;
  preferredConnectionCategories: ConnectionCategory[];
  preferredGenderIdentities: GenderIdentity[];
  genderIdentity: GenderIdentity | null;
  useGenderForMatching: boolean;
  hasMatchingDataConsent: boolean;
}

export type PreferenceMismatchReason =
  | 'MISSING_COUNTRY'
  | 'AGE_PREFERENCE'
  | 'COUNTRY_PREFERENCE'
  | 'LANGUAGE_PREFERENCE'
  | 'CATEGORY_PREFERENCE'
  | 'GENDER_PREFERENCE';

export interface MutualCompatibilityResult {
  compatible: boolean;
  reason?: PreferenceMismatchReason;
}

function normalizeCountry(code: string): string {
  return code.trim().toUpperCase();
}

function normalizeLanguage(tag: string): string {
  return tag.trim().toLowerCase();
}

function acceptsAge(
  seeker: MatchingCandidateProfile,
  candidate: MatchingCandidateProfile,
): boolean {
  if (candidate.ageYears < seeker.preferredMinAge) {
    return false;
  }
  if (seeker.preferredMaxAge !== null && candidate.ageYears > seeker.preferredMaxAge) {
    return false;
  }
  return true;
}

function acceptsCountry(
  seeker: MatchingCandidateProfile,
  candidate: MatchingCandidateProfile,
): boolean {
  const seekerCountry = normalizeCountry(seeker.countryCode);
  const candidateCountry = normalizeCountry(candidate.countryCode);
  if (seekerCountry.length !== 2 || candidateCountry.length !== 2) {
    return false;
  }

  if (seeker.globalDiscovery) {
    return true;
  }

  const allowedCountries = seeker.preferredCountryCodes
    .map(normalizeCountry)
    .filter((code) => code.length === 2);

  // Explicit rule: globalDiscovery=false with empty preferredCountryCodes falls back to same country only.
  if (allowedCountries.length === 0) {
    return candidateCountry === seekerCountry;
  }

  return allowedCountries.includes(candidateCountry);
}

function acceptsLanguage(
  seeker: MatchingCandidateProfile,
  candidate: MatchingCandidateProfile,
): boolean {
  if (seeker.preferredLanguageCodes.length === 0) {
    return true;
  }

  const preferred = new Set(seeker.preferredLanguageCodes.map(normalizeLanguage));
  return candidate.spokenLanguages.some((lang) => preferred.has(normalizeLanguage(lang)));
}

function sharesConnectionCategory(
  a: MatchingCandidateProfile,
  b: MatchingCandidateProfile,
): boolean {
  if (
    a.preferredConnectionCategories.length === 0 ||
    b.preferredConnectionCategories.length === 0
  ) {
    return true;
  }

  const aSet = new Set(a.preferredConnectionCategories);
  return b.preferredConnectionCategories.some((category) => aSet.has(category));
}

function acceptsGenderIdentity(
  seeker: MatchingCandidateProfile,
  candidate: MatchingCandidateProfile,
): boolean {
  if (seeker.preferredGenderIdentities.length === 0) {
    return true;
  }

  // Strictly opt-in and consent-gated: never match on unconsented, blank, or undisclosed gender.
  if (
    !candidate.useGenderForMatching ||
    !candidate.hasMatchingDataConsent ||
    candidate.genderIdentity === null ||
    candidate.genderIdentity === 'PREFER_NOT_TO_SAY'
  ) {
    return false;
  }

  return seeker.preferredGenderIdentities.includes(candidate.genderIdentity);
}

@Injectable()
export class MatchingPreferencesService {
  /**
   * Pure symmetric mutual compatibility evaluator for Phase 04.
   * Sexual orientation is deliberately NEVER accepted or evaluated here.
   */
  evaluateMutualCompatibility(
    a: MatchingCandidateProfile,
    b: MatchingCandidateProfile,
  ): MutualCompatibilityResult {
    const aCountry = normalizeCountry(a.countryCode);
    const bCountry = normalizeCountry(b.countryCode);
    if (aCountry.length !== 2 || bCountry.length !== 2) {
      return { compatible: false, reason: 'MISSING_COUNTRY' };
    }

    if (!acceptsAge(a, b) || !acceptsAge(b, a)) {
      return { compatible: false, reason: 'AGE_PREFERENCE' };
    }

    if (!acceptsCountry(a, b) || !acceptsCountry(b, a)) {
      return { compatible: false, reason: 'COUNTRY_PREFERENCE' };
    }

    if (!acceptsLanguage(a, b) || !acceptsLanguage(b, a)) {
      return { compatible: false, reason: 'LANGUAGE_PREFERENCE' };
    }

    if (!sharesConnectionCategory(a, b)) {
      return { compatible: false, reason: 'CATEGORY_PREFERENCE' };
    }

    if (!acceptsGenderIdentity(a, b) || !acceptsGenderIdentity(b, a)) {
      return { compatible: false, reason: 'GENDER_PREFERENCE' };
    }

    return { compatible: true };
  }
}
