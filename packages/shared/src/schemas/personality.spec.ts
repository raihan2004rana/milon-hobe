import { describe, expect, it } from 'vitest';
import { isValidAssessmentAttemptTransition } from '../constants/personality';
import {
  AssessmentOptionSchema,
  AssessmentQuestionSchema,
  AssessmentResultSummarySchema,
  StartAssessmentAttemptRequestSchema,
  SubmitAssessmentAnswerRequestSchema,
} from './personality';

const UUID_1 = '11111111-1111-4111-8111-111111111111';
const UUID_2 = '22222222-2222-4222-8222-222222222222';
const UUID_3 = '33333333-3333-4333-8333-333333333333';

describe('personality assessment shared contracts', () => {
  it('enforces strict attempt lifecycle transitions (terminal states immutable)', () => {
    expect(isValidAssessmentAttemptTransition('IN_PROGRESS', 'COMPLETED')).toBe(true);
    expect(isValidAssessmentAttemptTransition('IN_PROGRESS', 'ABANDONED')).toBe(true);
    expect(isValidAssessmentAttemptTransition('COMPLETED', 'IN_PROGRESS')).toBe(false);
    expect(isValidAssessmentAttemptTransition('COMPLETED', 'ABANDONED')).toBe(false);
    expect(isValidAssessmentAttemptTransition('ABANDONED', 'COMPLETED')).toBe(false);
    expect(isValidAssessmentAttemptTransition('ABANDONED', 'IN_PROGRESS')).toBe(false);
  });

  it('rejects client-supplied userId, scoreValue, and unknown fields on attempt start and answers', () => {
    expect(StartAssessmentAttemptRequestSchema.safeParse({}).success).toBe(true);
    expect(StartAssessmentAttemptRequestSchema.safeParse({ questionnaireVersion: 1 }).success).toBe(
      true,
    );
    expect(StartAssessmentAttemptRequestSchema.safeParse({ questionnaireVersion: 0 }).success).toBe(
      false,
    );
    expect(StartAssessmentAttemptRequestSchema.safeParse({ userId: UUID_1 }).success).toBe(false);

    expect(
      SubmitAssessmentAnswerRequestSchema.safeParse({
        questionId: UUID_1,
        likertValue: 4,
        scoreValue: 999,
      }).success,
    ).toBe(false);
    expect(
      SubmitAssessmentAnswerRequestSchema.safeParse({
        questionId: UUID_1,
        likertValue: 4,
        userId: UUID_2,
      }).success,
    ).toBe(false);
  });

  it('requires exactly one valid answer payload shape and rejects duplicate multi-choice options', () => {
    expect(
      SubmitAssessmentAnswerRequestSchema.safeParse({ questionId: UUID_1, likertValue: 3 }).success,
    ).toBe(true);
    expect(
      SubmitAssessmentAnswerRequestSchema.safeParse({ questionId: UUID_1, likertValue: 6 }).success,
    ).toBe(false);
    expect(
      SubmitAssessmentAnswerRequestSchema.safeParse({
        questionId: UUID_1,
        selectedOptionId: UUID_2,
      }).success,
    ).toBe(true);
    expect(
      SubmitAssessmentAnswerRequestSchema.safeParse({
        questionId: UUID_1,
        selectedOptionIds: [UUID_2, UUID_3],
      }).success,
    ).toBe(true);

    // Zero payloads or multiple conflicting payloads rejected
    expect(SubmitAssessmentAnswerRequestSchema.safeParse({ questionId: UUID_1 }).success).toBe(
      false,
    );
    expect(
      SubmitAssessmentAnswerRequestSchema.safeParse({
        questionId: UUID_1,
        likertValue: 3,
        selectedOptionId: UUID_2,
      }).success,
    ).toBe(false);

    // Duplicate option IDs rejected
    expect(
      SubmitAssessmentAnswerRequestSchema.safeParse({
        questionId: UUID_1,
        selectedOptionIds: [UUID_2, UUID_2],
      }).success,
    ).toBe(false);
  });

  it('structurally excludes internal scoring weights from public-safe option/question DTOs', () => {
    expect(
      AssessmentOptionSchema.safeParse({
        id: UUID_1,
        optionKey: 'strongly_agree',
        label: 'Strongly agree',
        displayOrder: 5,
        scoreValue: 5,
      }).success,
    ).toBe(false);

    expect(
      AssessmentQuestionSchema.safeParse({
        id: UUID_1,
        questionKey: 'comm_01',
        dimensionKey: 'communication_style',
        prompt: 'I prefer thoughtful long messages over quick bursts.',
        questionType: 'LIKERT_5',
        displayOrder: 1,
        isRequired: true,
        minSelections: 1,
        maxSelections: 1,
        options: [],
        scoringWeight: 1.5,
      }).success,
    ).toBe(false);

    expect(
      AssessmentQuestionSchema.safeParse({
        id: UUID_1,
        questionKey: 'social_02',
        dimensionKey: 'social_energy',
        prompt: 'Pick up to 2 settings that feel natural to you.',
        questionType: 'MULTI_CHOICE',
        displayOrder: 4,
        isRequired: true,
        minSelections: 1,
        maxSelections: 2,
        options: [],
      }).success,
    ).toBe(true);
  });

  it('validates normalized result summary scores within 0..100 and rejects strict completion spoofing', () => {
    expect(
      AssessmentResultSummarySchema.safeParse({
        attemptId: UUID_1,
        questionnaireId: UUID_2,
        questionnaireKey: 'milon_discovery_core',
        questionnaireVersion: 1,
        algorithmVersion: 'v1.0.0',
        completedAt: '2027-01-01T00:00:00.000Z',
        calculatedAt: '2027-01-01T00:00:00.000Z',
        dimensionScores: { communication_style: 72.5, social_energy: 48 },
        disclaimer:
          'This reflection is for social discovery only and is not a clinical or diagnostic test.',
      }).success,
    ).toBe(true);

    expect(
      AssessmentResultSummarySchema.safeParse({
        attemptId: UUID_1,
        questionnaireId: UUID_2,
        questionnaireKey: 'milon_discovery_core',
        questionnaireVersion: 1,
        algorithmVersion: 'v1.0.0',
        completedAt: '2027-01-01T00:00:00.000Z',
        calculatedAt: '2027-01-01T00:00:00.000Z',
        dimensionScores: { communication_style: 150 },
        disclaimer:
          'This reflection is for social discovery only and is not a clinical or diagnostic test.',
      }).success,
    ).toBe(false);
  });
});
