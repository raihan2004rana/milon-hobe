import { z } from 'zod';
import { HANDLE_REGEX } from '../constants/auth';
import {
  MODERATION_ACTION_STATUSES,
  MODERATION_ACTION_TYPES,
  MODERATION_APPEAL_STATUSES,
  SAFETY_EVIDENCE_TYPES,
  SAFETY_LIMITS,
  SAFETY_REPORT_CATEGORIES,
  SAFETY_REPORT_PRIORITIES,
  SAFETY_REPORT_STATUSES,
} from '../constants/safety';

export const SafetyEntityIdParamSchema = z.strictObject({
  id: z.string().uuid('Invalid identifier'),
});
export type SafetyEntityIdParam = z.infer<typeof SafetyEntityIdParamSchema>;

export const CreateSafetyReportRequestSchema = z
  .strictObject({
    targetHandle: z.string().trim().toLowerCase().regex(HANDLE_REGEX, 'Invalid target handle'),
    category: z.enum(SAFETY_REPORT_CATEGORIES),
    description: z.string().trim().max(SAFETY_LIMITS.descriptionMaxLength).optional(),
    resourceType: z.enum(SAFETY_EVIDENCE_TYPES).optional(),
    resourceId: z.string().uuid('Invalid resource ID').optional(),
  })
  .superRefine((data, ctx) => {
    if (data.resourceType && !data.resourceId) {
      ctx.addIssue({
        code: 'custom',
        message: 'resourceId is required when resourceType is provided',
        path: ['resourceId'],
      });
    }
    if (!data.resourceType && data.resourceId) {
      ctx.addIssue({
        code: 'custom',
        message: 'resourceType is required when resourceId is provided',
        path: ['resourceType'],
      });
    }
  });
export type CreateSafetyReportRequest = z.infer<typeof CreateSafetyReportRequestSchema>;

export const UserReportSummaryDtoSchema = z.strictObject({
  id: z.string().uuid(),
  targetHandle: z.string(),
  category: z.enum(SAFETY_REPORT_CATEGORIES),
  status: z.enum(SAFETY_REPORT_STATUSES),
  hasDescription: z.boolean(),
  evidenceCount: z.number().int().min(0),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});
export type UserReportSummaryDto = z.infer<typeof UserReportSummaryDtoSchema>;

export const UserEnforcementNoticeDtoSchema = z.strictObject({
  id: z.string().uuid(),
  actionType: z.enum(MODERATION_ACTION_TYPES),
  status: z.enum(MODERATION_ACTION_STATUSES),
  reasonCategory: z.string(),
  userExplanation: z.string(),
  effectiveAt: z.string().datetime(),
  expiresAt: z.string().datetime().nullable(),
  canAppeal: z.boolean(),
});
export type UserEnforcementNoticeDto = z.infer<typeof UserEnforcementNoticeDtoSchema>;

export const SubmitAppealRequestSchema = z.strictObject({
  moderationActionId: z.string().uuid('Invalid enforcement action ID'),
  explanation: z.string().trim().max(SAFETY_LIMITS.appealExplanationMaxLength).optional(),
});
export type SubmitAppealRequest = z.infer<typeof SubmitAppealRequestSchema>;

export const UserAppealDtoSchema = z.strictObject({
  id: z.string().uuid(),
  moderationActionId: z.string().uuid(),
  actionType: z.enum(MODERATION_ACTION_TYPES),
  status: z.enum(MODERATION_APPEAL_STATUSES),
  decisionExplanation: z.string().nullable(),
  createdAt: z.string().datetime(),
  reviewedAt: z.string().datetime().nullable(),
});
export type UserAppealDto = z.infer<typeof UserAppealDtoSchema>;

export const ModerationQueueQuerySchema = z.strictObject({
  status: z.enum(SAFETY_REPORT_STATUSES).optional(),
  priority: z.enum(SAFETY_REPORT_PRIORITIES).optional(),
  limit: z.coerce.number().int().min(1).max(SAFETY_LIMITS.maxPageLimit).default(20),
});
export type ModerationQueueQuery = z.infer<typeof ModerationQueueQuerySchema>;

export const AssignReportRequestSchema = z.strictObject({
  assigneeUserId: z.string().uuid().optional(),
});
export type AssignReportRequest = z.infer<typeof AssignReportRequestSchema>;

export const UpdateReportStatusRequestSchema = z.strictObject({
  status: z.enum(SAFETY_REPORT_STATUSES),
  priority: z.enum(SAFETY_REPORT_PRIORITIES).optional(),
});
export type UpdateReportStatusRequest = z.infer<typeof UpdateReportStatusRequestSchema>;

export const AddModerationNoteRequestSchema = z.strictObject({
  content: z.string().trim().min(3).max(SAFETY_LIMITS.noteMaxLength),
});
export type AddModerationNoteRequest = z.infer<typeof AddModerationNoteRequestSchema>;

