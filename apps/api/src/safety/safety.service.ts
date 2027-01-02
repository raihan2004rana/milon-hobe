import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'crypto';
import {
  isAppealableActionType,
  SAFETY_LIMITS,
  suggestDeterministicPriority,
  type CreateSafetyReportRequest,
  type ModerationActionStatus,
  type ModerationActionType,
  type ModerationAppealStatus,
  type SafetyReportCategory,
  type SafetyReportStatus,
  type SubmitAppealRequest,
  type UserAppealDto,
  type UserEnforcementNoticeDto,
  type UserReportSummaryDto,
} from '@milon-hobe/shared';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../database/prisma.service';

function sanitizePlainText(raw: string | undefined, maxLength: number): string | null {
  if (!raw) {
    return null;
  }
  let cleaned = '';
  for (let i = 0; i < raw.length; i += 1) {
    const code = raw.charCodeAt(i);
    if ((code >= 0x20 && code !== 0x7f) || code === 0x0a) {
      cleaned += raw[i];
    }
  }
  const trimmed = cleaned.trim().slice(0, maxLength);
  if (trimmed.length === 0) {
    return null;
  }
  if (/<\s*\/?\s*(script|iframe|object|embed|svg|img)\b|javascript:/i.test(trimmed)) {
    throw new BadRequestException('Input contains disallowed markup');
  }
  return trimmed;
}

