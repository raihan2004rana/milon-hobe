import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { AiProvider } from './ai/ai-provider.interface';
import { AiProviderRegistry } from './ai/ai-provider.registry';
import { MatchingInsightService } from './matching-insight.service';

const USER_A = '11111111-1111-4111-8111-111111111111';
const USER_B = '22222222-2222-4222-8222-222222222222';
const OUTSIDER = '33333333-3333-4333-8333-333333333333';
const SESSION_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

function makeValidMatchingOutput() {
  return JSON.stringify({
    summary:
      'Your shared patterns offer a respectful starting point for getting to know each other.',
    highlights: [
      {
        dimensionKey: 'communication_style',
        theme: 'Conversation Rhythm',
        observation: 'Your responses suggest broadly similar preferences around sharing thoughts.',
        conversationStarter: 'Do you enjoy jumping into deeper topics or easing in slowly?',
      },
    ],
    discussionPrompts: ['What helps a conversation feel comfortable and respectful to you?'],
  });
}

function createHarness(options?: {
  status?: string;
  callerAiConsent?: boolean;
  callerAssessmentConsent?: boolean;
  peerAiConsent?: boolean;
  peerAssessmentConsent?: boolean;
  peerActive?: boolean;
  blocked?: boolean;
  compatibilityResult?: Record<string, unknown>;
  provider?: AiProvider;
  aiEnabled?: boolean;
  aiProviderId?: string;
}) {
  let blocked = options?.blocked ?? false;
  let peerAiConsent = options?.peerAiConsent ?? true;
  let sessionStatus = options?.status ?? 'ACTIVE';

  const prisma = {
    matchingSession: {
      findUnique: jest.fn().mockImplementation(async () => ({
        id: SESSION_ID,
        status: sessionStatus,
        userAId: USER_A,
        userBId: USER_B,
      })),
    },
    user: {
      findUnique: jest.fn().mockImplementation(async ({ where }: { where: { id: string } }) => {
        if (where.id === USER_B && options?.peerActive === false) {
          return { accountStatus: 'SUSPENDED', emailVerifiedAt: null, deletedAt: null };
        }
        return {
          accountStatus: 'ACTIVE',
          emailVerifiedAt: new Date('2026-12-01T00:00:00.000Z'),
          deletedAt: null,
        };
      }),
    },
    userConsent: {
      findFirst: jest
        .fn()
        .mockImplementation(
          async ({ where }: { where: { userId: string; consentType: string } }) => {
            if (where.userId === USER_A) {
              return {
                granted:
                  where.consentType === 'PERSONALITY_ASSESSMENT_DATA_USE'
                    ? (options?.callerAssessmentConsent ?? true)
                    : (options?.callerAiConsent ?? true),
              };
            }
            return {
              granted:
                where.consentType === 'PERSONALITY_ASSESSMENT_DATA_USE'
                  ? (options?.peerAssessmentConsent ?? true)
                  : peerAiConsent,
            };
          },
        ),
    },
  };

  const blocks = { isBlockedBetween: jest.fn().mockImplementation(async () => blocked) };
  const compatibilityService = {
    calculatePairCompatibility: jest.fn().mockResolvedValue(
      options?.compatibilityResult ?? {
        compatible: true,
        indicator: {
          compatibilityAlgorithmVersion: 'v1.0.0',
          personalityScoringAlgorithmVersion: 'v1.0.0',
          questionnaireKey: 'milon_discovery_core',
          questionnaireVersion: 1,
          overallScore: 81.25,
          dimensionSimilarities: {
            communication_style: 90,
            social_energy: 72,
            curiosity_openness: 82,
          },
          commonDimensionCount: 3,
          totalExpectedDimensions: 5,
          coveragePercentage: 60,
          disclaimer: 'Non-clinical disclaimer.',
        },
      },
    ),
  };

  const audit = { record: jest.fn().mockResolvedValue(undefined) };
  const config = {
    get: (key: string) => {
      const map: Record<string, unknown> = {
        AI_INSIGHTS_ENABLED: options?.aiEnabled ?? false,
        AI_PROVIDER: options?.aiProviderId ?? 'none',
        AI_TIMEOUT_MS: 200,
        AI_MAX_INPUT_CHARS: 4000,
        AI_MAX_OUTPUT_CHARS: 2500,
      };
      return map[key];
    },
  } as unknown as ConfigService;

  const registry = new AiProviderRegistry(config, options?.provider ? [options.provider] : []);
  const service = new MatchingInsightService(
    prisma as never,
    blocks as never,
    compatibilityService as never,
    registry,
    audit as never,
  );

  return {
    service,
    compatibilityService,
    audit,
    setBlocked: (v: boolean) => {
      blocked = v;
    },
    setPeerAiConsent: (v: boolean) => {
      peerAiConsent = v;
    },
    setSessionStatus: (v: string) => {
      sessionStatus = v;
    },
  };
}

