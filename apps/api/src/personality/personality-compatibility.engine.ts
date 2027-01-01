import { COMPATIBILITY_DISCLAIMER, PERSONALITY_COMPATIBILITY_CONFIG_V1 } from '@milon-hobe/shared';

export interface CompatibilityDimensionConfig {
  readonly algorithmVersion: string;
  readonly minCommonDimensions: number;
  readonly dimensionWeights: Readonly<Record<string, number>>;
}

export interface PersonalityResultForCompatibility {
  readonly questionnaireKey: string;
  readonly questionnaireVersion: number;
  readonly personalityScoringAlgorithmVersion: string;
  readonly dimensionScores: Readonly<Record<string, number>>;
}

export interface CompatibilityIndicatorResult {
  readonly compatibilityAlgorithmVersion: string;
  readonly personalityScoringAlgorithmVersion: string;
  readonly questionnaireKey: string;
  readonly questionnaireVersion: number;
  readonly overallScore: number;
  readonly dimensionSimilarities: Record<string, number>;
  readonly commonDimensionCount: number;
  readonly totalExpectedDimensions: number;
  readonly coveragePercentage: number;
  readonly disclaimer: string;
}

export class InvalidCompatibilityConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidCompatibilityConfigError';
  }
}

export class InvalidCompatibilityInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidCompatibilityInputError';
  }
}

export class IncompatibleAssessmentVersionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'IncompatibleAssessmentVersionError';
  }
}

export class InsufficientCommonDimensionsError extends Error {
  constructor(
    public readonly commonCount: number,
    public readonly minimumRequired: number,
  ) {
    super(
      `Insufficient shared dimensions for compatibility calculation: ${commonCount} found, ${minimumRequired} required`,
    );
    this.name = 'InsufficientCommonDimensionsError';
  }
}

function roundToTwoDecimals(value: number): number {
  return Math.round(value * 100) / 100;
}

function validateConfig(config: CompatibilityDimensionConfig): {
  knownKeys: string[];
  totalExpectedDimensions: number;
} {
  if (!config || typeof config !== 'object') {
    throw new InvalidCompatibilityConfigError('Compatibility configuration is required');
  }
  if (!config.algorithmVersion || config.algorithmVersion.trim().length === 0) {
    throw new InvalidCompatibilityConfigError('Compatibility algorithm version is required');
  }
  if (
    !config.dimensionWeights ||
    typeof config.dimensionWeights !== 'object' ||
    Array.isArray(config.dimensionWeights)
  ) {
    throw new InvalidCompatibilityConfigError('Dimension weights configuration is required');
  }

  const knownKeys = Object.keys(config.dimensionWeights);
  if (knownKeys.length === 0) {
    throw new InvalidCompatibilityConfigError(
      'At least one configured dimension weight is required',
    );
  }

  let totalWeight = 0;
  for (const key of knownKeys) {
    const weight = config.dimensionWeights[key];
    if (typeof weight !== 'number' || !Number.isFinite(weight) || weight <= 0) {
      throw new InvalidCompatibilityConfigError(
        `Invalid weight for dimension "${key}": must be a finite positive number`,
      );
    }
    totalWeight += weight;
  }
  if (!Number.isFinite(totalWeight) || totalWeight <= 0) {
    throw new InvalidCompatibilityConfigError('Total effective weight must be greater than zero');
  }

  if (
    !Number.isInteger(config.minCommonDimensions) ||
    config.minCommonDimensions < 1 ||
    config.minCommonDimensions > knownKeys.length
  ) {
    throw new InvalidCompatibilityConfigError(
      'minCommonDimensions must be an integer between 1 and total configured dimensions',
    );
  }

  return { knownKeys, totalExpectedDimensions: knownKeys.length };
}

