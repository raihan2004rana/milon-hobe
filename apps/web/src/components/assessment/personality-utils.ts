import {
  AbandonAssessmentAttemptResponseSchema,
  AssessmentAttemptDetailResponseSchema,
  AssessmentAttemptProgressResponseSchema,
  AssessmentAttemptsOverviewResponseSchema,
  AssessmentAttemptSummarySchema,
  AssessmentResultSummarySchema,
  CompleteAssessmentAttemptResponseSchema,
  CurrentQuestionnaireResponseSchema,
  MatchingInsightResponseSchema,
  PersonalityInsightResponseSchema,
  SubmitAssessmentAnswerResponseSchema,
  type AbandonAssessmentAttemptResponse,
  type AiInsightSource,
  type AiInsightStatus,
  type AssessmentAttemptDetailResponse,
  type AssessmentAttemptProgressResponse,
  type AssessmentAttemptsOverviewResponse,
  type AssessmentAttemptSummaryDto,
  type AssessmentQuestionDto,
  type AssessmentResultSummaryDto,
  type CompleteAssessmentAttemptResponse,
  type CurrentQuestionnaireResponse,
  type MatchingInsightResponse,
  type PersonalityInsightResponse,
  type SavedAssessmentAnswerDto,
  type SubmitAssessmentAnswerRequest,
  type SubmitAssessmentAnswerResponse,
} from '@milon-hobe/shared';
import { ApiClientError } from '../../lib/api-client';

export interface ConsentLedgerEntry {
  consentType: string;
  policyVersion: string;
  granted: boolean;
  recordedAt: string;
}

export interface PersonalityConsentSnapshot {
  assessmentConsentGranted: boolean;
  assessmentPolicyVersion: string | null;
  aiInsightConsentGranted: boolean;
  aiInsightPolicyVersion: string | null;
}

export interface AnswerDraft {
  likertValue: number | null;
  selectedOptionId: string | null;
  selectedOptionIds: string[];
}

export const EMPTY_ANSWER_DRAFT: AnswerDraft = {
  likertValue: null,
  selectedOptionId: null,
  selectedOptionIds: [],
};

export const LIKERT_LABELS: ReadonlyArray<{ value: number; label: string }> = [
  { value: 1, label: 'Strongly disagree' },
  { value: 2, label: 'Disagree' },
  { value: 3, label: 'Neutral' },
  { value: 4, label: 'Agree' },
  { value: 5, label: 'Strongly agree' },
];

export const DIMENSION_DISPLAY_META: Readonly<
  Record<string, { label: string; description: string }>
> = {
  communication_style: {
    label: 'Communication Style',
    description:
      'Reflects how you tend to pace conversations, express ideas, and listen with others.',
  },
  social_energy: {
    label: 'Social Energy',
    description:
      'Reflects the balance you may prefer between lively social settings and quieter recharge time.',
  },
  curiosity_openness: {
    label: 'Curiosity & Openness',
    description:
      'Reflects how you balance familiar routines with exploring unfamiliar ideas and experiences.',
  },
  planning_structure: {
    label: 'Planning & Rhythm',
    description: 'Reflects whether you tend to lean toward clear plans or flexible spontaneity.',
  },
  empathy_collaboration: {
    label: 'Empathy & Collaboration',
    description:
      'Reflects how you balance independent perspective-taking with collaborative dialogue.',
  },
};

export function getDimensionMeta(dimensionKey: string): { label: string; description: string } {
  return (
    DIMENSION_DISPLAY_META[dimensionKey] ?? {
      label: dimensionKey
        .split('_')
        .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
        .join(' '),
      description: 'A non-clinical reflection area based on your questionnaire responses.',
    }
  );
}

/**
 * Converts a 0–100 reflection indicator into a neutral, non-clinical qualitative band label.
 * Never frames either end as better, worse, or diagnostic.
 */
export function getReflectionBandLabel(score: number): string {
  if (!Number.isFinite(score)) {
    return 'Unavailable';
  }
  if (score < 40) {
    return 'Leaning reflective / flexible';
  }
  if (score < 70) {
    return 'Balanced mix';
  }
  return 'Leaning expressive / structured';
}

export function getDimensionQualitativeLabel(dimensionKey: string, score: number): string {
  if (!Number.isFinite(score)) {
    return 'Unavailable';
  }
  const band = score < 40 ? 'low' : score < 70 ? 'mid' : 'high';
  switch (dimensionKey) {
    case 'communication_style':
      return band === 'low'
        ? 'Reflective pacing'
        : band === 'mid'
          ? 'Balanced pacing'
          : 'Expressive & direct';
    case 'social_energy':
      return band === 'low'
        ? 'Calm & smaller circles'
        : band === 'mid'
          ? 'Balanced rhythm'
          : 'Energized by social flow';
    case 'curiosity_openness':
      return band === 'low'
        ? 'Grounded & familiar'
        : band === 'mid'
          ? 'Balanced curiosity'
          : 'Exploratory & open';
    case 'planning_structure':
      return band === 'low'
        ? 'Flexible & spontaneous'
        : band === 'mid'
          ? 'Balanced structure'
          : 'Organized & planned';
    case 'empathy_collaboration':
      return band === 'low'
        ? 'Independent perspective'
        : band === 'mid'
          ? 'Balanced dialogue'
          : 'Collaborative & attuned';
    default:
      return getReflectionBandLabel(score);
  }
}

