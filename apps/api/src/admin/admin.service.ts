import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Prisma } from '@prisma/client';
import {
  ADMIN_LIMITS,
  AUDIT_RETENTION_POLICY,
  getPermissionsForRoles,
  hasAdminPermission,
  SAFETY_REPORT_STATUSES,
  VERIFICATION_STATUSES,
  type AccountStatus,
  type AdminAccountStatusChange,
  type AdminAnalyticsResponseDto,
  type AdminAuditLogItemDto,
  type AdminAuditLogQuery,
  type AdminGrantRole,
  type AdminMeResponse,
  type AdminOverviewDto,
  type AdminPaginatedResponse,
  type AdminPermission,
  type AdminRevokeRole,
  type AdminSettingsDto,
  type AdminSystemHealthDto,
  type AdminUserDetailDto,
  type AdminUserQuery,
  type AdminUserSummaryDto,
  type SafetyReportCategory,
  type SafetyReportStatus,
  type UserRole,
  type VerificationStatus,
} from '@milon-hobe/shared';
import { AuditService } from '../audit/audit.service';
import type { AuthPrincipal } from '../common/decorators/auth.decorators';
import { PrismaService } from '../database/prisma.service';
import { RedisService } from '../redis/redis.service';

const EXPECTED_MIGRATIONS_COUNT = 13;

export function maskEmailForAdmin(email: string): string {
  const [local, domain] = email.split('@');
  if (!local || !domain) {
    return '***';
  }
  const visible = local.length <= 2 ? (local[0] ?? '*') : local.slice(0, 2);
  return `${visible}***@${domain}`;
}

export function assertPermission(roles: readonly UserRole[], permission: AdminPermission): void {
  if (!hasAdminPermission(roles, permission)) {
    throw new ForbiddenException(`Missing required permission: ${permission}`);
  }
}

