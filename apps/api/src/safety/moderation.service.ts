import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { randomUUID } from 'crypto';
import {
  isValidAppealStatusTransition,
  isValidReportStatusTransition,
  MODERATOR_ROLES,
  SAFETY_LIMITS,
  type AddModerationNoteRequest,
  type ApplyModerationActionRequest,
  type ModerationActionStatus,
  type ModerationActionType,
  type ModerationAppealStatus,
  type ModerationOverviewDto,
  type ModerationQueueQuery,
  type ModeratorAppealItemDto,
  type ModeratorReportDetailDto,
  type ModeratorReportQueueItemDto,
  type ReviewAppealRequest,
  type SafetyEvidenceType,
  type SafetyReportCategory,
  type SafetyReportPriority,
  type SafetyReportStatus,
  type UpdateReportStatusRequest,
} from '@milon-hobe/shared';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../database/prisma.service';
import { ModerationTriageService } from './moderation-triage.service';

@Injectable()
export class ModerationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly triage: ModerationTriageService,
    private readonly audit: AuditService,
  ) {}

  async getOverview(): Promise<ModerationOverviewDto> {
    const [pendingReports, underReviewReports, needsInfoReports, openAppeals] = await Promise.all([
      this.prisma.safetyReport.count({ where: { status: 'SUBMITTED' } }),
      this.prisma.safetyReport.count({ where: { status: 'UNDER_REVIEW' } }),
      this.prisma.safetyReport.count({ where: { status: 'NEEDS_MORE_INFORMATION' } }),
      this.prisma.moderationAppeal.count({
        where: { status: { in: ['SUBMITTED', 'UNDER_REVIEW'] } },
      }),
    ]);

    return {
      pendingReports,
      underReviewReports,
      needsInfoReports,
      openAppeals,
    };
  }

  async listReportQueue(query: ModerationQueueQuery): Promise<ModeratorReportQueueItemDto[]> {
    const safeLimit = Math.min(Math.max(query.limit, 1), SAFETY_LIMITS.maxPageLimit);
    const rows = await this.prisma.safetyReport.findMany({
      where: {
        ...(query.status ? { status: query.status } : {}),
        ...(query.priority ? { priority: query.priority } : {}),
      },
      orderBy: [{ priority: 'desc' }, { createdAt: 'asc' }],
      take: safeLimit,
      select: {
        id: true,
        category: true,
        priority: true,
        status: true,
        createdAt: true,
        updatedAt: true,
        target: {
          select: { profile: { select: { handle: true, displayName: true } } },
        },
        assignedTo: {
          select: { profile: { select: { handle: true } } },
        },
        _count: { select: { evidenceRefs: true } },
      },
    });

    return rows.map((row) => ({
      id: row.id,
      targetHandle: row.target.profile?.handle ?? 'member',
      targetDisplayName: row.target.profile?.displayName ?? 'Member',
      category: row.category as SafetyReportCategory,
      priority: row.priority as SafetyReportPriority,
      status: row.status as SafetyReportStatus,
      assignedToHandle: row.assignedTo?.profile?.handle ?? null,
      evidenceCount: row._count.evidenceRefs,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    }));
  }

  async getReportDetail(
    moderatorUserId: string,
    reportId: string,
    ipAddress?: string,
  ): Promise<ModeratorReportDetailDto> {
    const row = await this.prisma.safetyReport.findUnique({
      where: { id: reportId },
      select: {
        id: true,
        category: true,
        priority: true,
        status: true,
        description: true,
        createdAt: true,
        updatedAt: true,
        target: {
          select: {
            accountStatus: true,
            profile: { select: { handle: true, displayName: true } },
          },
        },
        assignedTo: {
          select: { profile: { select: { handle: true } } },
        },
        evidenceRefs: {
          orderBy: { createdAt: 'asc' },
          select: { id: true, evidenceType: true, referenceId: true, createdAt: true },
        },
        notes: {
          orderBy: { createdAt: 'asc' },
          select: {
            id: true,
            content: true,
            createdAt: true,
            author: { select: { profile: { select: { handle: true } } } },
          },
        },
        actions: {
          orderBy: { effectiveAt: 'desc' },
          select: {
            id: true,
            actionType: true,
            status: true,
            reasonCategory: true,
            userExplanation: true,
            effectiveAt: true,
            expiresAt: true,
          },
        },
      },
    });

    if (!row) {
      throw new NotFoundException('Safety report not found');
    }

    if (row.evidenceRefs.length > 0) {
      await this.audit.record({
        actorUserId: moderatorUserId,
        action: 'MODERATION_EVIDENCE_ACCESSED',
        targetType: 'SafetyReport',
        targetId: row.id,
        metadata: { count: row.evidenceRefs.length },
        ipAddress,
      });
    }

    return {
      id: row.id,
      targetHandle: row.target.profile?.handle ?? 'member',
      targetDisplayName: row.target.profile?.displayName ?? 'Member',
      targetAccountStatus: row.target.accountStatus,
      category: row.category as SafetyReportCategory,
      priority: row.priority as SafetyReportPriority,
      status: row.status as SafetyReportStatus,
      description: row.description,
      assignedToHandle: row.assignedTo?.profile?.handle ?? null,
      triage: this.triage.evaluateReportTriage(row.category as SafetyReportCategory),
      evidenceRefs: row.evidenceRefs.map((e) => ({
        id: e.id,
        evidenceType: e.evidenceType as SafetyEvidenceType,
        referenceId: e.referenceId,
        createdAt: e.createdAt.toISOString(),
      })),
      notes: row.notes.map((n) => ({
        id: n.id,
        content: n.content,
        authorHandle: n.author?.profile?.handle ?? null,
        createdAt: n.createdAt.toISOString(),
      })),
      actions: row.actions.map((a) => ({
        id: a.id,
        actionType: a.actionType as ModerationActionType,
        status: a.status as ModerationActionStatus,
        reasonCategory: a.reasonCategory,
        userExplanation: a.userExplanation,
        effectiveAt: a.effectiveAt.toISOString(),
        expiresAt: a.expiresAt ? a.expiresAt.toISOString() : null,
      })),
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  async assignReport(
    moderatorUserId: string,
    reportId: string,
    assigneeUserId?: string,
    ipAddress?: string,
  ): Promise<{ assignedToHandle: string | null; status: SafetyReportStatus }> {
    const targetAssigneeId = assigneeUserId ?? moderatorUserId;

    const assignee = await this.prisma.user.findUnique({
      where: { id: targetAssigneeId },
      select: {
        id: true,
        deletedAt: true,
        profile: { select: { handle: true } },
        roleAssignments: { where: { revokedAt: null }, select: { role: true } },
      },
    });

    if (
      !assignee ||
      assignee.deletedAt !== null ||
      !assignee.roleAssignments.some((r) => MODERATOR_ROLES.includes(r.role))
    ) {
      throw new BadRequestException('Assignee must be an active authorized moderator');
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      const existing = await tx.safetyReport.findUnique({
        where: { id: reportId },
        select: { id: true, status: true },
      });
      if (!existing) {
        throw new NotFoundException('Safety report not found');
      }
      if (existing.status === 'CLOSED') {
        throw new ConflictException('Closed reports cannot be reassigned');
      }

      const nextStatus: SafetyReportStatus =
        existing.status === 'SUBMITTED' ? 'UNDER_REVIEW' : (existing.status as SafetyReportStatus);

      const saved = await tx.safetyReport.update({
        where: { id: reportId },
        data: {
          assignedToId: targetAssigneeId,
          status: nextStatus,
          reviewedAt: new Date(),
        },
        select: { status: true },
      });

      await this.audit.record(
        {
          actorUserId: moderatorUserId,
          action: 'SAFETY_REPORT_ASSIGNED',
          targetType: 'SafetyReport',
          targetId: reportId,
          metadata: { outcome: nextStatus },
          ipAddress,
        },
        tx,
      );

      return saved;
    });

    return {
      assignedToHandle: assignee.profile?.handle ?? null,
      status: updated.status as SafetyReportStatus,
    };
  }

  async updateReportStatus(
    moderatorUserId: string,
    reportId: string,
    input: UpdateReportStatusRequest,
    ipAddress?: string,
  ): Promise<{ id: string; status: SafetyReportStatus; priority: SafetyReportPriority }> {
    const updated = await this.prisma.$transaction(async (tx) => {
      const existing = await tx.safetyReport.findUnique({
        where: { id: reportId },
        select: { id: true, status: true, priority: true },
      });
      if (!existing) {
        throw new NotFoundException('Safety report not found');
      }

      if (
        existing.status !== input.status &&
        !isValidReportStatusTransition(existing.status as SafetyReportStatus, input.status)
      ) {
        throw new ConflictException(
          `Invalid report status transition from ${existing.status} to ${input.status}`,
        );
      }

      const now = new Date();
      const saved = await tx.safetyReport.update({
        where: { id: reportId },
        data: {
          status: input.status,
          ...(input.priority ? { priority: input.priority } : {}),
          reviewedAt: now,
          ...(input.status === 'CLOSED' ? { closedAt: now } : {}),
        },
        select: { id: true, status: true, priority: true },
      });

      await this.audit.record(
        {
          actorUserId: moderatorUserId,
          action: 'SAFETY_REPORT_STATUS_UPDATED',
          targetType: 'SafetyReport',
          targetId: reportId,
          metadata: { outcome: input.status },
          ipAddress,
        },
        tx,
      );

      return saved;
    });

    return {
      id: updated.id,
      status: updated.status as SafetyReportStatus,
      priority: updated.priority as SafetyReportPriority,
    };
  }

  async addInternalNote(
    moderatorUserId: string,
    reportId: string,
    input: AddModerationNoteRequest,
    ipAddress?: string,
  ): Promise<{ id: string; content: string; createdAt: string }> {
    const exists = await this.prisma.safetyReport.findUnique({
      where: { id: reportId },
      select: { id: true },
    });
    if (!exists) {
      throw new NotFoundException('Safety report not found');
    }

    const note = await this.prisma.moderationNote.create({
      data: {
        id: randomUUID(),
        reportId,
        authorUserId: moderatorUserId,
        content: input.content.trim(),
      },
      select: { id: true, content: true, createdAt: true },
    });

    await this.audit.record({
      actorUserId: moderatorUserId,
      action: 'MODERATION_NOTE_ADDED',
      targetType: 'SafetyReport',
      targetId: reportId,
      metadata: { outcome: 'note_added' },
      ipAddress,
    });

    return {
      id: note.id,
      content: note.content,
      createdAt: note.createdAt.toISOString(),
    };
  }

  async applyEnforcementAction(
    moderatorUserId: string,
    reportId: string,
    input: ApplyModerationActionRequest,
    ipAddress?: string,
    now: Date = new Date(),
  ): Promise<{ id: string; actionType: ModerationActionType; status: ModerationActionStatus }> {
    const created = await this.prisma.$transaction(async (tx) => {
      const report = await tx.safetyReport.findUnique({
        where: { id: reportId },
        select: { id: true, status: true, targetUserId: true },
      });
      if (!report) {
        throw new NotFoundException('Safety report not found');
      }
      if (report.targetUserId === moderatorUserId) {
        throw new ForbiddenException('Moderators cannot apply enforcement actions to themselves');
      }

      const targetUser = await tx.user.findUnique({
        where: { id: report.targetUserId },
        select: { id: true, accountStatus: true, deletedAt: true },
      });
      if (!targetUser || targetUser.deletedAt !== null) {
        throw new ConflictException('Target account is no longer active');
      }

      const isPunitive =
        input.actionType === 'ACCOUNT_RESTRICTION' ||
        input.actionType === 'TEMPORARY_SUSPENSION' ||
        input.actionType === 'PERMANENT_SUSPENSION';

      if (isPunitive) {
        const existingPerm = await tx.moderationAction.findFirst({
          where: {
            targetUserId: report.targetUserId,
            actionType: 'PERMANENT_SUSPENSION',
            status: 'ACTIVE',
          },
          select: { id: true },
        });
        if (existingPerm) {
          throw new ConflictException('Target account already has an active permanent suspension');
        }
      }

      const expiresAt =
        input.durationHours !== undefined &&
        (input.actionType === 'TEMPORARY_SUSPENSION' || input.actionType === 'ACCOUNT_RESTRICTION')
          ? new Date(now.getTime() + input.durationHours * 60 * 60 * 1000)
          : null;

      const action = await tx.moderationAction.create({
        data: {
          id: randomUUID(),
          reportId: report.id,
          targetUserId: report.targetUserId,
          moderatorUserId,
          actionType: input.actionType,
          status: 'ACTIVE',
          reasonCategory: input.reasonCategory,
          userExplanation: input.userExplanation,
          effectiveAt: now,
          expiresAt,
        },
        select: { id: true, actionType: true, status: true },
      });

      if (input.actionType === 'ACCOUNT_RESTRICTION') {
        await tx.user.update({
          where: { id: report.targetUserId },
          data: { accountStatus: 'RESTRICTED' },
        });
      } else if (
        input.actionType === 'TEMPORARY_SUSPENSION' ||
        input.actionType === 'PERMANENT_SUSPENSION'
      ) {
        await tx.user.update({
          where: { id: report.targetUserId },
          data: { accountStatus: 'SUSPENDED' },
        });
        await tx.session.updateMany({
          where: { userId: report.targetUserId, revokedAt: null },
          data: { revokedAt: now },
        });
        await tx.meetingRequest.updateMany({
          where: {
            OR: [{ userAId: report.targetUserId }, { userBId: report.targetUserId }],
            status: { in: ['PENDING', 'ACCEPTED', 'SCHEDULED'] },
          },
          data: {
            status: 'SAFETY_CANCELLED',
            cancelledAt: now,
          },
        });
        await tx.meetingLocationShare.updateMany({
          where: {
            OR: [{ ownerUserId: report.targetUserId }, { recipientUserId: report.targetUserId }],
            revokedAt: null,
          },
          data: { revokedAt: now },
        });
        await tx.conversation.updateMany({
          where: {
            OR: [{ participantAId: report.targetUserId }, { participantBId: report.targetUserId }],
            status: 'ACTIVE',
          },
          data: {
            status: 'SAFETY_ENDED',
            endedAt: now,
          },
        });
      }

      const nextReportStatus: SafetyReportStatus =
        input.actionType === 'REPORT_DISMISSED'
          ? 'DISMISSED'
          : input.actionType === 'NO_ACTION'
            ? 'NO_ACTION'
            : 'ACTION_TAKEN';

      if (
        report.status !== nextReportStatus &&
        isValidReportStatusTransition(report.status as SafetyReportStatus, nextReportStatus)
      ) {
        await tx.safetyReport.update({
          where: { id: report.id },
          data: { status: nextReportStatus, reviewedAt: now },
        });
      }

      await this.audit.record(
        {
          actorUserId: moderatorUserId,
          action: 'MODERATION_ACTION_APPLIED',
          targetType: 'ModerationAction',
          targetId: action.id,
          outcome: input.actionType,
          reason: input.reasonCategory,
          metadata: { outcome: input.actionType, reason: input.reasonCategory },
          ipAddress,
          critical: true,
        },
        tx,
      );

      return action;
    });

    return {
      id: created.id,
      actionType: created.actionType as ModerationActionType,
      status: created.status as ModerationActionStatus,
    };
  }

  async listAppeals(): Promise<ModeratorAppealItemDto[]> {
    const rows = await this.prisma.moderationAppeal.findMany({
      orderBy: [{ status: 'asc' }, { createdAt: 'asc' }],
      take: SAFETY_LIMITS.maxPageLimit,
      select: {
        id: true,
        moderationActionId: true,
        status: true,
        explanation: true,
        decisionExplanation: true,
        createdAt: true,
        reviewedAt: true,
        appellant: {
          select: { profile: { select: { handle: true } } },
        },
        moderationAction: {
          select: { actionType: true, reasonCategory: true },
        },
      },
    });

    return rows.map((row) => ({
      id: row.id,
      moderationActionId: row.moderationActionId,
      targetHandle: row.appellant.profile?.handle ?? 'member',
      actionType: row.moderationAction.actionType as ModerationActionType,
      reasonCategory: row.moderationAction.reasonCategory,
      appealStatus: row.status as ModerationAppealStatus,
      explanation: row.explanation,
      decisionExplanation: row.decisionExplanation,
      createdAt: row.createdAt.toISOString(),
      reviewedAt: row.reviewedAt ? row.reviewedAt.toISOString() : null,
    }));
  }

  async reviewAppeal(
    reviewerUserId: string,
    appealId: string,
    input: ReviewAppealRequest,
    ipAddress?: string,
    now: Date = new Date(),
  ): Promise<{ id: string; status: ModerationAppealStatus }> {
    const updated = await this.prisma.$transaction(async (tx) => {
      const appeal = await tx.moderationAppeal.findUnique({
        where: { id: appealId },
        select: {
          id: true,
          status: true,
          appellantUserId: true,
          moderationActionId: true,
          moderationAction: {
            select: {
              id: true,
              moderatorUserId: true,
              targetUserId: true,
              status: true,
            },
          },
        },
      });

      if (!appeal) {
        throw new NotFoundException('Appeal not found');
      }

      if (appeal.appellantUserId === reviewerUserId) {
        throw new ForbiddenException('You cannot review your own appeal');
      }

      if (appeal.moderationAction.moderatorUserId === reviewerUserId) {
        throw new ForbiddenException(
          'A different reviewer must decide an appeal for an action you issued',
        );
      }

      if (!isValidAppealStatusTransition(appeal.status as ModerationAppealStatus, input.decision)) {
        throw new ConflictException(`Appeal cannot transition from ${appeal.status}`);
      }

      const nextAppeal = await tx.moderationAppeal.update({
        where: { id: appeal.id },
        data: {
          status: input.decision,
          reviewerUserId,
          decisionExplanation: input.userExplanation,
          reviewedAt: now,
        },
        select: { id: true, status: true },
      });

      if (input.decision === 'OVERTURNED') {
        await tx.moderationAction.update({
          where: { id: appeal.moderationAction.id },
          data: { status: 'OVERTURNED' },
        });

        const remaining = await tx.moderationAction.count({
          where: {
            targetUserId: appeal.moderationAction.targetUserId,
            status: 'ACTIVE',
            actionType: {
              in: ['ACCOUNT_RESTRICTION', 'TEMPORARY_SUSPENSION', 'PERMANENT_SUSPENSION'],
            },
          },
        });

        if (remaining === 0) {
          await tx.user.updateMany({
            where: {
              id: appeal.moderationAction.targetUserId,
              deletedAt: null,
              accountStatus: { in: ['RESTRICTED', 'SUSPENDED'] },
            },
            data: { accountStatus: 'ACTIVE' },
          });
        }
      }

      await this.audit.record(
        {
          actorUserId: reviewerUserId,
          action: 'MODERATION_APPEAL_REVIEWED',
          targetType: 'ModerationAppeal',
          targetId: appeal.id,
          outcome: input.decision,
          metadata: { outcome: input.decision },
          ipAddress,
          critical: true,
        },
        tx,
      );

      return nextAppeal;
    });

    return {
      id: updated.id,
      status: updated.status as ModerationAppealStatus,
    };
  }
}
