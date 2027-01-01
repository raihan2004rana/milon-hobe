import {
  calculateCompatibilityIndicator,
  IncompatibleAssessmentVersionError,
  InsufficientCommonDimensionsError,
  InvalidCompatibilityConfigError,
  InvalidCompatibilityInputError,
  type CompatibilityDimensionConfig,
  type PersonalityResultForCompatibility,
} from './personality-compatibility.engine';

function makeResult(
  scores: Record<string, number>,
  overrides: Partial<PersonalityResultForCompatibility> = {},
): PersonalityResultForCompatibility {
  return {
    questionnaireKey: overrides.questionnaireKey ?? 'milon_discovery_core',
    questionnaireVersion: overrides.questionnaireVersion ?? 1,
    personalityScoringAlgorithmVersion: overrides.personalityScoringAlgorithmVersion ?? 'v1.0.0',
    dimensionScores: scores,
  };
}

const FULL_A = {
  communication_style: 80,
  social_energy: 60,
  curiosity_openness: 90,
  planning_structure: 40,
  empathy_collaboration: 70,
};

const FULL_B = {
  communication_style: 60, // sim 80
  social_energy: 20, // sim 60
  curiosity_openness: 90, // sim 100
  planning_structure: 100, // sim 40
  empathy_collaboration: 50, // sim 80
};

