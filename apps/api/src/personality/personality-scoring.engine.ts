import {
  ASSESSMENT_LIMITS,
  PERSONALITY_SCORING_ALGORITHM_VERSION,
  type AssessmentQuestionType,
} from '@milon-hobe/shared';

export interface ScorableOption {
  id: string;
  scoreValue: number;
}

export interface ScorableQuestion {
  id: string;
  questionKey: string;
  dimensionKey: string;
  questionType: AssessmentQuestionType;
  isRequired: boolean;
  isActive: boolean;
  scoringWeight: number;
  reverseScored: boolean;
  minSelections: number;
  maxSelections: number;
  options: ScorableOption[];
}

export interface StoredAnswerForScoring {
  questionId: string;
  likertValue: number | null;
  selectedOptionId: string | null;
  selectedOptionIds: string[];
}

export interface ScoringCalculationResult {
  algorithmVersion: string;
  dimensionScores: Record<string, number>;
  scoredQuestionCount: number;
  skippedOptionalCount: number;
}

export class IncompleteAssessmentError extends Error {
  constructor(public readonly missingQuestionKeys: string[]) {
    super(`Assessment is incomplete: ${missingQuestionKeys.length} required question(s) missing`);
    this.name = 'IncompleteAssessmentError';
  }
}

export class InvalidScoringConfigurationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidScoringConfigurationError';
  }
}

export class InvalidAnswerForScoringError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidAnswerForScoringError';
  }
}

function roundToTwoDecimals(value: number): number {
  return Math.round(value * 100) / 100;
}

function assertFiniteNumber(value: number, label: string): void {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new InvalidScoringConfigurationError(`Invalid non-finite ${label}`);
  }
}

/**
 * Pure, deterministic, non-clinical personality scoring engine (algorithm v1.0.0).
 *
 * Guarantees:
 * - Zero randomness, zero population statistics, zero cross-user normalization.
 * - Zero sensitive identity inputs (gender identity, sexual orientation, ethnicity, religion).
 * - Never trusts client-supplied scores, weights, or algorithm versions.
 * - Each question is counted at most once.
 * - Unanswered optional questions are excluded (never substituted with 0).
 * - Missing required answers fail loudly (IncompleteAssessmentError).
 * - Dimensions with zero valid answered evidence are omitted (never fabricated as 0 or 50).
 *
 * Scoring rules:
 * - LIKERT_5: integer 1..5; reverseScored applies (6 - value); bounds [1, 5].
 * - SINGLE_CHOICE: selected option's scoreValue; reverseScored applies (min + max - value); bounds [min, max].
 * - MULTI_CHOICE: arithmetic mean of selected unique options' scoreValues (so selecting more options
 *   never artificially inflates score); reverseScored applies (min + max - mean); bounds [min, max].
 *
 * Normalization per dimension:
 *   normalized = (sum(weight * (raw - min)) / sum(weight * (max - min))) * 100
 * Rounded deterministically to 2 decimal places. Rejects invalid boundaries instead of clipping.
 */
