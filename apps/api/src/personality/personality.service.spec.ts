import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import { computeAssessmentProgress, PersonalityService } from './personality.service';

const USER_A = '11111111-1111-4111-8111-111111111111';
const QN_ID = '22222222-2222-4222-8222-222222222222';
const ATTEMPT_ID = '33333333-3333-4333-8333-333333333333';
const Q_LIKERT_ID = '44444444-4444-4444-8444-444444444444';
const Q_SINGLE_ID = '55555555-5555-4555-8555-555555555555';
const Q_MULTI_ID = '55555555-5555-4555-8555-555555555599';
const OPT_1 = '66666666-6666-4666-8666-666666666661';
const OPT_2 = '66666666-6666-4666-8666-666666666662';
const OPT_3 = '66666666-6666-4666-8666-666666666663';
const OPT_OTHER_ID = '77777777-7777-4777-8777-777777777777';

function createHarness() {
  const tx = {
    $executeRaw: jest.fn().mockResolvedValue(1),
    $queryRaw: jest.fn(),
    user: { findUnique: jest.fn() },
    userConsent: { findFirst: jest.fn() },
    assessmentQuestionnaire: { findFirst: jest.fn(), findUnique: jest.fn() },
    assessmentAttempt: { findFirst: jest.fn(), create: jest.fn(), update: jest.fn() },
    assessmentQuestion: { findFirst: jest.fn(), findMany: jest.fn() },
    assessmentAnswer: { findUnique: jest.fn(), findMany: jest.fn(), upsert: jest.fn() },
    assessmentResult: { findUnique: jest.fn(), findFirst: jest.fn(), create: jest.fn() },
  };
  const prisma = {
    ...tx,
    $transaction: jest.fn((fn: (client: typeof tx) => unknown) => fn(tx)),
  };
  const audit = { record: jest.fn().mockResolvedValue(undefined) };
  const service = new PersonalityService(prisma as never, audit as never);
  return { service, prisma, tx, audit };
}

describe('computeAssessmentProgress (pure floor-rounding policy)', () => {
  it('computes floor-rounded required percentage, ignores unrelated answers, and never blocks on optionals', () => {
    const questions = [
      { id: 'q1', isRequired: true },
      { id: 'q2', isRequired: true },
      { id: 'q3', isRequired: true },
      { id: 'opt1', isRequired: false },
    ];

    const partial = computeAssessmentProgress(
      questions,
      new Set(['q1', 'q2', 'unrelated-id']),
      'IN_PROGRESS',
    );
    expect(partial).toEqual({
      totalCount: 4,
      requiredCount: 3,
      answeredCount: 2,
      answeredRequiredCount: 2,
      remainingRequiredCount: 1,
      optionalCount: 1,
      answeredOptionalCount: 0,
      completionPercent: 66, // floor(2/3 * 100)
      readyToComplete: false,
    });

    const readyWithoutOptional = computeAssessmentProgress(
      questions,
      new Set(['q1', 'q2', 'q3']),
      'IN_PROGRESS',
    );
    expect(readyWithoutOptional.completionPercent).toBe(100);
    expect(readyWithoutOptional.remainingRequiredCount).toBe(0);
    expect(readyWithoutOptional.readyToComplete).toBe(true);

    const terminalAttempt = computeAssessmentProgress(
      questions,
      new Set(['q1', 'q2', 'q3', 'opt1']),
      'COMPLETED',
    );
    expect(terminalAttempt.answeredOptionalCount).toBe(1);
    expect(terminalAttempt.readyToComplete).toBe(false);
  });

  it('returns 100% when zero required questions exist', () => {
    const res = computeAssessmentProgress(
      [{ id: 'opt1', isRequired: false }],
      new Set(),
      'IN_PROGRESS',
    );
    expect(res.completionPercent).toBe(100);
    expect(res.readyToComplete).toBe(true);
  });
});