describe('personality-compatibility.engine (pure symmetric v1.0.0)', () => {
  it('produces 100 for identical profiles and 0 for maximum opposite dimension delta', () => {
    const identical = calculateCompatibilityIndicator(makeResult(FULL_A), makeResult(FULL_A));
    expect(identical.overallScore).toBe(100);
    expect(identical.commonDimensionCount).toBe(5);
    expect(identical.totalExpectedDimensions).toBe(5);
    expect(identical.coveragePercentage).toBe(100);
    expect(identical.compatibilityAlgorithmVersion).toBe('v1.0.0');

    const opposite = calculateCompatibilityIndicator(
      makeResult({
        communication_style: 0,
        social_energy: 100,
        curiosity_openness: 0,
      }),
      makeResult({
        communication_style: 100,
        social_energy: 0,
        curiosity_openness: 100,
      }),
    );
    expect(opposite.overallScore).toBe(0);
    expect(opposite.dimensionSimilarities).toEqual({
      communication_style: 0,
      curiosity_openness: 0,
      social_energy: 0,
    });
  });

  it('computes exact dimension similarities, equal weighted average, symmetry, and determinism', () => {
    const ab1 = calculateCompatibilityIndicator(makeResult(FULL_A), makeResult(FULL_B));
    const ab2 = calculateCompatibilityIndicator(makeResult(FULL_A), makeResult(FULL_B));
    const ba = calculateCompatibilityIndicator(makeResult(FULL_B), makeResult(FULL_A));

    expect(ab1).toEqual(ab2);
    expect(ab1).toEqual(ba); // strict symmetry
    expect(ab1.dimensionSimilarities).toEqual({
      communication_style: 80,
      curiosity_openness: 100,
      empathy_collaboration: 80,
      planning_structure: 40,
      social_energy: 60,
    });
    // (80 + 100 + 80 + 40 + 60) / 5 = 72
    expect(ab1.overallScore).toBe(72);
    expect(ab1.disclaimer).toContain('not scientifically validated');
  });

  it('applies unequal trusted dimension weights accurately and keeps custom version', () => {
    const weightedConfig: CompatibilityDimensionConfig = {
      algorithmVersion: 'v2.0.0-test',
      minCommonDimensions: 2,
      dimensionWeights: {
        communication_style: 3,
        social_energy: 1,
        curiosity_openness: 1,
        planning_structure: 1,
        empathy_collaboration: 1,
      },
    };
    const res = calculateCompatibilityIndicator(
      makeResult({ communication_style: 100, social_energy: 0 }),
      makeResult({ communication_style: 100, social_energy: 100 }),
      weightedConfig,
    );
    // (3 * 100 + 1 * 0) / (3 + 1) = 75
    expect(res.overallScore).toBe(75);
    expect(res.compatibilityAlgorithmVersion).toBe('v2.0.0-test');
    expect(res.commonDimensionCount).toBe(2);
    expect(res.coveragePercentage).toBe(40);
  });

  it('computes strictly over common dimensions without fabricating missing values and enforces threshold', () => {
    const partialA = makeResult({
      communication_style: 80,
      social_energy: 60,
      curiosity_openness: 90,
      planning_structure: 40,
    });
    const partialB = makeResult({
      communication_style: 80, // sim 100
      social_energy: 40, // sim 80
      curiosity_openness: 90, // sim 100
      empathy_collaboration: 10,
    });
    const res = calculateCompatibilityIndicator(partialA, partialB);
    expect(res.commonDimensionCount).toBe(3);
    expect(res.coveragePercentage).toBe(60);
    // (100 + 80 + 100) / 3 = 93.33
    expect(res.overallScore).toBe(93.33);
    expect('planning_structure' in res.dimensionSimilarities).toBe(false);
    expect('empathy_collaboration' in res.dimensionSimilarities).toBe(false);

    // Only 2 common dimensions -> below minCommonDimensions (3)
    expect(() =>
      calculateCompatibilityIndicator(
        makeResult({ communication_style: 50, social_energy: 50 }),
        makeResult({ communication_style: 50, social_energy: 50 }),
      ),
    ).toThrow(InsufficientCommonDimensionsError);
  });

  it('never mutates inputs and ignores no raw scores in output', () => {
    const a = Object.freeze({ ...FULL_A });
    const b = Object.freeze({ ...FULL_B });
    const res = calculateCompatibilityIndicator(makeResult(a), makeResult(b));
    const json = JSON.stringify(res);
    expect(json).not.toContain('scoreA');
    expect(json).not.toContain('scoreB');
    expect(json).not.toContain('dimensionScores');
    expect(json).not.toContain('genderIdentity');
    expect(json).not.toContain('sexualOrientation');
  });

  it('rejects out-of-range, non-finite, unknown, version-mismatched inputs and invalid configs', () => {
    expect(() =>
      calculateCompatibilityIndicator(
        makeResult({ ...FULL_A, communication_style: -1 }),
        makeResult(FULL_B),
      ),
    ).toThrow(InvalidCompatibilityInputError);

    expect(() =>
      calculateCompatibilityIndicator(
        makeResult({ ...FULL_A, communication_style: 100.01 }),
        makeResult(FULL_B),
      ),
    ).toThrow(InvalidCompatibilityInputError);

    expect(() =>
      calculateCompatibilityIndicator(
        makeResult({ ...FULL_A, communication_style: Number.NaN }),
        makeResult(FULL_B),
      ),
    ).toThrow(InvalidCompatibilityInputError);

    expect(() =>
      calculateCompatibilityIndicator(
        makeResult({ ...FULL_A, communication_style: Number.POSITIVE_INFINITY }),
        makeResult(FULL_B),
      ),
    ).toThrow(InvalidCompatibilityInputError);

    expect(() =>
      calculateCompatibilityIndicator(
        makeResult({ ...FULL_A, unknown_trait: 50 }),
        makeResult(FULL_B),
      ),
    ).toThrow(InvalidCompatibilityInputError);

    expect(() =>
      calculateCompatibilityIndicator(
        makeResult(FULL_A, { questionnaireVersion: 1 }),
        makeResult(FULL_B, { questionnaireVersion: 2 }),
      ),
    ).toThrow(IncompatibleAssessmentVersionError);

    expect(() =>
      calculateCompatibilityIndicator(
        makeResult(FULL_A, { personalityScoringAlgorithmVersion: 'v1.0.0' }),
        makeResult(FULL_B, { personalityScoringAlgorithmVersion: 'v2.0.0' }),
      ),
    ).toThrow(IncompatibleAssessmentVersionError);

    expect(() =>
      calculateCompatibilityIndicator(makeResult(FULL_A), makeResult(FULL_B), {
        algorithmVersion: 'bad',
        minCommonDimensions: 1,
        dimensionWeights: { communication_style: 0 },
      }),
    ).toThrow(InvalidCompatibilityConfigError);
  });
});
