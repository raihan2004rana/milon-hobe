import { describe, expect, it } from 'vitest';
import {
  CompleteOnboardingRequestSchema,
  UpdateConnectionPreferencesRequestSchema,
  UpdateInterestsRequestSchema,
  UpdateLanguagesRequestSchema,
  UpdateVisibilityRequestSchema,
} from './profile';

describe('Phase 03 shared profile and preference schemas', () => {
  it('allows 0 to 12 unique interests and rejects duplicates or >12', () => {
    expect(UpdateInterestsRequestSchema.safeParse({ slugs: [] }).success).toBe(true);
    expect(UpdateInterestsRequestSchema.safeParse({ slugs: ['hiking', 'reading'] }).success).toBe(
      true,
    );
    expect(UpdateInterestsRequestSchema.safeParse({ slugs: ['hiking', 'hiking'] }).success).toBe(
      false,
    );
    const tooMany = Array.from({ length: 13 }, (_, i) => `interest_${i}`);
    expect(UpdateInterestsRequestSchema.safeParse({ slugs: tooMany }).success).toBe(false);
  });

  it('requires 1 to 6 unique languages with exactly one primary', () => {
    expect(UpdateLanguagesRequestSchema.safeParse({ languages: [] }).success).toBe(false);
    expect(
      UpdateLanguagesRequestSchema.safeParse({
        languages: [
          { languageCode: 'en', proficiency: 'FLUENT', isPrimary: true },
          { languageCode: 'bn', proficiency: 'NATIVE', isPrimary: false },
        ],
      }).success,
    ).toBe(true);
    expect(
      UpdateLanguagesRequestSchema.safeParse({
        languages: [
          { languageCode: 'en', proficiency: 'FLUENT', isPrimary: true },
          { languageCode: 'bn', proficiency: 'NATIVE', isPrimary: true },
        ],
      }).success,
    ).toBe(false);
  });

  it('enforces 18+ preferred age bounds and max >= min', () => {
    expect(
      UpdateConnectionPreferencesRequestSchema.safeParse({
        preferredMinAge: 17,
      }).success,
    ).toBe(false);
    expect(
      UpdateConnectionPreferencesRequestSchema.safeParse({
        preferredMinAge: 30,
        preferredMaxAge: 25,
      }).success,
    ).toBe(false);
    expect(
      UpdateConnectionPreferencesRequestSchema.safeParse({
        preferredMinAge: 18,
        preferredMaxAge: null,
        globalDiscovery: true,
        allowRandomMatching: true,
      }).success,
    ).toBe(true);
    expect(
      UpdateConnectionPreferencesRequestSchema.safeParse({
        allowRandomMatching: 'yes',
      }).success,
    ).toBe(false);
  });

  it('rejects unknown fields on visibility and defaults onboarding completion to HIDDEN', () => {
    expect(
      UpdateVisibilityRequestSchema.safeParse({
        profileVisibility: 'SIGNED_IN_ONLY',
        userId: 'other',
      }).success,
    ).toBe(false);
    const complete = CompleteOnboardingRequestSchema.parse({});
    expect(complete.profileVisibility).toBe('HIDDEN');
  });
});