export const ApplyModerationActionRequestSchema = z
  .strictObject({
    actionType: z.enum(MODERATION_ACTION_TYPES),
    reasonCategory: z.string().trim().min(2).max(SAFETY_LIMITS.reasonCategoryMaxLength),
    userExplanation: z.string().trim().min(10).max(SAFETY_LIMITS.userExplanationMaxLength),
    durationHours: z.number().int().min(1).max(SAFETY_LIMITS.maxSuspensionHours).optional(),
  })
  .superRefine((data, ctx) => {
    if (data.actionType === 'TEMPORARY_SUSPENSION' && data.durationHours === undefined) {
      ctx.addIssue({
        code: 'custom',
        message: 'durationHours is required for TEMPORARY_SUSPENSION',
        path: ['durationHours'],
      });
    }
  });
export type ApplyModerationActionRequest = z.infer<typeof ApplyModerationActionRequestSchema>;

export const ReviewAppealRequestSchema = z.strictObject({
  decision: z.enum(['UPHELD', 'OVERTURNED']),
  userExplanation: z.string().trim().min(10).max(SAFETY_LIMITS.userExplanationMaxLength),
});
export type ReviewAppealRequest = z.infer<typeof ReviewAppealRequestSchema>;

export const ModerationOverviewDtoSchema = z.strictObject({
  pendingReports: z.number().int().min(0),
  underReviewReports: z.number().int().min(0),
  needsInfoReports: z.number().int().min(0),
  openAppeals: z.number().int().min(0),
});
export type ModerationOverviewDto = z.infer<typeof ModerationOverviewDtoSchema>;

export const ModeratorEvidenceRefDtoSchema = z.strictObject({
  id: z.string().uuid(),
  evidenceType: z.enum(SAFETY_EVIDENCE_TYPES),
  referenceId: z.string().uuid(),
  createdAt: z.string().datetime(),
});

export const ModeratorNoteDtoSchema = z.strictObject({
  id: z.string().uuid(),
  content: z.string(),
  authorHandle: z.string().nullable(),
  createdAt: z.string().datetime(),
});

export const ModeratorActionDtoSchema = z.strictObject({
  id: z.string().uuid(),
  actionType: z.enum(MODERATION_ACTION_TYPES),
  status: z.enum(MODERATION_ACTION_STATUSES),
  reasonCategory: z.string(),
  userExplanation: z.string(),
  effectiveAt: z.string().datetime(),
  expiresAt: z.string().datetime().nullable(),
});

export const ModeratorReportQueueItemDtoSchema = z.strictObject({
  id: z.string().uuid(),
  targetHandle: z.string(),
  targetDisplayName: z.string(),
  category: z.enum(SAFETY_REPORT_CATEGORIES),
  priority: z.enum(SAFETY_REPORT_PRIORITIES),
  status: z.enum(SAFETY_REPORT_STATUSES),
  assignedToHandle: z.string().nullable(),
  evidenceCount: z.number().int().min(0),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});
export type ModeratorReportQueueItemDto = z.infer<typeof ModeratorReportQueueItemDtoSchema>;

export const ModeratorReportDetailDtoSchema = z.strictObject({
  id: z.string().uuid(),
  targetHandle: z.string(),
  targetDisplayName: z.string(),
  targetAccountStatus: z.string(),
  category: z.enum(SAFETY_REPORT_CATEGORIES),
  priority: z.enum(SAFETY_REPORT_PRIORITIES),
  status: z.enum(SAFETY_REPORT_STATUSES),
  description: z.string().nullable(),
  assignedToHandle: z.string().nullable(),
  triage: z.strictObject({
    analysisMode: z.enum(['DETERMINISTIC_RULES', 'AI_ASSISTED']),
    suggestedPriority: z.enum(SAFETY_REPORT_PRIORITIES),
    aiModerationEnabled: z.boolean(),
    note: z.string(),
  }),
  evidenceRefs: z.array(ModeratorEvidenceRefDtoSchema),
  notes: z.array(ModeratorNoteDtoSchema),
  actions: z.array(ModeratorActionDtoSchema),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});
export type ModeratorReportDetailDto = z.infer<typeof ModeratorReportDetailDtoSchema>;

export const ModeratorAppealItemDtoSchema = z.strictObject({
  id: z.string().uuid(),
  moderationActionId: z.string().uuid(),
  targetHandle: z.string(),
  actionType: z.enum(MODERATION_ACTION_TYPES),
  reasonCategory: z.string(),
  appealStatus: z.enum(MODERATION_APPEAL_STATUSES),
  explanation: z.string().nullable(),
  decisionExplanation: z.string().nullable(),
  createdAt: z.string().datetime(),
  reviewedAt: z.string().datetime().nullable(),
});
export type ModeratorAppealItemDto = z.infer<typeof ModeratorAppealItemDtoSchema>;
