import { z } from 'zod';
import { CONNECTION_CATEGORIES, GENDER_IDENTITIES } from '../constants/auth';
import {
  INTEREST_CATEGORIES,
  INTEREST_SLUG_REGEX,
  LANGUAGE_PROFICIENCIES,
  PROFILE_LIMITS,
  PROFILE_VISIBILITIES,
} from '../constants/profile';
import { CountryCodeSchema, LanguageCodeSchema } from './auth';

export const InterestSlugSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(INTEREST_SLUG_REGEX, 'Invalid interest slug');

export const InterestItemSchema = z.strictObject({
  slug: z.string(),
  label: z.string(),
  category: z.enum(INTEREST_CATEGORIES),
});
export type InterestItem = z.infer<typeof InterestItemSchema>;

export const UpdateInterestsRequestSchema = z.strictObject({
  slugs: z
    .array(InterestSlugSchema)
    .max(PROFILE_LIMITS.maxInterests, `Select at most ${PROFILE_LIMITS.maxInterests} interests`)
    .refine((list) => new Set(list).size === list.length, 'Duplicate interests are not allowed'),
});
export type UpdateInterestsRequest = z.infer<typeof UpdateInterestsRequestSchema>;

export const UserLanguageItemSchema = z.strictObject({
  languageCode: LanguageCodeSchema,
  proficiency: z.enum(LANGUAGE_PROFICIENCIES).default('CONVERSATIONAL'),
  isPrimary: z.boolean(),
});
export type UserLanguageItem = z.infer<typeof UserLanguageItemSchema>;

export const UpdateLanguagesRequestSchema = z.strictObject({
  languages: z
    .array(UserLanguageItemSchema)
    .min(PROFILE_LIMITS.minLanguages, 'Select at least one language')
    .max(PROFILE_LIMITS.maxLanguages, `Select at most ${PROFILE_LIMITS.maxLanguages} languages`)
    .refine(
      (list) => new Set(list.map((item) => item.languageCode)).size === list.length,
      'Duplicate languages are not allowed',
    )
    .refine(
      (list) => list.filter((item) => item.isPrimary).length === 1,
      'Exactly one language must be marked as primary',
    ),
});
export type UpdateLanguagesRequest = z.infer<typeof UpdateLanguagesRequestSchema>;

export const UpdateVisibilityRequestSchema = z.strictObject({
  profileVisibility: z.enum(PROFILE_VISIBILITIES).optional(),
  showCountry: z.boolean().optional(),
  showBio: z.boolean().optional(),
  showInterests: z.boolean().optional(),
});
export type UpdateVisibilityRequest = z.infer<typeof UpdateVisibilityRequestSchema>;

export const UpdateConnectionPreferencesRequestSchema = z
  .strictObject({
    allowRandomMatching: z.boolean().optional(),
    globalDiscovery: z.boolean().optional(),
    preferredCountryCodes: z
      .array(CountryCodeSchema)
      .max(PROFILE_LIMITS.maxPreferredCountries)
      .refine((list) => new Set(list).size === list.length, 'Duplicate countries are not allowed')
      .optional(),
    preferredLanguageCodes: z
      .array(LanguageCodeSchema)
      .max(PROFILE_LIMITS.maxPreferredLanguages)
      .refine((list) => new Set(list).size === list.length, 'Duplicate languages are not allowed')
      .optional(),
    preferredMinAge: z
      .number()
      .int()
      .min(
        PROFILE_LIMITS.minPreferredAge,
        `Minimum age must be at least ${PROFILE_LIMITS.minPreferredAge}`,
      )
      .max(PROFILE_LIMITS.maxPreferredAge)
      .optional(),
    preferredMaxAge: z
      .number()
      .int()
      .min(PROFILE_LIMITS.minPreferredAge)
      .max(PROFILE_LIMITS.maxPreferredAge)
      .nullable()
      .optional(),
    preferredGenderIdentities: z
      .array(z.enum(GENDER_IDENTITIES))
      .refine((list) => new Set(list).size === list.length, 'Duplicate values are not allowed')
      .optional(),
    preferredConnectionCategories: z
      .array(z.enum(CONNECTION_CATEGORIES))
      .max(PROFILE_LIMITS.maxConnectionCategories)
      .refine((list) => new Set(list).size === list.length, 'Duplicate categories are not allowed')
      .optional(),
  })
  .refine(
    (data) => {
      if (
        data.preferredMinAge !== undefined &&
        data.preferredMaxAge !== undefined &&
        data.preferredMaxAge !== null
      ) {
        return data.preferredMaxAge >= data.preferredMinAge;
      }
      return true;
    },
    { message: 'Maximum preferred age must be greater than or equal to minimum preferred age' },
  );
export type UpdateConnectionPreferencesRequest = z.infer<
  typeof UpdateConnectionPreferencesRequestSchema
>;

export const UpdateOnboardingStepRequestSchema = z.strictObject({
  step: z.number().int().min(1).max(PROFILE_LIMITS.maxOnboardingStep),
});
export type UpdateOnboardingStepRequest = z.infer<typeof UpdateOnboardingStepRequestSchema>;

export const CompleteOnboardingRequestSchema = z.strictObject({
  profileVisibility: z.enum(PROFILE_VISIBILITIES).default('HIDDEN'),
});
export type CompleteOnboardingRequest = z.infer<typeof CompleteOnboardingRequestSchema>;

export const PublicProfileViewSchema = z.strictObject({
  handle: z.string(),
  displayName: z.string(),
  preferredLanguage: z.string(),
  countryCode: z.string().optional(),
  bio: z.string().nullable().optional(),
  interests: z.array(InterestItemSchema).optional(),
});
export type PublicProfileView = z.infer<typeof PublicProfileViewSchema>;