@Injectable()
export class SafetyService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async createReport(
    reporterUserId: string,
    input: CreateSafetyReportRequest,
    ipAddress?: string,
  ): Promise<UserReportSummaryDto> {
    const targetProfile = await this.prisma.userProfile.findFirst({
      where: {
        handle: input.targetHandle.trim().toLowerCase(),
        user: { deletedAt: null },
      },
      select: {
        userId: true,
        handle: true,
      },
    });

    if (!targetProfile) {
      throw new NotFoundException('Target user not found');
    }

    if (targetProfile.userId === reporterUserId) {
      throw new BadRequestException('You cannot submit a safety report against yourself');
    }

    const description = sanitizePlainText(input.description, SAFETY_LIMITS.descriptionMaxLength);

    // Verify optional platform-generated evidence reference belongs to caller & target.
    if (input.resourceType && input.resourceId) {
      await this.verifyEvidenceReference(
        reporterUserId,
        targetProfile.userId,
        input.resourceType,
        input.resourceId,
      );
    }

    const priority = suggestDeterministicPriority(input.category);

    try {
      const created = await this.prisma.$transaction(async (tx) => {
        const report = await tx.safetyReport.create({
          data: {
            id: randomUUID(),
            reporterUserId,
            targetUserId: targetProfile.userId,
            category: input.category,
            priority,
            status: 'SUBMITTED',
            description,
          },
          select: {
            id: true,
            category: true,
            status: true,
            description: true,
            createdAt: true,
            updatedAt: true,
          },
        });

        let evidenceCount = 0;
        if (input.resourceType && input.resourceId) {
          await tx.reportEvidenceRef.create({
            data: {
              id: randomUUID(),
              reportId: report.id,
              evidenceType: input.resourceType,
              referenceId: input.resourceId,
            },
          });
          evidenceCount = 1;
        }

        await this.audit.record(
          {
            actorUserId: reporterUserId,
            action: 'SAFETY_REPORT_SUBMITTED',
            targetType: 'SafetyReport',
            targetId: report.id,
            metadata: { outcome: 'SUBMITTED', reason: input.category },
            ipAddress,
          },
          tx,
        );

        return { report, evidenceCount };
      });

      return {
        id: created.report.id,
        targetHandle: targetProfile.handle,
        category: created.report.category as SafetyReportCategory,
        status: created.report.status as SafetyReportStatus,
        hasDescription: Boolean(created.report.description),
        evidenceCount: created.evidenceCount,
        createdAt: created.report.createdAt.toISOString(),
        updatedAt: created.report.updatedAt.toISOString(),
      };
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException(
          'You already have an open report for this user under the same category',
        );
      }
      throw error;
    }
  }

  async listMyReports(reporterUserId: string, limit = 30): Promise<UserReportSummaryDto[]> {
    const safeLimit = Math.min(Math.max(limit, 1), SAFETY_LIMITS.maxPageLimit);
    const rows = await this.prisma.safetyReport.findMany({
      where: { reporterUserId },
      orderBy: { createdAt: 'desc' },
      take: safeLimit,
      select: {
        id: true,
        category: true,
        status: true,
        description: true,
        createdAt: true,
        updatedAt: true,
        target: {
          select: { profile: { select: { handle: true } } },
        },
        _count: { select: { evidenceRefs: true } },
      },
    });

    return rows.map((row) => ({
      id: row.id,
      targetHandle: row.target.profile?.handle ?? 'member',
      category: row.category as SafetyReportCategory,
      status: row.status as SafetyReportStatus,
      hasDescription: Boolean(row.description),
      evidenceCount: row._count.evidenceRefs,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    }));
  }

  async getMyReportById(reporterUserId: string, reportId: string): Promise<UserReportSummaryDto> {
    const row = await this.prisma.safetyReport.findFirst({
      where: { id: reportId, reporterUserId },
      select: {
        id: true,
        category: true,
        status: true,
        description: true,
        createdAt: true,
        updatedAt: true,
        target: {
          select: { profile: { select: { handle: true } } },
        },
        _count: { select: { evidenceRefs: true } },
      },
    });

    if (!row) {
      throw new NotFoundException('Safety report not found');
    }

    return {
      id: row.id,
      targetHandle: row.target.profile?.handle ?? 'member',
      category: row.category as SafetyReportCategory,
      status: row.status as SafetyReportStatus,
      hasDescription: Boolean(row.description),
      evidenceCount: row._count.evidenceRefs,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  async listMyEnforcementNotices(
    userId: string,
    now: Date = new Date(),
  ): Promise<UserEnforcementNoticeDto[]> {
    // Lazily expire elapsed actions for this user so expired restrictions are never shown as active.
    await this.expireElapsedActionsForUser(userId, now);

    const actions = await this.prisma.moderationAction.findMany({
      where: {
        targetUserId: userId,
        actionType: {
          in: ['WARNING', 'ACCOUNT_RESTRICTION', 'TEMPORARY_SUSPENSION', 'PERMANENT_SUSPENSION'],
        },
      },
      orderBy: { effectiveAt: 'desc' },
      take: 30,
      select: {
        id: true,
        actionType: true,
        status: true,
        reasonCategory: true,
        userExplanation: true,
        effectiveAt: true,
        expiresAt: true,
        appeals: {
          where: { status: { in: ['SUBMITTED', 'UNDER_REVIEW'] } },
          select: { id: true },
          take: 1,
        },
      },
    });

    return actions.map((action) => ({
      id: action.id,
      actionType: action.actionType as ModerationActionType,
      status: action.status as ModerationActionStatus,
      reasonCategory: action.reasonCategory,
      userExplanation: action.userExplanation,
      effectiveAt: action.effectiveAt.toISOString(),
      expiresAt: action.expiresAt ? action.expiresAt.toISOString() : null,
      canAppeal:
        action.status === 'ACTIVE' &&
        isAppealableActionType(action.actionType as ModerationActionType) &&
        action.appeals.length === 0,
    }));
  }

  async submitAppeal(
    userId: string,
    input: SubmitAppealRequest,
    ipAddress?: string,
  ): Promise<UserAppealDto> {
    const action = await this.prisma.moderationAction.findFirst({
      where: { id: input.moderationActionId, targetUserId: userId },
      select: { id: true, actionType: true, status: true },
    });

    if (!action) {
      throw new NotFoundException('Enforcement notice not found');
    }

    if (
      action.status !== 'ACTIVE' ||
      !isAppealableActionType(action.actionType as ModerationActionType)
    ) {
      throw new ConflictException('This enforcement action is not eligible for appeal');
    }

    const explanation = sanitizePlainText(
      input.explanation,
      SAFETY_LIMITS.appealExplanationMaxLength,
    );

    try {
      const created = await this.prisma.moderationAppeal.create({
        data: {
          id: randomUUID(),
          moderationActionId: action.id,
          appellantUserId: userId,
          status: 'SUBMITTED',
          explanation,
        },
        select: {
          id: true,
          moderationActionId: true,
          status: true,
          decisionExplanation: true,
          createdAt: true,
          reviewedAt: true,
        },
      });

      await this.audit.record({
        actorUserId: userId,
        action: 'MODERATION_APPEAL_SUBMITTED',
        targetType: 'ModerationAppeal',
        targetId: created.id,
        metadata: { outcome: 'SUBMITTED' },
        ipAddress,
      });

      return {
        id: created.id,
        moderationActionId: created.moderationActionId,
        actionType: action.actionType as ModerationActionType,
        status: created.status as ModerationAppealStatus,
        decisionExplanation: created.decisionExplanation,
        createdAt: created.createdAt.toISOString(),
        reviewedAt: created.reviewedAt ? created.reviewedAt.toISOString() : null,
      };
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException('An active appeal already exists for this enforcement action');
      }
      throw error;
    }
  }

  async listMyAppeals(userId: string): Promise<UserAppealDto[]> {
    const rows = await this.prisma.moderationAppeal.findMany({
      where: { appellantUserId: userId },
      orderBy: { createdAt: 'desc' },
      take: 30,
      select: {
        id: true,
        moderationActionId: true,
        status: true,
        decisionExplanation: true,
        createdAt: true,
        reviewedAt: true,
        moderationAction: { select: { actionType: true } },
      },
    });

    return rows.map((row) => ({
      id: row.id,
      moderationActionId: row.moderationActionId,
      actionType: row.moderationAction.actionType as ModerationActionType,
      status: row.status as ModerationAppealStatus,
      decisionExplanation: row.decisionExplanation,
      createdAt: row.createdAt.toISOString(),
      reviewedAt: row.reviewedAt ? row.reviewedAt.toISOString() : null,
    }));
  }

  async getMyAppealById(userId: string, appealId: string): Promise<UserAppealDto> {
    const row = await this.prisma.moderationAppeal.findFirst({
      where: { id: appealId, appellantUserId: userId },
      select: {
        id: true,
        moderationActionId: true,
        status: true,
        decisionExplanation: true,
        createdAt: true,
        reviewedAt: true,
        moderationAction: { select: { actionType: true } },
      },
    });

    if (!row) {
      throw new NotFoundException('Appeal not found');
    }

    return {
      id: row.id,
      moderationActionId: row.moderationActionId,
      actionType: row.moderationAction.actionType as ModerationActionType,
      status: row.status as ModerationAppealStatus,
      decisionExplanation: row.decisionExplanation,
      createdAt: row.createdAt.toISOString(),
      reviewedAt: row.reviewedAt ? row.reviewedAt.toISOString() : null,
    };
  }

  private async expireElapsedActionsForUser(userId: string, now: Date): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const expired = await tx.moderationAction.updateMany({
        where: {
          targetUserId: userId,
          status: 'ACTIVE',
          expiresAt: { lte: now },
        },
        data: { status: 'EXPIRED' },
      });

      if (expired.count === 0) {
        return;
      }

      const remaining = await tx.moderationAction.count({
        where: {
          targetUserId: userId,
          status: 'ACTIVE',
          actionType: {
            in: ['ACCOUNT_RESTRICTION', 'TEMPORARY_SUSPENSION', 'PERMANENT_SUSPENSION'],
          },
        },
      });

      if (remaining === 0) {
        await tx.user.updateMany({
          where: {
            id: userId,
            deletedAt: null,
            accountStatus: { in: ['RESTRICTED', 'SUSPENDED'] },
          },
          data: { accountStatus: 'ACTIVE' },
        });
      }
    });
  }

  private async verifyEvidenceReference(
    reporterUserId: string,
    targetUserId: string,
    resourceType:
      | 'PROFILE_REF'
      | 'MATCHING_SESSION_REF'
      | 'EXCLUSIVE_CONNECTION_REF'
      | 'CONVERSATION_REF'
      | 'MESSAGE_REF',
    resourceId: string,
  ): Promise<void> {
    if (resourceType === 'PROFILE_REF') {
      if (resourceId !== targetUserId) {
        throw new BadRequestException(
          'Profile evidence reference does not match the reported user',
        );
      }
      return;
    }

    if (resourceType === 'MATCHING_SESSION_REF') {
      const session = await this.prisma.matchingSession.findUnique({
        where: { id: resourceId },
        select: { userAId: true, userBId: true },
      });
      const matchesPair =
        session &&
        ((session.userAId === reporterUserId && session.userBId === targetUserId) ||
          (session.userAId === targetUserId && session.userBId === reporterUserId));
      if (!matchesPair) {
        throw new NotFoundException('Referenced matching session not found');
      }
      return;
    }

    if (resourceType === 'CONVERSATION_REF') {
      const conversation = await this.prisma.conversation.findUnique({
        where: { id: resourceId },
        select: { participantAId: true, participantBId: true },
      });
      const matchesPair =
        conversation &&
        ((conversation.participantAId === reporterUserId &&
          conversation.participantBId === targetUserId) ||
          (conversation.participantAId === targetUserId &&
            conversation.participantBId === reporterUserId));
      if (!matchesPair) {
        throw new NotFoundException('Referenced conversation not found');
      }
      return;
    }

    if (resourceType === 'MESSAGE_REF') {
      const message = await this.prisma.message.findUnique({
        where: { id: resourceId },
        select: {
          conversation: { select: { participantAId: true, participantBId: true } },
        },
      });
      const conv = message?.conversation;
      const matchesPair =
        conv &&
        ((conv.participantAId === reporterUserId && conv.participantBId === targetUserId) ||
          (conv.participantAId === targetUserId && conv.participantBId === reporterUserId));
      if (!matchesPair) {
        throw new NotFoundException('Referenced message not found');
      }
      return;
    }

    const connection = await this.prisma.exclusiveConnection.findUnique({
      where: { id: resourceId },
      select: { userAId: true, userBId: true },
    });
    const matchesPair =
      connection &&
      ((connection.userAId === reporterUserId && connection.userBId === targetUserId) ||
        (connection.userAId === targetUserId && connection.userBId === reporterUserId));
    if (!matchesPair) {
      throw new NotFoundException('Referenced exclusive connection not found');
    }
  }
}
