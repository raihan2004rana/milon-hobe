import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'crypto';
import {
  AUTH_LIMITS,
  computeExactAgeYearsUtc,
  isValidMeetingTransition,
  MEETING_CONFIG,
  MEETING_SAFETY_DISCLAIMER,
  type CreateMeetingRequest,
  type MeetingCheckInResponse,
  type MeetingLocationShareRequest,
  type MeetingPreferencesDto,
  type MeetingRequestDto,
  type MeetingStatus,
  type MeetingType,
  type RequestContactNotificationRequest,
  type ScheduleMeetingRequest,
  type UpdateMeetingPreferencesRequest,
} from '@milon-hobe/shared';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../database/prisma.service';
import { VerificationService } from '../verification/verification.service';

interface LockedMeetingRow {
  id: string;
  exclusive_connection_id: string;
  user_a_id: string;
  user_b_id: string;
  initiator_user_id: string;
  recipient_user_id: string;
  status: MeetingStatus;
  meeting_type: MeetingType;
  proposed_time: Date | null;
  proposed_venue_label: string | null;
  user_a_confirmed_at: Date | null;
  user_b_confirmed_at: Date | null;
  expires_at: Date;
}

const MEETING_SELECT = {
  id: true,
  exclusiveConnectionId: true,
  userAId: true,
  userBId: true,
  initiatorUserId: true,
  recipientUserId: true,
  status: true,
  meetingType: true,
  note: true,
  proposedTime: true,
  proposedVenueLabel: true,
  userAConfirmedAt: true,
  userBConfirmedAt: true,
  initiatorCheckedInAt: true,
  recipientCheckedInAt: true,
  initiatorSafeDoneAt: true,
  recipientSafeDoneAt: true,
  expiresAt: true,
  completedAt: true,
  cancelledAt: true,
  createdAt: true,
  updatedAt: true,
} as const;

type MeetingRow = Prisma.MeetingRequestGetPayload<{ select: typeof MEETING_SELECT }>;

function canonicalPair(a: string, b: string): [string, string] {
  return a < b ? [a, b] : [b, a];
}

function addDays(base: Date, days: number): Date {
  return new Date(base.getTime() + days * 24 * 60 * 60 * 1000);
}