describe('MatchingInsightService', () => {
  it('rejects non-participants, WAITING sessions, and terminal sessions with 404', async () => {
    const h1 = createHarness();
    await expect(h1.service.generateSessionMatchingInsight(OUTSIDER, SESSION_ID)).rejects.toThrow(
      NotFoundException,
    );

    const h2 = createHarness({ status: 'WAITING' });
    await expect(h2.service.generateSessionMatchingInsight(USER_A, SESSION_ID)).rejects.toThrow(
      NotFoundException,
    );

    const h3 = createHarness({ status: 'DISCONNECTED' });
    await expect(h3.service.generateSessionMatchingInsight(USER_A, SESSION_ID)).rejects.toThrow(
      NotFoundException,
    );
  });

  it('rejects caller missing their own AI consent with 403', async () => {
    const h = createHarness({ callerAiConsent: false });
    await expect(h.service.generateSessionMatchingInsight(USER_A, SESSION_ID)).rejects.toThrow(
      ForbiddenException,
    );
  });

  it('returns identical non-revealing UNAVAILABLE response for peer consent, block, inactive, version mismatch, or insufficient dimensions', async () => {
    const peerNoAi = await createHarness({
      peerAiConsent: false,
    }).service.generateSessionMatchingInsight(USER_A, SESSION_ID);
    const peerNoAssessment = await createHarness({
      peerAssessmentConsent: false,
    }).service.generateSessionMatchingInsight(USER_A, SESSION_ID);
    const blocked = await createHarness({ blocked: true }).service.generateSessionMatchingInsight(
      USER_A,
      SESSION_ID,
    );
    const inactive = await createHarness({
      peerActive: false,
    }).service.generateSessionMatchingInsight(USER_A, SESSION_ID);
    const insufficient = await createHarness({
      compatibilityResult: { compatible: false, reason: 'INSUFFICIENT_COMMON_DIMENSIONS' },
    }).service.generateSessionMatchingInsight(USER_A, SESSION_ID);
    const versionMismatch = await createHarness({
      compatibilityResult: { compatible: false, reason: 'INCOMPATIBLE_VERSION' },
    }).service.generateSessionMatchingInsight(USER_A, SESSION_ID);

    expect(peerNoAi.status).toBe('UNAVAILABLE');
    expect(peerNoAi.source).toBeNull();
    expect(peerNoAi.data).toBeNull();
    expect(peerNoAi).toEqual(peerNoAssessment);
    expect(peerNoAi).toEqual(blocked);
    expect(peerNoAi).toEqual(inactive);
    expect(peerNoAi).toEqual(insufficient);
    expect(peerNoAi).toEqual(versionMismatch);
  });

  it('reuses compatibility service unchanged and returns DETERMINISTIC_FALLBACK without numeric scores', async () => {
    const h = createHarness();
    const res = await h.service.generateSessionMatchingInsight(USER_A, SESSION_ID);
    expect(h.compatibilityService.calculatePairCompatibility).toHaveBeenCalledWith(USER_A, USER_B);
    expect(res.status).toBe('DETERMINISTIC_FALLBACK');
    expect(res.source).toBe('DETERMINISTIC_FALLBACK');
    expect(res.compatibilityAlgorithmVersion).toBe('v1.0.0');
    const json = JSON.stringify(res);
    expect(json).not.toContain('81.25');
    expect(json).not.toContain('90');
    expect(json).not.toContain(USER_B);
  });

  it('labels configured provider output AI_GENERATED and discards output on TOCTOU block or peer withdrawal', async () => {
    const generateStructuredJson = jest.fn().mockResolvedValue({
      rawText: makeValidMatchingOutput(),
      providerId: 'test_ai',
      model: 'test-v1',
    });
    const provider: AiProvider = {
      id: 'test_ai',
      model: 'test-v1',
      isExternal: true,
      isConfigured: () => true,
      generateStructuredJson,
    };
    const h = createHarness({ provider, aiEnabled: true, aiProviderId: 'test_ai' });
    const res = await h.service.generateSessionMatchingInsight(USER_A, SESSION_ID);
    expect(res.status).toBe('AI_GENERATED');
    expect(res.source).toBe('AI_GENERATED');
    expect(generateStructuredJson.mock.calls[0][0].untrustedDataPayload).not.toContain('81.25');
    expect(generateStructuredJson.mock.calls[0][0].untrustedDataPayload).not.toContain(USER_B);

    const raceBlock: AiProvider = {
      id: 'test_ai',
      model: 'test-v1',
      isExternal: true,
      isConfigured: () => true,
      generateStructuredJson: jest.fn().mockImplementation(async () => {
        hRace.setBlocked(true);
        return { rawText: makeValidMatchingOutput(), providerId: 'test_ai', model: 'test-v1' };
      }),
    };
    const hRace = createHarness({ provider: raceBlock, aiEnabled: true, aiProviderId: 'test_ai' });
    expect((await hRace.service.generateSessionMatchingInsight(USER_A, SESSION_ID)).status).toBe(
      'UNAVAILABLE',
    );

    const racePeerWithdraw: AiProvider = {
      id: 'test_ai',
      model: 'test-v1',
      isExternal: true,
      isConfigured: () => true,
      generateStructuredJson: jest.fn().mockImplementation(async () => {
        hWithdraw.setPeerAiConsent(false);
        return { rawText: makeValidMatchingOutput(), providerId: 'test_ai', model: 'test-v1' };
      }),
    };
    const hWithdraw = createHarness({
      provider: racePeerWithdraw,
      aiEnabled: true,
      aiProviderId: 'test_ai',
    });
    expect(
      (await hWithdraw.service.generateSessionMatchingInsight(USER_A, SESSION_ID)).status,
    ).toBe('UNAVAILABLE');
  });
});
