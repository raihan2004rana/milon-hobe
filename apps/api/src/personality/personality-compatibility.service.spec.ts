import { PersonalityCompatibilityService } from './personality-compatibility.service';

const USER_A = '11111111-1111-4111-8111-111111111111';
const USER_B = '22222222-2222-4222-8222-222222222222';

function makeUserSnapshot(overrides: Record<string, unknown> = {}) {
  return {
    accountStatus: 'ACTIVE',
    emailVerifiedAt: new Date('2026-12-01T00:00:00.000Z'),
    deletedAt: null,
    privateAttributes: {
      dateOfBirth: new Date('1996-05-10T00:00:00.000Z'),
      isAdultVerified: true,
    },
    consents: [{ granted: true }],
    assessmentResults: [
      {
        questionnaireVersion: 1,
        algorithmVersion: 'v1.0.0',
        dimensionScores: {
          communication_style: 80,
          social_energy: 60,
          curiosity_openness: 90,
          planning_structure: 50,
          empathy_collaboration: 70,
        },
        questionnaire: { key: 'milon_discovery_core' },
      },
    ],
    ...overrides,
  };
}

function createHarness() {
  const prisma = { user: { findUnique: jest.fn() } };
  const blocks = { isBlockedBetween: jest.fn().mockResolvedValue(false) };
  const service = new PersonalityCompatibilityService(prisma as never, blocks as never);
  return { service, prisma, blocks };
}

describe('PersonalityCompatibilityService (internal-only)', () => {
  const refDate = new Date('2027-01-01T00:00:00.000Z');

  it('rejects identical or invalid user IDs without querying DB', async () => {
    const h = createHarness();
    expect(await h.service.calculatePairCompatibility(USER_A, USER_A, refDate)).toEqual({
      compatible: false,
      reason: 'SAME_USER',
    });
    expect(await h.service.calculatePairCompatibility('bad', USER_B, refDate)).toEqual({
      compatible: false,
      reason: 'INVALID_USER_ID',
    });
    expect(h.prisma.user.findUnique).not.toHaveBeenCalled();
  });

  it('rejects blocked pairs via BlocksService', async () => {
    const h = createHarness();
    h.blocks.isBlockedBetween.mockResolvedValueOnce(true);
    h.prisma.user.findUnique
      .mockResolvedValueOnce(makeUserSnapshot())
      .mockResolvedValueOnce(makeUserSnapshot());
    expect(await h.service.calculatePairCompatibility(USER_A, USER_B, refDate)).toEqual({
      compatible: false,
      reason: 'BLOCKED',
    });
  });

  it('rejects underage / inactive users and missing consent for EITHER participant', async () => {
    const h = createHarness();
    h.prisma.user.findUnique
      .mockResolvedValueOnce(
        makeUserSnapshot({
          privateAttributes: {
            dateOfBirth: new Date('2012-01-01T00:00:00.000Z'),
            isAdultVerified: false,
          },
        }),
      )
      .mockResolvedValueOnce(makeUserSnapshot());
    expect(await h.service.calculatePairCompatibility(USER_A, USER_B, refDate)).toEqual({
      compatible: false,
      reason: 'USER_A_INELIGIBLE',
    });

    h.prisma.user.findUnique
      .mockResolvedValueOnce(makeUserSnapshot())
      .mockResolvedValueOnce(makeUserSnapshot({ consents: [{ granted: false }] }));
    expect(await h.service.calculatePairCompatibility(USER_A, USER_B, refDate)).toEqual({
      compatible: false,
      reason: 'USER_B_CONSENT_MISSING',
    });
  });

  it('rejects missing completed assessment results and incompatible versions', async () => {
    const h = createHarness();
    h.prisma.user.findUnique
      .mockResolvedValueOnce(makeUserSnapshot({ assessmentResults: [] }))
      .mockResolvedValueOnce(makeUserSnapshot());
    expect(await h.service.calculatePairCompatibility(USER_A, USER_B, refDate)).toEqual({
      compatible: false,
      reason: 'USER_A_RESULT_MISSING',
    });

    h.prisma.user.findUnique.mockResolvedValueOnce(makeUserSnapshot()).mockResolvedValueOnce(
      makeUserSnapshot({
        assessmentResults: [
          {
            questionnaireVersion: 2,
            algorithmVersion: 'v1.0.0',
            dimensionScores: { communication_style: 80, social_energy: 60, curiosity_openness: 90 },
            questionnaire: { key: 'milon_discovery_core' },
          },
        ],
      }),
    );
    expect(await h.service.calculatePairCompatibility(USER_A, USER_B, refDate)).toEqual({
      compatible: false,
      reason: 'INCOMPATIBLE_VERSION',
    });
  });

  it('computes ephemeral indicator selecting only minimal non-sensitive fields and zero raw scores in output', async () => {
    const h = createHarness();
    h.prisma.user.findUnique
      .mockResolvedValueOnce(makeUserSnapshot())
      .mockResolvedValueOnce(makeUserSnapshot());

    const res = await h.service.calculatePairCompatibility(USER_A, USER_B, refDate);
    expect(res.compatible).toBe(true);
    if (res.compatible) {
      expect(res.indicator.overallScore).toBe(100);
      expect(res.indicator.commonDimensionCount).toBe(5);
      expect(JSON.stringify(res.indicator)).not.toContain('dimensionScores');
      expect(JSON.stringify(res.indicator)).not.toContain('genderIdentity');
    }

    const selectArg = h.prisma.user.findUnique.mock.calls[0]?.[0]?.select;
    expect(JSON.stringify(selectArg)).not.toContain('genderIdentity');
    expect(JSON.stringify(selectArg)).not.toContain('sexualOrientation');
    expect(JSON.stringify(selectArg)).not.toContain('"email":');
    expect(JSON.stringify(selectArg)).not.toContain('assessmentAnswers');
  });
});