describe('PersonalityService', () => {
  it('throws 404 when no published questionnaire exists', async () => {
    const h = createHarness();
    h.prisma.assessmentQuestionnaire.findFirst.mockResolvedValueOnce(null);
    await expect(h.service.getCurrentQuestionnaire()).rejects.toBeInstanceOf(NotFoundException);
  });

  it('returns active and latest completed attempts on getAttemptsOverview without creating new attempts', async () => {
    const h = createHarness();
    const now = new Date('2027-01-01T00:00:00.000Z');
    h.prisma.userConsent.findFirst.mockResolvedValueOnce({ granted: true });
    h.prisma.assessmentAttempt.findFirst
      .mockResolvedValueOnce({
        id: ATTEMPT_ID,
        questionnaireId: QN_ID,
        questionnaireVersion: 1,
        status: 'IN_PROGRESS',
        startedAt: now,
        completedAt: null,
        abandonedAt: null,
        questionnaire: { key: 'milon_discovery_core' },
      })
      .mockResolvedValueOnce(null);
    h.prisma.assessmentQuestion.findMany.mockResolvedValueOnce([
      { id: Q_LIKERT_ID, isRequired: true },
    ]);
    h.prisma.assessmentAnswer.findMany.mockResolvedValueOnce([]);

    const overview = await h.service.getAttemptsOverview(USER_A);
    expect(h.prisma.assessmentAttempt.create).not.toHaveBeenCalled();
    expect(overview.activeAttempt?.id).toBe(ATTEMPT_ID);
    expect(overview.activeAttempt?.progress.completionPercent).toBe(0);
    expect(overview.latestCompletedAttempt).toBeNull();
  });

  it('rejects starting an attempt without active consent and records non-PII audit event', async () => {
    const h = createHarness();
    h.prisma.userConsent.findFirst.mockResolvedValueOnce({ granted: false });
    await expect(h.service.startAttempt(USER_A, {})).rejects.toBeInstanceOf(ForbiddenException);
    expect(h.tx.assessmentAttempt.create).not.toHaveBeenCalled();
    expect(h.audit.record).toHaveBeenCalledWith(
      expect.objectContaining({
        actorUserId: USER_A,
        action: 'PERSONALITY_ASSESSMENT_CONSENT_DENIED',
        metadata: { reason: 'consent_missing' },
      }),
    );
  });

  it('blocks reading attempt details, progress, and questionnaire when consent is withdrawn', async () => {
    const h = createHarness();
    h.prisma.userConsent.findFirst.mockResolvedValue({ granted: false });
    await expect(h.service.getAttemptsOverview(USER_A)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(h.service.getAttemptById(USER_A, ATTEMPT_ID)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await expect(h.service.getAttemptProgress(USER_A, ATTEMPT_ID)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await expect(h.service.getQuestionnaireForAttempt(USER_A, ATTEMPT_ID)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it('idempotently returns an existing IN_PROGRESS attempt with progress summary', async () => {
    const h = createHarness();
    const now = new Date('2027-01-01T00:00:00.000Z');
    h.prisma.userConsent.findFirst.mockResolvedValue({ granted: true });
    h.tx.user.findUnique.mockResolvedValue({ accountStatus: 'ACTIVE', deletedAt: null });
    h.tx.assessmentQuestionnaire.findFirst.mockResolvedValue({
      id: QN_ID,
      key: 'milon_discovery_core',
      version: 1,
    });
    h.tx.assessmentAttempt.findFirst.mockResolvedValue({
      id: ATTEMPT_ID,
      questionnaireId: QN_ID,
      questionnaireVersion: 1,
      status: 'IN_PROGRESS',
      startedAt: now,
      completedAt: null,
      abandonedAt: null,
    });
    h.tx.assessmentQuestion.findMany.mockResolvedValue([
      { id: 'q1', isRequired: true },
      { id: 'q2', isRequired: true },
    ]);
    h.tx.assessmentAnswer.findMany.mockResolvedValue([{ questionId: 'q1' }]);

    const res = await h.service.startAttempt(USER_A, {});
    expect(res.id).toBe(ATTEMPT_ID);
    expect(res.answeredCount).toBe(1);
    expect(res.progress.completionPercent).toBe(50);
    expect(res.progress.readyToComplete).toBe(false);
    expect(h.tx.assessmentAttempt.create).not.toHaveBeenCalled();
  });

  it('rejects cross-user attempt reads with 404 (IDOR protection)', async () => {
    const h = createHarness();
    h.prisma.userConsent.findFirst.mockResolvedValueOnce({ granted: true });
    h.prisma.assessmentAttempt.findFirst.mockResolvedValueOnce(null);
    await expect(h.service.getAttemptById(USER_A, ATTEMPT_ID)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('rejects answers on completed or abandoned attempts with 409', async () => {
    const h = createHarness();
    h.prisma.userConsent.findFirst.mockResolvedValue({ granted: true });
    h.tx.$queryRaw.mockResolvedValueOnce([
      {
        id: ATTEMPT_ID,
        user_id: USER_A,
        questionnaire_id: QN_ID,
        questionnaire_version: 1,
        status: 'COMPLETED',
      },
    ]);
    await expect(
      h.service.submitAnswer(USER_A, ATTEMPT_ID, { questionId: Q_LIKERT_ID, likertValue: 4 }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('enforces per-question MULTI_CHOICE minSelections / maxSelections bounds', async () => {
    const h = createHarness();
    h.prisma.userConsent.findFirst.mockResolvedValue({ granted: true });
    h.tx.$queryRaw.mockResolvedValue([
      {
        id: ATTEMPT_ID,
        user_id: USER_A,
        questionnaire_id: QN_ID,
        questionnaire_version: 1,
        status: 'IN_PROGRESS',
      },
    ]);
    h.tx.assessmentQuestion.findFirst.mockResolvedValue({
      id: Q_MULTI_ID,
      questionKey: 'social_02',
      questionType: 'MULTI_CHOICE',
      minSelections: 2,
      maxSelections: 2,
      options: [{ id: OPT_1 }, { id: OPT_2 }, { id: OPT_3 }],
    });

    await expect(
      h.service.submitAnswer(USER_A, ATTEMPT_ID, {
        questionId: Q_MULTI_ID,
        selectedOptionIds: [OPT_1],
      }),
    ).rejects.toBeInstanceOf(BadRequestException);

    await expect(
      h.service.submitAnswer(USER_A, ATTEMPT_ID, {
        questionId: Q_MULTI_ID,
        selectedOptionIds: [OPT_1, OPT_2, OPT_3],
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('detects exact repeated answer submissions as UNCHANGED without rewriting row', async () => {
    const h = createHarness();
    const answeredAt = new Date('2027-01-01T00:00:00.000Z');
    h.prisma.userConsent.findFirst.mockResolvedValue({ granted: true });
    h.tx.$queryRaw.mockResolvedValue([
      {
        id: ATTEMPT_ID,
        user_id: USER_A,
        questionnaire_id: QN_ID,
        questionnaire_version: 1,
        status: 'IN_PROGRESS',
      },
    ]);
    h.tx.assessmentQuestion.findFirst.mockResolvedValue({
      id: Q_LIKERT_ID,
      questionKey: 'comm_01',
      questionType: 'LIKERT_5',
      minSelections: 1,
      maxSelections: 1,
      options: [{ id: OPT_1 }],
    });
    h.tx.assessmentAnswer.findUnique.mockResolvedValue({
      id: 'ans-1',
      likertValue: 4,
      selectedOptionId: null,
      selectedOptionIds: [],
      answeredAt,
    });
    h.tx.assessmentQuestion.findMany.mockResolvedValue([{ id: Q_LIKERT_ID, isRequired: true }]);
    h.tx.assessmentAnswer.findMany.mockResolvedValue([{ questionId: Q_LIKERT_ID }]);

    const res = await h.service.submitAnswer(USER_A, ATTEMPT_ID, {
      questionId: Q_LIKERT_ID,
      likertValue: 4,
    });
    expect(res.updated).toBe(false);
    expect(res.changeStatus).toBe('UNCHANGED');
    expect(h.tx.assessmentAnswer.upsert).not.toHaveBeenCalled();
  });

  it('rejects mismatched question type and foreign option IDs with 400', async () => {
    const h = createHarness();
    h.prisma.userConsent.findFirst.mockResolvedValue({ granted: true });
    h.tx.$queryRaw.mockResolvedValue([
      {
        id: ATTEMPT_ID,
        user_id: USER_A,
        questionnaire_id: QN_ID,
        questionnaire_version: 1,
        status: 'IN_PROGRESS',
      },
    ]);
    h.tx.assessmentQuestion.findFirst.mockResolvedValueOnce({
      id: Q_LIKERT_ID,
      questionKey: 'comm_01',
      questionType: 'LIKERT_5',
      minSelections: 1,
      maxSelections: 1,
      options: [{ id: OPT_1 }],
    });
    await expect(
      h.service.submitAnswer(USER_A, ATTEMPT_ID, {
        questionId: Q_LIKERT_ID,
        selectedOptionId: OPT_1,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);

    h.tx.assessmentQuestion.findFirst.mockResolvedValueOnce({
      id: Q_SINGLE_ID,
      questionKey: 'comm_02',
      questionType: 'SINGLE_CHOICE',
      minSelections: 1,
      maxSelections: 1,
      options: [{ id: OPT_1 }],
    });
    await expect(
      h.service.submitAnswer(USER_A, ATTEMPT_ID, {
        questionId: Q_SINGLE_ID,
        selectedOptionId: OPT_OTHER_ID,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects completing an ABANDONED attempt with 409 and abandoning a COMPLETED attempt with 409', async () => {
    const h = createHarness();
    h.prisma.userConsent.findFirst.mockResolvedValue({ granted: true });
    h.tx.$queryRaw.mockResolvedValueOnce([
      {
        id: ATTEMPT_ID,
        user_id: USER_A,
        questionnaire_id: QN_ID,
        questionnaire_version: 1,
        status: 'ABANDONED',
        completed_at: null,
      },
    ]);
    await expect(h.service.completeAttempt(USER_A, ATTEMPT_ID)).rejects.toBeInstanceOf(
      ConflictException,
    );

    h.tx.$queryRaw.mockResolvedValueOnce([
      {
        id: ATTEMPT_ID,
        user_id: USER_A,
        questionnaire_id: QN_ID,
        questionnaire_version: 1,
        status: 'COMPLETED',
        abandoned_at: null,
      },
    ]);
    await expect(h.service.abandonAttempt(USER_A, ATTEMPT_ID)).rejects.toBeInstanceOf(
      ConflictException,
    );
  });

  it('re-checks consent inside completeAttempt tx to block TOCTOU withdrawal', async () => {
    const h = createHarness();
    h.prisma.userConsent.findFirst
      .mockResolvedValueOnce({ granted: true }) // pre-check passes
      .mockResolvedValueOnce({ granted: false }); // in-tx recheck revoked!
    await expect(h.service.completeAttempt(USER_A, ATTEMPT_ID)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(h.tx.assessmentResult.create).not.toHaveBeenCalled();
  });

  it('maps invalid scoring configuration to 500 without transitioning attempt to COMPLETED', async () => {
    const h = createHarness();
    h.prisma.userConsent.findFirst.mockResolvedValue({ granted: true });
    h.tx.$queryRaw.mockResolvedValueOnce([
      {
        id: ATTEMPT_ID,
        user_id: USER_A,
        questionnaire_id: QN_ID,
        questionnaire_version: 1,
        status: 'IN_PROGRESS',
        completed_at: null,
      },
    ]);
    h.tx.assessmentQuestionnaire.findUnique.mockResolvedValueOnce({
      id: QN_ID,
      key: 'milon_discovery_core',
      version: 1,
      disclaimer: 'Non-clinical reflection disclaimer text.',
    });
    h.tx.assessmentQuestion.findMany.mockResolvedValueOnce([
      {
        id: Q_LIKERT_ID,
        questionKey: 'comm_01',
        questionType: 'LIKERT_5',
        isRequired: true,
        isActive: true,
        scoringWeight: 0, // invalid!
        reverseScored: false,
        minSelections: 1,
        maxSelections: 1,
        dimension: { key: 'communication_style' },
        options: [],
      },
    ]);
    h.tx.assessmentAnswer.findMany.mockResolvedValueOnce([
      {
        questionId: Q_LIKERT_ID,
        likertValue: 3,
        selectedOptionId: null,
        selectedOptionIds: [],
      },
    ]);

    await expect(h.service.completeAttempt(USER_A, ATTEMPT_ID)).rejects.toBeInstanceOf(
      InternalServerErrorException,
    );
    expect(h.tx.assessmentResult.create).not.toHaveBeenCalled();
    expect(h.tx.assessmentAttempt.update).not.toHaveBeenCalled();
  });

  it('propagates result persistence failure so transaction rolls back without marking COMPLETED', async () => {
    const h = createHarness();
    h.prisma.userConsent.findFirst.mockResolvedValue({ granted: true });
    h.tx.$queryRaw.mockResolvedValueOnce([
      {
        id: ATTEMPT_ID,
        user_id: USER_A,
        questionnaire_id: QN_ID,
        questionnaire_version: 1,
        status: 'IN_PROGRESS',
        completed_at: null,
      },
    ]);
    h.tx.assessmentQuestionnaire.findUnique.mockResolvedValueOnce({
      id: QN_ID,
      key: 'milon_discovery_core',
      version: 1,
      disclaimer: 'Non-clinical reflection disclaimer text.',
    });
    h.tx.assessmentQuestion.findMany.mockResolvedValueOnce([
      {
        id: Q_LIKERT_ID,
        questionKey: 'comm_01',
        questionType: 'LIKERT_5',
        isRequired: true,
        isActive: true,
        scoringWeight: 1,
        reverseScored: false,
        minSelections: 1,
        maxSelections: 1,
        dimension: { key: 'communication_style' },
        options: [],
      },
    ]);
    h.tx.assessmentAnswer.findMany.mockResolvedValueOnce([
      {
        questionId: Q_LIKERT_ID,
        likertValue: 4,
        selectedOptionId: null,
        selectedOptionIds: [],
      },
    ]);
    h.tx.assessmentResult.create.mockRejectedValueOnce(new Error('Simulated DB write failure'));

    await expect(h.service.completeAttempt(USER_A, ATTEMPT_ID)).rejects.toThrow(
      'Simulated DB write failure',
    );
    expect(h.tx.assessmentAttempt.update).not.toHaveBeenCalled();
  });

  it('blocks result retrieval when consent is withdrawn', async () => {
    const h = createHarness();
    h.prisma.userConsent.findFirst.mockResolvedValueOnce({ granted: false });
    await expect(h.service.getAttemptResult(USER_A, ATTEMPT_ID)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });
});
