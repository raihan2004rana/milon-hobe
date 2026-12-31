export const PROFILE_VISIBILITIES = ['PUBLIC', 'SIGNED_IN_ONLY', 'HIDDEN'] as const;
export type ProfileVisibility = (typeof PROFILE_VISIBILITIES)[number];

export const LANGUAGE_PROFICIENCIES = ['BASIC', 'CONVERSATIONAL', 'FLUENT', 'NATIVE'] as const;
export type LanguageProficiency = (typeof LANGUAGE_PROFICIENCIES)[number];

export const INTEREST_CATEGORIES = [
  'ARTS_CULTURE',
  'MUSIC_FILM',
  'BOOKS_LEARNING',
  'FOOD_TRAVEL',
  'SPORTS_OUTDOORS',
  'TECH_GAMING',
  'WELLNESS_LIFESTYLE',
  'SOCIAL_CAUSES',
] as const;
export type InterestCategory = (typeof INTEREST_CATEGORIES)[number];

export const INTEREST_SLUG_REGEX = /^[a-z0-9_]{2,50}$/;

export const PROFILE_LIMITS = {
  maxInterests: 12,
  minLanguages: 1,
  maxLanguages: 6,
  maxPreferredCountries: 20,
  maxPreferredLanguages: 10,
  maxConnectionCategories: 5,
  minPreferredAge: 18,
  maxPreferredAge: 120,
  maxOnboardingStep: 4,
} as const;
