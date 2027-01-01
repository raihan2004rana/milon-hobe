import { z } from 'zod';
import {
  ASSESSMENT_ATTEMPT_STATUSES,
  ASSESSMENT_KEY_REGEX,
  ASSESSMENT_LIMITS,
  ASSESSMENT_QUESTIONNAIRE_STATUSES,
  ASSESSMENT_QUESTION_TYPES,
} from '../constants/personality';

const KeySchema = z
  .string()
  .trim()
  .regex(ASSESSMENT_KEY_REGEX, 'Key must use lowercase letters, numbers, and underscores');

export const PersonalityDimensionSchema = z.strictObject({
  key: KeySchema.max(ASSESSMENT_LIMITS.dimensionKeyMaxLength),
  displayName: z.string().trim().min(2).max(80),
  description: z.string().trim().min(10).max(400),
  sortOrder: z.number().int().min(0),
});
export type PersonalityDimensionDto = z.infer<typeof PersonalityDimensionSchema>;

/**
 * Public-safe option DTO exposed to authenticated respondents.
 * Structurally omits internal scoring weights (scoreValue).
 */
export const AssessmentOptionSchema = z.strictObject({
  id: z.string().uuid(),
  optionKey: KeySchema.max(ASSESSMENT_LIMITS.optionKeyMaxLength),
  label: z.string().trim().min(1).max(160),
  displayOrder: z.number().int().min(0),
});
export type AssessmentOptionDto = z.infer<typeof AssessmentOptionSchema>;

/**
 * Public-safe question DTO exposed to authenticated respondents.
 * Structurally omits scoringWeight and reverseScored.
 */
export const AssessmentQuestionSchema = z.strictObject({
  id: z.string().uuid(),
  questionKey: KeySchema.max(ASSESSMENT_LIMITS.questionKeyMaxLength),
  dimensionKey: KeySchema.max(ASSESSMENT_LIMITS.dimensionKeyMaxLength),
  prompt: z.string().trim().min(5).max(500),
  questionType: z.enum(ASSESSMENT_QUESTION_TYPES),
  displayOrder: z.number().int().min(0),
  isRequired: z.boolean(),
  minSelections: z.number().int().min(0).max(ASSESSMENT_LIMITS.maxMultiChoiceSelections),
  maxSelections: z.number().int().min(1).max(ASSESSMENT_LIMITS.maxMultiChoiceSelections),
  options: z.array(AssessmentOptionSchema),
});
export type AssessmentQuestionDto = z.infer<typeof AssessmentQuestionSchema>;

/**
 * Server-computed assessment progress and submission readiness.
 * completionPercent uses deterministic floor rounding so 100% appears ONLY when
 * every required question has a valid saved answer.
 */
export const AssessmentProgressSchema = z.strictObject({
  totalCount: z.number().int().min(0),
  requiredCount: z.number().int().min(0),
  answeredCount: z.number().int().min(0),
  answeredRequiredCount: z.number().int().min(0),
  remainingRequiredCount: z.number().int().min(0),
  optionalCount: z.number().int().min(0),
  answeredOptionalCount: z.number().int().min(0),
  completionPercent: z.number().int().min(0).max(100),
  readyToComplete: z.boolean(),
});
export type AssessmentProgressDto = z.infer<typeof AssessmentProgressSchema>;

export const AssessmentQuestionnaireVersionSchema = z.strictObject({
  id: z.string().uuid(),
  key: KeySchema,
  version: z.number().int().min(1),
  title: z.string().trim().min(3).max(120),
  description: z.string().trim().min(10).max(600),
  disclaimer: z.string().trim().min(10).max(500),
  status: z.enum(ASSESSMENT_QUESTIONNAIRE_STATUSES),
  publishedAt: z.string().datetime().nullable(),
});
export type AssessmentQuestionnaireVersionDto = z.infer<
  typeof AssessmentQuestionnaireVersionSchema
>;

