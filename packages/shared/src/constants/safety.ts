import type { UserRole } from './auth';

export const SAFETY_REPORT_CATEGORIES = [
  'HARASSMENT',
  'ABUSIVE_BEHAVIOR',
  'THREATS_OR_INTIMIDATION',
  'SPAM',
  'FAKE_OR_IMPERSONATION_PROFILE',
  'INAPPROPRIATE_PROFILE_CONTENT',
  'UNWANTED_CONTACT',
  'SEXUAL_HARASSMENT',
  'SCAM_OR_FRAUD',
  'PRIVACY_VIOLATION',
  'OTHER',
] as const;
export type SafetyReportCategory = (typeof SAFETY_REPORT_CATEGORIES)[number];

export const SAFETY_REPORT_STATUSES = [
  'SUBMITTED',
  'UNDER_REVIEW',
  'NEEDS_MORE_INFORMATION',
  'ACTION_TAKEN',
  'NO_ACTION',
  'DISMISSED',
  'CLOSED',
] as const;
export type SafetyReportStatus = (typeof SAFETY_REPORT_STATUSES)[number];

export const SAFETY_REPORT_PRIORITIES = ['LOW', 'MEDIUM', 'HIGH', 'URGENT'] as const;
export type SafetyReportPriority = (typeof SAFETY_REPORT_PRIORITIES)[number];

export const SAFETY_EVIDENCE_TYPES = [
  'PROFILE_REF',
  'MATCHING_SESSION_REF',
  'EXCLUSIVE_CONNECTION_REF',
  'CONVERSATION_REF',
  'MESSAGE_REF',
] as const;
export type SafetyEvidenceType = (typeof SAFETY_EVIDENCE_TYPES)[number];

export const MODERATION_ACTION_TYPES = [
  'WARNING',
  'ACCOUNT_RESTRICTION',
  'TEMPORARY_SUSPENSION',
  'PERMANENT_SUSPENSION',
  'REPORT_DISMISSED',
  'NO_ACTION',
] as const;
export type ModerationActionType = (typeof MODERATION_ACTION_TYPES)[number];

export const MODERATION_ACTION_STATUSES = [
  'ACTIVE',
  'EXPIRED',
  'OVERTURNED',
  'SUPERSEDED',
] as const;
export type ModerationActionStatus = (typeof MODERATION_ACTION_STATUSES)[number];

export const MODERATION_APPEAL_STATUSES = [
  'SUBMITTED',
  'UNDER_REVIEW',
  'UPHELD',
  'OVERTURNED',
  'CLOSED',
] as const;
export type ModerationAppealStatus = (typeof MODERATION_APPEAL_STATUSES)[number];

export const MODERATOR_ROLES: readonly UserRole[] = [
  'MODERATOR',
  'TRUST_SAFETY_REVIEWER',
  'ADMIN',
  'SUPER_ADMIN',
] as const;

export const APPEAL_REVIEWER_ROLES: readonly UserRole[] = [
  'TRUST_SAFETY_REVIEWER',
  'ADMIN',
  'SUPER_ADMIN',
] as const;

export const SAFETY_LIMITS = {
  descriptionMaxLength: 1000,
  noteMaxLength: 1000,
  appealExplanationMaxLength: 1000,
  userExplanationMaxLength: 500,
  reasonCategoryMaxLength: 60,
  maxPageLimit: 50,
  maxSuspensionHours: 8760, // 365 days
} as const;

export const VALID_REPORT_STATUS_TRANSITIONS: Readonly<
  Record<SafetyReportStatus, readonly SafetyReportStatus[]>
> = {
  SUBMITTED: ['UNDER_REVIEW', 'NEEDS_MORE_INFORMATION', 'ACTION_TAKEN', 'NO_ACTION', 'DISMISSED'],
  UNDER_REVIEW: ['NEEDS_MORE_INFORMATION', 'ACTION_TAKEN', 'NO_ACTION', 'DISMISSED', 'CLOSED'],
  NEEDS_MORE_INFORMATION: ['UNDER_REVIEW', 'ACTION_TAKEN', 'NO_ACTION', 'DISMISSED', 'CLOSED'],
  ACTION_TAKEN: ['CLOSED'],
  NO_ACTION: ['CLOSED'],
  DISMISSED: ['CLOSED'],
  CLOSED: [],
};

export function isValidReportStatusTransition(
  from: SafetyReportStatus,
  to: SafetyReportStatus,
): boolean {
  return VALID_REPORT_STATUS_TRANSITIONS[from].includes(to);
}

export const VALID_APPEAL_STATUS_TRANSITIONS: Readonly<
  Record<ModerationAppealStatus, readonly ModerationAppealStatus[]>
> = {
  SUBMITTED: ['UNDER_REVIEW', 'UPHELD', 'OVERTURNED'],
  UNDER_REVIEW: ['UPHELD', 'OVERTURNED'],
  UPHELD: ['CLOSED'],
  OVERTURNED: ['CLOSED'],
  CLOSED: [],
};

export function isValidAppealStatusTransition(
  from: ModerationAppealStatus,
  to: ModerationAppealStatus,
): boolean {
  return VALID_APPEAL_STATUS_TRANSITIONS[from].includes(to);
}

export function isAppealableActionType(actionType: ModerationActionType): boolean {
  return (
    actionType === 'WARNING' ||
    actionType === 'ACCOUNT_RESTRICTION' ||
    actionType === 'TEMPORARY_SUSPENSION' ||
    actionType === 'PERMANENT_SUSPENSION'
  );
}

export function suggestDeterministicPriority(category: SafetyReportCategory): SafetyReportPriority {
  switch (category) {
    case 'THREATS_OR_INTIMIDATION':
    case 'SEXUAL_HARASSMENT':
      return 'HIGH';
    case 'HARASSMENT':
    case 'ABUSIVE_BEHAVIOR':
    case 'SCAM_OR_FRAUD':
    case 'PRIVACY_VIOLATION':
    case 'FAKE_OR_IMPERSONATION_PROFILE':
      return 'MEDIUM';
    default:
      return 'LOW';
  }
}

export const SAFETY_POLICY_DISCLAIMER =
  'A report submits an allegation for human review — it is not proof of wrongdoing and does not automatically result in enforcement. Blocking is an immediate personal safety control. Reporter identities and internal review notes remain strictly private.';
