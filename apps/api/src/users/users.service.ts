import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import type {
  ConnectionCategory,
  DeleteAccountRequest,
  GenderIdentity,
  RecordConsentRequest,
  SexualOrientation,
  UpdatePrivateAttributesRequest,
  UpdateProfileRequest,
} from '@milon-hobe/shared';
import { AuditService, hashIpAddress } from '../audit/audit.service';
import { PasswordService } from '../auth/password.service';
import { PrismaService } from '../database/prisma.service';
import { ConfigService } from '@nestjs/config';

export interface OwnProfileView {
  handle: string;
  displayName: string;
  countryCode: string;
  preferredLanguage: string;
  bio: string | null;
  isDiscoverable: boolean;
}

export interface OwnPrivateAttributesView {
  isAdultVerified: boolean;
  genderIdentity: GenderIdentity | null;
  genderSelfDescribe: string | null;
  sexualOrientation: SexualOrientation | null;
  orientationSelfDescribe: string | null;
  useGenderForMatching: boolean;
  useOrientationForMatching: boolean;
  preferredConnectionCategories: ConnectionCategory[];
}

export interface ConsentView {
  consentType: string;
  policyVersion: string;
  granted: boolean;
  recordedAt: Date;
}

@Injectable()
export class UsersService {
  private readonly ipSalt: string;

  constructor(
    private readonly prisma: PrismaService,
    private readonly passwordService: PasswordService,
    private readonly audit: AuditService,
    config: ConfigService,
  ) {
    this.ipSalt = config.get<string>('IP_HASH_SALT') ?? 'dev_only_non_secret_ip_salt_change_me';
  }

  async getOwnProfile(userId: string): Promise<OwnProfileView> {
    const profile = await this.prisma.userProfile.findUnique({
      where: { userId },
      select: {
        handle: true,
        displayName: true,
        countryCode: true,
        preferredLanguage: true,
        bio: true,
        isDiscoverable: true,
      },
    });
    if (!profile) {
      throw new NotFoundException('Profile not found');
    }
    return profile;
  }

  async updateOwnProfile(userId: string, input: UpdateProfileRequest): Promise<OwnProfileView> {
    if (input.handle) {
      const taken = await this.prisma.userProfile.findUnique({
        where: { handle: input.handle },
        select: { userId: true },
      });
      if (taken && taken.userId !== userId) {
        throw new ConflictException('That handle is already taken');
      }
    }

    return this.prisma.userProfile.update({
      where: { userId },
      data: {
        ...(input.handle !== undefined ? { handle: input.handle } : {}),
        ...(input.displayName !== undefined ? { displayName: input.displayName } : {}),
        ...(input.countryCode !== undefined ? { countryCode: input.countryCode } : {}),
        ...(input.preferredLanguage !== undefined
          ? { preferredLanguage: input.preferredLanguage }
          : {}),
        ...(input.bio !== undefined ? { bio: input.bio } : {}),
      },
      select: {
        handle: true,
        displayName: true,
        countryCode: true,
        preferredLanguage: true,
        bio: true,
        isDiscoverable: true,
      },
    });
  }

  async getOwnPrivateAttributes(userId: string): Promise<OwnPrivateAttributesView> {
    const attrs = await this.prisma.userPrivateAttributes.findUnique({
      where: { userId },
      select: {
        isAdultVerified: true,
        genderIdentity: true,
        genderSelfDescribe: true,
        sexualOrientation: true,
        orientationSelfDescribe: true,
        useGenderForMatching: true,
        useOrientationForMatching: true,
        preferredConnectionCategories: true,
      },
    });
    if (!attrs) {
      throw new NotFoundException('Private attributes not found');
    }
    return {
      ...attrs,
      genderIdentity: attrs.genderIdentity as GenderIdentity | null,
      sexualOrientation: attrs.sexualOrientation as SexualOrientation | null,
      preferredConnectionCategories: attrs.preferredConnectionCategories as ConnectionCategory[],
    };
  }