export const CurrentQuestionnaireResponseSchema = z.strictObject({
  questionnaire: AssessmentQuestionnaireVersionSchema,
  dimensions: z.array(PersonalityDimensionSchema),
  questions: z.array(AssessmentQuestionSchema),
});
export type CurrentQuestionnaireResponse = z.infer<typeof CurrentQuestionnaireResponseSchema>;

export const StartAssessmentAttemptRequestSchema = z.strictObject({
  questionnaireVersion: z.number().int().min(1).optional(),
});
export type StartAssessmentAttemptRequest = z.infer<typeof StartAssessmentAttemptRequestSchema>;

export const AssessmentAttemptSummarySchema = z.strictObject({
  id: z.string().uuid(),
  questionnaireId: z.string().uuid(),
  questionnaireKey: KeySchema,
  questionnaireVersion: z.number().int().min(1),
  status: z.enum(ASSESSMENT_ATTEMPT_STATUSES),
  startedAt: z.string().datetime(),
  completedAt: z.string().datetime().nullable(),
  abandonedAt: z.string().datetime().nullable(),
  answeredCount: z.number().int().min(0),
  requiredCount: z.number().int().min(0),
  totalCount: z.number().int().min(0),
  progress: AssessmentProgressSchema,
});
export type AssessmentAttemptSummaryDto = z.infer<typeof AssessmentAttemptSummarySchema>;

export const AssessmentAttemptsOverviewResponseSchema = z.strictObject({
  activeAttempt: AssessmentAttemptSummarySchema.nullable(),
  latestCompletedAttempt: AssessmentAttemptSummarySchema.nullable(),
});
export type AssessmentAttemptsOverviewResponse = z.infer<
  typeof AssessmentAttemptsOverviewResponseSchema
>;

export const AssessmentAttemptProgressResponseSchema = z.strictObject({
  attemptId: z.string().uuid(),
  questionnaireId: z.string().uuid(),
  questionnaireVersion: z.number().int().min(1),
  status: z.enum(ASSESSMENT_ATTEMPT_STATUSES),
  progress: AssessmentProgressSchema,
});
export type AssessmentAttemptProgressResponse = z.infer<
  typeof AssessmentAttemptProgressResponseSchema
>;

export const SavedAssessmentAnswerSchema = z.strictObject({
  questionId: z.string().uuid(),
  questionKey: KeySchema.max(ASSESSMENT_LIMITS.questionKeyMaxLength),
  likertValue: z
    .number()
    .int()
    .min(ASSESSMENT_LIMITS.likertMin)
    .max(ASSESSMENT_LIMITS.likertMax)
    .nullable(),
  selectedOptionId: z.string().uuid().nullable(),
  selectedOptionIds: z.array(z.string().uuid()).max(ASSESSMENT_LIMITS.maxMultiChoiceSelections),
  answeredAt: z.string().datetime(),
});
export type SavedAssessmentAnswerDto = z.infer<typeof SavedAssessmentAnswerSchema>;

export const AssessmentAttemptDetailResponseSchema = z.strictObject({
  attempt: AssessmentAttemptSummarySchema,
  answers: z.array(SavedAssessmentAnswerSchema),
});
export type AssessmentAttemptDetailResponse = z.infer<typeof AssessmentAttemptDetailResponseSchema>;

/**
 * Strict answer submission contract.
 * Rejects userId, scoreValue, scoringWeight, or any unexpected field.
 * Exactly one answer shape must be supplied and is further checked against question.questionType on the backend.
 */
export const SubmitAssessmentAnswerRequestSchema = z
  .strictObject({
    questionId: z.string().uuid(),
    likertValue: z
      .number()
      .int()
      .min(ASSESSMENT_LIMITS.likertMin)
      .max(ASSESSMENT_LIMITS.likertMax)
      .optional(),
    selectedOptionId: z.string().uuid().optional(),
    selectedOptionIds: z
      .array(z.string().uuid())
      .min(1)
      .max(ASSESSMENT_LIMITS.maxMultiChoiceSelections)
      .optional(),
  })
  .superRefine((data, ctx) => {
    const providedCount =
      (data.likertValue !== undefined ? 1 : 0) +
      (data.selectedOptionId !== undefined ? 1 : 0) +
      (data.selectedOptionIds !== undefined ? 1 : 0);

    if (providedCount !== 1) {
      ctx.addIssue({
        code: 'custom',
        message: 'Provide exactly one of likertValue, selectedOptionId, or selectedOptionIds',
      });
    }

    if (data.selectedOptionIds) {
      const unique = new Set(data.selectedOptionIds);
      if (unique.size !== data.selectedOptionIds.length) {
        ctx.addIssue({
          code: 'custom',
          message: 'Duplicate option IDs are not allowed in selectedOptionIds',
          path: ['selectedOptionIds'],
        });
      }
    }
  });
