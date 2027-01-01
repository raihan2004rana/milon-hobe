import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'crypto';
import {
  ASSESSMENT_LIMITS,
  CORE_PERSONALITY_QUESTIONNAIRE_KEY,
  CURRENT_POLICY_VERSIONS,
  PERSONALITY_DISCLAIMER,
  PERSONALITY_SCORING_ALGORITHM_VERSION,
  type AbandonAssessmentAttemptResponse,
  type AnswerChangeStatus,
  type AssessmentAttemptDetailResponse,
  type AssessmentAttemptProgressResponse,
  type AssessmentAttemptsOverviewResponse,
  type AssessmentAttemptStatus,
  type AssessmentAttemptSummaryDto,
  type AssessmentProgressDto,
  type AssessmentQuestionnaireStatus,
  type AssessmentQuestionType,
  type AssessmentResultSummaryDto,
  type CompleteAssessmentAttemptResponse,
  type CurrentQuestionnaireResponse,
  type SavedAssessmentAnswerDto,
  type StartAssessmentAttemptRequest,
  type SubmitAssessmentAnswerRequest,
  type SubmitAssessmentAnswerResponse,
} from '@milon-hobe/shared';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../database/prisma.service';
import {
  IncompleteAssessmentError,
  InvalidAnswerForScoringError,
  InvalidScoringConfigurationError,
  scoreAssessmentAttempt,
} from './personality-scoring.engine';

interface LockedAttemptRow {
  id: string;
  user_id: string;
  questionnaire_id: string;
  questionnaire_version: number;
  status: AssessmentAttemptStatus;
}

export interface ProgressQuestionMeta {
  id: string;
  isRequired: boolean;
}

/**
 * Pure deterministic progress calculator.
 * - Counts ONLY answers belonging to the attempt's active questionnaire questions.
 * - Optional questions never block completion readiness.
 * - Floor rounding ensures completionPercent reaches 100 ONLY when all required questions are answered.
 */
export function computeAssessmentProgress(
  activeQuestions: ProgressQuestionMeta[],
  answeredQuestionIds: ReadonlySet<string>,
  attemptStatus: AssessmentAttemptStatus,
): AssessmentProgressDto {
  let requiredCount = 0;
  let answeredRequiredCount = 0;
  let optionalCount = 0;
  let answeredOptionalCount = 0;

  for (const q of activeQuestions) {
    const answered = answeredQuestionIds.has(q.id);
    if (q.isRequired) {
      requiredCount += 1;
      if (answered) answeredRequiredCount += 1;
    } else {
      optionalCount += 1;
      if (answered) answeredOptionalCount += 1;
    }
  }

  const totalCount = requiredCount + optionalCount;
  const answeredCount = answeredRequiredCount + answeredOptionalCount;
  const remainingRequiredCount = Math.max(0, requiredCount - answeredRequiredCount);
  const completionPercent =
    requiredCount === 0 ? 100 : Math.floor((answeredRequiredCount / requiredCount) * 100);
  const readyToComplete = attemptStatus === 'IN_PROGRESS' && remainingRequiredCount === 0;

  return {
    totalCount,
    requiredCount,
    answeredCount,
    answeredRequiredCount,
    remainingRequiredCount,
    optionalCount,
    answeredOptionalCount,
    completionPercent,
    readyToComplete,
  };
}

function areStringArraysEqualUnordered(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  const sortedA = [...a].sort();
  const sortedB = [...b].sort();
  return sortedA.every((val, idx) => val === sortedB[idx]);
}

