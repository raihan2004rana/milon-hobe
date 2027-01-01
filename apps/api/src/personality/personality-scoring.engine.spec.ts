import {
  IncompleteAssessmentError,
  InvalidAnswerForScoringError,
  InvalidScoringConfigurationError,
  scoreAssessmentAttempt,
  type ScorableQuestion,
  type StoredAnswerForScoring,
} from './personality-scoring.engine';

function likertQuestion(overrides: Partial<ScorableQuestion> = {}): ScorableQuestion {
  return {
    id: overrides.id ?? 'q-likert-1',
    questionKey: overrides.questionKey ?? 'q_likert_1',
    dimensionKey: overrides.dimensionKey ?? 'communication_style',
    questionType: 'LIKERT_5',
    isRequired: overrides.isRequired ?? true,
    isActive: overrides.isActive ?? true,
    scoringWeight: overrides.scoringWeight ?? 1,
    reverseScored: overrides.reverseScored ?? false,
    minSelections: 1,
    maxSelections: 1,
    options: [
      { id: 'o1', scoreValue: 1 },
      { id: 'o2', scoreValue: 2 },
      { id: 'o3', scoreValue: 3 },
      { id: 'o4', scoreValue: 4 },
      { id: 'o5', scoreValue: 5 },
    ],
  };
}