@Injectable()
export class MeetingsService {
  private readonly locationSharingEnabled: boolean;
  private readonly emergencyNotificationsEnabled: boolean;

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly verificationService: VerificationService,
    config: ConfigService,
  ) {
    this.locationSharingEnabled = config.get<boolean>('LOCATION_SHARING_ENABLED') ?? false;
    this.emergencyNotificationsEnabled =
      config.get<boolean>('EMERGENCY_NOTIFICATIONS_ENABLED') ?? false;
  }

  getFeatureFlags(): {
    locationSharingEnabled: boolean;
    emergencyNotificationsEnabled: boolean;
  } {
    return {
      locationSharingEnabled: this.locationSharingEnabled,
      emergencyNotificationsEnabled: this.emergencyNotificationsEnabled,
    };
  }

  async createMeetingRequest(
    callerUserId: string,
    input: CreateMeetingRequest,
    ipAddress?: string,
    now: Date = new Date(),
  ): Promise<MeetingRequestDto> {
    const connection = await this.prisma.exclusiveConnection.findUnique({
      where: { id: input.exclusiveConnectionId },
      select: { id: true, userAId: true, userBId: true, status: true },
    });

    if (
      !connection ||
      (connection.userAId !== callerUserId && connection.userBId !== callerUserId)
    ) {
      throw new NotFoundException('Exclusive connection not found');
    }

    const peerUserId =
      connection.userAId === callerUserId ? connection.userBId : connection.userAId;
    const [userAId, userBId] = canonicalPair(callerUserId, peerUserId);

    const outcome = await this.prisma.$transaction(async (tx) => {
      await this.acquirePairLocks(tx, userAId, userBId);

      const freshConn = await tx.exclusiveConnection.findUnique({
        where: { id: connection.id },
        select: { status: true },
      });
      if (!freshConn || freshConn.status !== 'ACTIVE') {
        throw new ConflictException(
          'In-person meeting requests strictly require an ACTIVE exclusive connection',
        );
      }

      if (await this.isBlockedTx(tx, userAId, userBId)) {
        throw new ConflictException('Unable to create a meeting request for this connection');
      }

      const meetingConsent = await tx.userConsent.findFirst({
        where: { userId: callerUserId, consentType: 'MEETING_DATA_PROCESSING' },
        orderBy: [{ recordedAt: 'desc' }, { id: 'desc' }],
        select: { granted: true },
      });
      if (!meetingConsent || !meetingConsent.granted) {
        throw new BadRequestException(
          'Explicit active MEETING_DATA_PROCESSING consent is required to request a meeting.',
        );
      }

      await this.assertParticipantsEligibleTx(tx, userAId, userBId, now);

      // Expire stale pending/accepted rows before checking uniqueness.
      await tx.meetingRequest.updateMany({
        where: {
          userAId,
          userBId,
          status: { in: ['PENDING', 'ACCEPTED'] },
          expiresAt: { lte: now },
        },
        data: { status: 'EXPIRED', cancelledAt: now },
      });

      const existing = await tx.meetingRequest.findFirst({
        where: {
          userAId,
          userBId,
          status: { in: ['PENDING', 'ACCEPTED', 'SCHEDULED'] },
        },
        select: MEETING_SELECT,
      });

      if (existing) {
        if (existing.status === 'PENDING' && existing.initiatorUserId === callerUserId) {
          return existing;
        }
        throw new ConflictException(
          'An active meeting request already exists for this exclusive connection',
        );
      }

      const created = await tx.meetingRequest.create({
        data: {
          id: randomUUID(),
          exclusiveConnectionId: connection.id,
          userAId,
          userBId,
          initiatorUserId: callerUserId,
          recipientUserId: peerUserId,
          status: 'PENDING',
          meetingType: input.meetingType,
          note: input.note?.trim() || null,
          expiresAt: addDays(now, MEETING_CONFIG.requestTtlDays),
        },
        select: MEETING_SELECT,
      });

      await this.audit.record(
        {
          actorUserId: callerUserId,
          action: 'MEETING_REQUEST_CREATED',
          targetType: 'MeetingRequest',
          targetId: created.id,
          metadata: { outcome: 'PENDING' },
          ipAddress,
        },
        tx,
      );

      return created;
    });

    const peer = await this.loadPeerSummary(peerUserId);
    return this.mapDto(outcome, callerUserId, peer);
  }

  async listMyMeetings(callerUserId: string): Promise<MeetingRequestDto[]> {
    const rows = await this.prisma.meetingRequest.findMany({
      where: {
        OR: [{ userAId: callerUserId }, { userBId: callerUserId }],
      },
      orderBy: [{ updatedAt: 'desc' }],
      take: 50,
      select: MEETING_SELECT,
    });

    const results: MeetingRequestDto[] = [];
    for (const row of rows) {
      const peerUserId = row.userAId === callerUserId ? row.userBId : row.userAId;
      const peer = await this.loadPeerSummary(peerUserId);
      results.push(this.mapDto(row, callerUserId, peer));
    }
    return results;
  }

  async getMeetingById(callerUserId: string, meetingId: string): Promise<MeetingRequestDto> {
    const row = await this.prisma.meetingRequest.findUnique({
      where: { id: meetingId },
      select: MEETING_SELECT,
    });

    if (!row || (row.userAId !== callerUserId && row.userBId !== callerUserId)) {
      throw new NotFoundException('Meeting request not found');
    }

    const peerUserId = row.userAId === callerUserId ? row.userBId : row.userAId;
    const peer = await this.loadPeerSummary(peerUserId);
    return this.mapDto(row, callerUserId, peer);
  }

  async acceptMeeting(
    callerUserId: string,
    meetingId: string,
    ipAddress?: string,
    now: Date = new Date(),
  ): Promise<MeetingRequestDto> {
    const initial = await this.loadAuthorizedMeetingPair(meetingId, callerUserId);
    const peerUserId = initial.userAId === callerUserId ? initial.userBId : initial.userAId;

    const updated = await this.prisma.$transaction(async (tx) => {
      await this.acquirePairLocks(tx, initial.userAId, initial.userBId);
      const locked = await this.lockMeeting(tx, meetingId);
      if (!locked || (locked.user_a_id !== callerUserId && locked.user_b_id !== callerUserId)) {
        throw new NotFoundException('Meeting request not found');
      }
      if (locked.recipient_user_id !== callerUserId) {
        throw new ForbiddenException('Only the recipient can accept a meeting request');
      }

      if (await this.isBlockedTx(tx, locked.user_a_id, locked.user_b_id)) {
        if (
          locked.status === 'PENDING' ||
          locked.status === 'ACCEPTED' ||
          locked.status === 'SCHEDULED'
        ) {
          await tx.meetingRequest.update({
            where: { id: locked.id },
            data: { status: 'SAFETY_CANCELLED', cancelledAt: now },
          });
          await this.revokeMeetingLocationSharesTx(tx, locked.id, now);
        }
        throw new ConflictException('This meeting request is no longer available');
      }

      if (locked.status === 'ACCEPTED') {
        return tx.meetingRequest.findUniqueOrThrow({
          where: { id: locked.id },
          select: MEETING_SELECT,
        });
      }

      if (locked.status !== 'PENDING' || !isValidMeetingTransition(locked.status, 'ACCEPTED')) {
        throw new ConflictException('This meeting request can no longer be accepted');
      }

      if (locked.expires_at <= now) {
        await tx.meetingRequest.update({
          where: { id: locked.id },
          data: { status: 'EXPIRED', cancelledAt: now },
        });
        throw new ConflictException('This meeting request has expired');
      }

      const freshConn = await tx.exclusiveConnection.findUnique({
        where: { id: locked.exclusive_connection_id },
        select: { status: true },
      });
      if (!freshConn || freshConn.status !== 'ACTIVE') {
        throw new ConflictException('The exclusive connection is no longer active');
      }

      await this.assertParticipantsEligibleTx(tx, locked.user_a_id, locked.user_b_id, now);

      const saved = await tx.meetingRequest.update({
        where: { id: locked.id },
        data: { status: 'ACCEPTED' },
        select: MEETING_SELECT,
      });

      await this.audit.record(
        {
          actorUserId: callerUserId,
          action: 'MEETING_REQUEST_ACCEPTED',
          targetType: 'MeetingRequest',
          targetId: saved.id,
          metadata: { outcome: 'ACCEPTED' },
          ipAddress,
        },
        tx,
      );

      return saved;
    });

    const peer = await this.loadPeerSummary(peerUserId);
    return this.mapDto(updated, callerUserId, peer);
  }

  async declineMeeting(
    callerUserId: string,
    meetingId: string,
    ipAddress?: string,
    now: Date = new Date(),
  ): Promise<MeetingRequestDto> {
    const initial = await this.loadAuthorizedMeetingPair(meetingId, callerUserId);
    const peerUserId = initial.userAId === callerUserId ? initial.userBId : initial.userAId;

    const updated = await this.prisma.$transaction(async (tx) => {
      await this.acquirePairLocks(tx, initial.userAId, initial.userBId);
      const locked = await this.lockMeeting(tx, meetingId);
      if (!locked || (locked.user_a_id !== callerUserId && locked.user_b_id !== callerUserId)) {
        throw new NotFoundException('Meeting request not found');
      }
      if (locked.recipient_user_id !== callerUserId) {
        throw new ForbiddenException('Only the recipient can decline a meeting request');
      }
      if (locked.status === 'DECLINED') {
        return tx.meetingRequest.findUniqueOrThrow({
          where: { id: locked.id },
          select: MEETING_SELECT,
        });
      }
      if (!isValidMeetingTransition(locked.status, 'DECLINED')) {
        throw new ConflictException('This meeting request can no longer be declined');
      }

      const saved = await tx.meetingRequest.update({
        where: { id: locked.id },
        data: { status: 'DECLINED', cancelledAt: now },
        select: MEETING_SELECT,
      });

      await this.audit.record(
        {
          actorUserId: callerUserId,
          action: 'MEETING_REQUEST_DECLINED',
          targetType: 'MeetingRequest',
          targetId: saved.id,
          metadata: { outcome: 'DECLINED' },
          ipAddress,
        },
        tx,
      );

      return saved;
    });

    const peer = await this.loadPeerSummary(peerUserId);
    return this.mapDto(updated, callerUserId, peer);
  }

  async cancelMeeting(
    callerUserId: string,
    meetingId: string,
    ipAddress?: string,
    now: Date = new Date(),
  ): Promise<MeetingRequestDto> {
    const initial = await this.loadAuthorizedMeetingPair(meetingId, callerUserId);
    const peerUserId = initial.userAId === callerUserId ? initial.userBId : initial.userAId;

    const updated = await this.prisma.$transaction(async (tx) => {
      await this.acquirePairLocks(tx, initial.userAId, initial.userBId);
      const locked = await this.lockMeeting(tx, meetingId);
      if (!locked || (locked.user_a_id !== callerUserId && locked.user_b_id !== callerUserId)) {
        throw new NotFoundException('Meeting request not found');
      }

      if (locked.status === 'CANCELLED' || locked.status === 'SAFETY_CANCELLED') {
        return tx.meetingRequest.findUniqueOrThrow({
          where: { id: locked.id },
          select: MEETING_SELECT,
        });
      }

      if (!isValidMeetingTransition(locked.status, 'CANCELLED')) {
        throw new ConflictException('This meeting request can no longer be cancelled');
      }

      const saved = await tx.meetingRequest.update({
        where: { id: locked.id },
        data: { status: 'CANCELLED', cancelledAt: now },
        select: MEETING_SELECT,
      });

      await this.revokeMeetingLocationSharesTx(tx, saved.id, now);

      await this.audit.record(
        {
          actorUserId: callerUserId,
          action: 'MEETING_REQUEST_CANCELLED',
          targetType: 'MeetingRequest',
          targetId: saved.id,
          metadata: { outcome: 'CANCELLED' },
          ipAddress,
        },
        tx,
      );

      return saved;
    });

    const peer = await this.loadPeerSummary(peerUserId);
    return this.mapDto(updated, callerUserId, peer);
  }

  async scheduleMeeting(
    callerUserId: string,
    meetingId: string,
    input: ScheduleMeetingRequest,
    ipAddress?: string,
    now: Date = new Date(),
  ): Promise<MeetingRequestDto> {
    const proposedDate = new Date(input.proposedTime);
    if (Number.isNaN(proposedDate.getTime()) || proposedDate <= now) {
      throw new BadRequestException('Proposed meeting time must be in the future.');
    }

    const initial = await this.loadAuthorizedMeetingPair(meetingId, callerUserId);
    const peerUserId = initial.userAId === callerUserId ? initial.userBId : initial.userAId;

    const updated = await this.prisma.$transaction(async (tx) => {
      await this.acquirePairLocks(tx, initial.userAId, initial.userBId);
      const locked = await this.lockMeeting(tx, meetingId);
      if (!locked || (locked.user_a_id !== callerUserId && locked.user_b_id !== callerUserId)) {
        throw new NotFoundException('Meeting request not found');
      }

      if (locked.status !== 'ACCEPTED' && locked.status !== 'SCHEDULED') {
        throw new ConflictException(
          'Scheduling is only available for mutually accepted or scheduled meetings',
        );
      }

      if (await this.isBlockedTx(tx, locked.user_a_id, locked.user_b_id)) {
        throw new ConflictException('Unable to schedule this meeting');
      }

      const freshConn = await tx.exclusiveConnection.findUnique({
        where: { id: locked.exclusive_connection_id },
        select: { status: true },
      });
      if (!freshConn || freshConn.status !== 'ACTIVE') {
        throw new ConflictException('The exclusive connection is no longer active');
      }

      await this.assertParticipantsEligibleTx(tx, locked.user_a_id, locked.user_b_id, now);

      const isUserA = locked.user_a_id === callerUserId;
      // Reset peer confirmation whenever time or venue is proposed/changed.
      const saved = await tx.meetingRequest.update({
        where: { id: locked.id },
        data: {
          proposedTime: proposedDate,
          proposedVenueLabel: input.proposedVenueLabel.trim(),
          ...(input.meetingType ? { meetingType: input.meetingType } : {}),
          userAConfirmedAt: isUserA ? now : null,
          userBConfirmedAt: isUserA ? null : now,
        },
        select: MEETING_SELECT,
      });

      await this.audit.record(
        {
          actorUserId: callerUserId,
          action: 'MEETING_SCHEDULE_PROPOSED',
          targetType: 'MeetingRequest',
          targetId: saved.id,
          metadata: { outcome: saved.status },
          ipAddress,
        },
        tx,
      );

      return saved;
    });

    const peer = await this.loadPeerSummary(peerUserId);
    return this.mapDto(updated, callerUserId, peer);
  }

  async confirmSchedule(
    callerUserId: string,
    meetingId: string,
    ipAddress?: string,
    now: Date = new Date(),
  ): Promise<MeetingRequestDto> {
    const initial = await this.loadAuthorizedMeetingPair(meetingId, callerUserId);
    const peerUserId = initial.userAId === callerUserId ? initial.userBId : initial.userAId;

    const updated = await this.prisma.$transaction(async (tx) => {
      await this.acquirePairLocks(tx, initial.userAId, initial.userBId);
      const locked = await this.lockMeeting(tx, meetingId);
      if (!locked || (locked.user_a_id !== callerUserId && locked.user_b_id !== callerUserId)) {
        throw new NotFoundException('Meeting request not found');
      }

      if (locked.status !== 'ACCEPTED' && locked.status !== 'SCHEDULED') {
        throw new ConflictException('This meeting cannot be confirmed in its current state');
      }
      if (!locked.proposed_time || !locked.proposed_venue_label) {
        throw new ConflictException('Propose a meeting time and public venue before confirming');
      }

      if (await this.isBlockedTx(tx, locked.user_a_id, locked.user_b_id)) {
        throw new ConflictException('Unable to confirm this meeting');
      }

      const freshConn = await tx.exclusiveConnection.findUnique({
        where: { id: locked.exclusive_connection_id },
        select: { status: true },
      });
      if (!freshConn || freshConn.status !== 'ACTIVE') {
        throw new ConflictException('The exclusive connection is no longer active');
      }

      await this.assertParticipantsEligibleTx(tx, locked.user_a_id, locked.user_b_id, now);

      const isUserA = locked.user_a_id === callerUserId;
      const nextA = isUserA ? (locked.user_a_confirmed_at ?? now) : locked.user_a_confirmed_at;
      const nextB = isUserA ? locked.user_b_confirmed_at : (locked.user_b_confirmed_at ?? now);
      const bothConfirmed = nextA !== null && nextB !== null;
      const nextStatus: MeetingStatus = bothConfirmed ? 'SCHEDULED' : locked.status;

      const saved = await tx.meetingRequest.update({
        where: { id: locked.id },
        data: {
          userAConfirmedAt: nextA,
          userBConfirmedAt: nextB,
          status: nextStatus,
        },
        select: MEETING_SELECT,
      });

      await this.audit.record(
        {
          actorUserId: callerUserId,
          action: 'MEETING_SCHEDULE_CONFIRMED',
          targetType: 'MeetingRequest',
          targetId: saved.id,
          metadata: { outcome: nextStatus },
          ipAddress,
        },
        tx,
      );

      return saved;
    });

    const peer = await this.loadPeerSummary(peerUserId);
    return this.mapDto(updated, callerUserId, peer);
  }

  async completeMeeting(
    callerUserId: string,
    meetingId: string,
    ipAddress?: string,
    now: Date = new Date(),
  ): Promise<MeetingRequestDto> {
    const initial = await this.loadAuthorizedMeetingPair(meetingId, callerUserId);
    const peerUserId = initial.userAId === callerUserId ? initial.userBId : initial.userAId;

    const updated = await this.prisma.$transaction(async (tx) => {
      await this.acquirePairLocks(tx, initial.userAId, initial.userBId);
      const locked = await this.lockMeeting(tx, meetingId);
      if (!locked || (locked.user_a_id !== callerUserId && locked.user_b_id !== callerUserId)) {
        throw new NotFoundException('Meeting request not found');
      }

      if (locked.status === 'COMPLETED') {
        return tx.meetingRequest.findUniqueOrThrow({
          where: { id: locked.id },
          select: MEETING_SELECT,
        });
      }

      if (!isValidMeetingTransition(locked.status, 'COMPLETED')) {
        throw new ConflictException('Only scheduled meetings can be marked completed');
      }

      const saved = await tx.meetingRequest.update({
        where: { id: locked.id },
        data: { status: 'COMPLETED', completedAt: now },
        select: MEETING_SELECT,
      });

      await this.revokeMeetingLocationSharesTx(tx, saved.id, now);

      await this.audit.record(
        {
          actorUserId: callerUserId,
          action: 'MEETING_COMPLETED',
          targetType: 'MeetingRequest',
          targetId: saved.id,
          metadata: { outcome: 'COMPLETED' },
          ipAddress,
        },
        tx,
      );

      return saved;
    });

    const peer = await this.loadPeerSummary(peerUserId);
    return this.mapDto(updated, callerUserId, peer);
  }

  async getPreferences(userId: string): Promise<MeetingPreferencesDto> {
    const pref = await this.prisma.meetingPreference.findUnique({
      where: { userId },
      select: {
        preferredMeetingType: true,
        preferPublicPlace: true,
        preferredLanguage: true,
        accessibilityNotes: true,
        generalScheduleNote: true,
      },
    });
    if (!pref) {
      return {
        preferredMeetingType: null,
        preferPublicPlace: true,
        preferredLanguage: 'en',
        accessibilityNotes: null,
        generalScheduleNote: null,
      };
    }
    return {
      preferredMeetingType: pref.preferredMeetingType as MeetingType | null,
      preferPublicPlace: pref.preferPublicPlace,
      preferredLanguage: pref.preferredLanguage,
      accessibilityNotes: pref.accessibilityNotes,
      generalScheduleNote: pref.generalScheduleNote,
    };
  }

  async updatePreferences(
    userId: string,
    input: UpdateMeetingPreferencesRequest,
  ): Promise<MeetingPreferencesDto> {
    const updated = await this.prisma.meetingPreference.upsert({
      where: { userId },
      create: {
        userId,
        preferredMeetingType: input.preferredMeetingType ?? null,
        preferPublicPlace: input.preferPublicPlace ?? true,
        preferredLanguage: input.preferredLanguage ?? 'en',
        accessibilityNotes: input.accessibilityNotes ?? null,
        generalScheduleNote: input.generalScheduleNote ?? null,
      },
      update: {
        ...(input.preferredMeetingType !== undefined
          ? { preferredMeetingType: input.preferredMeetingType }
          : {}),
        ...(input.preferPublicPlace !== undefined
          ? { preferPublicPlace: input.preferPublicPlace }
          : {}),
        ...(input.preferredLanguage !== undefined
          ? { preferredLanguage: input.preferredLanguage }
          : {}),
        ...(input.accessibilityNotes !== undefined
          ? { accessibilityNotes: input.accessibilityNotes }
          : {}),
        ...(input.generalScheduleNote !== undefined
          ? { generalScheduleNote: input.generalScheduleNote }
          : {}),
      },
      select: {
        preferredMeetingType: true,
        preferPublicPlace: true,
        preferredLanguage: true,
        accessibilityNotes: true,
        generalScheduleNote: true,
      },
    });

    return {
      preferredMeetingType: updated.preferredMeetingType as MeetingType | null,
      preferPublicPlace: updated.preferPublicPlace,
      preferredLanguage: updated.preferredLanguage,
      accessibilityNotes: updated.accessibilityNotes,
      generalScheduleNote: updated.generalScheduleNote,
    };
  }

  async shareLocation(
    callerUserId: string,
    meetingId: string,
    input: MeetingLocationShareRequest,
    ipAddress?: string,
    now: Date = new Date(),
  ): Promise<{ id: string; approxLabel: string; expiresAt: string }> {
    const meeting = await this.prisma.meetingRequest.findUnique({
      where: { id: meetingId },
      select: { id: true, userAId: true, userBId: true, status: true },
    });
    if (!meeting || (meeting.userAId !== callerUserId && meeting.userBId !== callerUserId)) {
      throw new NotFoundException('Meeting request not found');
    }
    if (meeting.status !== 'ACCEPTED' && meeting.status !== 'SCHEDULED') {
      throw new ConflictException(
        'Location sharing is only allowed during an accepted or scheduled meeting',
      );
    }

    const consent = await this.prisma.userConsent.findFirst({
      where: { userId: callerUserId, consentType: 'LOCATION_SHARING' },
      orderBy: [{ recordedAt: 'desc' }, { id: 'desc' }],
      select: { granted: true },
    });
    if (!consent || !consent.granted) {
      throw new BadRequestException(
        'Explicit active LOCATION_SHARING consent is required before sharing location.',
      );
    }

    if (!this.locationSharingEnabled) {
      throw new ServiceUnavailableException(
        'Live location sharing is disabled by platform configuration. No location data was stored or transmitted.',
      );
    }

    const recipientUserId = meeting.userAId === callerUserId ? meeting.userBId : meeting.userAId;
    const expiresAt = new Date(now.getTime() + input.durationMinutes * 60_000);

    const share = await this.prisma.meetingLocationShare.create({
      data: {
        id: randomUUID(),
        meetingId: meeting.id,
        ownerUserId: callerUserId,
        recipientUserId,
        approxLabel: input.approxLabel.trim(),
        expiresAt,
      },
      select: { id: true, approxLabel: true, expiresAt: true },
    });

    await this.audit.record({
      actorUserId: callerUserId,
      action: 'MEETING_LOCATION_SHARED',
      targetType: 'MeetingLocationShare',
      targetId: share.id,
      metadata: { outcome: 'shared' },
      ipAddress,
    });

    return {
      id: share.id,
      approxLabel: share.approxLabel,
      expiresAt: share.expiresAt.toISOString(),
    };
  }

  async getLocationShares(
    callerUserId: string,
    meetingId: string,
    now: Date = new Date(),
  ): Promise<
    Array<{
      id: string;
      isOwner: boolean;
      approxLabel: string;
      expiresAt: string;
      createdAt: string;
    }>
  > {
    const meeting = await this.prisma.meetingRequest.findUnique({
      where: { id: meetingId },
      select: { id: true, userAId: true, userBId: true },
    });
    if (!meeting || (meeting.userAId !== callerUserId && meeting.userBId !== callerUserId)) {
      throw new NotFoundException('Meeting request not found');
    }

    const rows = await this.prisma.meetingLocationShare.findMany({
      where: {
        meetingId: meeting.id,
        revokedAt: null,
        expiresAt: { gt: now },
        OR: [{ ownerUserId: callerUserId }, { recipientUserId: callerUserId }],
      },
      orderBy: [{ createdAt: 'desc' }],
      take: 10,
      select: {
        id: true,
        ownerUserId: true,
        approxLabel: true,
        expiresAt: true,
        createdAt: true,
      },
    });

    return rows.map((r) => ({
      id: r.id,
      isOwner: r.ownerUserId === callerUserId,
      approxLabel: r.approxLabel,
      expiresAt: r.expiresAt.toISOString(),
      createdAt: r.createdAt.toISOString(),
    }));
  }

  async revokeLocationShare(
    callerUserId: string,
    meetingId: string,
    ipAddress?: string,
    now: Date = new Date(),
  ): Promise<{ revokedCount: number }> {
    const meeting = await this.prisma.meetingRequest.findUnique({
      where: { id: meetingId },
      select: { id: true, userAId: true, userBId: true },
    });
    if (!meeting || (meeting.userAId !== callerUserId && meeting.userBId !== callerUserId)) {
      throw new NotFoundException('Meeting request not found');
    }

    const result = await this.prisma.meetingLocationShare.updateMany({
      where: {
        meetingId: meeting.id,
        ownerUserId: callerUserId,
        revokedAt: null,
      },
      data: { revokedAt: now },
    });

    if (result.count > 0) {
      await this.audit.record({
        actorUserId: callerUserId,
        action: 'MEETING_LOCATION_REVOKED',
        targetType: 'MeetingRequest',
        targetId: meeting.id,
        metadata: { revokedCount: result.count },
        ipAddress,
      });
    }

    return { revokedCount: result.count };
  }

  async checkIn(
    callerUserId: string,
    meetingId: string,
    type: 'CHECK_IN' | 'SAFE_COMPLETION',
    ipAddress?: string,
    now: Date = new Date(),
  ): Promise<MeetingCheckInResponse> {
    const meeting = await this.prisma.meetingRequest.findUnique({
      where: { id: meetingId },
      select: {
        id: true,
        userAId: true,
        userBId: true,
        initiatorUserId: true,
        status: true,
      },
    });
    if (!meeting || (meeting.userAId !== callerUserId && meeting.userBId !== callerUserId)) {
      throw new NotFoundException('Meeting request not found');
    }

    const isInitiator = meeting.initiatorUserId === callerUserId;
    const event = await this.prisma.$transaction(async (tx) => {
      await tx.meetingRequest.update({
        where: { id: meeting.id },
        data:
          type === 'CHECK_IN'
            ? isInitiator
              ? { initiatorCheckedInAt: now }
              : { recipientCheckedInAt: now }
            : isInitiator
              ? { initiatorSafeDoneAt: now }
              : { recipientSafeDoneAt: now },
      });

      const created = await tx.safetyCheckInEvent.create({
        data: {
          id: randomUUID(),
          meetingId: meeting.id,
          userId: callerUserId,
          eventType: type,
          deliveryStatus: 'RECORDED_IN_APP',
          recordedAt: now,
        },
        select: { id: true, recordedAt: true },
      });

      await this.audit.record(
        {
          actorUserId: callerUserId,
          action: type === 'CHECK_IN' ? 'MEETING_CHECK_IN' : 'MEETING_SAFE_COMPLETION',
          targetType: 'MeetingRequest',
          targetId: meeting.id,
          metadata: { outcome: 'RECORDED_IN_APP' },
          ipAddress,
        },
        tx,
      );

      return created;
    });

    return {
      eventId: event.id,
      eventType: type,
      deliveryStatus: 'RECORDED_IN_APP',
      message:
        type === 'CHECK_IN'
          ? 'Your manual safety check-in was recorded inside Milon Hobe. No external message or alert was sent.'
          : 'Your safe completion confirmation was recorded inside Milon Hobe.',
      recordedAt: event.recordedAt.toISOString(),
    };
  }

  async requestContactNotification(
    callerUserId: string,
    meetingId: string,
    input: RequestContactNotificationRequest,
    ipAddress?: string,
    now: Date = new Date(),
  ): Promise<MeetingCheckInResponse> {
    const meeting = await this.prisma.meetingRequest.findUnique({
      where: { id: meetingId },
      select: { id: true, userAId: true, userBId: true },
    });
    if (!meeting || (meeting.userAId !== callerUserId && meeting.userBId !== callerUserId)) {
      throw new NotFoundException('Meeting request not found');
    }

    const contact = await this.prisma.emergencyContact.findFirst({
      where: { id: input.emergencyContactId, userId: callerUserId },
      select: { id: true },
    });
    if (!contact) {
      throw new NotFoundException('Emergency contact not found');
    }

    const consent = await this.prisma.userConsent.findFirst({
      where: { userId: callerUserId, consentType: 'SAFETY_NOTIFICATION_AUTHORIZATION' },
      orderBy: [{ recordedAt: 'desc' }, { id: 'desc' }],
      select: { granted: true },
    });
    if (!consent || !consent.granted) {
      throw new BadRequestException(
        'Explicit active SAFETY_NOTIFICATION_AUTHORIZATION consent is required before requesting a safety notification.',
      );
    }

    // Never simulate SMS/email delivery and never automatically contact emergency services.
    const deliveryStatus = this.emergencyNotificationsEnabled
      ? 'NOT_SENT_PROVIDER_DISABLED'
      : 'NOT_SENT_PROVIDER_DISABLED';

    const event = await this.prisma.safetyCheckInEvent.create({
      data: {
        id: randomUUID(),
        meetingId: meeting.id,
        userId: callerUserId,
        eventType: 'CONTACT_NOTIFICATION_REQUESTED',
        deliveryStatus,
        recordedAt: now,
      },
      select: { id: true, recordedAt: true },
    });

    await this.audit.record({
      actorUserId: callerUserId,
      action: 'EMERGENCY_NOTIFICATION_REQUESTED',
      targetType: 'MeetingRequest',
      targetId: meeting.id,
      metadata: { outcome: deliveryStatus },
      ipAddress,
    });

    return {
      eventId: event.id,
      eventType: 'CONTACT_NOTIFICATION_REQUESTED',
      deliveryStatus,
      message:
        'Your manual notification request was logged, but NO external SMS or email was sent because no emergency notification delivery provider is currently configured. If you need immediate help, contact your trusted person or local emergency services directly.',
      recordedAt: event.recordedAt.toISOString(),
    };
  }

  private async loadAuthorizedMeetingPair(
    meetingId: string,
    callerUserId: string,
  ): Promise<{ userAId: string; userBId: string }> {
    const row = await this.prisma.meetingRequest.findUnique({
      where: { id: meetingId },
      select: { userAId: true, userBId: true },
    });
    if (!row || (row.userAId !== callerUserId && row.userBId !== callerUserId)) {
      throw new NotFoundException('Meeting request not found');
    }
    return row;
  }

  private async acquirePairLocks(
    tx: Prisma.TransactionClient,
    userAId: string,
    userBId: string,
  ): Promise<void> {
    const [minId, maxId] = canonicalPair(userAId, userBId);
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${minId}, 801))`;
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${maxId}, 801))`;
  }

  private async lockMeeting(
    tx: Prisma.TransactionClient,
    meetingId: string,
  ): Promise<LockedMeetingRow | null> {
    const rows = await tx.$queryRaw<LockedMeetingRow[]>`
      SELECT
        "id",
        "exclusive_connection_id",
        "user_a_id",
        "user_b_id",
        "initiator_user_id",
        "recipient_user_id",
        "status",
        "meeting_type",
        "proposed_time",
        "proposed_venue_label",
        "user_a_confirmed_at",
        "user_b_confirmed_at",
        "expires_at"
      FROM "meeting_requests"
      WHERE "id" = ${meetingId}::uuid
      FOR UPDATE
    `;
    return rows[0] ?? null;
  }

  private async isBlockedTx(
    tx: Prisma.TransactionClient,
    userAId: string,
    userBId: string,
  ): Promise<boolean> {
    const record = await tx.userBlock.findFirst({
      where: {
        OR: [
          { blockerUserId: userAId, blockedUserId: userBId },
          { blockerUserId: userBId, blockedUserId: userAId },
        ],
      },
      select: { id: true },
    });
    return record !== null;
  }

  private async revokeMeetingLocationSharesTx(
    tx: Prisma.TransactionClient,
    meetingId: string,
    now: Date,
  ): Promise<void> {
    await tx.meetingLocationShare.updateMany({
      where: { meetingId, revokedAt: null },
      data: { revokedAt: now },
    });
  }

  private async assertParticipantsEligibleTx(
    tx: Prisma.TransactionClient,
    userAId: string,
    userBId: string,
    now: Date,
  ): Promise<void> {
    const users = await tx.user.findMany({
      where: { id: { in: [userAId, userBId] } },
      select: {
        id: true,
        accountStatus: true,
        emailVerifiedAt: true,
        deletedAt: true,
        privateAttributes: {
          select: { dateOfBirth: true },
        },
      },
    });

    if (users.length !== 2) {
      throw new ConflictException('Both participants must be eligible for a meeting request');
    }

    for (const user of users) {
      if (
        user.deletedAt !== null ||
        user.accountStatus !== 'ACTIVE' ||
        user.emailVerifiedAt === null ||
        !user.privateAttributes
      ) {
        throw new ConflictException('Both participants must have active verified accounts');
      }

      const ageYears = computeExactAgeYearsUtc(user.privateAttributes.dateOfBirth, now);
      if (
        ageYears === null ||
        ageYears < AUTH_LIMITS.minAgeYears ||
        ageYears > AUTH_LIMITS.maxAgeYears
      ) {
        throw new ConflictException(
          'In-person meetings strictly require eligible adult (18+) accounts',
        );
      }
    }

    // Authoritative server-side trusted ADULT_AGE_VERIFICATION check inside transaction.
    // Executed sequentially on the same transaction client.
    const aTrusted = await this.verificationService.hasTrustedAdultAgeVerification(
      userAId,
      now,
      tx,
    );
    const bTrusted = await this.verificationService.hasTrustedAdultAgeVerification(
      userBId,
      now,
      tx,
    );

    if (!aTrusted || !bTrusted) {
      if (!this.verificationService.isAgeVerificationProviderAvailable()) {
        throw new ServiceUnavailableException(
          'In-person meetings require trusted adult (18+) age verification, which is currently unavailable because no age verification provider is configured.',
        );
      }
      throw new ConflictException(
        'Both participants must complete trusted adult (18+) age verification before using in-person meeting features.',
      );
    }
  }

  private async loadPeerSummary(
    peerUserId: string,
  ): Promise<{ handle: string; displayName: string }> {
    const profile = await this.prisma.userProfile.findUnique({
      where: { userId: peerUserId },
      select: { handle: true, displayName: true },
    });
    return {
      handle: profile?.handle ?? 'member',
      displayName: profile?.displayName ?? 'Milon Hobe member',
    };
  }

  private mapDto(
    row: MeetingRow,
    callerUserId: string,
    peer: { handle: string; displayName: string },
  ): MeetingRequestDto {
    const isUserA = row.userAId === callerUserId;
    const isInitiator = row.initiatorUserId === callerUserId;
    return {
      id: row.id,
      exclusiveConnectionId: row.exclusiveConnectionId,
      status: row.status as MeetingStatus,
      role: isInitiator ? 'INITIATOR' : 'RECIPIENT',
      peer,
      meetingType: row.meetingType as MeetingType,
      note: row.note,
      proposedTime: row.proposedTime ? row.proposedTime.toISOString() : null,
      proposedVenueLabel: row.proposedVenueLabel,
      selfConfirmedSchedule: isUserA
        ? row.userAConfirmedAt !== null
        : row.userBConfirmedAt !== null,
      peerConfirmedSchedule: isUserA
        ? row.userBConfirmedAt !== null
        : row.userAConfirmedAt !== null,
      selfCheckedInAt: isInitiator
        ? (row.initiatorCheckedInAt?.toISOString() ?? null)
        : (row.recipientCheckedInAt?.toISOString() ?? null),
      selfSafeDoneAt: isInitiator
        ? (row.initiatorSafeDoneAt?.toISOString() ?? null)
        : (row.recipientSafeDoneAt?.toISOString() ?? null),
      expiresAt: row.expiresAt.toISOString(),
      completedAt: row.completedAt ? row.completedAt.toISOString() : null,
      cancelledAt: row.cancelledAt ? row.cancelledAt.toISOString() : null,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
      disclaimer: MEETING_SAFETY_DISCLAIMER,
    };
  }
}
