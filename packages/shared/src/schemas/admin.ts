import { z } from 'zod';
import { ACCOUNT_STATUSES, USER_ROLES } from '../constants/auth';
import {
  ADMIN_LIMITS,
  ADMIN_PERMISSIONS,
  ADMIN_REASON_CATEGORIES,
  ASSIGNABLE_STAFF_ROLES,
} from '../constants/admin';
import { SAFETY_REPORT_CATEGORIES, SAFETY_REPORT_STATUSES } from '../constants/safety';
import { VERIFICATION_STATUSES } from '../constants/verification';

export const AdminUserIdParamSchema = z.strictObject({
  id: z.string().uuid(),
});
export type AdminUserIdParam = z.infer<typeof AdminUserIdParamSchema>;

export const AdminRoleRevokeParamSchema = z.strictObject({
  id: z.string().uuid(),
  role: z.enum(ASSIGNABLE_STAFF_ROLES),
});
export type AdminRoleRevokeParam = z.infer<typeof AdminRoleRevokeParamSchema>;

export const AdminUserQuerySchema = z.strictObject({
  search: z.string().trim().max(ADMIN_LIMITS.searchMaxLength).optional(),
  status: z.enum(ACCOUNT_STATUSES).optional(),
  role: z.enum(USER_ROLES).optional(),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(ADMIN_LIMITS.maxPageLimit)
    .default(ADMIN_LIMITS.defaultPageLimit),
});
export type AdminUserQuery = z.infer<typeof AdminUserQuerySchema>;

export const AdminAccountStatusChangeSchema = z.strictObject({
  targetStatus: z.enum(['ACTIVE', 'RESTRICTED', 'SUSPENDED']),
  reasonCategory: z.enum(ADMIN_REASON_CATEGORIES),
  explanation: z
    .string()
    .trim()
    .min(ADMIN_LIMITS.explanationMinLength)
    .max(ADMIN_LIMITS.explanationMaxLength),
  durationHours: z.number().int().min(1).max(ADMIN_LIMITS.maxSuspensionHours).optional(),
});
export type AdminAccountStatusChange = z.infer<typeof AdminAccountStatusChangeSchema>;

export const AdminGrantRoleSchema = z.strictObject({
  role: z.enum(ASSIGNABLE_STAFF_ROLES),
  reason: z
    .string()
    .trim()
    .min(ADMIN_LIMITS.roleReasonMinLength)
    .max(ADMIN_LIMITS.roleReasonMaxLength),
});
export type AdminGrantRole = z.infer<typeof AdminGrantRoleSchema>;

export const AdminRevokeRoleSchema = z.strictObject({
  reason: z
    .string()
    .trim()
    .min(ADMIN_LIMITS.roleReasonMinLength)
    .max(ADMIN_LIMITS.roleReasonMaxLength),
});
export type AdminRevokeRole = z.infer<typeof AdminRevokeRoleSchema>;

export const AdminAuditLogQuerySchema = z.strictObject({
  action: z
    .string()
    .trim()
    .max(80)
    .regex(/^[A-Z0-9_]*$/, 'Action filter must use uppercase letters, digits, or underscores')
    .optional(),
  actorUserId: z.string().uuid().optional(),
  targetType: z.string().trim().max(60).optional(),
  targetId: z.string().trim().max(64).optional(),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(ADMIN_LIMITS.maxPageLimit)
    .default(ADMIN_LIMITS.defaultPageLimit),
});
export type AdminAuditLogQuery = z.infer<typeof AdminAuditLogQuerySchema>;

export const AdminMeResponseSchema = z.strictObject({
  userId: z.string().uuid(),
  handle: z.string(),
  displayName: z.string(),
  roles: z.array(z.enum(USER_ROLES)),
  permissions: z.array(z.enum(ADMIN_PERMISSIONS)),
});
export type AdminMeResponse = z.infer<typeof AdminMeResponseSchema>;

export interface AdminUserSummaryDto {
  id: string;
  handle: string;
  displayName: string;
  maskedEmail: string;
  accountStatus: (typeof ACCOUNT_STATUSES)[number];
  emailVerified: boolean;
  roles: (typeof USER_ROLES)[number][];
  activeModerationActions: number;
  openReportsAgainst: number;
  createdAt: string;
}

