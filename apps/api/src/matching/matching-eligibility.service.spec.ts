import type { BlocksService } from '../blocks/blocks.service';
import type { PrismaService } from '../database/prisma.service';
import { MatchingEligibilityService } from './matching-eligibility.service';
import { MatchingPreferencesService } from './matching-preferences.service';

const USER_A = '00000000-0000-4000-8000-000000000001';
const USER_B = '00000000-0000-4000-8000-000000000002';
const REF_DATE = new Date('2026-12-31T00:00:00.000Z');

function baseConsents(overrides: Array<{ consentType: string; granted: boolean }> = []) {
  return [
    {
      id: 'c-terms',
      consentType: 'TERMS',
      granted: true,
      recordedAt: new Date('2026-12-01T00:00:00.000Z'),
    },
    {
      id: 'c-privacy',
      consentType: 'PRIVACY_POLICY',
      granted: true,
      recordedAt: new Date('2026-12-01T00:00:00.000Z'),
    },
    {
      id: 'c-age',
      consentType: 'AGE_18_ATTESTATION',
      granted: true,
      recordedAt: new Date('2026-12-01T00:00:00.000Z'),
    },
    ...overrides.map((item, idx) => ({
      id: `c-ov-${idx}`,
      consentType: item.consentType,
      granted: item.granted,
      recordedAt: new Date('2026-12-20T00:00:00.000Z'),
    })),
  ].sort((a, b) => b.recordedAt.getTime() - a.recordedAt.getTime());
}

function makeUserRecord(id: string, overrides: Record<string, unknown> = {}) {
  return {
    id,
    accountStatus: 'ACTIVE',
    emailVerifiedAt: new Date('2026-12-01T00:00:00.000Z'),
    deletedAt: null,
    profile: {
      countryCode: 'BD',
      preferredLanguage: 'en',
      onboardingCompletedAt: new Date('2026-12-02T00:00:00.000Z'),
    },
    connectionPreferences: {
      allowRandomMatching: true,
      globalDiscovery: true,
      preferredCountryCodes: [],
      preferredLanguageCodes: [],
      preferredMinAge: 18,
      preferredMaxAge: null,
      preferredGenderIdentities: [],
    },
    privateAttributes: {
      dateOfBirth: new Date('2000-06-15T00:00:00.000Z'),
      isAdultVerified: true,
      genderIdentity: null,
      useGenderForMatching: false,
      preferredConnectionCategories: [],
    },
    languages: [{ languageCode: 'en' }],
    activeMatchSlot: null,
    consents: baseConsents(),
    ...overrides,
  };
}

function makeMocks() {
  const prisma = {
    user: {
      findUnique: jest.fn(),
    },
  };
  const blocks = {
    isBlockedBetween: jest.fn().mockResolvedValue(false),
  };
  const prefs = new MatchingPreferencesService();
  const service = new MatchingEligibilityService(
    prisma as unknown as PrismaService,
    blocks as unknown as BlocksService,
    prefs,
  );
  return { prisma, blocks, service };
}