  async updateOwnPrivateAttributes(
    userId: string,
    input: UpdatePrivateAttributesRequest,
    ipAddress?: string,
  ): Promise<OwnPrivateAttributesView> {
    // Consent gate: enabling sensitive attributes for matching requires active MATCHING_DATA_USE consent.
    if (input.useGenderForMatching === true || input.useOrientationForMatching === true) {
      const latestConsent = await this.prisma.userConsent.findFirst({
        where: { userId, consentType: 'MATCHING_DATA_USE' },
        orderBy: { recordedAt: 'desc' },
        select: { granted: true },
      });
      if (!latestConsent || !latestConsent.granted) {
        throw new BadRequestException(
          'Active MATCHING_DATA_USE consent is required before enabling sensitive attributes for matching',
        );
      }
    }

    const data: Record<string, unknown> = {};

    if (input.genderIdentity !== undefined) {
      data['genderIdentity'] = input.genderIdentity;
      if (input.genderIdentity !== 'SELF_DESCRIBE') {
        data['genderSelfDescribe'] = null;
      }
    }
    if (input.genderSelfDescribe !== undefined) {
      data['genderSelfDescribe'] = input.genderSelfDescribe;
    }
    if (input.sexualOrientation !== undefined) {
      data['sexualOrientation'] = input.sexualOrientation;
      if (input.sexualOrientation !== 'SELF_DESCRIBE') {
        data['orientationSelfDescribe'] = null;
      }
    }
    if (input.orientationSelfDescribe !== undefined) {
      data['orientationSelfDescribe'] = input.orientationSelfDescribe;
    }
    if (input.useGenderForMatching !== undefined) {
      data['useGenderForMatching'] = input.useGenderForMatching;
    }
    if (input.useOrientationForMatching !== undefined) {
      data['useOrientationForMatching'] = input.useOrientationForMatching;
    }
    if (input.preferredConnectionCategories !== undefined) {
      data['preferredConnectionCategories'] = input.preferredConnectionCategories;
    }

    const updated = await this.prisma.userPrivateAttributes.update({
      where: { userId },
      data,
      select: {
        isAdultVerified: true,
        genderIdentity: true,
        genderSelfDescribe: true,
        sexualOrientation: true,
        orientationSelfDescribe: true,
        useGenderForMatching: true,
        useOrientationForMatching: true,
        preferredConnectionCategories: true,
      },
    });

    // Audit action ONLY — never log gender identity or sexual orientation values.
    await this.audit.record({
      actorUserId: userId,
      action: 'USER_PRIVATE_ATTRIBUTES_UPDATED',
      targetType: 'user_private_attributes',
      targetId: userId,
      ipAddress,
    });

    return {
      ...updated,
      genderIdentity: updated.genderIdentity as GenderIdentity | null,
      sexualOrientation: updated.sexualOrientation as SexualOrientation | null,
      preferredConnectionCategories: updated.preferredConnectionCategories as ConnectionCategory[],
    };
  }

  async listConsents(userId: string): Promise<ConsentView[]> {
    return this.prisma.userConsent.findMany({
      where: { userId },
      orderBy: { recordedAt: 'desc' },
      select: {
        consentType: true,
        policyVersion: true,
        granted: true,
        recordedAt: true,
      },
    });
  }

  async recordConsent(
    userId: string,
    input: RecordConsentRequest,
    ipAddress?: string,
  ): Promise<ConsentView> {
    const record = await this.prisma.userConsent.create({
      data: {
        userId,
        consentType: input.consentType,
        policyVersion: input.policyVersion,
        granted: input.granted,
        ipHash: hashIpAddress(ipAddress, this.ipSalt),
      },
      select: {
        consentType: true,
        policyVersion: true,
        granted: true,
        recordedAt: true,
      },
    });

    await this.audit.record({
      actorUserId: userId,
      action: 'USER_CONSENT_RECORDED',
      targetType: 'user_consent',
      targetId: userId,
      metadata: {
        consentType: input.consentType,
        policyVersion: input.policyVersion,
        outcome: input.granted ? 'granted' : 'withdrawn',
      },
      ipAddress,
    });

    return record;
  }

  async softDeleteAccount(
    userId: string,
    input: DeleteAccountRequest,
    ipAddress?: string,
  ): Promise<{ message: string }> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, passwordHash: true },
    });
    if (!user) {
      throw new UnauthorizedException('Authentication required');
    }

    const valid = await this.passwordService.verifyPassword(user.passwordHash, input.password);
    if (!valid) {
      throw new UnauthorizedException('Password is incorrect');
    }

    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: userId },
        data: {
          accountStatus: 'DELETED',
          deletedAt: now,
        },
      });
      await tx.userProfile.updateMany({
        where: { userId },
        data: { profileVisibility: 'HIDDEN', isDiscoverable: false },
      });
      await tx.session.updateMany({
        where: { userId, revokedAt: null },
        data: { revokedAt: now },
      });
      await tx.exclusiveConnection.updateMany({
        where: {
          OR: [{ userAId: userId }, { userBId: userId }],
          status: { in: ['PENDING', 'ACTIVE'] },
        },
        data: {
          status: 'SAFETY_ENDED',
          endedAt: now,
          endedByUserId: null,
        },
      });
      await tx.meetingRequest.updateMany({
        where: {
          OR: [{ userAId: userId }, { userBId: userId }],
          status: { in: ['PENDING', 'ACCEPTED', 'SCHEDULED'] },
        },
        data: {
          status: 'SAFETY_CANCELLED',
          cancelledAt: now,
        },
      });
      await tx.meetingLocationShare.updateMany({
        where: {
          OR: [{ ownerUserId: userId }, { recipientUserId: userId }],
          revokedAt: null,
        },
        data: { revokedAt: now },
      });
      await tx.emergencyContact.deleteMany({
        where: { userId },
      });
      await tx.conversation.updateMany({
        where: {
          OR: [{ participantAId: userId }, { participantBId: userId }],
          status: 'ACTIVE',
        },
        data: {
          status: 'SAFETY_ENDED',
          endedAt: now,
        },
      });
      await this.audit.record(
        {
          actorUserId: userId,
          action: 'USER_ACCOUNT_DEACTIVATED',
          targetType: 'user',
          targetId: userId,
          ipAddress,
        },
        tx,
      );
    });

    return { message: 'Your account has been deactivated and all sessions have been revoked.' };
  }
}
