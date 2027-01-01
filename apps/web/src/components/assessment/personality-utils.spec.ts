import { describe, expect, it } from 'vitest';
import type { AssessmentQuestionDto } from '@milon-hobe/shared';
import { ApiClientError } from '../../lib/api-client';
import {
  answerDtoToDraft,
  describePersonalityError,
  draftMatchesSavedAnswer,
  EMPTY_ANSWER_DRAFT,
  extractPersonalityConsents,
  getDimensionQualitativeLabel,
  getInsightBadgeInfo,
  isMatchingInsightStateAllowed,
  parseAssessmentResult,
  parseAttemptOverview,
  parseMatchingInsightResponse,
  parsePersonalityInsightResponse,
  validateAnswerDraft,
} from './personality-utils';

const OPT_A = '11111111-1111-4111-8111-111111111111';
const OPT_B = '22222222-2222-4222-8222-222222222222';
const OPT_C = '33333333-3333-4333-8333-333333333333';
const OPT_OTHER = '44444444-4444-4444-8444-444444444444';
const Q_ID = '55555555-5555-4555-8555-555555555555';

const likertQuestion: AssessmentQuestionDto = {
  id: Q_ID,
  questionKey: 'comm_01',
  dimensionKey: 'communication_style',
  prompt: 'I like talking through ideas early.',
  questionType: 'LIKERT_5',
  displayOrder: 1,
  isRequired: true,
  minSelections: 1,
  maxSelections: 5,
  options: [],
};

const singleChoiceQuestion: AssessmentQuestionDto = {
  id: Q_ID,
  questionKey: 'plan_01',
  dimensionKey: 'planning_structure',
  prompt: 'How do you plan a trip?',
  questionType: 'SINGLE_CHOICE',
  displayOrder: 2,
  isRequired: true,
  minSelections: 1,
  maxSelections: 1,
  options: [
    { id: OPT_A, optionKey: 'plan_early', label: 'Plan early', displayOrder: 1 },
    { id: OPT_B, optionKey: 'go_with_flow', label: 'Go with the flow', displayOrder: 2 },
  ],
};

const multiChoiceQuestion: AssessmentQuestionDto = {
  id: Q_ID,
  questionKey: 'social_02',
  dimensionKey: 'social_energy',
  prompt: 'Pick up to 2 recharging activities.',
  questionType: 'MULTI_CHOICE',
  displayOrder: 3,
  isRequired: false,
  minSelections: 1,
  maxSelections: 2,
  options: [
    { id: OPT_A, optionKey: 'reading', label: 'Reading', displayOrder: 1 },
    { id: OPT_B, optionKey: 'walk', label: 'Quiet walk', displayOrder: 2 },
    { id: OPT_C, optionKey: 'coffee', label: 'Coffee with a friend', displayOrder: 3 },
  ],
};

