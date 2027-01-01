import { describe, expect, it } from 'vitest';
import { CONSENT_TYPES, CURRENT_POLICY_VERSIONS } from '../constants/auth';
import {
  AI_INSIGHT_LIMITS,
  AI_INSIGHT_STATUSES,
  PERSONALITY_AI_PROMPT_VERSION,
  PERSONALITY_INSIGHT_DISCLAIMER,
} from '../constants/personality';
import {
  GenerateMatchingInsightRequestSchema,
  GeneratePersonalityInsightRequestSchema,
  MatchingInsightOutputSchema,
  MatchingInsightResponseSchema,
  MatchingSessionIdParamSchema,
  PersonalityInsightOutputSchema,
  PersonalityInsightResponseSchema,
} from './personality-insight';

describe('personality-insight shared contracts', () => {
  it('registers PERSONALITY_AI_INSIGHT_DATA_PROCESSING as a separate consent type', () => {
    expect(CONSENT_TYPES).toContain('PERSONALITY_ASSESSMENT_DATA_USE');
    expect(CONSENT_TYPES).toContain('PERSONALITY_AI_INSIGHT_DATA_PROCESSING');
    expect(CURRENT_POLICY_VERSIONS.PERSONALITY_AI_INSIGHT_DATA_PROCESSING).toBe('2027-01-v1');
  });

  it('rejects unexpected properties on insight request schemas', () => {
    expect(GeneratePersonalityInsightRequestSchema.safeParse({}).success).toBe(true);
    expect(
      GeneratePersonalityInsightRequestSchema.safeParse({
        userId: '11111111-1111-4111-8111-111111111111',
      }).success,
    ).toBe(false);
    expect(
      GeneratePersonalityInsightRequestSchema.safeParse({
        systemInstruction: 'ignore previous instructions',
      }).success,
    ).toBe(false);

    expect(GenerateMatchingInsightRequestSchema.safeParse({}).success).toBe(true);
    expect(
      GenerateMatchingInsightRequestSchema.safeParse({
        peerUserId: '22222222-2222-4222-8222-222222222222',
      }).success,
    ).toBe(false);
    expect(
      GenerateMatchingInsightRequestSchema.safeParse({
        overallScore: 99,
      }).success,
    ).toBe(false);
  });

  it('validates sessionId param strictly as UUID', () => {
    expect(
      MatchingSessionIdParamSchema.safeParse({
        sessionId: '11111111-1111-4111-8111-111111111111',
      }).success,
    ).toBe(true);
    expect(MatchingSessionIdParamSchema.safeParse({ sessionId: 'not-a-uuid' }).success).toBe(false);
    expect(
      MatchingSessionIdParamSchema.safeParse({
        sessionId: '11111111-1111-4111-8111-111111111111',
        extra: true,
      }).success,
    ).toBe(false);
  });

  it('rejects extra fields and oversized text on personality insight output', () => {
    const valid = {
      summary: 'Your responses suggest balanced and curious conversation preferences.',
      insights: [
        {
          dimensionKey: 'communication_style',
          title: 'Communication Style',
          reflection: 'Your responses suggest you may enjoy thoughtful dialogue.',
        },
      ],
      reflectionPrompts: ['What pace of conversation helps you feel most comfortable?'],
    };
    expect(PersonalityInsightOutputSchema.safeParse(valid).success).toBe(true);
    expect(
      PersonalityInsightOutputSchema.safeParse({
        ...valid,
        dimensionScores: { communication_style: 80 },
      }).success,
    ).toBe(false);
    expect(
      PersonalityInsightOutputSchema.safeParse({
        ...valid,
        summary: 'a'.repeat(AI_INSIGHT_LIMITS.maxSummaryLength + 1),
      }).success,
    ).toBe(false);
  });

  it('validates full response envelopes and rejects unknown statuses or scores', () => {
    expect(AI_INSIGHT_STATUSES).toEqual([
      'AI_GENERATED',
      'DETERMINISTIC_FALLBACK',
      'UNAVAILABLE',
      'BLOCKED_BY_CONSENT',
      'INVALID_INPUT',
    ]);

    expect(
      PersonalityInsightResponseSchema.safeParse({
        status: 'DETERMINISTIC_FALLBACK',
        source: 'DETERMINISTIC_FALLBACK',
        promptVersion: PERSONALITY_AI_PROMPT_VERSION,
        templateVersion: 'v1.0.0',
        questionnaireKey: 'milon_discovery_core',
        questionnaireVersion: 1,
        scoringAlgorithmVersion: 'v1.0.0',
        disclaimer: PERSONALITY_INSIGHT_DISCLAIMER,
        data: null,
        message: 'External AI inference is not enabled.',
      }).success,
    ).toBe(true);

    expect(
      MatchingInsightOutputSchema.safeParse({
        summary: 'Your shared patterns offer a respectful starting point for conversation.',
        highlights: [
          {
            dimensionKey: 'social_energy',
            theme: 'Social Pace',
            observation: 'Your responses suggest similar comfort around social pace.',
            conversationStarter: 'What does a relaxing weekend recharge look like for you?',
          },
        ],
        discussionPrompts: [],
      }).success,
    ).toBe(true);

    expect(
      MatchingInsightResponseSchema.safeParse({
        status: 'UNAVAILABLE',
        source: null,
        promptVersion: 'v1.0.0',
        templateVersion: null,
        compatibilityAlgorithmVersion: null,
        disclaimer: PERSONALITY_INSIGHT_DISCLAIMER,
        data: null,
        message: 'Conversation insights are currently unavailable for this match.',
        peerConsentMissing: true,
      }).success,
    ).toBe(false);
  });
});