export type SubmitAssessmentAnswerRequest = z.infer<typeof SubmitAssessmentAnswerRequestSchema>;

export const ANSWER_CHANGE_STATUSES = ['CREATED', 'UPDATED', 'UNCHANGED'] as const;
export type AnswerChangeStatus = (typeof ANSWER_CHANGE_STATUSES)[number];

export const SubmitAssessmentAnswerResponseSchema = z.strictObject({
  attemptId: z.string().uuid(),
  answer: SavedAssessmentAnswerSchema,
  updated: z.boolean(),
  changeStatus: z.enum(ANSWER_CHANGE_STATUSES),
  answeredCount: z.number().int().min(0),
  requiredCount: z.number().int().min(0),
  totalCount: z.number().int().min(0),
  progress: AssessmentProgressSchema,
});
export type SubmitAssessmentAnswerResponse = z.infer<typeof SubmitAssessmentAnswerResponseSchema>;

/**
 * Strict empty request body for completing or abandoning an owned attempt.
 * Rejects client-supplied userId, scores, algorithmVersion, weights, or internal flags.
 */
export const CompleteAssessmentAttemptRequestSchema = z.strictObject({});
export type CompleteAssessmentAttemptRequest = z.infer<
  typeof CompleteAssessmentAttemptRequestSchema
>;

export const AbandonAssessmentAttemptRequestSchema = z.strictObject({});
export type AbandonAssessmentAttemptRequest = z.infer<typeof AbandonAssessmentAttemptRequestSchema>;

/**
 * Strict owner-only DTO for server-computed personality dimension results (private by default).
 * Never exposes raw answers, scoring weights, reverse-scoring flags, or clinical labels.
 */
export const AssessmentResultSummarySchema = z.strictObject({
  attemptId: z.string().uuid(),
  questionnaireId: z.string().uuid(),
  questionnaireKey: KeySchema,
  questionnaireVersion: z.number().int().min(1),
  algorithmVersion: z.string().trim().min(1).max(ASSESSMENT_LIMITS.algorithmVersionMaxLength),
  completedAt: z.string().datetime(),
  calculatedAt: z.string().datetime(),
  dimensionScores: z.record(
    KeySchema.max(ASSESSMENT_LIMITS.dimensionKeyMaxLength),
    z.number().min(0).max(100),
  ),
  disclaimer: z.string().trim().min(10).max(500),
});
export type AssessmentResultSummaryDto = z.infer<typeof AssessmentResultSummarySchema>;

export const CompleteAssessmentAttemptResponseSchema = z.strictObject({
  attemptId: z.string().uuid(),
  status: z.literal('COMPLETED'),
  alreadyCompleted: z.boolean(),
  result: AssessmentResultSummarySchema,
});
export type CompleteAssessmentAttemptResponse = z.infer<
  typeof CompleteAssessmentAttemptResponseSchema
>;

export const AbandonAssessmentAttemptResponseSchema = z.strictObject({
  attemptId: z.string().uuid(),
  status: z.literal('ABANDONED'),
  alreadyAbandoned: z.boolean(),
  abandonedAt: z.string().datetime(),
});
export type AbandonAssessmentAttemptResponse = z.infer<
  typeof AbandonAssessmentAttemptResponseSchema
>;

export const AssessmentAttemptIdParamSchema = z.strictObject({
  id: z.string().uuid('Invalid assessment attempt ID'),
});
export type AssessmentAttemptIdParam = z.infer<typeof AssessmentAttemptIdParamSchema>;