function validateResultInput(
  result: PersonalityResultForCompatibility,
  knownKeys: ReadonlySet<string>,
  label: string,
): Map<string, number> {
  if (!result || typeof result !== 'object') {
    throw new InvalidCompatibilityInputError(`${label} result is required`);
  }
  if (!result.questionnaireKey || result.questionnaireKey.trim().length === 0) {
    throw new InvalidCompatibilityInputError(`${label} questionnaireKey is required`);
  }
  if (!Number.isInteger(result.questionnaireVersion) || result.questionnaireVersion < 1) {
    throw new InvalidCompatibilityInputError(`${label} questionnaireVersion must be >= 1`);
  }
  if (
    !result.personalityScoringAlgorithmVersion ||
    result.personalityScoringAlgorithmVersion.trim().length === 0
  ) {
    throw new InvalidCompatibilityInputError(
      `${label} personalityScoringAlgorithmVersion is required`,
    );
  }
  if (
    !result.dimensionScores ||
    typeof result.dimensionScores !== 'object' ||
    Array.isArray(result.dimensionScores)
  ) {
    throw new InvalidCompatibilityInputError(`${label} dimensionScores must be a plain object`);
  }

  const normalized = new Map<string, number>();
  for (const [key, score] of Object.entries(result.dimensionScores)) {
    if (!knownKeys.has(key)) {
      throw new InvalidCompatibilityInputError(`Unknown dimension "${key}" in ${label} result`);
    }
    if (normalized.has(key)) {
      throw new InvalidCompatibilityInputError(`Duplicate dimension "${key}" in ${label} result`);
    }
    if (typeof score !== 'number' || !Number.isFinite(score) || score < 0 || score > 100) {
      throw new InvalidCompatibilityInputError(
        `Invalid score for dimension "${key}" in ${label} result: must be finite within 0..100`,
      );
    }
    normalized.set(key, score);
  }

  return normalized;
}

/**
 * Pure, symmetric, deterministic pairwise personality similarity indicator engine.
 *
 * - Zero database/network access, zero randomness, zero time or population dependence.
 * - Zero sensitive identity inputs (gender identity, sexual orientation, race, religion, etc.).
 * - Never mutates inputs.
 * - Never fabricates missing dimension scores (computes strictly over valid shared dimensions).
 * - Never exposes either participant's raw dimension scores in the output.
 *
 * Formula:
 *   similarity(d) = 100 - |scoreA(d) - scoreB(d)|
 *   overallScore  = round2(sum(similarity(d) * weight(d)) / sum(weight(d)))
 *
 * Guaranteed symmetric: compatibility(A, B) === compatibility(B, A).
 */
export function calculateCompatibilityIndicator(
  resultA: PersonalityResultForCompatibility,
  resultB: PersonalityResultForCompatibility,
  config: CompatibilityDimensionConfig = PERSONALITY_COMPATIBILITY_CONFIG_V1,
): CompatibilityIndicatorResult {
  const { knownKeys, totalExpectedDimensions } = validateConfig(config);
  const knownKeySet = new Set(knownKeys);

  const scoresA = validateResultInput(resultA, knownKeySet, 'User A');
  const scoresB = validateResultInput(resultB, knownKeySet, 'User B');

  if (
    resultA.questionnaireKey !== resultB.questionnaireKey ||
    resultA.questionnaireVersion !== resultB.questionnaireVersion
  ) {
    throw new IncompatibleAssessmentVersionError(
      'Cannot compare results from different questionnaire identities or versions',
    );
  }

  if (resultA.personalityScoringAlgorithmVersion !== resultB.personalityScoringAlgorithmVersion) {
    throw new IncompatibleAssessmentVersionError(
      'Cannot compare results calculated with different personality scoring algorithm versions',
    );
  }

  const commonKeys = [...scoresA.keys()].filter((key) => scoresB.has(key)).sort();
  if (commonKeys.length < config.minCommonDimensions) {
    throw new InsufficientCommonDimensionsError(commonKeys.length, config.minCommonDimensions);
  }

  const dimensionSimilarities: Record<string, number> = {};
  let weightedSum = 0;
  let weightSum = 0;

  for (const key of commonKeys) {
    const scoreA = scoresA.get(key)!;
    const scoreB = scoresB.get(key)!;
    const weight = config.dimensionWeights[key]!;
    const rawSimilarity = 100 - Math.abs(scoreA - scoreB);
    dimensionSimilarities[key] = roundToTwoDecimals(rawSimilarity);
    weightedSum += rawSimilarity * weight;
    weightSum += weight;
  }

  if (!Number.isFinite(weightSum) || weightSum <= 0) {
    throw new InvalidCompatibilityConfigError('Effective dimension weight sum must be positive');
  }

  const overallScore = roundToTwoDecimals(weightedSum / weightSum);
  const coveragePercentage = roundToTwoDecimals(
    (commonKeys.length / totalExpectedDimensions) * 100,
  );

  return {
    compatibilityAlgorithmVersion: config.algorithmVersion,
    personalityScoringAlgorithmVersion: resultA.personalityScoringAlgorithmVersion,
    questionnaireKey: resultA.questionnaireKey,
    questionnaireVersion: resultA.questionnaireVersion,
    overallScore,
    dimensionSimilarities,
    commonDimensionCount: commonKeys.length,
    totalExpectedDimensions,
    coveragePercentage,
    disclaimer: COMPATIBILITY_DISCLAIMER,
  };
}