@Injectable()
export class AdminService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly audit: AuditService,
    private readonly config: ConfigService,
  ) {}

  async getMe(principal: AuthPrincipal): Promise<AdminMeResponse> {
    const profile = await this.prisma.userProfile.findUnique({
      where: { userId: principal.userId },
      select: { handle: true, displayName: true },
    });

    return {
      userId: principal.userId,
      handle: profile?.handle ?? 'staff',
      displayName: profile?.displayName ?? 'Staff Member',
      roles: principal.roles,
      permissions: getPermissionsForRoles(principal.roles),
    };
  }

  async getOverview(principal: AuthPrincipal): Promise<AdminOverviewDto> {
    assertPermission(principal.roles, 'admin.overview.read');

    const [
      totalUsers,
      activeUsers,
      restrictedUsers,
      suspendedUsers,
      pendingVerificationUsers,
      openReports,
      pendingAppeals,
      pendingVerificationRequests,
      activeExclusiveConnections,
      dbHealthy,
      redisState,
    ] = await Promise.all([
      this.prisma.user.count({ where: { deletedAt: null } }),
      this.prisma.user.count({ where: { deletedAt: null, accountStatus: 'ACTIVE' } }),
      this.prisma.user.count({ where: { deletedAt: null, accountStatus: 'RESTRICTED' } }),
      this.prisma.user.count({ where: { deletedAt: null, accountStatus: 'SUSPENDED' } }),
      this.prisma.user.count({
        where: { deletedAt: null, accountStatus: 'PENDING_VERIFICATION' },
      }),
      this.prisma.safetyReport.count({
        where: { status: { in: ['SUBMITTED', 'UNDER_REVIEW', 'NEEDS_MORE_INFORMATION'] } },
      }),
      this.prisma.moderationAppeal.count({
        where: { status: { in: ['SUBMITTED', 'UNDER_REVIEW'] } },
      }),
      this.prisma.verificationRequest.count({
        where: { status: { in: ['PENDING', 'IN_REVIEW'] } },
      }),
      this.prisma.exclusiveConnection.count({ where: { status: 'ACTIVE' } }),
      this.prisma.isHealthy(),
      this.redis.getReadinessState(),
    ]);

    return {
      totalUsers,
      activeUsers,
      restrictedUsers,
      suspendedUsers,
      pendingVerificationUsers,
      openReports,
      pendingAppeals,
      pendingVerificationRequests,
      activeExclusiveConnections,
      systemStatus: {
        database: dbHealthy ? 'up' : 'down',
        redis: redisState,
      },
      generatedAt: new Date().toISOString(),
    };
  }

  async listUsers(
    principal: AuthPrincipal,
    query: AdminUserQuery,
  ): Promise<AdminPaginatedResponse<AdminUserSummaryDto>> {
    assertPermission(principal.roles, 'users.read');

    const limit = Math.min(Math.max(query.limit, 1), ADMIN_LIMITS.maxPageLimit);
    const page = Math.max(query.page, 1);
    const skip = (page - 1) * limit;

    const searchTerm = query.search?.trim();
    const where: Prisma.UserWhereInput = {
      deletedAt: null,
      ...(query.status ? { accountStatus: query.status } : {}),
      ...(query.role
        ? {
            roleAssignments: {
              some: {
                role: query.role,
                revokedAt: null,
              },
            },
          }
        : {}),
      ...(searchTerm
        ? {
            OR: [
              { email: { startsWith: searchTerm.toLowerCase(), mode: 'insensitive' } },
              {
                profile: {
                  is: {
                    OR: [
                      { handle: { contains: searchTerm.toLowerCase(), mode: 'insensitive' } },
                      { displayName: { contains: searchTerm, mode: 'insensitive' } },
                    ],
                  },
                },
              },
            ],
          }
        : {}),
    };

    const [total, users] = await Promise.all([
      this.prisma.user.count({ where }),
      this.prisma.user.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip,
        take: limit,
        select: {
          id: true,
          email: true,
          emailVerifiedAt: true,
          accountStatus: true,
          createdAt: true,
          profile: {
            select: {
              handle: true,
              displayName: true,
            },
          },
          roleAssignments: {
            where: { revokedAt: null },
            select: { role: true },
          },
          _count: {
            select: {
              moderationActionsOn: { where: { status: 'ACTIVE' } },
              reportsReceived: {
                where: {
                  status: { in: ['SUBMITTED', 'UNDER_REVIEW', 'NEEDS_MORE_INFORMATION'] },
                },
              },
            },
          },
        },
      }),
    ]);

    const items: AdminUserSummaryDto[] = users.map((u) => ({
      id: u.id,
      handle: u.profile?.handle ?? 'member',
      displayName: u.profile?.displayName ?? 'Member',
      maskedEmail: maskEmailForAdmin(u.email),
      accountStatus: u.accountStatus as AccountStatus,
      emailVerified: u.emailVerifiedAt !== null,
      roles: u.roleAssignments.map((r) => r.role as UserRole),
      activeModerationActions: u._count.moderationActionsOn,
      openReportsAgainst: u._count.reportsReceived,
      createdAt: u.createdAt.toISOString(),
    }));

    return {
      items,
      page,
      limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    };
  }

  async getUserDetail(
    principal: AuthPrincipal,
    targetUserId: string,
    ipAddress?: string,
    requestId?: string,
  ): Promise<AdminUserDetailDto> {
    assertPermission(principal.roles, 'users.read');

    const user = await this.prisma.user.findUnique({
      where: { id: targetUserId },
      select: {
        id: true,
        email: true,
        emailVerifiedAt: true,
        accountStatus: true,
        deletedAt: true,
        createdAt: true,
        profile: {
          select: {
            handle: true,
            displayName: true,
            countryCode: true,
            onboardingCompletedAt: true,
            profileVisibility: true,
          },
        },
        roleAssignments: {
          where: { revokedAt: null },
          select: { role: true },
        },
        sessions: {
          where: { revokedAt: null },
          orderBy: { lastActiveAt: 'desc' },
          take: 1,
          select: { lastActiveAt: true },
        },
        verificationRequests: {
          distinct: ['verificationType'],
          orderBy: [{ verificationType: 'asc' }, { createdAt: 'desc' }],
          select: { verificationType: true, status: true },
        },
        moderationActionsOn: {
          orderBy: { effectiveAt: 'desc' },
          take: 10,
          select: {
            id: true,
            actionType: true,
            status: true,
            reasonCategory: true,
            userExplanation: true,
            effectiveAt: true,
            expiresAt: true,
            moderator: {
              select: { profile: { select: { handle: true } } },
            },
          },
        },
        _count: {
          select: {
            moderationActionsOn: { where: { status: 'ACTIVE' } },
            reportsReceived: {
              where: {
                status: { in: ['SUBMITTED', 'UNDER_REVIEW', 'NEEDS_MORE_INFORMATION'] },
              },
            },
          },
        },
      },
    });

    if (!user || user.deletedAt !== null) {
      throw new NotFoundException('User not found');
    }

    const verifByType = new Map<string, VerificationStatus>();
    for (const v of user.verificationRequests) {
      verifByType.set(v.verificationType, v.status as VerificationStatus);
    }

    const auditRows = await this.prisma.auditLog.findMany({
      where: {
        OR: [{ targetId: targetUserId }, { actorUserId: targetUserId }],
      },
      orderBy: { createdAt: 'desc' },
      take: 15,
      select: {
        id: true,
        actorUserId: true,
        action: true,
        targetType: true,
        targetId: true,
        outcome: true,
        reason: true,
        requestId: true,
        metadata: true,
        createdAt: true,
        actor: {
          select: { profile: { select: { handle: true } } },
        },
      },
    });

    await this.audit.record({
      actorUserId: principal.userId,
      action: 'ADMIN_USER_VIEWED',
      targetType: 'User',
      targetId: targetUserId,
      requestId,
      ipAddress,
    });

    return {
      id: user.id,
      handle: user.profile?.handle ?? 'member',
      displayName: user.profile?.displayName ?? 'Member',
      maskedEmail: maskEmailForAdmin(user.email),
      accountStatus: user.accountStatus as AccountStatus,
      emailVerified: user.emailVerifiedAt !== null,
      roles: user.roleAssignments.map((r) => r.role as UserRole),
      activeModerationActions: user._count.moderationActionsOn,
      openReportsAgainst: user._count.reportsReceived,
      createdAt: user.createdAt.toISOString(),
      countryCode: user.profile?.countryCode ?? 'XX',
      onboardingCompleted: user.profile?.onboardingCompletedAt !== null,
      profileVisibility: user.profile?.profileVisibility ?? 'HIDDEN',
      lastActiveAt: user.sessions[0]?.lastActiveAt.toISOString() ?? null,
      verificationSummary: {
        adultAgeStatus: verifByType.get('ADULT_AGE_VERIFICATION') ?? 'NOT_STARTED',
        identityStatus: verifByType.get('IDENTITY_VERIFICATION') ?? 'NOT_STARTED',
        livenessStatus: verifByType.get('OPTIONAL_SELFIE_LIVENESS_VERIFICATION') ?? 'NOT_STARTED',
      },
      recentModerationActions: user.moderationActionsOn.map((a) => ({
        id: a.id,
        actionType: a.actionType,
        status: a.status,
        reasonCategory: a.reasonCategory,
        userExplanation: a.userExplanation,
        moderatorHandle: a.moderator?.profile?.handle ?? null,
        effectiveAt: a.effectiveAt.toISOString(),
        expiresAt: a.expiresAt ? a.expiresAt.toISOString() : null,
      })),
      recentAuditEvents: auditRows.map((row) => this.mapAuditRow(row)),
    };
  }

  async changeAccountStatus(
    principal: AuthPrincipal,
    targetUserId: string,
    input: AdminAccountStatusChange,
    ipAddress?: string,
    requestId?: string,
    now: Date = new Date(),
  ): Promise<{ userId: string; previousStatus: AccountStatus; accountStatus: AccountStatus }> {
    assertPermission(principal.roles, 'users.manage_status');

    if (principal.userId === targetUserId) {
      throw new ForbiddenException('You cannot change your own account status');
    }

    return this.prisma.$transaction(async (tx) => {
      const target = await tx.user.findUnique({
        where: { id: targetUserId },
        select: {
          id: true,
          accountStatus: true,
          deletedAt: true,
          roleAssignments: { where: { revokedAt: null }, select: { role: true } },
        },
      });

      if (!target || target.deletedAt !== null) {
        throw new NotFoundException('User not found');
      }

      const targetIsSuperAdmin = target.roleAssignments.some((r) => r.role === 'SUPER_ADMIN');
      if (targetIsSuperAdmin && !principal.roles.includes('SUPER_ADMIN')) {
        throw new ForbiddenException('Only a SUPER_ADMIN can alter a SUPER_ADMIN account');
      }

      const previousStatus = target.accountStatus as AccountStatus;
      if (previousStatus === input.targetStatus) {
        throw new ConflictException(`Account is already ${input.targetStatus}`);
      }

      await tx.user.update({
        where: { id: targetUserId },
        data: { accountStatus: input.targetStatus },
      });

      if (input.targetStatus === 'SUSPENDED') {
        await tx.session.updateMany({
          where: { userId: targetUserId, revokedAt: null },
          data: { revokedAt: now },
        });
        await tx.meetingRequest.updateMany({
          where: {
            OR: [{ userAId: targetUserId }, { userBId: targetUserId }],
            status: { in: ['PENDING', 'ACCEPTED', 'SCHEDULED'] },
          },
          data: { status: 'SAFETY_CANCELLED', cancelledAt: now },
        });
        await tx.meetingLocationShare.updateMany({
          where: {
            OR: [{ ownerUserId: targetUserId }, { recipientUserId: targetUserId }],
            revokedAt: null,
          },
          data: { revokedAt: now },
        });
        await tx.conversation.updateMany({
          where: {
            OR: [{ participantAId: targetUserId }, { participantBId: targetUserId }],
            status: 'ACTIVE',
          },
          data: { status: 'SAFETY_ENDED', endedAt: now },
        });
      }

      if (input.targetStatus === 'RESTRICTED' || input.targetStatus === 'SUSPENDED') {
        await tx.moderationAction.create({
          data: {
            targetUserId,
            moderatorUserId: principal.userId,
            actionType:
              input.targetStatus === 'RESTRICTED'
                ? 'ACCOUNT_RESTRICTION'
                : input.durationHours
                  ? 'TEMPORARY_SUSPENSION'
                  : 'PERMANENT_SUSPENSION',
            status: 'ACTIVE',
            reasonCategory: input.reasonCategory,
            userExplanation: input.explanation,
            effectiveAt: now,
            expiresAt: input.durationHours
              ? new Date(now.getTime() + input.durationHours * 3_600_000)
              : null,
          },
        });
      } else if (input.targetStatus === 'ACTIVE') {
        await tx.moderationAction.updateMany({
          where: {
            targetUserId,
            status: 'ACTIVE',
            actionType: {
              in: ['ACCOUNT_RESTRICTION', 'TEMPORARY_SUSPENSION', 'PERMANENT_SUSPENSION'],
            },
          },
          data: { status: 'OVERTURNED' },
        });
      }

      await this.audit.record(
        {
          actorUserId: principal.userId,
          action: 'ADMIN_ACCOUNT_STATUS_CHANGED',
          targetType: 'User',
          targetId: targetUserId,
          outcome: input.targetStatus,
          reason: input.reasonCategory,
          requestId,
          metadata: {
            previousStatus,
            nextStatus: input.targetStatus,
            reason: input.reasonCategory,
            ...(input.durationHours ? { durationHours: input.durationHours } : {}),
          },
          ipAddress,
          critical: true,
        },
        tx,
      );

      return {
        userId: targetUserId,
        previousStatus,
        accountStatus: input.targetStatus,
      };
    });
  }

  async grantRole(
    principal: AuthPrincipal,
    targetUserId: string,
    input: AdminGrantRole,
    ipAddress?: string,
    requestId?: string,
  ): Promise<{ userId: string; role: UserRole; granted: true }> {
    assertPermission(principal.roles, 'roles.manage');

    if (principal.userId === targetUserId) {
      throw new ForbiddenException('Self-granting administrative roles is prohibited');
    }

    return this.prisma.$transaction(async (tx) => {
      const target = await tx.user.findUnique({
        where: { id: targetUserId },
        select: { id: true, deletedAt: true, accountStatus: true },
      });
      if (!target || target.deletedAt !== null) {
        throw new NotFoundException('User not found');
      }
      if (target.accountStatus !== 'ACTIVE') {
        throw new BadRequestException('Only ACTIVE accounts can receive administrative roles');
      }

      const existing = await tx.userRoleAssignment.findFirst({
        where: { userId: targetUserId, role: input.role, revokedAt: null },
        select: { id: true },
      });
      if (existing) {
        throw new ConflictException(`User already holds active role ${input.role}`);
      }

      await tx.userRoleAssignment.create({
        data: {
          userId: targetUserId,
          role: input.role,
          grantedById: principal.userId,
        },
      });

      await this.audit.record(
        {
          actorUserId: principal.userId,
          action: 'ADMIN_ROLE_GRANTED',
          targetType: 'UserRoleAssignment',
          targetId: targetUserId,
          outcome: 'GRANTED',
          reason: input.reason.slice(0, 120),
          requestId,
          metadata: { role: input.role },
          ipAddress,
          critical: true,
        },
        tx,
      );

      return { userId: targetUserId, role: input.role, granted: true };
    });
  }

  async revokeRole(
    principal: AuthPrincipal,
    targetUserId: string,
    role: Exclude<UserRole, 'USER'>,
    input: AdminRevokeRole,
    ipAddress?: string,
    requestId?: string,
    now: Date = new Date(),
  ): Promise<{ userId: string; role: UserRole; revoked: true }> {
    assertPermission(principal.roles, 'roles.manage');

    if (principal.userId === targetUserId && role === 'SUPER_ADMIN') {
      throw new ForbiddenException('You cannot revoke your own SUPER_ADMIN role');
    }

    return this.prisma.$transaction(async (tx) => {
      const assignment = await tx.userRoleAssignment.findFirst({
        where: { userId: targetUserId, role, revokedAt: null },
        select: { id: true },
      });
      if (!assignment) {
        throw new NotFoundException(`User does not hold active role ${role}`);
      }

      if (role === 'SUPER_ADMIN') {
        const superAdminCount = await tx.userRoleAssignment.count({
          where: { role: 'SUPER_ADMIN', revokedAt: null },
        });
        if (superAdminCount <= 1) {
          throw new ConflictException('Cannot revoke the last remaining SUPER_ADMIN role');
        }
      }

      await tx.userRoleAssignment.update({
        where: { id: assignment.id },
        data: { revokedAt: now },
      });

      await this.audit.record(
        {
          actorUserId: principal.userId,
          action: 'ADMIN_ROLE_REVOKED',
          targetType: 'UserRoleAssignment',
          targetId: targetUserId,
          outcome: 'REVOKED',
          reason: input.reason.slice(0, 120),
          requestId,
          metadata: { role },
          ipAddress,
          critical: true,
        },
        tx,
      );

      return { userId: targetUserId, role, revoked: true };
    });
  }

  async listAuditLogs(
    principal: AuthPrincipal,
    query: AdminAuditLogQuery,
  ): Promise<AdminPaginatedResponse<AdminAuditLogItemDto>> {
    assertPermission(principal.roles, 'audit_logs.read');

    const limit = Math.min(Math.max(query.limit, 1), ADMIN_LIMITS.maxPageLimit);
    const page = Math.max(query.page, 1);
    const skip = (page - 1) * limit;

    const where: Prisma.AuditLogWhereInput = {
      ...(query.action ? { action: { contains: query.action } } : {}),
      ...(query.actorUserId ? { actorUserId: query.actorUserId } : {}),
      ...(query.targetType ? { targetType: query.targetType } : {}),
      ...(query.targetId ? { targetId: query.targetId } : {}),
    };

    const [total, rows] = await Promise.all([
      this.prisma.auditLog.count({ where }),
      this.prisma.auditLog.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip,
        take: limit,
        select: {
          id: true,
          actorUserId: true,
          action: true,
          targetType: true,
          targetId: true,
          outcome: true,
          reason: true,
          requestId: true,
          metadata: true,
          createdAt: true,
          actor: {
            select: { profile: { select: { handle: true } } },
          },
        },
      }),
    ]);

    return {
      items: rows.map((r) => this.mapAuditRow(r)),
      page,
      limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    };
  }

  async getAnalytics(principal: AuthPrincipal): Promise<AdminAnalyticsResponseDto> {
    assertPermission(principal.roles, 'analytics.read');

    const now = new Date();
    const d7 = new Date(now.getTime() - 7 * 86_400_000);
    const d30 = new Date(now.getTime() - 30 * 86_400_000);

    const [
      statusGroups,
      registrationsLast7Days,
      registrationsLast30Days,
      reportStatusGroups,
      reportCategoryGroups,
      activeRestrictionsAndSuspensions,
      appealGroups,
      verificationGroups,
      activeExclusiveConnections,
      activeConversations,
      messagesTotal,
      notificationsTotal,
    ] = await Promise.all([
      this.prisma.user.groupBy({ by: ['accountStatus'], _count: { _all: true } }),
      this.prisma.user.count({ where: { createdAt: { gte: d7 }, deletedAt: null } }),
      this.prisma.user.count({ where: { createdAt: { gte: d30 }, deletedAt: null } }),
      this.prisma.safetyReport.groupBy({ by: ['status'], _count: { _all: true } }),
      this.prisma.safetyReport.groupBy({ by: ['category'], _count: { _all: true } }),
      this.prisma.moderationAction.count({
        where: {
          status: 'ACTIVE',
          actionType: {
            in: ['ACCOUNT_RESTRICTION', 'TEMPORARY_SUSPENSION', 'PERMANENT_SUSPENSION'],
          },
        },
      }),
      this.prisma.moderationAppeal.groupBy({ by: ['status'], _count: { _all: true } }),
      this.prisma.verificationRequest.groupBy({ by: ['status'], _count: { _all: true } }),
      this.prisma.exclusiveConnection.count({ where: { status: 'ACTIVE' } }),
      this.prisma.conversation.count({ where: { status: 'ACTIVE' } }),
      this.prisma.message.count(),
      this.prisma.notification.count(),
    ]);

    const statusCount = (key: string) =>
      statusGroups.find((g) => g.accountStatus === key)?._count._all ?? 0;

    const reportsByStatus = Object.fromEntries(SAFETY_REPORT_STATUSES.map((s) => [s, 0])) as Record<
      SafetyReportStatus,
      number
    >;
    let reportsTotal = 0;
    for (const g of reportStatusGroups) {
      reportsByStatus[g.status as SafetyReportStatus] = g._count._all;
      reportsTotal += g._count._all;
    }

    const reportsByCategory: Partial<Record<SafetyReportCategory, number>> = {};
    for (const g of reportCategoryGroups) {
      reportsByCategory[g.category as SafetyReportCategory] = g._count._all;
    }

    const appealCount = (s: string) => appealGroups.find((g) => g.status === s)?._count._all ?? 0;

    const statusDistribution = Object.fromEntries(
      VERIFICATION_STATUSES.map((s) => [s, 0]),
    ) as Record<VerificationStatus, number>;
    for (const g of verificationGroups) {
      statusDistribution[g.status as VerificationStatus] = g._count._all;
    }

    const providerId = (
      this.config.get<string>('IDENTITY_VERIFICATION_PROVIDER') ?? 'none'
    ).toLowerCase();

    return {
      generatedAt: now.toISOString(),
      privacyNotice:
        'All operational metrics are privacy-preserving database aggregates. Private message bodies, sensitive identity attributes, and personality scores are never included.',
      accounts: {
        total: statusGroups.reduce((acc, g) => acc + g._count._all, 0),
        active: statusCount('ACTIVE'),
        pendingVerification: statusCount('PENDING_VERIFICATION'),
        restricted: statusCount('RESTRICTED'),
        suspended: statusCount('SUSPENDED'),
        deleted: statusCount('DELETED'),
        registrationsLast7Days,
        registrationsLast30Days,
      },
      safety: {
        reportsTotal,
        reportsByStatus,
        reportsByCategory,
        activeRestrictionsAndSuspensions,
        appealsOpen: appealCount('SUBMITTED') + appealCount('UNDER_REVIEW'),
        appealsUpheld: appealCount('UPHELD'),
        appealsOverturned: appealCount('OVERTURNED'),
      },
      verification: {
        statusDistribution,
        providerConfigured: providerId !== 'none',
      },
      platformActivity: {
        activeExclusiveConnections,
        activeConversations,
        messagesTotal,
        notificationsTotal,
      },
    };
  }

  async getSystemHealth(principal: AuthPrincipal): Promise<AdminSystemHealthDto> {
    assertPermission(principal.roles, 'system_health.read');

    const dbStart = Date.now();
    const dbHealthy = await this.prisma.isHealthy();
    const dbLatencyMs = dbHealthy ? Date.now() - dbStart : null;

    let appliedMigrations: number | null = null;
    if (dbHealthy) {
      try {
        const rows = await this.prisma.$queryRaw<{ cnt: bigint }[]>`
          SELECT COUNT(*)::bigint AS cnt FROM "_prisma_migrations" WHERE "finished_at" IS NOT NULL
        `;
        appliedMigrations = Number(rows[0]?.cnt ?? 0);
      } catch {
        appliedMigrations = null;
      }
    }

    const redisStart = Date.now();
    const redisState = await this.redis.getReadinessState();
    const redisLatencyMs = redisState === 'up' ? Date.now() - redisStart : null;

    const mem = process.memoryUsage();
    const healthy = dbHealthy && redisState !== 'down';

    return {
      status: healthy ? 'healthy' : 'degraded',
      service: 'milon-hobe-api',
      environment: this.config.get<string>('NODE_ENV') ?? 'development',
      uptimeSeconds: Number(process.uptime().toFixed(2)),
      timestamp: new Date().toISOString(),
      dependencies: {
        database: {
          status: dbHealthy ? 'up' : 'down',
          latencyMs: dbLatencyMs,
          appliedMigrations,
          expectedMigrations: EXPECTED_MIGRATIONS_COUNT,
          schemaCompatible:
            appliedMigrations !== null ? appliedMigrations >= EXPECTED_MIGRATIONS_COUNT : null,
        },
        redis: {
          status: redisState,
          latencyMs: redisLatencyMs,
        },
        externalMonitoring: {
          status: 'unconfigured',
          provider: 'none',
        },
      },
      process: {
        nodeVersion: process.version,
        memoryRssMb: Number((mem.rss / 1024 / 1024).toFixed(1)),
        memoryHeapUsedMb: Number((mem.heapUsed / 1024 / 1024).toFixed(1)),
      },
      features: {
        matchingWorkerEnabled: this.config.get<boolean>('MATCH_WORKER_ENABLED') ?? true,
        chatEnabled: this.config.get<boolean>('CHAT_ENABLED') ?? true,
        aiInsightsEnabled: this.config.get<boolean>('AI_INSIGHTS_ENABLED') ?? false,
        aiModerationEnabled: this.config.get<boolean>('AI_MODERATION_ENABLED') ?? false,
        identityVerificationEnabled:
          this.config.get<boolean>('IDENTITY_VERIFICATION_ENABLED') ?? false,
        ageVerificationEnabled: this.config.get<boolean>('AGE_VERIFICATION_ENABLED') ?? false,
        livenessVerificationEnabled:
          this.config.get<boolean>('LIVENESS_VERIFICATION_ENABLED') ?? false,
        locationSharingEnabled: this.config.get<boolean>('LOCATION_SHARING_ENABLED') ?? false,
        emergencyNotificationsEnabled:
          this.config.get<boolean>('EMERGENCY_NOTIFICATIONS_ENABLED') ?? false,
      },
    };
  }

  getSettings(principal: AuthPrincipal): AdminSettingsDto {
    assertPermission(principal.roles, 'settings.read');

    const env = this.config.get<string>('NODE_ENV') ?? 'development';
    const cookieSecureCfg = this.config.get<boolean>('COOKIE_SECURE');
    const verifProvider = (
      this.config.get<string>('IDENTITY_VERIFICATION_PROVIDER') ?? 'none'
    ).toLowerCase();
    const aiProvider = (this.config.get<string>('AI_PROVIDER') ?? 'none').toLowerCase();

    return {
      environment: env,
      cookieSecureEffective: cookieSecureCfg ?? env === 'production',
      sessionTtlDays: this.config.get<number>('SESSION_TTL_DAYS') ?? 30,
      sessionIdleDays: this.config.get<number>('SESSION_IDLE_DAYS') ?? 7,
      chatMaxMessageLength: this.config.get<number>('CHAT_MAX_MESSAGE_LENGTH') ?? 2000,
      chatMaxConnectionsPerUser: this.config.get<number>('CHAT_MAX_CONNECTIONS_PER_USER') ?? 5,
      matchCooldownSeconds: this.config.get<number>('MATCH_COOLDOWN_SECONDS') ?? 3600,
      auditRetentionPolicy: { ...AUDIT_RETENTION_POLICY },
      providers: [
        {
          key: 'identity_verification',
          label: 'External Identity & Age Verification Provider',
          category: 'verification',
          requiredForGlobalLaunch: true,
          status:
            verifProvider !== 'none' &&
            (this.config.get<boolean>('IDENTITY_VERIFICATION_ENABLED') ||
              this.config.get<boolean>('AGE_VERIFICATION_ENABLED'))
              ? 'CONFIGURED'
              : 'DISABLED_BY_DEFAULT',
          notes:
            'No real KYC/age provider adapter is active. Reviewers cannot manufacture VERIFIED status.',
        },
        {
          key: 'ai_insights',
          label: 'External AI Personality Insights',
          category: 'ai',
          requiredForGlobalLaunch: false,
          status:
            aiProvider !== 'none' && this.config.get<boolean>('AI_INSIGHTS_ENABLED')
              ? 'CONFIGURED'
              : 'DISABLED_BY_DEFAULT',
          notes: 'Falls back to deterministic non-clinical templates when disabled.',
        },
        {
          key: 'ai_moderation',
          label: 'AI Moderation Priority Triage',
          category: 'ai',
          requiredForGlobalLaunch: false,
          status: this.config.get<boolean>('AI_MODERATION_ENABLED')
            ? 'CONFIGURED'
            : 'DISABLED_BY_DEFAULT',
          notes: 'Rule-based priority suggestion only; human review required for enforcement.',
        },
        {
          key: 'email_sms_push',
          label: 'External Email / SMS / Push Delivery',
          category: 'communication',
          requiredForGlobalLaunch: true,
          status: 'NOT_IMPLEMENTED',
          notes: 'In-app notifications only. Production SMTP/SMS/push adapters not wired.',
        },
        {
          key: 'chat_e2ee_media',
          label: 'Chat End-to-End Encryption & Media Attachments',
          category: 'communication',
          requiredForGlobalLaunch: false,
          status: 'NOT_IMPLEMENTED',
          notes: 'Messages are server-readable text + reactions only; honestly disclosed in UI.',
        },
        {
          key: 'object_storage',
          label: 'Binary Evidence & Media Object Storage',
          category: 'storage',
          requiredForGlobalLaunch: true,
          status: 'NOT_IMPLEMENTED',
          notes: 'Safety evidence uses metadata references only (no binary upload pipeline).',
        },
        {
          key: 'external_monitoring',
          label: 'External APM / Error Tracking / Alerting',
          category: 'monitoring',
          requiredForGlobalLaunch: true,
          status: 'NOT_IMPLEMENTED',
          notes: 'Structured logs and /admin/health available; external alert sink unconfigured.',
        },
      ],
    };
  }

  private mapAuditRow(row: {
    id: string;
    actorUserId: string | null;
    action: string;
    targetType: string;
    targetId: string | null;
    outcome: string | null;
    reason: string | null;
    requestId: string | null;
    metadata: Prisma.JsonValue;
    createdAt: Date;
    actor: { profile: { handle: string } | null } | null;
  }): AdminAuditLogItemDto {
    const safeMeta =
      row.metadata && typeof row.metadata === 'object' && !Array.isArray(row.metadata)
        ? (row.metadata as Record<string, string | number | boolean>)
        : null;

    return {
      id: row.id,
      actorUserId: row.actorUserId,
      actorHandle: row.actor?.profile?.handle ?? null,
      action: row.action,
      targetType: row.targetType,
      targetId: row.targetId,
      outcome: row.outcome,
      reason: row.reason,
      requestId: row.requestId,
      metadata: safeMeta,
      createdAt: row.createdAt.toISOString(),
    };
  }
}
