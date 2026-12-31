import {
  MatchingPreferencesService,
  type MatchingCandidateProfile,
} from './matching-preferences.service';

function makeCandidate(
  overrides: Partial<MatchingCandidateProfile> = {},
): MatchingCandidateProfile {
  return {
    ageYears: 25,
    countryCode: 'BD',
    spokenLanguages: ['en', 'bn'],
    globalDiscovery: true,
    preferredCountryCodes: [],
    preferredLanguageCodes: [],
    preferredMinAge: 18,
    preferredMaxAge: null,
    preferredConnectionCategories: [],
    preferredGenderIdentities: [],
    genderIdentity: null,
    useGenderForMatching: false,
    hasMatchingDataConsent: false,
    ...overrides,
  };
}

describe('MatchingPreferencesService', () => {
  const service = new MatchingPreferencesService();

  it('matches compatible candidates under global discovery', () => {
    const a = makeCandidate({ countryCode: 'BD', ageYears: 24 });
    const b = makeCandidate({ countryCode: 'JP', ageYears: 28 });
    expect(service.evaluateMutualCompatibility(a, b)).toEqual({ compatible: true });
  });

  it('rejects missing or invalid country codes', () => {
    const a = makeCandidate({ countryCode: '' });
    const b = makeCandidate({ countryCode: 'BD' });
    expect(service.evaluateMutualCompatibility(a, b)).toEqual({
      compatible: false,
      reason: 'MISSING_COUNTRY',
    });
  });

  it('enforces mutual age preference boundaries symmetrically', () => {
    const a = makeCandidate({ ageYears: 22, preferredMinAge: 21, preferredMaxAge: 26 });
    const bOk = makeCandidate({ ageYears: 26, preferredMinAge: 20, preferredMaxAge: 30 });
    const bTooOld = makeCandidate({ ageYears: 27, preferredMinAge: 20, preferredMaxAge: 30 });
    const bSeeksOlder = makeCandidate({ ageYears: 24, preferredMinAge: 23, preferredMaxAge: 30 });

    expect(service.evaluateMutualCompatibility(a, bOk)).toEqual({ compatible: true });
    expect(service.evaluateMutualCompatibility(a, bTooOld)).toEqual({
      compatible: false,
      reason: 'AGE_PREFERENCE',
    });
    expect(service.evaluateMutualCompatibility(a, bSeeksOlder)).toEqual({
      compatible: false,
      reason: 'AGE_PREFERENCE',
    });
  });

  it('enforces globalDiscovery=false selected countries and same-country fallback', () => {
    const aSelected = makeCandidate({
      countryCode: 'BD',
      globalDiscovery: false,
      preferredCountryCodes: ['GB', 'JP'],
    });
    expect(
      service.evaluateMutualCompatibility(aSelected, makeCandidate({ countryCode: 'jp' })),
    ).toEqual({ compatible: true });
    expect(
      service.evaluateMutualCompatibility(aSelected, makeCandidate({ countryCode: 'BD' })),
    ).toEqual({ compatible: false, reason: 'COUNTRY_PREFERENCE' });

    // Empty preferredCountryCodes with globalDiscovery=false => same country fallback ONLY
    const aSameOnly = makeCandidate({
      countryCode: 'BD',
      globalDiscovery: false,
      preferredCountryCodes: [],
    });
    expect(
      service.evaluateMutualCompatibility(aSameOnly, makeCandidate({ countryCode: 'bd' })),
    ).toEqual({ compatible: true });
    expect(
      service.evaluateMutualCompatibility(aSameOnly, makeCandidate({ countryCode: 'IN' })),
    ).toEqual({ compatible: false, reason: 'COUNTRY_PREFERENCE' });
  });

  it('enforces mutual spoken-language and connection-category intersection', () => {
    const a = makeCandidate({
      preferredLanguageCodes: ['ja'],
      spokenLanguages: ['en', 'ja'],
      preferredConnectionCategories: ['FRIENDSHIP'],
    });
    const bBadLang = makeCandidate({
      spokenLanguages: ['en', 'bn'],
      preferredConnectionCategories: ['FRIENDSHIP'],
    });
    const bBadCat = makeCandidate({
      spokenLanguages: ['ja'],
      preferredConnectionCategories: ['DATING'],
    });
    const bGood = makeCandidate({
      spokenLanguages: ['JA'],
      preferredConnectionCategories: ['FRIENDSHIP', 'CULTURAL_EXCHANGE'],
    });

    expect(service.evaluateMutualCompatibility(a, bBadLang)).toEqual({
      compatible: false,
      reason: 'LANGUAGE_PREFERENCE',
    });
    expect(service.evaluateMutualCompatibility(a, bBadCat)).toEqual({
      compatible: false,
      reason: 'CATEGORY_PREFERENCE',
    });
    expect(service.evaluateMutualCompatibility(a, bGood)).toEqual({ compatible: true });
  });

  it('enforces opt-in and MATCHING_DATA_USE consent for gender identity filtering', () => {
    const seeker = makeCandidate({ preferredGenderIdentities: ['WOMAN'] });

    // Missing opt-in
    expect(
      service.evaluateMutualCompatibility(
        seeker,
        makeCandidate({
          genderIdentity: 'WOMAN',
          useGenderForMatching: false,
          hasMatchingDataConsent: true,
        }),
      ),
    ).toEqual({ compatible: false, reason: 'GENDER_PREFERENCE' });

    // Missing consent
    expect(
      service.evaluateMutualCompatibility(
        seeker,
        makeCandidate({
          genderIdentity: 'WOMAN',
          useGenderForMatching: true,
          hasMatchingDataConsent: false,
        }),
      ),
    ).toEqual({ compatible: false, reason: 'GENDER_PREFERENCE' });

    // Undisclosed gender
    expect(
      service.evaluateMutualCompatibility(
        seeker,
        makeCandidate({
          genderIdentity: 'PREFER_NOT_TO_SAY',
          useGenderForMatching: true,
          hasMatchingDataConsent: true,
        }),
      ),
    ).toEqual({ compatible: false, reason: 'GENDER_PREFERENCE' });

    // Opted in + consented + matching
    expect(
      service.evaluateMutualCompatibility(
        seeker,
        makeCandidate({
          genderIdentity: 'WOMAN',
          useGenderForMatching: true,
          hasMatchingDataConsent: true,
        }),
      ),
    ).toEqual({ compatible: true });
  });
});
