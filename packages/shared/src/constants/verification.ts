export const VERIFICATION_TYPES = [
  'ADULT_AGE_VERIFICATION',
  'IDENTITY_VERIFICATION',
  'OPTIONAL_SELFIE_LIVENESS_VERIFICATION',
] as const;
export type VerificationType = (typeof VERIFICATION_TYPES)[number];

export const VERIFICATION_STATUSES = [
  'NOT_STARTED',
  'PENDING',
  'IN_REVIEW',
  'VERIFIED',
  'REJECTED',
  'EXPIRED',
  'CANCELLED',
  'REQUIRES_RESUBMISSION',
] as const;
export type VerificationStatus = (typeof VERIFICATION_STATUSES)[number];

export const VERIFICATION_REJECTION_REASONS = [
  'DOCUMENT_UNREADABLE',
  'EXPIRED_DOCUMENT',
  'AGE_THRESHOLD_NOT_MET',
  'MISMATCHED_INFORMATION',
  'PROVIDER_INCONCLUSIVE',
  'POLICY_VIOLATION',
  'OTHER',
] as const;
export type VerificationRejectionReason = (typeof VERIFICATION_REJECTION_REASONS)[number];

export const VALID_VERIFICATION_TRANSITIONS: Readonly<
  Record<VerificationStatus, readonly VerificationStatus[]>
> = {
  NOT_STARTED: ['PENDING', 'CANCELLED'],
  PENDING: ['IN_REVIEW', 'VERIFIED', 'REJECTED', 'EXPIRED', 'CANCELLED', 'REQUIRES_RESUBMISSION'],
  IN_REVIEW: ['VERIFIED', 'REJECTED', 'EXPIRED', 'REQUIRES_RESUBMISSION'],
  REQUIRES_RESUBMISSION: ['PENDING', 'CANCELLED', 'EXPIRED'],
  VERIFIED: ['EXPIRED'],
  REJECTED: [],
  EXPIRED: [],
  CANCELLED: [],
};

export function isValidVerificationTransition(
  from: VerificationStatus,
  to: VerificationStatus,
): boolean {
  return VALID_VERIFICATION_TRANSITIONS[from].includes(to);
}

export const VERIFICATION_PRIVACY_NOTICE =
  'Milon Hobe does not store raw identity documents, scans, selfies, or biometric templates in its database. External identity verification is currently unconfigured and disabled by default; no user is marked verified by a simulated local provider.';