export interface InsightBadgeInfo {
  label: string;
  description: string;
  toneClass: string;
}

/**
 * Strictly distinguishes AI_GENERATED from DETERMINISTIC_FALLBACK and UNAVAILABLE.
 * Never labels deterministic templates as AI-generated.
 */
export function getInsightBadgeInfo(
  status: AiInsightStatus,
  source: AiInsightSource | null,
): InsightBadgeInfo {
  if (status === 'AI_GENERATED' && source === 'AI_GENERATED') {
    return {
      label: 'AI-generated reflection',
      description: 'Generated by an approved, configured external AI provider.',
      toneClass: 'border-[#DCD4F4] bg-[#F5F2FD] text-[#5B41B4]',
    };
  }
  if (status === 'DETERMINISTIC_FALLBACK' || source === 'DETERMINISTIC_FALLBACK') {
    return {
      label: 'Personalized reflection',
      description:
        'Generated using deterministic reflection templates (not generated by an external AI model).',
      toneClass: 'border-[#E6E6EF] bg-[#F8F8FC] text-[#4B4B60]',
    };
  }
  return {
    label: 'Unavailable',
    description: 'Reflection insights are currently unavailable.',
    toneClass: 'border-border-subtle bg-bg-secondary text-text-secondary',
  };
}

/**
 * Reads the latest consent state for each personality-related consent type independently.
 * Always defaults to false (NOT GRANTED) when absent.
 */
export function extractPersonalityConsents(
  entries: readonly ConsentLedgerEntry[],
): PersonalityConsentSnapshot {
  const sorted = [...entries].sort((a, b) => Date.parse(b.recordedAt) - Date.parse(a.recordedAt));
  const latestAssessment = sorted.find(
    (entry) => entry.consentType === 'PERSONALITY_ASSESSMENT_DATA_USE',
  );
  const latestAi = sorted.find(
    (entry) => entry.consentType === 'PERSONALITY_AI_INSIGHT_DATA_PROCESSING',
  );

  return {
    assessmentConsentGranted: latestAssessment?.granted === true,
    assessmentPolicyVersion: latestAssessment?.policyVersion ?? null,
    aiInsightConsentGranted: latestAi?.granted === true,
    aiInsightPolicyVersion: latestAi?.policyVersion ?? null,
  };
}

export function answerDtoToDraft(answer: SavedAssessmentAnswerDto | undefined): AnswerDraft {
  if (!answer) {
    return { ...EMPTY_ANSWER_DRAFT, selectedOptionIds: [] };
  }
  return {
    likertValue: answer.likertValue,
    selectedOptionId: answer.selectedOptionId,
    selectedOptionIds: [...answer.selectedOptionIds],
  };
}

export function draftMatchesSavedAnswer(
  question: AssessmentQuestionDto,
  draft: AnswerDraft,
  saved: SavedAssessmentAnswerDto | undefined,
): boolean {
  if (!saved) {
    return false;
  }
  if (question.questionType === 'LIKERT_5') {
    return draft.likertValue === saved.likertValue;
  }
  if (question.questionType === 'SINGLE_CHOICE') {
    return draft.selectedOptionId === saved.selectedOptionId;
  }
  if (draft.selectedOptionIds.length !== saved.selectedOptionIds.length) {
    return false;
  }
  const a = [...draft.selectedOptionIds].sort();
  const b = [...saved.selectedOptionIds].sort();
  return a.every((id, index) => id === b[index]);
}

/**
 * Validates a draft answer against actual backend question metadata (type, option IDs,
 * and minSelections / maxSelections) without hardcoding IDs or bounds.
 */
export function validateAnswerDraft(
  question: AssessmentQuestionDto,
  draft: AnswerDraft,
): { ok: true; payload: SubmitAssessmentAnswerRequest } | { ok: false; error: string } {
  const validOptionIds = new Set(question.options.map((opt) => opt.id));

  if (question.questionType === 'LIKERT_5') {
    if (
      draft.likertValue === null ||
      !Number.isInteger(draft.likertValue) ||
      draft.likertValue < 1 ||
      draft.likertValue > 5
    ) {
      return { ok: false, error: 'Please choose a response from 1 to 5 before saving.' };
    }
    return {
      ok: true,
      payload: {
        questionId: question.id,
        likertValue: draft.likertValue,
      },
    };
  }

  if (question.questionType === 'SINGLE_CHOICE') {
    if (!draft.selectedOptionId || !validOptionIds.has(draft.selectedOptionId)) {
      return { ok: false, error: 'Please select one valid option before saving.' };
    }
    return {
      ok: true,
      payload: {
        questionId: question.id,
        selectedOptionId: draft.selectedOptionId,
      },
    };
  }

  const unique = [...new Set(draft.selectedOptionIds)].filter((id) => validOptionIds.has(id));
  const minRequired = Math.max(1, question.minSelections);
  const maxAllowed = Math.max(
    minRequired,
    Math.min(question.maxSelections, question.options.length),
  );

  if (unique.length < minRequired) {
    return {
      ok: false,
      error: `Please select at least ${minRequired} ${minRequired === 1 ? 'option' : 'options'}.`,
    };
  }
  if (unique.length > maxAllowed) {
    return {
      ok: false,
      error: `Please select no more than ${maxAllowed} options.`,
    };
  }

  return {
    ok: true,
    payload: {
      questionId: question.id,
      selectedOptionIds: unique,
    },
  };
}

