import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { AiProvider } from './ai/ai-provider.interface';
import { AiProviderRegistry } from './ai/ai-provider.registry';
import { PersonalityInsightService } from './personality-insight.service';

const USER_ID = '11111111-1111-4111-8111-111111111111';
const ATTEMPT_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

function makeValidProviderOutput() {
  return JSON.stringify({
    summary: 'Your responses suggest balanced communication and curious exploration preferences.',
    insights: [
      {
        dimensionKey: 'communication_style',
        title: 'Communication Style',
        reflection: 'Your responses suggest you may appreciate thoughtful dialogue.',
      },
    ],
    reflectionPrompts: ['What pace of conversation feels most comfortable for you?'],
  });
}

function createHarness(options?: {
  activeUser?: boolean;
  assessmentConsent?: boolean;
  aiConsent?: boolean;
  dimensionScores?: Record<string, number> | null;
  provider?: AiProvider;
  aiEnabled?: boolean;
  aiProviderId?: string;
}) {
  let assessmentGranted = options?.assessmentConsent ?? true;
  let aiGranted = options?.aiConsent ?? true;
  let accountActive = options?.activeUser ?? true;

  const prisma = {
    user: {
      findUnique: jest.fn().mockImplementation(async () =>
        accountActive
          ? {
              accountStatus: 'ACTIVE',
              emailVerifiedAt: new Date('2026-12-01T00:00:00.000Z'),
              deletedAt: null,
            }
          : {
              accountStatus: 'DELETED',
              emailVerifiedAt: new Date('2026-12-01T00:00:00.000Z'),
              deletedAt: new Date('2027-01-01T00:00:00.000Z'),
            },
      ),
    },
    userConsent: {
      findFirst: jest
        .fn()
        .mockImplementation(async ({ where }: { where: { consentType: string } }) => {
          if (where.consentType === 'PERSONALITY_ASSESSMENT_DATA_USE') {
            return { granted: assessmentGranted };
          }
          return { granted: aiGranted };
        }),
    },
    assessmentAttempt: {
      findFirst: jest.fn().mockResolvedValue(
        options?.dimensionScores === null
          ? null
          : {
              id: ATTEMPT_ID,
              questionnaireVersion: 1,
              questionnaire: { key: 'milon_discovery_core' },
              results: [
                {
                  algorithmVersion: 'v1.0.0',
                  dimensionScores: options?.dimensionScores ?? {
                    communication_style: 78,
                    social_energy: 52,
                    curiosity_openness: 88,
                  },
                },
              ],
            },
      ),
    },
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
  const service = new PersonalityInsightService(prisma as never, audit as never, registry);

  return {
    service,
    prisma,
    audit,
    setAssessmentConsent: (v: boolean) => {
      assessmentGranted = v;
    },
    setAiConsent: (v: boolean) => {
      aiGranted = v;
    },
    setAccountActive: (v: boolean) => {
      accountActive = v;
    },
  };
}

describe('PersonalityInsightService', () => {
  it('returns DETERMINISTIC_FALLBACK (never AI_GENERATED) when external AI is disabled', async () => {
    const h = createHarness();
    const res = await h.service.generateIndividualInsight(USER_ID, ATTEMPT_ID, '127.0.0.1');

    expect(res.status).toBe('DETERMINISTIC_FALLBACK');
    expect(res.source).toBe('DETERMINISTIC_FALLBACK');
    expect(res.templateVersion).toBe('v1.0.0');
    expect(res.data?.insights).toHaveLength(3);
    const json = JSON.stringify(res);
    expect(json).not.toContain('78');
    expect(json).not.toContain('52');
    expect(json).not.toContain('88');
    expect(json).not.toContain('dimensionScores');
    expect(h.audit.record).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'PERSONALITY_AI_INSIGHT_GENERATED',
        metadata: expect.objectContaining({ outcome: 'DETERMINISTIC_FALLBACK' }),
      }),
    );
  });

  it('blocks when PERSONALITY_AI_INSIGHT_DATA_PROCESSING consent is missing even if assessment consent exists', async () => {
    const h = createHarness({ assessmentConsent: true, aiConsent: false });
    await expect(h.service.generateIndividualInsight(USER_ID, ATTEMPT_ID)).rejects.toThrow(
      ForbiddenException,
    );
    expect(h.audit.record).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'PERSONALITY_AI_INSIGHT_CONSENT_DENIED',
        metadata: expect.objectContaining({
          consentType: 'PERSONALITY_AI_INSIGHT_DATA_PROCESSING',
        }),
      }),
    );
  });

  it('blocks when PERSONALITY_ASSESSMENT_DATA_USE consent is missing or account is inactive', async () => {
    const h1 = createHarness({ assessmentConsent: false, aiConsent: true });
    await expect(h1.service.generateIndividualInsight(USER_ID, ATTEMPT_ID)).rejects.toThrow(
      ForbiddenException,
    );

    const h2 = createHarness({ activeUser: false });
    await expect(h2.service.generateIndividualInsight(USER_ID, ATTEMPT_ID)).rejects.toThrow(
      ForbiddenException,
    );
  });

  it('throws 404 for missing or incomplete attempt and handles empty score maps as INVALID_INPUT', async () => {
    const missing = createHarness({ dimensionScores: null });
    await expect(missing.service.generateIndividualInsight(USER_ID, ATTEMPT_ID)).rejects.toThrow(
      NotFoundException,
    );

    const emptyScores = createHarness({ dimensionScores: {} });
    const res = await emptyScores.service.generateIndividualInsight(USER_ID, ATTEMPT_ID);
    expect(res.status).toBe('INVALID_INPUT');
    expect(res.source).toBeNull();
    expect(res.data).toBeNull();
  });

  it('uses configured provider, excludes raw scores/PII from payload, and labels valid output AI_GENERATED', async () => {
    const generateStructuredJson = jest.fn().mockResolvedValue({
      rawText: makeValidProviderOutput(),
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

    const res = await h.service.generateIndividualInsight(USER_ID, ATTEMPT_ID);
    expect(res.status).toBe('AI_GENERATED');
    expect(res.source).toBe('AI_GENERATED');
    expect(res.templateVersion).toBeNull();
    const sent = generateStructuredJson.mock.calls[0][0];
    expect(sent.untrustedDataPayload).not.toContain('78');
    expect(sent.untrustedDataPayload).not.toContain(USER_ID);
    expect(sent.untrustedDataPayload).not.toContain('gender');
    expect(sent.untrustedDataPayload).not.toContain('orientation');
    expect(sent.untrustedDataPayload).not.toContain('email');
  });

  it('falls back safely to DETERMINISTIC_FALLBACK on provider error, timeout, or invalid output', async () => {
    const failingProvider: AiProvider = {
      id: 'test_ai',
      model: 'test-v1',
      isExternal: true,
      isConfigured: () => true,
      generateStructuredJson: jest.fn().mockRejectedValue(new Error('secret key leaked sk-123456')),
    };
    const h1 = createHarness({
      provider: failingProvider,
      aiEnabled: true,
      aiProviderId: 'test_ai',
    });
    const r1 = await h1.service.generateIndividualInsight(USER_ID, ATTEMPT_ID);
    expect(r1.status).toBe('DETERMINISTIC_FALLBACK');
    expect(r1.source).toBe('DETERMINISTIC_FALLBACK');
    expect(JSON.stringify(r1)).not.toContain('sk-123456');

    const badOutputProvider: AiProvider = {
      id: 'test_ai',
      model: 'test-v1',
      isExternal: true,
      isConfigured: () => true,
      generateStructuredJson: jest.fn().mockResolvedValue({
        rawText: JSON.stringify({
          summary: 'You definitely have a psychiatric disorder <script>alert(1)</script>',
          insights: [],
          reflectionPrompts: [],
        }),
        providerId: 'test_ai',
        model: 'test-v1',
      }),
    };
    const h2 = createHarness({
      provider: badOutputProvider,
      aiEnabled: true,
      aiProviderId: 'test_ai',
    });
    const r2 = await h2.service.generateIndividualInsight(USER_ID, ATTEMPT_ID);
    expect(r2.status).toBe('DETERMINISTIC_FALLBACK');
    expect(r2.source).toBe('DETERMINISTIC_FALLBACK');
  });

  it('discards AI output when consent is withdrawn or account deactivated during processing (TOCTOU)', async () => {
    const provider: AiProvider = {
      id: 'test_ai',
      model: 'test-v1',
      isExternal: true,
      isConfigured: () => true,
      generateStructuredJson: jest.fn().mockImplementation(async () => {
        h.setAiConsent(false);
        return { rawText: makeValidProviderOutput(), providerId: 'test_ai', model: 'test-v1' };
      }),
    };
    const h = createHarness({ provider, aiEnabled: true, aiProviderId: 'test_ai' });
    await expect(h.service.generateIndividualInsight(USER_ID, ATTEMPT_ID)).rejects.toThrow(
      ForbiddenException,
    );

    const provider2: AiProvider = {
      id: 'test_ai',
      model: 'test-v1',
      isExternal: true,
      isConfigured: () => true,
      generateStructuredJson: jest.fn().mockImplementation(async () => {
        h2.setAccountActive(false);
        return { rawText: makeValidProviderOutput(), providerId: 'test_ai', model: 'test-v1' };
      }),
    };
    const h2 = createHarness({ provider: provider2, aiEnabled: true, aiProviderId: 'test_ai' });
    await expect(h2.service.generateIndividualInsight(USER_ID, ATTEMPT_ID)).rejects.toThrow(
      ForbiddenException,
    );
  });
});
