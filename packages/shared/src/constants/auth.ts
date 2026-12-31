export const ACCOUNT_STATUSES = [
  'PENDING_VERIFICATION',
  'ACTIVE',
  'RESTRICTED',
  'SUSPENDED',
  'DELETED',
] as const;
export type AccountStatus = (typeof ACCOUNT_STATUSES)[number];

export const USER_ROLES = [
  'USER',
  'MODERATOR',
  'TRUST_SAFETY_REVIEWER',
  'ADMIN',
  'SUPER_ADMIN',
] as const;
export type UserRole = (typeof USER_ROLES)[number];

/**
 * Gender identity and sexual orientation are strictly separate attributes.
 * Never conflate or infer one from the other.
 */
export const GENDER_IDENTITIES = [
  'WOMAN',
  'MAN',
  'NON_BINARY',
  'SELF_DESCRIBE',
  'PREFER_NOT_TO_SAY',
] as const;
export type GenderIdentity = (typeof GENDER_IDENTITIES)[number];

export const SEXUAL_ORIENTATIONS = [
  'HETEROSEXUAL',
  'GAY',
  'LESBIAN',
  'BISEXUAL',
  'PANSEXUAL',
  'ASEXUAL',
  'QUEER',
  'SELF_DESCRIBE',
  'PREFER_NOT_TO_SAY',
] as const;
export type SexualOrientation = (typeof SEXUAL_ORIENTATIONS)[number];

export const CONNECTION_CATEGORIES = [
  'FRIENDSHIP',
  'MEANINGFUL_CONVERSATION',
  'DATING',
  'CULTURAL_EXCHANGE',
  'OPEN_TO_EXPLORE',
] as const;
export type ConnectionCategory = (typeof CONNECTION_CATEGORIES)[number];

export const CONSENT_TYPES = [
  'TERMS',
  'PRIVACY_POLICY',
  'AGE_18_ATTESTATION',
  'MATCHING_DATA_USE',
] as const;
export type ConsentType = (typeof CONSENT_TYPES)[number];

export const CURRENT_POLICY_VERSIONS = {
  TERMS: '2026-12-v1',
  PRIVACY_POLICY: '2026-12-v1',
  AGE_18_ATTESTATION: '2026-12-v1',
  MATCHING_DATA_USE: '2026-12-v1',
} as const satisfies Record<ConsentType, string>;

export const AUTH_LIMITS = {
  handleMinLength: 3,
  handleMaxLength: 30,
  displayNameMinLength: 2,
  displayNameMaxLength: 60,
  bioMaxLength: 300,
  selfDescribeMaxLength: 60,
  passwordMinLength: 12,
  passwordMaxLength: 128,
  minAgeYears: 18,
  maxAgeYears: 120,
} as const;

export const HANDLE_REGEX = /^[a-z0-9_]{3,30}$/;

export const RESERVED_HANDLES = new Set([
  'admin',
  'administrator',
  'api',
  'auth',
  'help',
  'login',
  'logout',
  'me',
  'milonhobe',
  'milon_hobe',
  'moderator',
  'official',
  'privacy',
  'profile',
  'profiles',
  'register',
  'root',
  'safety',
  'security',
  'settings',
  'support',
  'system',
  'terms',
  'verify',
]);

export const CSRF_HEADER_NAME = 'x-csrf-token';