describe('personality-utils', () => {
  describe('validateAnswerDraft', () => {
    it('validates LIKERT_5 values within 1..5', () => {
      expect(validateAnswerDraft(likertQuestion, EMPTY_ANSWER_DRAFT).ok).toBe(false);
      expect(
        validateAnswerDraft(likertQuestion, { ...EMPTY_ANSWER_DRAFT, likertValue: 6 }).ok,
      ).toBe(false);
      expect(
        validateAnswerDraft(likertQuestion, { ...EMPTY_ANSWER_DRAFT, likertValue: 4 }),
      ).toEqual({
        ok: true,
        payload: { questionId: Q_ID, likertValue: 4 },
      });
    });

    it('validates SINGLE_CHOICE against valid question option IDs', () => {
      expect(
        validateAnswerDraft(singleChoiceQuestion, {
          ...EMPTY_ANSWER_DRAFT,
          selectedOptionId: OPT_OTHER,
        }).ok,
      ).toBe(false);
      expect(
        validateAnswerDraft(singleChoiceQuestion, {
          ...EMPTY_ANSWER_DRAFT,
          selectedOptionId: OPT_A,
        }),
      ).toEqual({
        ok: true,
        payload: { questionId: Q_ID, selectedOptionId: OPT_A },
      });
    });

    it('enforces actual MULTI_CHOICE minSelections and maxSelections bounds', () => {
      expect(validateAnswerDraft(multiChoiceQuestion, EMPTY_ANSWER_DRAFT).ok).toBe(false);
      expect(
        validateAnswerDraft(multiChoiceQuestion, {
          ...EMPTY_ANSWER_DRAFT,
          selectedOptionIds: [OPT_A, OPT_B, OPT_C],
        }).ok,
      ).toBe(false);
      expect(
        validateAnswerDraft(multiChoiceQuestion, {
          ...EMPTY_ANSWER_DRAFT,
          selectedOptionIds: [OPT_B, OPT_A],
        }),
      ).toEqual({
        ok: true,
        payload: { questionId: Q_ID, selectedOptionIds: [OPT_B, OPT_A] },
      });
    });

    it('detects unchanged MULTI_CHOICE answers regardless of selection order', () => {
      const saved = {
        questionId: Q_ID,
        questionKey: 'social_02',
        likertValue: null,
        selectedOptionId: null,
        selectedOptionIds: [OPT_A, OPT_B],
        answeredAt: '2027-01-01T00:00:00.000Z',
      };
      expect(draftMatchesSavedAnswer(multiChoiceQuestion, answerDtoToDraft(saved), saved)).toBe(
        true,
      );
      expect(
        draftMatchesSavedAnswer(
          multiChoiceQuestion,
          { ...EMPTY_ANSWER_DRAFT, selectedOptionIds: [OPT_B, OPT_A] },
          saved,
        ),
      ).toBe(true);
      expect(
        draftMatchesSavedAnswer(
          multiChoiceQuestion,
          { ...EMPTY_ANSWER_DRAFT, selectedOptionIds: [OPT_A, OPT_C] },
          saved,
        ),
      ).toBe(false);
    });
  });

  describe('extractPersonalityConsents', () => {
    it('defaults both consents to false (NOT GRANTED) when absent', () => {
      expect(extractPersonalityConsents([])).toEqual({
        assessmentConsentGranted: false,
        assessmentPolicyVersion: null,
        aiInsightConsentGranted: false,
        aiInsightPolicyVersion: null,
      });
    });

    it('keeps assessment consent strictly independent from AI insight consent and honors latest withdrawal', () => {
      const snapshot = extractPersonalityConsents([
        {
          consentType: 'PERSONALITY_ASSESSMENT_DATA_USE',
          policyVersion: '2027-01-v1',
          granted: true,
          recordedAt: '2027-01-01T01:00:00.000Z',
        },
        {
          consentType: 'PERSONALITY_AI_INSIGHT_DATA_PROCESSING',
          policyVersion: '2027-01-v1',
          granted: true,
          recordedAt: '2027-01-01T02:00:00.000Z',
        },
        {
          consentType: 'PERSONALITY_AI_INSIGHT_DATA_PROCESSING',
          policyVersion: '2027-01-v1',
          granted: false,
          recordedAt: '2027-01-01T03:00:00.000Z',
        },
      ]);

      expect(snapshot.assessmentConsentGranted).toBe(true);
      expect(snapshot.aiInsightConsentGranted).toBe(false);
    });
  });

  describe('insight badges and allowed matching states', () => {
    it('distinguishes AI_GENERATED from DETERMINISTIC_FALLBACK strictly', () => {
      const fallbackBadge = getInsightBadgeInfo('DETERMINISTIC_FALLBACK', 'DETERMINISTIC_FALLBACK');
      expect(fallbackBadge.label).toBe('Personalized reflection');
      expect(fallbackBadge.description).toContain('not generated by an external AI model');
      expect(fallbackBadge.label).not.toContain('AI-generated');

      const aiBadge = getInsightBadgeInfo('AI_GENERATED', 'AI_GENERATED');
      expect(aiBadge.label).toBe('AI-generated reflection');

      // Mismatched status/source never masquerades as AI_GENERATED
      const spoofed = getInsightBadgeInfo('AI_GENERATED', 'DETERMINISTIC_FALLBACK');
      expect(spoofed.label).not.toBe('AI-generated reflection');

      expect(getInsightBadgeInfo('UNAVAILABLE', null).label).toBe('Unavailable');
    });

    it('permits matching insights strictly in MATCH_FOUND, ACCEPTED, and ACTIVE states', () => {
      expect(isMatchingInsightStateAllowed('MATCH_FOUND')).toBe(true);
      expect(isMatchingInsightStateAllowed('ACCEPTED')).toBe(true);
      expect(isMatchingInsightStateAllowed('ACTIVE')).toBe(true);
      expect(isMatchingInsightStateAllowed('IDLE')).toBe(false);
      expect(isMatchingInsightStateAllowed('WAITING')).toBe(false);
      expect(isMatchingInsightStateAllowed('SKIPPED')).toBe(false);
      expect(isMatchingInsightStateAllowed('DISCONNECTED')).toBe(false);
    });
  });

  describe('strict Zod contract parsers and qualitative labels', () => {
    it('parses valid result and overview payloads and rejects unexpected private fields', () => {
      const validResult = {
        attemptId: Q_ID,
        questionnaireId: OPT_A,
        questionnaireKey: 'milon_discovery_core',
        questionnaireVersion: 1,
        algorithmVersion: 'v1.0.0',
        completedAt: '2027-01-01T00:00:00.000Z',
        calculatedAt: '2027-01-01T00:00:01.000Z',
        dimensionScores: { communication_style: 74.5 },
        disclaimer: 'Non-clinical personal reflection tool disclaimer text.',
      };
      expect(parseAssessmentResult(validResult).algorithmVersion).toBe('v1.0.0');
      expect(() =>
        parseAssessmentResult({ ...validResult, scoringWeight: 2, rawAnswers: [] }),
      ).toThrow();

      expect(parseAttemptOverview({ activeAttempt: null, latestCompletedAttempt: null })).toEqual({
        activeAttempt: null,
        latestCompletedAttempt: null,
      });
    });

    it('rejects unexpected peer consent leakage inside insight responses', () => {
      const validMatching = {
        status: 'UNAVAILABLE',
        source: null,
        promptVersion: 'v1.0.0',
        templateVersion: null,
        compatibilityAlgorithmVersion: null,
        disclaimer: 'These optional conversation notes highlight broad patterns only.',
        data: null,
        message: 'Conversation insights are currently unavailable for this match.',
      };
      expect(parseMatchingInsightResponse(validMatching).status).toBe('UNAVAILABLE');
      expect(() =>
        parseMatchingInsightResponse({ ...validMatching, peerConsentMissing: true }),
      ).toThrow();

      expect(() =>
        parsePersonalityInsightResponse({
          status: 'DETERMINISTIC_FALLBACK',
          source: 'DETERMINISTIC_FALLBACK',
          promptVersion: 'v1.0.0',
          templateVersion: 'v1.0.0',
          questionnaireKey: 'milon_discovery_core',
          questionnaireVersion: 1,
          scoringAlgorithmVersion: 'v1.0.0',
          disclaimer: 'These optional reflections are non-clinical only.',
          data: null,
          message: 'Template fallback.',
          dimensionScores: { communication_style: 88 },
        }),
      ).toThrow();
    });

    it('maps qualitative labels and API errors neutrally', () => {
      expect(getDimensionQualitativeLabel('communication_style', 20)).toBe('Reflective pacing');
      expect(getDimensionQualitativeLabel('social_energy', 55)).toBe('Balanced rhythm');
      expect(getDimensionQualitativeLabel('planning_structure', 85)).toBe('Organized & planned');
      expect(describePersonalityError(new ApiClientError(401, 'Unauthorized'))).toContain(
        'session has expired',
      );
      expect(describePersonalityError(new Error('network'))).toContain('Check your connection');
    });
  });
});