export interface AdminPaginatedResponse<T> {
  items: T[];
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export interface AdminUserDetailDto extends AdminUserSummaryDto {
  countryCode: string;
  onboardingCompleted: boolean;
  profileVisibility: string;
  lastActiveAt: string | null;
  verificationSummary: {
    adultAgeStatus: (typeof VERIFICATION_STATUSES)[number];
    identityStatus: (typeof VERIFICATION_STATUSES)[number];
    livenessStatus: (typeof VERIFICATION_STATUSES)[number];
  };
  recentModerationActions: {
    id: string;
    actionType: string;
    status: string;
    reasonCategory: string;
    userExplanation: string;
    moderatorHandle: string | null;
    effectiveAt: string;
    expiresAt: string | null;
  }[];
  recentAuditEvents: AdminAuditLogItemDto[];
}

export interface AdminAuditLogItemDto {
  id: string;
  actorUserId: string | null;
  actorHandle: string | null;
  action: string;
  targetType: string;
  targetId: string | null;
  outcome: string | null;
  reason: string | null;
  requestId: string | null;
  metadata: Record<string, string | number | boolean> | null;
  createdAt: string;
}

export interface AdminOverviewDto {
  totalUsers: number;
  activeUsers: number;
  restrictedUsers: number;
  suspendedUsers: number;
  pendingVerificationUsers: number;
  openReports: number;
  pendingAppeals: number;
  pendingVerificationRequests: number;
  activeExclusiveConnections: number;
  systemStatus: {
    database: 'up' | 'down';
    redis: 'up' | 'down' | 'unconfigured';
  };
  generatedAt: string;
}

export interface AdminAnalyticsResponseDto {
  generatedAt: string;
  privacyNotice: string;
  accounts: {
    total: number;
    active: number;
    pendingVerification: number;
    restricted: number;
    suspended: number;
    deleted: number;
    registrationsLast7Days: number;
    registrationsLast30Days: number;
  };
  safety: {
    reportsTotal: number;
    reportsByStatus: Record<(typeof SAFETY_REPORT_STATUSES)[number], number>;
    reportsByCategory: Partial<Record<(typeof SAFETY_REPORT_CATEGORIES)[number], number>>;
    activeRestrictionsAndSuspensions: number;
    appealsOpen: number;
    appealsUpheld: number;
    appealsOverturned: number;
  };
  verification: {
    statusDistribution: Record<(typeof VERIFICATION_STATUSES)[number], number>;
    providerConfigured: boolean;
  };
  platformActivity: {
    activeExclusiveConnections: number;
    activeConversations: number;
    messagesTotal: number;
    notificationsTotal: number;
  };
}

export interface AdminSystemHealthDto {
  status: 'healthy' | 'degraded';
  service: string;
  environment: string;
  uptimeSeconds: number;
  timestamp: string;
  dependencies: {
    database: {
      status: 'up' | 'down';
      latencyMs: number | null;
      appliedMigrations: number | null;
      expectedMigrations: number;
      schemaCompatible: boolean | null;
    };
    redis: {
      status: 'up' | 'down' | 'unconfigured';
      latencyMs: number | null;
    };
    externalMonitoring: {
      status: 'unconfigured';
      provider: string;
    };
  };
  process: {
    nodeVersion: string;
    memoryRssMb: number;
    memoryHeapUsedMb: number;
  };
  features: {
    matchingWorkerEnabled: boolean;
    chatEnabled: boolean;
    aiInsightsEnabled: boolean;
    aiModerationEnabled: boolean;
    identityVerificationEnabled: boolean;
    ageVerificationEnabled: boolean;
    livenessVerificationEnabled: boolean;
    locationSharingEnabled: boolean;
    emergencyNotificationsEnabled: boolean;
  };
}

export interface AdminSettingsDto {
  environment: string;
  cookieSecureEffective: boolean;
  sessionTtlDays: number;
  sessionIdleDays: number;
  chatMaxMessageLength: number;
  chatMaxConnectionsPerUser: number;
  matchCooldownSeconds: number;
  auditRetentionPolicy: {
    hotRetentionDays: number;
    archiveRetentionYears: number;
    immutabilityMode: string;
    deletionPolicy: string;
    superuserCaveat: string;
  };
  providers: {
    key: string;
    label: string;
    category: 'verification' | 'ai' | 'communication' | 'monitoring' | 'storage';
    requiredForGlobalLaunch: boolean;
    status: 'CONFIGURED' | 'DISABLED_BY_DEFAULT' | 'NOT_IMPLEMENTED';
    notes: string;
  }[];
}