describe('MatchingEligibilityService', () => {
  it('accepts an active eligible user and never selects sexualOrientation fields', async () => {
    const { prisma, service } = makeMocks();
    prisma.user.findUnique.mockResolvedValue(makeUserRecord(USER_A));

    const result = await service.evaluateUserEligibility(USER_A, REF_DATE);
    expect(result.eligible).toBe(true);

    const callArg = prisma.user.findUnique.mock.calls[0][0];
    const privSelect = callArg.select.privateAttributes.select;
    expect(privSelect['sexualOrientation']).toBeUndefined();
    expect(privSelect['orientationSelfDescribe']).toBeUndefined();
    expect(privSelect['useOrientationForMatching']).toBeUndefined();
  });

  it('rejects invalid UUID, missing user, inactive/deleted/suspended, and unverified email', async () => {
    const { prisma, service } = makeMocks();

    expect(await service.evaluateUserEligibility('bad-id', REF_DATE)).toEqual({
      eligible: false,
      reason: 'INVALID_USER_ID',
    });

    prisma.user.findUnique.mockResolvedValueOnce(null);
    expect(await service.evaluateUserEligibility(USER_A, REF_DATE)).toEqual({
      eligible: false,
      reason: 'USER_NOT_FOUND',
    });

    prisma.user.findUnique.mockResolvedValueOnce(
      makeUserRecord(USER_A, { accountStatus: 'SUSPENDED' }),
    );
    expect(await service.evaluateUserEligibility(USER_A, REF_DATE)).toEqual({
      eligible: false,
      reason: 'ACCOUNT_INACTIVE',
    });

    prisma.user.findUnique.mockResolvedValueOnce(
      makeUserRecord(USER_A, { deletedAt: new Date('2026-12-10T00:00:00.000Z') }),
    );
    expect(await service.evaluateUserEligibility(USER_A, REF_DATE)).toEqual({
      eligible: false,
      reason: 'ACCOUNT_INACTIVE',
    });

    prisma.user.findUnique.mockResolvedValueOnce(makeUserRecord(USER_A, { emailVerifiedAt: null }));
    expect(await service.evaluateUserEligibility(USER_A, REF_DATE)).toEqual({
      eligible: false,
      reason: 'EMAIL_UNVERIFIED',
    });
  });

  it('rejects opted-out, missing profile/prefs, incomplete onboarding, and active slot', async () => {
    const { prisma, service } = makeMocks();

    prisma.user.findUnique.mockResolvedValueOnce(
      makeUserRecord(USER_A, {
        connectionPreferences: {
          ...makeUserRecord(USER_A).connectionPreferences,
          allowRandomMatching: false,
        },
      }),
    );
    expect(await service.evaluateUserEligibility(USER_A, REF_DATE)).toEqual({
      eligible: false,
      reason: 'RANDOM_MATCHING_DISABLED',
    });

    prisma.user.findUnique.mockResolvedValueOnce(makeUserRecord(USER_A, { profile: null }));
    expect(await service.evaluateUserEligibility(USER_A, REF_DATE)).toEqual({
      eligible: false,
      reason: 'MISSING_PROFILE_OR_PREFERENCES',
    });

    prisma.user.findUnique.mockResolvedValueOnce(
      makeUserRecord(USER_A, {
        profile: {
          countryCode: 'BD',
          preferredLanguage: 'en',
          onboardingCompletedAt: null,
        },
      }),
    );
    expect(await service.evaluateUserEligibility(USER_A, REF_DATE)).toEqual({
      eligible: false,
      reason: 'ONBOARDING_INCOMPLETE',
    });

    prisma.user.findUnique.mockResolvedValueOnce(
      makeUserRecord(USER_A, { activeMatchSlot: { sessionId: 'some-session' } }),
    );
    expect(await service.evaluateUserEligibility(USER_A, REF_DATE)).toEqual({
      eligible: false,
      reason: 'ACTIVE_MATCH_SLOT_EXISTS',
    });
  });

  it('enforces exact 18+ UTC age, rejects future/invalid DOB, and enforces base consents', async () => {
    const { prisma, service } = makeMocks();

    // Exactly 18 today
    prisma.user.findUnique.mockResolvedValueOnce(
      makeUserRecord(USER_A, {
        privateAttributes: {
          ...makeUserRecord(USER_A).privateAttributes,
          dateOfBirth: new Date('2008-12-31T00:00:00.000Z'),
        },
      }),
    );
    const exact18 = await service.evaluateUserEligibility(USER_A, REF_DATE);
    expect(exact18.eligible).toBe(true);
    if (exact18.eligible) {
      expect(exact18.candidate.ageYears).toBe(18);
    }

    // 1 day under 18
    prisma.user.findUnique.mockResolvedValueOnce(
      makeUserRecord(USER_A, {
        privateAttributes: {
          ...makeUserRecord(USER_A).privateAttributes,
          dateOfBirth: new Date('2009-01-01T00:00:00.000Z'),
        },
      }),
    );
    expect(await service.evaluateUserEligibility(USER_A, REF_DATE)).toEqual({
      eligible: false,
      reason: 'UNDERAGE',
    });

    // Future DOB
    prisma.user.findUnique.mockResolvedValueOnce(
      makeUserRecord(USER_A, {
        privateAttributes: {
          ...makeUserRecord(USER_A).privateAttributes,
          dateOfBirth: new Date('2027-05-01T00:00:00.000Z'),
        },
      }),
    );
    expect(await service.evaluateUserEligibility(USER_A, REF_DATE)).toEqual({
      eligible: false,
      reason: 'INVALID_DATE_OF_BIRTH',
    });

    // Revoked TERMS consent
    prisma.user.findUnique.mockResolvedValueOnce(
      makeUserRecord(USER_A, {
        consents: baseConsents([{ consentType: 'TERMS', granted: false }]),
      }),
    );
    expect(await service.evaluateUserEligibility(USER_A, REF_DATE)).toEqual({
      eligible: false,
      reason: 'REQUIRED_CONSENT_MISSING',
    });
  });

  it('evaluates pair eligibility including self-match, blocks, and mutual preferences', async () => {
    const { prisma, blocks, service } = makeMocks();

    expect(await service.evaluatePairEligibility(USER_A, USER_A, REF_DATE)).toEqual({
      eligible: false,
      reason: 'SAME_USER',
    });

    prisma.user.findUnique
      .mockResolvedValueOnce(makeUserRecord(USER_A))
      .mockResolvedValueOnce(makeUserRecord(USER_B));
    blocks.isBlockedBetween.mockResolvedValueOnce(true);
    expect(await service.evaluatePairEligibility(USER_A, USER_B, REF_DATE)).toEqual({
      eligible: false,
      reason: 'BLOCKED',
    });

    prisma.user.findUnique
      .mockResolvedValueOnce(makeUserRecord(USER_A))
      .mockResolvedValueOnce(makeUserRecord(USER_B));
    blocks.isBlockedBetween.mockResolvedValueOnce(false);
    expect(await service.evaluatePairEligibility(USER_A, USER_B, REF_DATE)).toEqual({
      eligible: true,
    });
  });
});
