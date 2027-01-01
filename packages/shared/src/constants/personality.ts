export const ASSESSMENT_QUESTIONNAIRE_STATUSES = ['DRAFT', 'PUBLISHED', 'RETIRED'] as const;
export type AssessmentQuestionnaireStatus = (typeof ASSESSMENT_QUESTIONNAIRE_STATUSES)[number];

export const ASSESSMENT_QUESTION_TYPES = ['LIKERT_5', 'SINGLE_CHOICE', 'MULTI_CHOICE'] as const;
export type AssessmentQuestionType = (typeof ASSESSMENT_QUESTION_TYPES)[number];

export const ASSESSMENT_ATTEMPT_STATUSES = ['IN_PROGRESS', 'COMPLETED', 'ABANDONED'] as const;
export type AssessmentAttemptStatus = (typeof ASSESSMENT_ATTEMPT_STATUSES)[number];

export const ASSESSMENT_LIMITS = {
  dimensionKeyMaxLength: 50,
  questionKeyMaxLength: 60,
  optionKeyMaxLength: 60,
  algorithmVersionMaxLength: 32,
  maxMultiChoiceSelections: 5,
  likertMin: 1,
  likertMax: 5,
} as const;

export const ASSESSMENT_KEY_REGEX = /^[a-z][a-z0-9_]{1,59}$/;

/**
 * Validated forward-only state transitions for user assessment attempts.
 * COMPLETED and ABANDONED are terminal to preserve historical assessment records.
 */
export const VALID_ASSESSMENT_ATTEMPT_TRANSITIONS: Record<
  AssessmentAttemptStatus,
  readonly AssessmentAttemptStatus[]
> = {
  IN_PROGRESS: ['COMPLETED', 'ABANDONED'],
  COMPLETED: [],
  ABANDONED: [],
};

export function isValidAssessmentAttemptTransition(
  from: AssessmentAttemptStatus,
  to: AssessmentAttemptStatus,
): boolean {
  return VALID_ASSESSMENT_ATTEMPT_TRANSITIONS[from].includes(to);
}

/**
 * Core non-clinical personality questionnaire metadata identifier.
 */
export const CORE_PERSONALITY_QUESTIONNAIRE_KEY = 'milon_discovery_core';

/**
 * Centrally managed version identifier for the deterministic personality scoring algorithm.
 * Persisted with every AssessmentResult so historical scores remain immutable across future updates.
 */
export const PERSONALITY_SCORING_ALGORITHM_VERSION = 'v1.0.0';

/**
 * Separate centrally managed version identifier for pairwise personality compatibility calculation.
 * Never conflated with PERSONALITY_SCORING_ALGORITHM_VERSION.
 */
export const PERSONALITY_COMPATIBILITY_ALGORITHM_VERSION = 'v1.0.0';

export const CORE_PERSONALITY_DIMENSIONS = [
  'communication_style',
  'social_energy',
  'curiosity_openness',
  'planning_structure',
  'empathy_collaboration',
] as const;
export type CorePersonalityDimensionKey = (typeof CORE_PERSONALITY_DIMENSIONS)[number];

/**
 * Initial trusted server-side compatibility configuration.
 * Equal positive weights avoid unvalidated psychological bias across the five core dimensions.
 * Requires at least 3 of 5 shared dimensions (60% coverage) before returning an overall indicator.
 */
export const PERSONALITY_COMPATIBILITY_CONFIG_V1 = {
  algorithmVersion: PERSONALITY_COMPATIBILITY_ALGORITHM_VERSION,
  minCommonDimensions: 3,
  dimensionWeights: {
    communication_style: 1.0,
    social_energy: 1.0,
    curiosity_openness: 1.0,
    planning_structure: 1.0,
    empathy_collaboration: 1.0,
  },
} as const;

export const PERSONALITY_DISCLAIMER =
  'This reflection is a non-clinical personal reflection tool designed solely for social discovery on Milon Hobe. It is not a psychological or psychiatric assessment, does not diagnose any condition or personality disorder, does not prove compatibility, and never guarantees relationship success.';

export const COMPATIBILITY_DISCLAIMER =
  'This similarity indicator compares questionnaire-derived reflection responses only. Similarity is not the same as interpersonal compatibility, is not scientifically validated, does not diagnose or evaluate either person, and never predicts or guarantees relationship success.';

// ============================================================================
// Phase 05 Step 5 — AI-Assisted Explanatory Insights (Optional, Ephemeral)
// ============================================================================

export const AI_INSIGHT_SOURCES = ['AI_GENERATED', 'DETERMINISTIC_FALLBACK'] as const;
export type AiInsightSource = (typeof AI_INSIGHT_SOURCES)[number];

export const AI_INSIGHT_STATUSES = [
  'AI_GENERATED',
  'DETERMINISTIC_FALLBACK',
  'UNAVAILABLE',
  'BLOCKED_BY_CONSENT',
  'INVALID_INPUT',
] as const;
export type AiInsightStatus = (typeof AI_INSIGHT_STATUSES)[number];

export const PERSONALITY_QUALITATIVE_BANDS = ['LEANING_LOW', 'BALANCED', 'LEANING_HIGH'] as const;
export type PersonalityQualitativeBand = (typeof PERSONALITY_QUALITATIVE_BANDS)[number];

export const MATCHING_SIMILARITY_BANDS = [
  'EXPLORE_DIFFERENCES',
  'COMPLEMENTARY_BALANCE',
  'STRONG_OVERLAP',
] as const;
export type MatchingSimilarityBand = (typeof MATCHING_SIMILARITY_BANDS)[number];

export const PERSONALITY_AI_PROMPT_VERSION = 'v1.0.0';
export const MATCHING_AI_PROMPT_VERSION = 'v1.0.0';
export const DETERMINISTIC_FALLBACK_VERSION = 'v1.0.0';

export const AI_INSIGHT_LIMITS = {
  maxSummaryLength: 400,
  maxTitleLength: 80,
  maxReflectionLength: 320,
  maxPromptLength: 200,
  maxMessageLength: 240,
  maxPersonalityItems: 5,
  maxMatchingHighlights: 5,
  maxDiscussionPrompts: 3,
  maxTotalOutputChars: 2500,
  maxInputChars: 4000,
} as const;

export const PERSONALITY_INSIGHT_DISCLAIMER =
  'These optional reflections are non-clinical, exploratory interpretations based only on broad response patterns. They are not scientific diagnoses, do not define who you are, and never guarantee relationship outcomes.';

export const MATCHING_INSIGHT_DISCLAIMER =
  'These optional conversation notes highlight broad shared and complementary questionnaire patterns only. They do not predict relationship success, do not rank either person, and are not private profile disclosures.';

export const PERSONALITY_AI_PROCESSING_POLICY_SUMMARY =
  'When you explicitly opt in to PERSONALITY_AI_INSIGHT_DATA_PROCESSING, Milon Hobe may generate ephemeral, non-clinical explanatory reflections from broad qualitative bands of your completed assessment. Raw answers, exact scores, email, birth date, gender identity, and sexual orientation are never included. External AI inference is disabled by default; when unavailable, clearly labeled deterministic templates are used. You may withdraw this consent at any time.';