@Injectable()
export class PersonalityService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /**
   * Returns the latest PUBLISHED non-clinical personality questionnaire version.
   * Explicitly excludes internal scoring weights, option score values, and reverseScored flags.
   */
  async getCurrentQuestionnaire(): Promise<CurrentQuestionnaireResponse> {
    const questionnaire = await this.prisma.assessmentQuestionnaire.findFirst({
      where: {
        key: CORE_PERSONALITY_QUESTIONNAIRE_KEY,
        status: 'PUBLISHED',
      },
      orderBy: { version: 'desc' },
      select: this.questionnairePublicSelect(),
    });

    if (!questionnaire) {
      throw new NotFoundException('No published personality questionnaire is currently available');
    }

    return this.mapQuestionnaireResponse(questionnaire);
  }

  /**
   * Returns the exact immutable questionnaire version bound to an owner's attempt.
   * Prevents mid-attempt silent version switching if a newer questionnaire is published.
   */
  async getQuestionnaireForAttempt(
    userId: string,
    attemptId: string,
    ipAddress?: string,
  ): Promise<CurrentQuestionnaireResponse> {
    await this.assertActiveConsentOrThrow(this.prisma, userId, attemptId, ipAddress);

    const attempt = await this.prisma.assessmentAttempt.findFirst({
      where: { id: attemptId, userId },
      select: { questionnaireId: true },
    });
    if (!attempt) {
      throw new NotFoundException('Assessment attempt not found');
    }

    const questionnaire = await this.prisma.assessmentQuestionnaire.findUnique({
      where: { id: attempt.questionnaireId },
      select: this.questionnairePublicSelect(),
    });
    if (!questionnaire) {
      throw new NotFoundException('Assessment questionnaire version not found');
    }

    return this.mapQuestionnaireResponse(questionnaire);
  }

  /**
   * Returns the authenticated user's current IN_PROGRESS attempt (if any) and latest
   * COMPLETED attempt summary without creating a new attempt or exposing raw answers/scores.
   * Requires active PERSONALITY_ASSESSMENT_DATA_USE consent.
   */
  async getAttemptsOverview(
    userId: string,
    ipAddress?: string,
  ): Promise<AssessmentAttemptsOverviewResponse> {
    await this.assertActiveConsentOrThrow(this.prisma, userId, null, ipAddress);

    const selectFields = {
      id: true,
      questionnaireId: true,
      questionnaireVersion: true,
      status: true,
      startedAt: true,
      completedAt: true,
      abandonedAt: true,
      questionnaire: { select: { key: true } },
    } as const;

    const [activeRow, latestCompletedRow] = await Promise.all([
      this.prisma.assessmentAttempt.findFirst({
        where: { userId, status: 'IN_PROGRESS' },
        orderBy: { startedAt: 'desc' },
        select: selectFields,
      }),
      this.prisma.assessmentAttempt.findFirst({
        where: { userId, status: 'COMPLETED' },
        orderBy: { completedAt: 'desc' },
        select: selectFields,
      }),
    ]);

    const activeAttempt = activeRow
      ? this.mapAttemptSummary(
          activeRow,
          activeRow.questionnaire.key,
          await this.loadProgress(
            this.prisma,
            activeRow.id,
            activeRow.questionnaireId,
            activeRow.status as AssessmentAttemptStatus,
          ),
        )
      : null;

    const latestCompletedAttempt = latestCompletedRow
      ? this.mapAttemptSummary(
          latestCompletedRow,
          latestCompletedRow.questionnaire.key,
          await this.loadProgress(
            this.prisma,
            latestCompletedRow.id,
            latestCompletedRow.questionnaireId,
            latestCompletedRow.status as AssessmentAttemptStatus,
          ),
        )
      : null;

    return { activeAttempt, latestCompletedAttempt };
  }

  /**
   * Starts (or idempotently resumes) an IN_PROGRESS assessment attempt for the authenticated user.
   * Requires active account and explicit latest PERSONALITY_ASSESSMENT_DATA_USE consent.
   */
  async startAttempt(
    userId: string,
    input: StartAssessmentAttemptRequest,
    ipAddress?: string,
  ): Promise<AssessmentAttemptSummaryDto> {
    await this.assertActiveConsentOrThrow(this.prisma, userId, null, ipAddress);

    return this.prisma.$transaction(async (tx) => {
      // Serialize concurrent start requests for the same user (separate namespace from matching locks).
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${userId}, 501))`;

      const user = await tx.user.findUnique({
        where: { id: userId },
        select: { accountStatus: true, deletedAt: true },
      });
      if (!user || user.deletedAt !== null || user.accountStatus !== 'ACTIVE') {
        throw new ForbiddenException('An active account is required to start an assessment');
      }

      // Re-check consent inside transaction to prevent TOCTOU race with consent withdrawal.
      const stillConsented = await this.hasActivePersonalityConsent(tx, userId);
      if (!stillConsented) {
        throw new ForbiddenException(
          'Active PERSONALITY_ASSESSMENT_DATA_USE consent is required before starting a personality assessment',
        );
      }

      const questionnaire = await tx.assessmentQuestionnaire.findFirst({
        where: {
          key: CORE_PERSONALITY_QUESTIONNAIRE_KEY,
          status: 'PUBLISHED',
          ...(input.questionnaireVersion !== undefined
            ? { version: input.questionnaireVersion }
            : {}),
        },
        orderBy: { version: 'desc' },
        select: { id: true, key: true, version: true },
      });

      if (!questionnaire) {
        throw new NotFoundException('Requested published questionnaire version not found');
      }

      const existing = await tx.assessmentAttempt.findFirst({
        where: {
          userId,
          questionnaireId: questionnaire.id,
          status: 'IN_PROGRESS',
        },
        select: {
          id: true,
          questionnaireId: true,
          questionnaireVersion: true,
          status: true,
          startedAt: true,
          completedAt: true,
          abandonedAt: true,
        },
      });

      if (existing) {
        const progress = await this.loadProgress(
          tx,
          existing.id,
          existing.questionnaireId,
          existing.status as AssessmentAttemptStatus,
        );
        return this.mapAttemptSummary(existing, questionnaire.key, progress);
      }

      const created = await tx.assessmentAttempt.create({
        data: {
          id: randomUUID(),
          userId,
          questionnaireId: questionnaire.id,
          questionnaireVersion: questionnaire.version,
          status: 'IN_PROGRESS',
        },
        select: {
          id: true,
          questionnaireId: true,
          questionnaireVersion: true,
          status: true,
          startedAt: true,
          completedAt: true,
          abandonedAt: true,
        },
      });

      await this.audit.record(
        {
          actorUserId: userId,
          action: 'PERSONALITY_ASSESSMENT_STARTED',
          targetType: 'AssessmentAttempt',
          targetId: created.id,
          metadata: {
            policyVersion: CURRENT_POLICY_VERSIONS.PERSONALITY_ASSESSMENT_DATA_USE,
            reason: 'started',
          },
          ipAddress,
        },
        tx,
      );

      const progress = await this.loadProgress(
        tx,
        created.id,
        created.questionnaireId,
        created.status as AssessmentAttemptStatus,
      );
      return this.mapAttemptSummary(created, questionnaire.key, progress);
    });
  }

  /**
   * Returns a single assessment attempt, progress breakdown, and saved answers strictly for its owner.
   * Requires active consent so withdrawn users cannot retrieve sensitive answers.
   * Returns 404 for both nonexistent and foreign-owned attempts to prevent IDOR enumeration.
   */
  async getAttemptById(
    userId: string,
    attemptId: string,
    ipAddress?: string,
  ): Promise<AssessmentAttemptDetailResponse> {
    await this.assertActiveConsentOrThrow(this.prisma, userId, attemptId, ipAddress);

    const attempt = await this.prisma.assessmentAttempt.findFirst({
      where: {
        id: attemptId,
        userId,
      },
      select: {
        id: true,
        questionnaireId: true,
        questionnaireVersion: true,
        status: true,
        startedAt: true,
        completedAt: true,
        abandonedAt: true,
        questionnaire: {
          select: { key: true },
        },
        answers: {
          orderBy: { answeredAt: 'asc' },
          select: {
            questionId: true,
            likertValue: true,
            selectedOptionId: true,
            selectedOptionIds: true,
            answeredAt: true,
            question: {
              select: { questionKey: true },
            },
          },
        },
      },
    });

    if (!attempt) {
      throw new NotFoundException('Assessment attempt not found');
    }

    const progress = await this.loadProgress(
      this.prisma,
      attempt.id,
      attempt.questionnaireId,
      attempt.status as AssessmentAttemptStatus,
    );

    const answers: SavedAssessmentAnswerDto[] = attempt.answers.map((ans) => ({
      questionId: ans.questionId,
      questionKey: ans.question.questionKey,
      likertValue: ans.likertValue,
      selectedOptionId: ans.selectedOptionId,
      selectedOptionIds: ans.selectedOptionIds,
      answeredAt: ans.answeredAt.toISOString(),
    }));

    return {
      attempt: this.mapAttemptSummary(attempt, attempt.questionnaire.key, progress),
      answers,
    };
  }

  /**
   * Lightweight owner-only progress & completion-readiness snapshot (omits raw answers).
   */
  async getAttemptProgress(
    userId: string,
    attemptId: string,
    ipAddress?: string,
  ): Promise<AssessmentAttemptProgressResponse> {
    await this.assertActiveConsentOrThrow(this.prisma, userId, attemptId, ipAddress);

    const attempt = await this.prisma.assessmentAttempt.findFirst({
      where: { id: attemptId, userId },
      select: {
        id: true,
        questionnaireId: true,
        questionnaireVersion: true,
        status: true,
      },
    });
    if (!attempt) {
      throw new NotFoundException('Assessment attempt not found');
    }

    const status = attempt.status as AssessmentAttemptStatus;
    const progress = await this.loadProgress(
      this.prisma,
      attempt.id,
      attempt.questionnaireId,
      status,
    );

    return {
      attemptId: attempt.id,
      questionnaireId: attempt.questionnaireId,
      questionnaireVersion: attempt.questionnaireVersion,
      status,
      progress,
    };
  }

  /**
   * Saves or idempotently updates an answer within the owner's IN_PROGRESS attempt.
   * Validates ownership, consent (inside transaction to prevent TOCTOU), attempt status,
   * questionnaire version membership, question type, and MULTI_CHOICE min/max bounds.
   * Never logs raw answer values or option IDs.
   */
  async submitAnswer(
    userId: string,
    attemptId: string,
    input: SubmitAssessmentAnswerRequest,
    ipAddress?: string,
  ): Promise<SubmitAssessmentAnswerResponse> {
    // Pre-check outside transaction so consent-denial audit event persists reliably.
    await this.assertActiveConsentOrThrow(this.prisma, userId, attemptId, ipAddress);

    return this.prisma.$transaction(async (tx) => {
      // Re-verify consent inside transaction to prevent TOCTOU revocation race.
      const hasConsent = await this.hasActivePersonalityConsent(tx, userId);
      if (!hasConsent) {
        throw new ForbiddenException(
          'Active PERSONALITY_ASSESSMENT_DATA_USE consent is required to save assessment answers',
        );
      }

      const rows = await tx.$queryRaw<LockedAttemptRow[]>`
        SELECT "id", "user_id", "questionnaire_id", "questionnaire_version", "status"
        FROM "assessment_attempts"
        WHERE "id" = ${attemptId}::uuid AND "user_id" = ${userId}::uuid
        FOR UPDATE
      `;
      const attempt = rows[0];
      if (!attempt) {
        throw new NotFoundException('Assessment attempt not found');
      }

      if (attempt.status !== 'IN_PROGRESS') {
        throw new ConflictException(
          'Cannot modify answers for a completed or abandoned assessment attempt',
        );
      }

      const question = await tx.assessmentQuestion.findFirst({
        where: {
          id: input.questionId,
          questionnaireId: attempt.questionnaire_id,
          isActive: true,
        },
        select: {
          id: true,
          questionKey: true,
          questionType: true,
          minSelections: true,
          maxSelections: true,
          options: {
            select: { id: true },
          },
        },
      });

      if (!question) {
        throw new BadRequestException(
          'Question does not belong to this assessment questionnaire version',
        );
      }

      const validOptionIds = new Set(question.options.map((opt) => opt.id));
      let likertValue: number | null = null;
      let selectedOptionId: string | null = null;
      let selectedOptionIds: string[] = [];

      if (question.questionType === 'LIKERT_5') {
        if (input.likertValue === undefined) {
          throw new BadRequestException('LIKERT_5 questions require a likertValue between 1 and 5');
        }
        likertValue = input.likertValue;
      } else if (question.questionType === 'SINGLE_CHOICE') {
        if (!input.selectedOptionId || !validOptionIds.has(input.selectedOptionId)) {
          throw new BadRequestException(
            'SINGLE_CHOICE questions require a valid selectedOptionId for this question',
          );
        }
        selectedOptionId = input.selectedOptionId;
      } else if (question.questionType === 'MULTI_CHOICE') {
        const minAllowed = Math.max(0, question.minSelections);
        const maxAllowed = Math.min(
          question.maxSelections,
          ASSESSMENT_LIMITS.maxMultiChoiceSelections,
          validOptionIds.size,
        );
        if (
          !input.selectedOptionIds ||
          input.selectedOptionIds.length < minAllowed ||
          input.selectedOptionIds.length > maxAllowed ||
          input.selectedOptionIds.some((id) => !validOptionIds.has(id))
        ) {
          throw new BadRequestException(
            `MULTI_CHOICE questions require between ${minAllowed} and ${maxAllowed} valid unique option IDs for this question`,
          );
        }
        selectedOptionIds = input.selectedOptionIds;
      }

      const existing = await tx.assessmentAnswer.findUnique({
        where: {
          attemptId_questionId: {
            attemptId: attempt.id,
            questionId: question.id,
          },
        },
        select: {
          id: true,
          likertValue: true,
          selectedOptionId: true,
          selectedOptionIds: true,
          answeredAt: true,
        },
      });

      let changeStatus: AnswerChangeStatus;
      let saved: {
        questionId: string;
        likertValue: number | null;
        selectedOptionId: string | null;
        selectedOptionIds: string[];
        answeredAt: Date;
      };

      const isIdentical =
        existing !== null &&
        existing.likertValue === likertValue &&
        existing.selectedOptionId === selectedOptionId &&
        areStringArraysEqualUnordered(existing.selectedOptionIds, selectedOptionIds);

      if (isIdentical) {
        changeStatus = 'UNCHANGED';
        saved = {
          questionId: question.id,
          likertValue: existing.likertValue,
          selectedOptionId: existing.selectedOptionId,
          selectedOptionIds: existing.selectedOptionIds,
          answeredAt: existing.answeredAt,
        };
      } else {
        changeStatus = existing === null ? 'CREATED' : 'UPDATED';
        saved = await tx.assessmentAnswer.upsert({
          where: {
            attemptId_questionId: {
              attemptId: attempt.id,
              questionId: question.id,
            },
          },
          update: {
            likertValue,
            selectedOptionId,
            selectedOptionIds,
            answeredAt: new Date(),
          },
          create: {
            id: randomUUID(),
            attemptId: attempt.id,
            questionId: question.id,
            likertValue,
            selectedOptionId,
            selectedOptionIds,
          },
          select: {
            questionId: true,
            likertValue: true,
            selectedOptionId: true,
            selectedOptionIds: true,
            answeredAt: true,
          },
        });
      }

      const progress = await this.loadProgress(
        tx,
        attempt.id,
        attempt.questionnaire_id,
        'IN_PROGRESS',
      );
      return {
        attemptId: attempt.id,
        answer: {
          questionId: saved.questionId,
          questionKey: question.questionKey,
          likertValue: saved.likertValue,
          selectedOptionId: saved.selectedOptionId,
          selectedOptionIds: saved.selectedOptionIds,
          answeredAt: saved.answeredAt.toISOString(),
        },
        updated: changeStatus === 'UPDATED',
        changeStatus,
        answeredCount: progress.answeredCount,
        requiredCount: progress.requiredCount,
        totalCount: progress.totalCount,
        progress,
      };
    });
  }

  /**
   * Atomically validates completeness, computes deterministic server-side dimension scores,
   * persists an immutable AssessmentResult, and transitions IN_PROGRESS -> COMPLETED.
   *
   * - Idempotent on already COMPLETED attempts (returns stored historical result without recalculating).
   * - Rejects ABANDONED attempts with 409 Conflict (never reopens terminal attempts).
   * - Requires active PERSONALITY_ASSESSMENT_DATA_USE consent (re-checked inside transaction).
   * - Locks the attempt row (FOR UPDATE) so concurrent completions / answer writes serialize cleanly.
   */
  async completeAttempt(
    userId: string,
    attemptId: string,
    ipAddress?: string,
    now: Date = new Date(),
  ): Promise<CompleteAssessmentAttemptResponse> {
    await this.assertActiveConsentOrThrow(this.prisma, userId, attemptId, ipAddress);

    return this.prisma.$transaction(async (tx) => {
      const hasConsent = await this.hasActivePersonalityConsent(tx, userId);
      if (!hasConsent) {
        throw new ForbiddenException(
          'Active PERSONALITY_ASSESSMENT_DATA_USE consent is required to complete an assessment',
        );
      }

      const rows = await tx.$queryRaw<Array<LockedAttemptRow & { completed_at: Date | null }>>`
        SELECT "id", "user_id", "questionnaire_id", "questionnaire_version", "status", "completed_at"
        FROM "assessment_attempts"
        WHERE "id" = ${attemptId}::uuid AND "user_id" = ${userId}::uuid
        FOR UPDATE
      `;
      const attempt = rows[0];
      if (!attempt) {
        throw new NotFoundException('Assessment attempt not found');
      }

      if (attempt.status === 'ABANDONED') {
        throw new ConflictException('Cannot complete an abandoned assessment attempt');
      }

      if (attempt.status === 'COMPLETED') {
        const existingResult = await tx.assessmentResult.findUnique({
          where: {
            attemptId_algorithmVersion: {
              attemptId: attempt.id,
              algorithmVersion: PERSONALITY_SCORING_ALGORITHM_VERSION,
            },
          },
          select: {
            attemptId: true,
            questionnaireId: true,
            questionnaireVersion: true,
            algorithmVersion: true,
            dimensionScores: true,
            calculatedAt: true,
            questionnaire: {
              select: { key: true, disclaimer: true },
            },
          },
        });
        if (!existingResult) {
          throw new NotFoundException('Stored assessment result not found');
        }
        return {
          attemptId: attempt.id,
          status: 'COMPLETED',
          alreadyCompleted: true,
          result: this.mapResultSummary(
            existingResult,
            attempt.completed_at ?? existingResult.calculatedAt,
          ),
        };
      }

      // Load trusted questionnaire scoring configuration and saved answers inside the same tx.
      const [questionnaire, questions, answers] = await Promise.all([
        tx.assessmentQuestionnaire.findUnique({
          where: { id: attempt.questionnaire_id },
          select: { id: true, key: true, version: true, disclaimer: true },
        }),
        tx.assessmentQuestion.findMany({
          where: { questionnaireId: attempt.questionnaire_id, isActive: true },
          select: {
            id: true,
            questionKey: true,
            questionType: true,
            isRequired: true,
            isActive: true,
            scoringWeight: true,
            reverseScored: true,
            minSelections: true,
            maxSelections: true,
            dimension: { select: { key: true } },
            options: { select: { id: true, scoreValue: true } },
          },
        }),
        tx.assessmentAnswer.findMany({
          where: { attemptId: attempt.id },
          select: {
            questionId: true,
            likertValue: true,
            selectedOptionId: true,
            selectedOptionIds: true,
          },
        }),
      ]);

      if (!questionnaire) {
        throw new InternalServerErrorException('Assessment scoring configuration is unavailable');
      }

      let scored;
      try {
        scored = scoreAssessmentAttempt(
          questions.map((q) => ({
            id: q.id,
            questionKey: q.questionKey,
            dimensionKey: q.dimension.key,
            questionType: q.questionType as AssessmentQuestionType,
            isRequired: q.isRequired,
            isActive: q.isActive,
            scoringWeight: q.scoringWeight,
            reverseScored: q.reverseScored,
            minSelections: q.minSelections,
            maxSelections: q.maxSelections,
            options: q.options,
          })),
          answers,
          PERSONALITY_SCORING_ALGORITHM_VERSION,
        );
      } catch (error) {
        if (error instanceof IncompleteAssessmentError) {
          throw new BadRequestException(error.message);
        }
        if (error instanceof InvalidAnswerForScoringError) {
          throw new BadRequestException('One or more stored answers are invalid for scoring');
        }
        if (error instanceof InvalidScoringConfigurationError) {
          throw new InternalServerErrorException(
            'Unable to compute assessment results due to invalid scoring configuration',
          );
        }
        throw error;
      }

      // Persist immutable result and transition attempt to COMPLETED atomically.
      const createdResult = await tx.assessmentResult.create({
        data: {
          id: randomUUID(),
          attemptId: attempt.id,
          userId,
          questionnaireId: questionnaire.id,
          questionnaireVersion: questionnaire.version,
          algorithmVersion: scored.algorithmVersion,
          dimensionScores: scored.dimensionScores,
          isLatestForAlgorithm: true,
          calculatedAt: now,
        },
        select: {
          attemptId: true,
          questionnaireId: true,
          questionnaireVersion: true,
          algorithmVersion: true,
          dimensionScores: true,
          calculatedAt: true,
        },
      });

      await tx.assessmentAttempt.update({
        where: { id: attempt.id },
        data: {
          status: 'COMPLETED',
          completedAt: now,
        },
      });

      await this.audit.record(
        {
          actorUserId: userId,
          action: 'PERSONALITY_ASSESSMENT_COMPLETED',
          targetType: 'AssessmentAttempt',
          targetId: attempt.id,
          metadata: {
            policyVersion: CURRENT_POLICY_VERSIONS.PERSONALITY_ASSESSMENT_DATA_USE,
            reason: 'completed',
            count: Object.keys(scored.dimensionScores).length,
          },
          ipAddress,
        },
        tx,
      );

      return {
        attemptId: attempt.id,
        status: 'COMPLETED',
        alreadyCompleted: false,
        result: this.mapResultSummary(
          {
            ...createdResult,
            questionnaire: {
              key: questionnaire.key,
              disclaimer: questionnaire.disclaimer,
            },
          },
          now,
        ),
      };
    });
  }

  /**
   * Explicitly abandons an owner's IN_PROGRESS assessment attempt.
   * Idempotent if already ABANDONED; rejects COMPLETED attempts with 409 Conflict.
   */
  async abandonAttempt(
    userId: string,
    attemptId: string,
    ipAddress?: string,
    now: Date = new Date(),
  ): Promise<AbandonAssessmentAttemptResponse> {
    await this.assertActiveConsentOrThrow(this.prisma, userId, attemptId, ipAddress);

    return this.prisma.$transaction(async (tx) => {
      const hasConsent = await this.hasActivePersonalityConsent(tx, userId);
      if (!hasConsent) {
        throw new ForbiddenException(
          'Active PERSONALITY_ASSESSMENT_DATA_USE consent is required to abandon an assessment',
        );
      }

      const rows = await tx.$queryRaw<Array<LockedAttemptRow & { abandoned_at: Date | null }>>`
        SELECT "id", "user_id", "questionnaire_id", "questionnaire_version", "status", "abandoned_at"
        FROM "assessment_attempts"
        WHERE "id" = ${attemptId}::uuid AND "user_id" = ${userId}::uuid
        FOR UPDATE
      `;
      const attempt = rows[0];
      if (!attempt) {
        throw new NotFoundException('Assessment attempt not found');
      }

      if (attempt.status === 'COMPLETED') {
        throw new ConflictException('Cannot abandon a completed assessment attempt');
      }

      if (attempt.status === 'ABANDONED') {
        return {
          attemptId: attempt.id,
          status: 'ABANDONED',
          alreadyAbandoned: true,
          abandonedAt: (attempt.abandoned_at ?? now).toISOString(),
        };
      }

      await tx.assessmentAttempt.update({
        where: { id: attempt.id },
        data: {
          status: 'ABANDONED',
          abandonedAt: now,
        },
      });

      await this.audit.record(
        {
          actorUserId: userId,
          action: 'PERSONALITY_ASSESSMENT_ABANDONED',
          targetType: 'AssessmentAttempt',
          targetId: attempt.id,
          metadata: {
            policyVersion: CURRENT_POLICY_VERSIONS.PERSONALITY_ASSESSMENT_DATA_USE,
            reason: 'abandoned',
          },
          ipAddress,
        },
        tx,
      );

      return {
        attemptId: attempt.id,
        status: 'ABANDONED',
        alreadyAbandoned: false,
        abandonedAt: now.toISOString(),
      };
    });
  }

  /**
   * Retrieves the stored immutable personality result summary strictly for its owner.
   * Requires active consent; returns 404 for foreign, missing, or uncompleted attempts.
   * Never exposes raw answers, scoring weights, or reverse-scoring flags.
   */
  async getAttemptResult(
    userId: string,
    attemptId: string,
    ipAddress?: string,
  ): Promise<AssessmentResultSummaryDto> {
    await this.assertActiveConsentOrThrow(this.prisma, userId, attemptId, ipAddress);

    const attempt = await this.prisma.assessmentAttempt.findFirst({
      where: {
        id: attemptId,
        userId,
        status: 'COMPLETED',
      },
      select: {
        id: true,
        completedAt: true,
      },
    });
    if (!attempt || !attempt.completedAt) {
      throw new NotFoundException('Completed assessment result not found');
    }

    const result = await this.prisma.assessmentResult.findFirst({
      where: {
        attemptId: attempt.id,
        userId,
        isLatestForAlgorithm: true,
      },
      orderBy: { calculatedAt: 'desc' },
      select: {
        attemptId: true,
        questionnaireId: true,
        questionnaireVersion: true,
        algorithmVersion: true,
        dimensionScores: true,
        calculatedAt: true,
        questionnaire: {
          select: { key: true, disclaimer: true },
        },
      },
    });

    if (!result) {
      throw new NotFoundException('Completed assessment result not found');
    }

    return this.mapResultSummary(result, attempt.completedAt);
  }

  private mapResultSummary(
    row: {
      attemptId: string;
      questionnaireId: string;
      questionnaireVersion: number;
      algorithmVersion: string;
      dimensionScores: Prisma.JsonValue;
      calculatedAt: Date;
      questionnaire: { key: string; disclaimer: string };
    },
    completedAt: Date,
  ): AssessmentResultSummaryDto {
    const scores: Record<string, number> = {};
    if (
      row.dimensionScores &&
      typeof row.dimensionScores === 'object' &&
      !Array.isArray(row.dimensionScores)
    ) {
      for (const [key, val] of Object.entries(row.dimensionScores)) {
        if (typeof val === 'number' && Number.isFinite(val)) {
          scores[key] = val;
        }
      }
    }

    return {
      attemptId: row.attemptId,
      questionnaireId: row.questionnaireId,
      questionnaireKey: row.questionnaire.key,
      questionnaireVersion: row.questionnaireVersion,
      algorithmVersion: row.algorithmVersion,
      completedAt: completedAt.toISOString(),
      calculatedAt: row.calculatedAt.toISOString(),
      dimensionScores: scores,
      disclaimer: row.questionnaire.disclaimer || PERSONALITY_DISCLAIMER,
    };
  }

  private questionnairePublicSelect() {
    return {
      id: true,
      key: true,
      version: true,
      title: true,
      description: true,
      disclaimer: true,
      status: true,
      publishedAt: true,
      questions: {
        where: { isActive: true },
        orderBy: { displayOrder: 'asc' as const },
        select: {
          id: true,
          questionKey: true,
          prompt: true,
          questionType: true,
          displayOrder: true,
          isRequired: true,
          minSelections: true,
          maxSelections: true,
          dimension: {
            select: {
              key: true,
              displayName: true,
              description: true,
              sortOrder: true,
            },
          },
          options: {
            orderBy: { displayOrder: 'asc' as const },
            select: {
              id: true,
              optionKey: true,
              label: true,
              displayOrder: true,
            },
          },
        },
      },
    };
  }

  private mapQuestionnaireResponse(questionnaire: {
    id: string;
    key: string;
    version: number;
    title: string;
    description: string;
    disclaimer: string;
    status: string;
    publishedAt: Date | null;
    questions: Array<{
      id: string;
      questionKey: string;
      prompt: string;
      questionType: string;
      displayOrder: number;
      isRequired: boolean;
      minSelections: number;
      maxSelections: number;
      dimension: { key: string; displayName: string; description: string; sortOrder: number };
      options: Array<{ id: string; optionKey: string; label: string; displayOrder: number }>;
    }>;
  }): CurrentQuestionnaireResponse {
    const dimensionMap = new Map<
      string,
      { key: string; displayName: string; description: string; sortOrder: number }
    >();
    for (const q of questionnaire.questions) {
      if (!dimensionMap.has(q.dimension.key)) {
        dimensionMap.set(q.dimension.key, q.dimension);
      }
    }
    const dimensions = [...dimensionMap.values()].sort((a, b) => a.sortOrder - b.sortOrder);

    return {
      questionnaire: {
        id: questionnaire.id,
        key: questionnaire.key,
        version: questionnaire.version,
        title: questionnaire.title,
        description: questionnaire.description,
        disclaimer: questionnaire.disclaimer,
        status: questionnaire.status as AssessmentQuestionnaireStatus,
        publishedAt: questionnaire.publishedAt ? questionnaire.publishedAt.toISOString() : null,
      },
      dimensions,
      questions: questionnaire.questions.map((q) => ({
        id: q.id,
        questionKey: q.questionKey,
        dimensionKey: q.dimension.key,
        prompt: q.prompt,
        questionType: q.questionType as AssessmentQuestionType,
        displayOrder: q.displayOrder,
        isRequired: q.isRequired,
        minSelections: q.minSelections,
        maxSelections: q.maxSelections,
        options: q.options,
      })),
    };
  }

  private async hasActivePersonalityConsent(
    client: PrismaService | Prisma.TransactionClient,
    userId: string,
  ): Promise<boolean> {
    const latest = await client.userConsent.findFirst({
      where: {
        userId,
        consentType: 'PERSONALITY_ASSESSMENT_DATA_USE',
      },
      orderBy: [{ recordedAt: 'desc' }, { id: 'desc' }],
      select: { granted: true },
    });
    return latest?.granted === true;
  }

  private async assertActiveConsentOrThrow(
    client: PrismaService,
    userId: string,
    attemptId: string | null,
    ipAddress?: string,
  ): Promise<void> {
    const active = await this.hasActivePersonalityConsent(client, userId);
    if (!active) {
      await this.audit.record({
        actorUserId: userId,
        action: 'PERSONALITY_ASSESSMENT_CONSENT_DENIED',
        targetType: 'AssessmentAttempt',
        targetId: attemptId,
        metadata: { reason: 'consent_missing' },
        ipAddress,
      });
      throw new ForbiddenException(
        'Active PERSONALITY_ASSESSMENT_DATA_USE consent is required to access or update personality assessments',
      );
    }
  }

  private async loadProgress(
    client: PrismaService | Prisma.TransactionClient,
    attemptId: string,
    questionnaireId: string,
    status: AssessmentAttemptStatus,
  ): Promise<AssessmentProgressDto> {
    const [activeQuestions, answers] = await Promise.all([
      client.assessmentQuestion.findMany({
        where: { questionnaireId, isActive: true },
        select: { id: true, isRequired: true },
      }),
      client.assessmentAnswer.findMany({
        where: { attemptId },
        select: { questionId: true },
      }),
    ]);

    const answeredIds = new Set(answers.map((a) => a.questionId));
    return computeAssessmentProgress(activeQuestions, answeredIds, status);
  }

  private mapAttemptSummary(
    row: {
      id: string;
      questionnaireId: string;
      questionnaireVersion: number;
      status: string;
      startedAt: Date;
      completedAt: Date | null;
      abandonedAt: Date | null;
    },
    questionnaireKey: string,
    progress: AssessmentProgressDto,
  ): AssessmentAttemptSummaryDto {
    return {
      id: row.id,
      questionnaireId: row.questionnaireId,
      questionnaireKey,
      questionnaireVersion: row.questionnaireVersion,
      status: row.status as AssessmentAttemptStatus,
      startedAt: row.startedAt.toISOString(),
      completedAt: row.completedAt ? row.completedAt.toISOString() : null,
      abandonedAt: row.abandonedAt ? row.abandonedAt.toISOString() : null,
      answeredCount: progress.answeredCount,
      requiredCount: progress.requiredCount,
      totalCount: progress.totalCount,
      progress,
    };
  }
}