export function isMatchingInsightStateAllowed(state: string): boolean {
  return state === 'MATCH_FOUND' || state === 'ACCEPTED' || state === 'ACTIVE';
}

export function describePersonalityError(error: unknown): string {
  if (error instanceof ApiClientError) {
    switch (error.statusCode) {
      case 401:
        return 'Your session has expired. Please sign in again to continue.';
      case 403:
        return error.message || 'Active consent is required to perform this action.';
      case 404:
        return 'The requested assessment item was not found or is no longer available.';
      case 409:
        return error.message || 'This assessment has already changed state. Please refresh.';
      case 429:
        return 'Too many requests. Please wait a moment and try again.';
      default:
        return error.statusCode >= 500
          ? 'The personality service is temporarily unavailable. Please try again shortly.'
          : error.message;
    }
  }
  return 'Unable to reach the server. Check your connection and try again.';
}

export function parseCurrentQuestionnaire(raw: unknown): CurrentQuestionnaireResponse {
  const parsed = CurrentQuestionnaireResponseSchema.safeParse(raw);
  if (!parsed.success) {
    throw new Error('Received an unexpected questionnaire format.');
  }
  return parsed.data;
}

export function parseAttemptOverview(raw: unknown): AssessmentAttemptsOverviewResponse {
  const parsed = AssessmentAttemptsOverviewResponseSchema.safeParse(raw);
  if (!parsed.success) {
    throw new Error('Received an unexpected assessment overview format.');
  }
  return parsed.data;
}

export function parseAttemptSummary(raw: unknown): AssessmentAttemptSummaryDto {
  const parsed = AssessmentAttemptSummarySchema.safeParse(raw);
  if (!parsed.success) {
    throw new Error('Received an unexpected assessment attempt format.');
  }
  return parsed.data;
}

export function parseAttemptDetail(raw: unknown): AssessmentAttemptDetailResponse {
  const parsed = AssessmentAttemptDetailResponseSchema.safeParse(raw);
  if (!parsed.success) {
    throw new Error('Received an unexpected assessment detail format.');
  }
  return parsed.data;
}

export function parseAttemptProgress(raw: unknown): AssessmentAttemptProgressResponse {
  const parsed = AssessmentAttemptProgressResponseSchema.safeParse(raw);
  if (!parsed.success) {
    throw new Error('Received an unexpected assessment progress format.');
  }
  return parsed.data;
}

export function parseSubmitAnswerResponse(raw: unknown): SubmitAssessmentAnswerResponse {
  const parsed = SubmitAssessmentAnswerResponseSchema.safeParse(raw);
  if (!parsed.success) {
    throw new Error('Received an unexpected answer save response.');
  }
  return parsed.data;
}

export function parseCompleteAttemptResponse(raw: unknown): CompleteAssessmentAttemptResponse {
  const parsed = CompleteAssessmentAttemptResponseSchema.safeParse(raw);
  if (!parsed.success) {
    throw new Error('Received an unexpected completion response.');
  }
  return parsed.data;
}

export function parseAbandonAttemptResponse(raw: unknown): AbandonAssessmentAttemptResponse {
  const parsed = AbandonAssessmentAttemptResponseSchema.safeParse(raw);
  if (!parsed.success) {
    throw new Error('Received an unexpected abandon response.');
  }
  return parsed.data;
}

export function parseAssessmentResult(raw: unknown): AssessmentResultSummaryDto {
  const parsed = AssessmentResultSummarySchema.safeParse(raw);
  if (!parsed.success) {
    throw new Error('Received an unexpected assessment result format.');
  }
  return parsed.data;
}

export function parsePersonalityInsightResponse(raw: unknown): PersonalityInsightResponse {
  const parsed = PersonalityInsightResponseSchema.safeParse(raw);
  if (!parsed.success) {
    throw new Error('Received an unexpected insight response.');
  }
  return parsed.data;
}

export function parseMatchingInsightResponse(raw: unknown): MatchingInsightResponse {
  const parsed = MatchingInsightResponseSchema.safeParse(raw);
  if (!parsed.success) {
    throw new Error('Received an unexpected matching insight response.');
  }
  return parsed.data;
}
