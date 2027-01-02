import type { UserRole } from './auth';

export const ADMIN_PERMISSIONS = [
  'admin.overview.read',
  'users.read',
  'users.manage_status',
  'roles.manage',
  'moderation.read',
  'moderation.act',
  'moderation.permanent_suspend',
  'appeals.review',
  'verification.read',
  'verification.review',
  'audit_logs.read',
  'analytics.read',
  'system_health.read',
  'settings.read',
] as const;
export type AdminPermission = (typeof ADMIN_PERMISSIONS)[number];

/**
 * Least-privilege administrative permission matrix mapped onto the existing UserRole enum.
 * Ordinary USER accounts receive zero administrative permissions.
 * Backend endpoints ALWAYS enforce permissions server-side.
 */
export const ADMIN_ROLE_PERMISSIONS: Readonly<Record<UserRole, readonly AdminPermission[]>> = {
  USER: [],
  MODERATOR: ['admin.overview.read', 'moderation.read', 'moderation.act', 'verification.read'],
  TRUST_SAFETY_REVIEWER: [
    'admin.overview.read',
    'moderation.read',
    'moderation.act',
    'moderation.permanent_suspend',
    'appeals.review',
    'verification.read',
    'verification.review',
  ],
  ADMIN: [
    'admin.overview.read',
    'users.read',
    'users.manage_status',
    'moderation.read',
    'moderation.act',
    'moderation.permanent_suspend',
    'appeals.review',
    'verification.read',
    'verification.review',
    'audit_logs.read',
    'analytics.read',
    'system_health.read',
    'settings.read',
  ],
  SUPER_ADMIN: [...ADMIN_PERMISSIONS],
};

export const STAFF_ROLES: readonly UserRole[] = [
  'MODERATOR',
  'TRUST_SAFETY_REVIEWER',
  'ADMIN',
  'SUPER_ADMIN',
] as const;

export const ASSIGNABLE_STAFF_ROLES: readonly Exclude<UserRole, 'USER'>[] = [
  'MODERATOR',
  'TRUST_SAFETY_REVIEWER',
  'ADMIN',
  'SUPER_ADMIN',
] as const;

export function getPermissionsForRoles(roles: readonly UserRole[]): AdminPermission[] {
  const perms = new Set<AdminPermission>();
  for (const role of roles) {
    const list = ADMIN_ROLE_PERMISSIONS[role];
    if (list) {
      for (const perm of list) {
        perms.add(perm);
      }
    }
  }
  return Array.from(perms);
}

export function hasAdminPermission(
  roles: readonly UserRole[],
  permission: AdminPermission,
): boolean {
  return roles.some((role) => ADMIN_ROLE_PERMISSIONS[role]?.includes(permission) ?? false);
}

export function isStaffRole(roles: readonly UserRole[]): boolean {
  return roles.some((role) => STAFF_ROLES.includes(role));
}

export const ADMIN_REASON_CATEGORIES = [
  'POLICY_VIOLATION',
  'HARASSMENT_OR_ABUSE',
  'SPAM_OR_IMPERSONATION',
  'SAFETY_PRECAUTION',
  'APPEAL_OVERTURNED',
  'ADMINISTRATIVE_REVIEW',
  'USER_REQUEST',
  'FRAUD_PREVENTION',
] as const;
export type AdminReasonCategory = (typeof ADMIN_REASON_CATEGORIES)[number];

export const ADMIN_LIMITS = {
  maxPageLimit: 50,
  defaultPageLimit: 20,
  searchMaxLength: 80,
  explanationMinLength: 10,
  explanationMaxLength: 500,
  roleReasonMinLength: 10,
  roleReasonMaxLength: 240,
  maxSuspensionHours: 8760,
} as const;

export const AUDIT_RETENTION_POLICY = {
  hotRetentionDays: 365,
  archiveRetentionYears: 7,
  immutabilityMode: 'DB_APPEND_ONLY_TRIGGER_WITH_ACTOR_ANONYMIZATION',
  deletionPolicy:
    'Direct UPDATE and DELETE blocked by PostgreSQL trigger. Only ON DELETE SET NULL anonymization of actor_user_id is allowed on account erasure.',
  superuserCaveat:
    'Database superusers can bypass triggers; production deployments must run the API with a non-owner, least-privilege role without UPDATE/DELETE/TRUNCATE privileges on audit_logs.',
} as const;

export interface ProviderReadinessItem {
  key: string;
  label: string;
  category: 'verification' | 'ai' | 'communication' | 'monitoring' | 'storage';
  requiredForGlobalLaunch: boolean;
  status: 'CONFIGURED' | 'DISABLED_BY_DEFAULT' | 'NOT_IMPLEMENTED';
  notes: string;
}
