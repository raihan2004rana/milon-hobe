import { z } from 'zod';
import {
  VERIFICATION_REJECTION_REASONS,
  VERIFICATION_STATUSES,
  VERIFICATION_TYPES,
} from '../constants/verification';

export const VerificationIdParamSchema = z.strictObject({
  id: z.string().uuid('Invalid verification request ID'),
});
export type VerificationIdParam = z.infer<typeof VerificationIdParamSchema>;

export const CreateVerificationRequestSchema = z.strictObject({
  verificationType: z.enum(VERIFICATION_TYPES),
});
export type CreateVerificationRequest = z.infer<typeof CreateVerificationRequestSchema>;

export const VerificationEmptyActionSchema = z.strictObject({});
export type VerificationEmptyAction = z.infer<typeof VerificationEmptyActionSchema>;

export const ReviewVerificationRequestSchema = z
  .strictObject({
    decision: z.enum(['VERIFIED', 'REJECTED', 'REQUIRES_RESUBMISSION']),
    rejectionReasonCategory: z.enum(VERIFICATION_REJECTION_REASONS).optional(),
  })
  .superRefine((data, ctx) => {
    if (
      (data.decision === 'REJECTED' || data.decision === 'REQUIRES_RESUBMISSION') &&
      !data.rejectionReasonCategory
    ) {
      ctx.addIssue({
        code: 'custom',
        message: 'rejectionReasonCategory is required for rejection or resubmission',
        path: ['rejectionReasonCategory'],
      });
    }
  });
export type ReviewVerificationRequest = z.infer<typeof ReviewVerificationRequestSchema>;

export const VerificationProviderAvailabilitySchema = z.strictObject({
  identityVerificationEnabled: z.boolean(),
  ageVerificationEnabled: z.boolean(),
  livenessVerificationEnabled: z.boolean(),
  providerConfigured: z.boolean(),
  message: z.string(),
});
export type VerificationProviderAvailabilityDto = z.infer<
  typeof VerificationProviderAvailabilitySchema
>;

export const VerificationRequestDtoSchema = z.strictObject({
  id: z.string().uuid(),
  verificationType: z.enum(VERIFICATION_TYPES),
  status: z.enum(VERIFICATION_STATUSES),
  rejectionReasonCategory: z.enum(VERIFICATION_REJECTION_REASONS).nullable(),
  verifiedAt: z.string().datetime().nullable(),
  expiresAt: z.string().datetime().nullable(),
  cancelledAt: z.string().datetime().nullable(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});
export type VerificationRequestDto = z.infer<typeof VerificationRequestDtoSchema>;

export const VerificationOverviewResponseSchema = z.strictObject({
  adultEligibilityStatus: z.enum(['TRUSTED_VERIFIED', 'SELF_DECLARED_UNVERIFIED', 'INELIGIBLE']),
  identityStatus: z.enum(VERIFICATION_STATUSES),
  ageStatus: z.enum(VERIFICATION_STATUSES),
  livenessStatus: z.enum(VERIFICATION_STATUSES),
  availability: VerificationProviderAvailabilitySchema,
  requests: z.array(VerificationRequestDtoSchema),
  privacyNotice: z.string(),
});
export type VerificationOverviewResponse = z.infer<typeof VerificationOverviewResponseSchema>;

export const ModerationVerificationItemDtoSchema = z.strictObject({
  id: z.string().uuid(),
  userHandle: z.string(),
  verificationType: z.enum(VERIFICATION_TYPES),
  status: z.enum(VERIFICATION_STATUSES),
  providerId: z.string().nullable(),
  hasProviderEvidence: z.boolean(),
  providerVerifiedAt: z.string().datetime().nullable(),
  canApprove: z.boolean(),
  rejectionReasonCategory: z.enum(VERIFICATION_REJECTION_REASONS).nullable(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});
export type ModerationVerificationItemDto = z.infer<typeof ModerationVerificationItemDtoSchema>;