export function scoreAssessmentAttempt(
  questions: readonly ScorableQuestion[],
  answers: readonly StoredAnswerForScoring[],
  algorithmVersion: string = PERSONALITY_SCORING_ALGORITHM_VERSION,
): ScoringCalculationResult {
  if (!algorithmVersion || algorithmVersion.trim().length === 0) {
    throw new InvalidScoringConfigurationError('Scoring algorithm version is required');
  }

  const seenQuestionIds = new Set<string>();
  const activeQuestions: ScorableQuestion[] = [];
  for (const q of questions) {
    if (seenQuestionIds.has(q.id)) {
      throw new InvalidScoringConfigurationError(
        `Duplicate question identifier in scoring configuration: ${q.id}`,
      );
    }
    seenQuestionIds.add(q.id);
    if (q.isActive) {
      activeQuestions.push(q);
    }
  }

  // Index answers strictly one-per-question; ignore answers for unknown/inactive questions.
  const answerByQuestionId = new Map<string, StoredAnswerForScoring>();
  for (const ans of answers) {
    if (answerByQuestionId.has(ans.questionId)) {
      throw new InvalidAnswerForScoringError(
        `Duplicate stored answer detected for question ${ans.questionId}`,
      );
    }
    answerByQuestionId.set(ans.questionId, ans);
  }

  // Check required completeness before computing any dimension scores.
  const missingRequiredKeys: string[] = [];
  for (const q of activeQuestions) {
    if (q.isRequired && !answerByQuestionId.has(q.id)) {
      missingRequiredKeys.push(q.questionKey);
    }
  }
  if (missingRequiredKeys.length > 0) {
    throw new IncompleteAssessmentError(missingRequiredKeys);
  }

  const dimAgg = new Map<string, { weightedActual: number; weightedRange: number }>();
  let scoredQuestionCount = 0;
  let skippedOptionalCount = 0;

  for (const q of activeQuestions) {
    assertFiniteNumber(q.scoringWeight, `scoringWeight for ${q.questionKey}`);
    if (q.scoringWeight <= 0) {
      throw new InvalidScoringConfigurationError(
        `scoringWeight must be strictly positive for ${q.questionKey}`,
      );
    }

    const ans = answerByQuestionId.get(q.id);
    if (!ans) {
      // Optional unanswered question: explicitly excluded from numerator and denominator.
      skippedOptionalCount += 1;
      continue;
    }

    let minScore: number;
    let maxScore: number;
    let rawScore: number;

    if (q.questionType === 'LIKERT_5') {
      minScore = ASSESSMENT_LIMITS.likertMin;
      maxScore = ASSESSMENT_LIMITS.likertMax;
      if (
        ans.likertValue === null ||
        !Number.isInteger(ans.likertValue) ||
        ans.likertValue < minScore ||
        ans.likertValue > maxScore
      ) {
        throw new InvalidAnswerForScoringError(
          `Invalid LIKERT_5 answer for question ${q.questionKey}`,
        );
      }
      rawScore = q.reverseScored ? minScore + maxScore - ans.likertValue : ans.likertValue;
    } else if (q.questionType === 'SINGLE_CHOICE') {
      if (q.options.length < 2) {
        throw new InvalidScoringConfigurationError(
          `SINGLE_CHOICE question ${q.questionKey} requires at least 2 options`,
        );
      }
      const optionMap = new Map<string, number>();
      let minOpt = Number.POSITIVE_INFINITY;
      let maxOpt = Number.NEGATIVE_INFINITY;
      for (const opt of q.options) {
        assertFiniteNumber(opt.scoreValue, `option scoreValue for ${q.questionKey}`);
        optionMap.set(opt.id, opt.scoreValue);
        if (opt.scoreValue < minOpt) minOpt = opt.scoreValue;
        if (opt.scoreValue > maxOpt) maxOpt = opt.scoreValue;
      }
      if (maxOpt <= minOpt) {
        throw new InvalidScoringConfigurationError(
          `Invalid scoring boundary (max <= min) for question ${q.questionKey}`,
        );
      }
      if (!ans.selectedOptionId || !optionMap.has(ans.selectedOptionId)) {
        throw new InvalidAnswerForScoringError(
          `Selected option does not belong to question ${q.questionKey}`,
        );
      }
      minScore = minOpt;
      maxScore = maxOpt;
      const baseValue = optionMap.get(ans.selectedOptionId)!;
      rawScore = q.reverseScored ? minScore + maxScore - baseValue : baseValue;
    } else {
      // MULTI_CHOICE: arithmetic mean of selected unique options avoids rewarding selection count.
      if (q.options.length < 2) {
        throw new InvalidScoringConfigurationError(
          `MULTI_CHOICE question ${q.questionKey} requires at least 2 options`,
        );
      }
      const optionMap = new Map<string, number>();
      let minOpt = Number.POSITIVE_INFINITY;
      let maxOpt = Number.NEGATIVE_INFINITY;
      for (const opt of q.options) {
        assertFiniteNumber(opt.scoreValue, `option scoreValue for ${q.questionKey}`);
        optionMap.set(opt.id, opt.scoreValue);
        if (opt.scoreValue < minOpt) minOpt = opt.scoreValue;
        if (opt.scoreValue > maxOpt) maxOpt = opt.scoreValue;
      }
      if (maxOpt <= minOpt) {
        throw new InvalidScoringConfigurationError(
          `Invalid scoring boundary (max <= min) for question ${q.questionKey}`,
        );
      }

      const uniqueSelected = new Set(ans.selectedOptionIds);
      if (
        uniqueSelected.size === 0 ||
        uniqueSelected.size !== ans.selectedOptionIds.length ||
        ans.selectedOptionIds.length < Math.max(1, q.minSelections) ||
        ans.selectedOptionIds.length >
          Math.min(q.maxSelections, ASSESSMENT_LIMITS.maxMultiChoiceSelections, q.options.length)
      ) {
        throw new InvalidAnswerForScoringError(
          `Invalid MULTI_CHOICE selection count or duplicates for question ${q.questionKey}`,
        );
      }

      let sum = 0;
      for (const optId of ans.selectedOptionIds) {
        const val = optionMap.get(optId);
        if (val === undefined) {
          throw new InvalidAnswerForScoringError(
            `Selected option does not belong to question ${q.questionKey}`,
          );
        }
        sum += val;
      }

      minScore = minOpt;
      maxScore = maxOpt;
      const meanValue = sum / ans.selectedOptionIds.length;
      rawScore = q.reverseScored ? minScore + maxScore - meanValue : meanValue;
    }

    const range = maxScore - minScore;
    if (!Number.isFinite(range) || range <= 0) {
      throw new InvalidScoringConfigurationError(
        `Invalid scoring range for question ${q.questionKey}`,
      );
    }
    if (!Number.isFinite(rawScore) || rawScore < minScore || rawScore > maxScore) {
      throw new InvalidScoringConfigurationError(
        `Computed score out of theoretical bounds for question ${q.questionKey}`,
      );
    }

    const prev = dimAgg.get(q.dimensionKey) ?? { weightedActual: 0, weightedRange: 0 };
    dimAgg.set(q.dimensionKey, {
      weightedActual: prev.weightedActual + q.scoringWeight * (rawScore - minScore),
      weightedRange: prev.weightedRange + q.scoringWeight * range,
    });
    scoredQuestionCount += 1;
  }

  // Deterministic sorted dimension key order; omit dimensions with zero valid scoring evidence.
  const dimensionScores: Record<string, number> = {};
  const sortedDimKeys = [...dimAgg.keys()].sort();
  for (const dimKey of sortedDimKeys) {
    const entry = dimAgg.get(dimKey)!;
    if (!Number.isFinite(entry.weightedRange) || entry.weightedRange <= 0) {
      throw new InvalidScoringConfigurationError(
        `Invalid aggregation boundary for dimension ${dimKey}`,
      );
    }
    const normalized = (entry.weightedActual / entry.weightedRange) * 100;
    if (!Number.isFinite(normalized) || normalized < 0 || normalized > 100) {
      throw new InvalidScoringConfigurationError(
        `Normalized score out of 0..100 bounds for dimension ${dimKey}`,
      );
    }
    dimensionScores[dimKey] = roundToTwoDecimals(normalized);
  }

  return {
    algorithmVersion,
    dimensionScores,
    scoredQuestionCount,
    skippedOptionalCount,
  };
}