describe('personality-scoring.engine (deterministic pure v1.0.0)', () => {
  it('scores normal LIKERT_5 boundaries (1->0, 3->50, 5->100)', () => {
    const q = [likertQuestion()];
    expect(
      scoreAssessmentAttempt(q, [
        { questionId: q[0]!.id, likertValue: 1, selectedOptionId: null, selectedOptionIds: [] },
      ]).dimensionScores['communication_style'],
    ).toBe(0);
    expect(
      scoreAssessmentAttempt(q, [
        { questionId: q[0]!.id, likertValue: 3, selectedOptionId: null, selectedOptionIds: [] },
      ]).dimensionScores['communication_style'],
    ).toBe(50);
    expect(
      scoreAssessmentAttempt(q, [
        { questionId: q[0]!.id, likertValue: 5, selectedOptionId: null, selectedOptionIds: [] },
      ]).dimensionScores['communication_style'],
    ).toBe(100);
  });

  it('applies exact reverse scoring (6 - value) for all LIKERT_5 values including midpoint', () => {
    const q = [likertQuestion({ reverseScored: true })];
    const expected: Record<number, number> = {
      1: 100, // 6 - 1 = 5 -> 100
      2: 75, // 6 - 2 = 4 -> 75
      3: 50, // 6 - 3 = 3 -> 50 (midpoint invariant)
      4: 25, // 6 - 4 = 2 -> 25
      5: 0, // 6 - 5 = 1 -> 0
    };
    for (const [val, score] of Object.entries(expected)) {
      const res = scoreAssessmentAttempt(q, [
        {
          questionId: q[0]!.id,
          likertValue: Number(val),
          selectedOptionId: null,
          selectedOptionIds: [],
        },
      ]);
      expect(res.dimensionScores['communication_style']).toBe(score);
    }
  });

  it('scores SINGLE_CHOICE from configured option weights and supports reverse scoring', () => {
    const q: ScorableQuestion = {
      id: 'q-sc',
      questionKey: 'comm_02',
      dimensionKey: 'communication_style',
      questionType: 'SINGLE_CHOICE',
      isRequired: true,
      isActive: true,
      scoringWeight: 1,
      reverseScored: false,
      minSelections: 1,
      maxSelections: 1,
      options: [
        { id: 'sc-low', scoreValue: 2 },
        { id: 'sc-mid', scoreValue: 3.5 },
        { id: 'sc-high', scoreValue: 5 },
      ],
    };

    expect(
      scoreAssessmentAttempt(
        [q],
        [
          {
            questionId: q.id,
            likertValue: null,
            selectedOptionId: 'sc-low',
            selectedOptionIds: [],
          },
        ],
      ).dimensionScores['communication_style'],
    ).toBe(0);
    expect(
      scoreAssessmentAttempt(
        [q],
        [
          {
            questionId: q.id,
            likertValue: null,
            selectedOptionId: 'sc-mid',
            selectedOptionIds: [],
          },
        ],
      ).dimensionScores['communication_style'],
    ).toBe(50);
    expect(
      scoreAssessmentAttempt(
        [q],
        [
          {
            questionId: q.id,
            likertValue: null,
            selectedOptionId: 'sc-high',
            selectedOptionIds: [],
          },
        ],
      ).dimensionScores['communication_style'],
    ).toBe(100);
    expect(
      scoreAssessmentAttempt(
        [{ ...q, reverseScored: true }],
        [
          {
            questionId: q.id,
            likertValue: null,
            selectedOptionId: 'sc-low',
            selectedOptionIds: [],
          },
        ],
      ).dimensionScores['communication_style'],
    ).toBe(100);
  });

  it('uses mean aggregation for MULTI_CHOICE so selecting more options does not inflate score', () => {
    const q: ScorableQuestion = {
      id: 'q-mc',
      questionKey: 'social_02',
      dimensionKey: 'social_energy',
      questionType: 'MULTI_CHOICE',
      isRequired: true,
      isActive: true,
      scoringWeight: 1,
      reverseScored: false,
      minSelections: 1,
      maxSelections: 3,
      options: [
        { id: 'm1', scoreValue: 2 },
        { id: 'm2', scoreValue: 3.5 },
        { id: 'm3', scoreValue: 5 },
      ],
    };

    // Selecting single middle option (3.5) vs selecting low+high (mean = (2+5)/2 = 3.5) MUST yield identical score (50)!
    const oneMid = scoreAssessmentAttempt(
      [q],
      [{ questionId: q.id, likertValue: null, selectedOptionId: null, selectedOptionIds: ['m2'] }],
    );
    const lowAndHigh = scoreAssessmentAttempt(
      [q],
      [
        {
          questionId: q.id,
          likertValue: null,
          selectedOptionId: null,
          selectedOptionIds: ['m1', 'm3'],
        },
      ],
    );
    expect(oneMid.dimensionScores['social_energy']).toBe(50);
    expect(lowAndHigh.dimensionScores['social_energy']).toBe(50);
  });

  it('aggregates multiple weighted questions per dimension deterministically', () => {
    const q1 = likertQuestion({ id: 'q1', questionKey: 'c1', scoringWeight: 1 }); // 5 -> actual 4, range 4
    const q2 = likertQuestion({ id: 'q2', questionKey: 'c2', scoringWeight: 3 }); // 1 -> actual 0, range 12
    const answers: StoredAnswerForScoring[] = [
      { questionId: 'q1', likertValue: 5, selectedOptionId: null, selectedOptionIds: [] },
      { questionId: 'q2', likertValue: 1, selectedOptionId: null, selectedOptionIds: [] },
    ];
    // weightedActual = 4 + 0 = 4, weightedRange = 4 + 12 = 16 -> 25%
    const r1 = scoreAssessmentAttempt([q1, q2], answers, 'v1.0.0');
    const r2 = scoreAssessmentAttempt([q1, q2], answers, 'v1.0.0');
    expect(r1).toEqual(r2);
    expect(r1.algorithmVersion).toBe('v1.0.0');
    expect(r1.dimensionScores['communication_style']).toBe(25);
  });

  it('excludes unanswered optional questions and omits dimensions with zero answered evidence', () => {
    const req = likertQuestion({
      id: 'q1',
      questionKey: 'c1',
      dimensionKey: 'communication_style',
    });
    const opt = likertQuestion({
      id: 'q-opt',
      questionKey: 'o1',
      dimensionKey: 'social_energy',
      isRequired: false,
    });
    const res = scoreAssessmentAttempt(
      [req, opt],
      [{ questionId: 'q1', likertValue: 4, selectedOptionId: null, selectedOptionIds: [] }],
    );
    expect(res.scoredQuestionCount).toBe(1);
    expect(res.skippedOptionalCount).toBe(1);
    expect(res.dimensionScores['communication_style']).toBe(75);
    expect('social_energy' in res.dimensionScores).toBe(false);
  });

  it('fails loudly on missing required answers, invalid weights, flat boundaries, foreign options, and duplicates', () => {
    const q = likertQuestion();
    expect(() => scoreAssessmentAttempt([q], [])).toThrow(IncompleteAssessmentError);
    expect(() =>
      scoreAssessmentAttempt(
        [likertQuestion({ scoringWeight: 0 })],
        [{ questionId: q.id, likertValue: 3, selectedOptionId: null, selectedOptionIds: [] }],
      ),
    ).toThrow(InvalidScoringConfigurationError);
    expect(() =>
      scoreAssessmentAttempt(
        [q, q],
        [{ questionId: q.id, likertValue: 3, selectedOptionId: null, selectedOptionIds: [] }],
      ),
    ).toThrow(InvalidScoringConfigurationError);
    expect(() =>
      scoreAssessmentAttempt(
        [q],
        [
          { questionId: q.id, likertValue: 3, selectedOptionId: null, selectedOptionIds: [] },
          { questionId: q.id, likertValue: 4, selectedOptionId: null, selectedOptionIds: [] },
        ],
      ),
    ).toThrow(InvalidAnswerForScoringError);

    const flatSc: ScorableQuestion = {
      id: 'q-flat',
      questionKey: 'flat_01',
      dimensionKey: 'social_energy',
      questionType: 'SINGLE_CHOICE',
      isRequired: true,
      isActive: true,
      scoringWeight: 1,
      reverseScored: false,
      minSelections: 1,
      maxSelections: 1,
      options: [
        { id: 'a', scoreValue: 3 },
        { id: 'b', scoreValue: 3 },
      ],
    };
    expect(() =>
      scoreAssessmentAttempt(
        [flatSc],
        [{ questionId: 'q-flat', likertValue: null, selectedOptionId: 'a', selectedOptionIds: [] }],
      ),
    ).toThrow(InvalidScoringConfigurationError);

    const validSc: ScorableQuestion = {
      ...flatSc,
      options: [
        { id: 'a', scoreValue: 1 },
        { id: 'b', scoreValue: 5 },
      ],
    };
    expect(() =>
      scoreAssessmentAttempt(
        [validSc],
        [
          {
            questionId: 'q-flat',
            likertValue: null,
            selectedOptionId: 'foreign-opt',
            selectedOptionIds: [],
          },
        ],
      ),
    ).toThrow(InvalidAnswerForScoringError);
  });
});
