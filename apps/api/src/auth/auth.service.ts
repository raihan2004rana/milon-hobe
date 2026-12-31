import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { ConfigService } from '@nestjs/config';
import {
  CURRENT_POLICY_VERSIONS,
  evaluateAgeEligibility,
  type AccountStatus,
  type AuthSummaryResponse,
  type ChangePasswordRequest,
  type ForgotPasswordRequest,
  type LoginRequest,
  type RegisterRequest,
  type ResendVerificationRequest,
  type ResetPasswordRequest,
  type UserRole,
  type VerifyEmailRequest,
} from '@milon-hobe/shared';
import { AuditService, hashIpAddress } from '../audit/audit.service';
import type { AuthPrincipal } from '../common/decorators/auth.decorators';
import { PrismaService } from '../database/prisma.service';
import { MAIL_SENDER, type MailSender } from '../mail/mail-sender.interface';
import { PasswordService } from './password.service';
import { SessionService, type CreatedSession } from './session.service';
import { TokenService } from './token.service';

const MAX_FAILED_LOGIN_ATTEMPTS = 5;
const LOCKOUT_DURATION_MS = 15 * 60 * 1000;
const NEUTRAL_REGISTER_MESSAGE =
  'If the details are valid, we have sent verification instructions to your email.';
const NEUTRAL_RECOVERY_MESSAGE =
  'If an eligible account matches that email, instructions have been sent.';

export interface RequestMetadata {
  ipAddress?: string;
  userAgent?: string;
}

@Injectable()
export class AuthService {
  private readonly webBaseUrl: string;
  private readonly ipSalt: string;

  constructor(
    private readonly prisma: PrismaService,
    private readonly passwordService: PasswordService,
    private readonly sessionService: SessionService,
    private readonly tokenService: TokenService,
    private readonly audit: AuditService,
    @Inject(MAIL_SENDER) private readonly mailSender: MailSender,
    config: ConfigService,
  ) {
    this.webBaseUrl = config.get<string>('APP_WEB_BASE_URL') ?? 'http://localhost:3000';
    this.ipSalt = config.get<string>('IP_HASH_SALT') ?? 'dev_only_non_secret_ip_salt_change_me';
  }

  async register(input: RegisterRequest, meta: RequestMetadata): Promise<{ message: string }> {
    const ageCheck = evaluateAgeEligibility(input.dateOfBirth);
    if (!ageCheck.eligible) {
      throw new BadRequestException('You must be at least 18 years old with a valid birth date');
    }

    if (
      (input.useGenderForMatching || input.useOrientationForMatching) &&
      !input.consentMatchingDataUse
    ) {
      throw new BadRequestException(
        'Active matching data consent is required to enable sensitive attributes for matching',
      );
    }

    this.passwordService.assertPasswordPolicy(input.password, input.email);

    const existingEmail = await this.prisma.user.findUnique({
      where: { email: input.email },
      select: { id: true },
    });
    if (existingEmail) {
      // Timing parity & strict anti-enumeration.
      await this.passwordService.verifyAgainstDummy(input.password);
      return { message: NEUTRAL_REGISTER_MESSAGE };
    }

    const existingHandle = await this.prisma.userProfile.findUnique({
      where: { handle: input.handle },
      select: { userId: true },
    });
    if (existingHandle) {
      throw new ConflictException('That handle is already taken');
    }

    const passwordHash = await this.passwordService.hashPassword(input.password);
    const ipHash = hashIpAddress(meta.ipAddress, this.ipSalt);
    const birthDate = new Date(`${ageCheck.normalizedDate}T00:00:00.000Z`);

    let verificationToken: string;
    try {
      const created = await this.prisma.$transaction(async (tx) => {
        const user = await tx.user.create({
          data: {
            email: input.email,
            passwordHash,
            accountStatus: 'PENDING_VERIFICATION',
          },
          select: { id: true },
        });

        await tx.userProfile.create({
          data: {
            userId: user.id,
            handle: input.handle,
            displayName: input.displayName,
            countryCode: input.countryCode,
            preferredLanguage: input.preferredLanguage,
            profileVisibility: 'HIDDEN',
            isDiscoverable: false,
          },
        });

        await tx.userLanguage.create({
          data: {
            userId: user.id,
            languageCode: input.preferredLanguage,
            proficiency: 'NATIVE',
            isPrimary: true,
          },
        });

        await tx.userConnectionPreferences.create({
          data: {
            userId: user.id,
            globalDiscovery: true,
            preferredMinAge: 18,
            preferredMaxAge: null,
          },
        });

        await tx.userPrivateAttributes.create({
          data: {
            userId: user.id,
            dateOfBirth: birthDate,
            isAdultVerified: true,
            genderIdentity: input.genderIdentity ?? null,
            genderSelfDescribe:
              input.genderIdentity === 'SELF_DESCRIBE' ? (input.genderSelfDescribe ?? null) : null,
            sexualOrientation: input.sexualOrientation ?? null,
            orientationSelfDescribe:
              input.sexualOrientation === 'SELF_DESCRIBE'
                ? (input.orientationSelfDescribe ?? null)
                : null,
            useGenderForMatching: input.useGenderForMatching ?? false,
            useOrientationForMatching: input.useOrientationForMatching ?? false,
            preferredConnectionCategories: input.preferredConnectionCategories ?? [],
          },
        });

        // Only the baseline USER role may ever be granted via self-registration.
        await tx.userRoleAssignment.create({
          data: {
            userId: user.id,
            role: 'USER',
          },
        });

        await tx.userConsent.createMany({
          data: [
            {
              userId: user.id,
              consentType: 'TERMS',
              policyVersion: CURRENT_POLICY_VERSIONS.TERMS,
              granted: true,
              ipHash,
            },
            {
              userId: user.id,
              consentType: 'PRIVACY_POLICY',
              policyVersion: CURRENT_POLICY_VERSIONS.PRIVACY_POLICY,
              granted: true,
              ipHash,
            },
            {
              userId: user.id,
              consentType: 'AGE_18_ATTESTATION',
              policyVersion: CURRENT_POLICY_VERSIONS.AGE_18_ATTESTATION,
              granted: true,
              ipHash,
            },
            ...(input.consentMatchingDataUse
              ? [
                  {
                    userId: user.id,
                    consentType: 'MATCHING_DATA_USE' as const,
                    policyVersion: CURRENT_POLICY_VERSIONS.MATCHING_DATA_USE,
                    granted: true,
                    ipHash,
                  },
                ]
              : []),
          ],
        });

        const token = await this.tokenService.issueToken(user.id, 'EMAIL_VERIFICATION', tx);

        await this.audit.record(
          {
            actorUserId: user.id,
            action: 'AUTH_REGISTER',
            targetType: 'user',
            targetId: user.id,
            metadata: { outcome: 'pending_verification' },
            ipAddress: meta.ipAddress,
          },
          tx,
        );

        return { userId: user.id, verificationToken: token };
      });
      verificationToken = created.verificationToken;
      void created.userId;
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        const targets = JSON.stringify(error.meta?.['target'] ?? '');
        if (targets.includes('handle')) {
          throw new ConflictException('That handle is already taken');
        }
        return { message: NEUTRAL_REGISTER_MESSAGE };
      }
      throw error;
    }

    const actionUrl = `${this.webBaseUrl}/verify-email?token=${encodeURIComponent(verificationToken)}`;
    await this.mailSender.send({
      to: input.email,
      subject: 'Verify your Milon Hobe email',
      actionUrl,
      kind: 'EMAIL_VERIFICATION',
    });

    return { message: NEUTRAL_REGISTER_MESSAGE };
  }

  async verifyEmail(
    input: VerifyEmailRequest,
    meta: RequestMetadata,
  ): Promise<{ message: string }> {
    const userId = await this.prisma.$transaction(async (tx) => {
      const consumedUserId = await this.tokenService.consumeToken(
        input.token,
        'EMAIL_VERIFICATION',
        tx,
      );
      if (!consumedUserId) {
        return null;
      }

      await tx.user.update({
        where: { id: consumedUserId },
        data: {
          emailVerifiedAt: new Date(),
          accountStatus: 'ACTIVE',
        },
      });

      await this.audit.record(
        {
          actorUserId: consumedUserId,
          action: 'AUTH_EMAIL_VERIFIED',
          targetType: 'user',
          targetId: consumedUserId,
          ipAddress: meta.ipAddress,
        },
        tx,
      );

      return consumedUserId;
    });

    if (!userId) {
      throw new BadRequestException('Verification link is invalid or has expired');
    }

    return { message: 'Email verified. You can now sign in.' };
  }

  async resendVerification(
    input: ResendVerificationRequest,
    meta: RequestMetadata,
  ): Promise<{ message: string }> {
    const user = await this.prisma.user.findUnique({
      where: { email: input.email },
      select: { id: true, email: true, emailVerifiedAt: true, accountStatus: true },
    });

    if (user && !user.emailVerifiedAt && user.accountStatus === 'PENDING_VERIFICATION') {
      const token = await this.tokenService.issueToken(user.id, 'EMAIL_VERIFICATION');
      const actionUrl = `${this.webBaseUrl}/verify-email?token=${encodeURIComponent(token)}`;
      await this.mailSender.send({
        to: user.email,
        subject: 'Verify your Milon Hobe email',
        actionUrl,
        kind: 'EMAIL_VERIFICATION',
      });
      await this.audit.record({
        actorUserId: user.id,
        action: 'AUTH_VERIFICATION_RESENT',
        targetType: 'user',
        targetId: user.id,
        ipAddress: meta.ipAddress,
      });
    }

    return { message: NEUTRAL_RECOVERY_MESSAGE };
  }

  async login(
    input: LoginRequest,
    meta: RequestMetadata,
  ): Promise<{ session: CreatedSession; user: AuthSummaryResponse }> {
    const user = await this.prisma.user.findUnique({
      where: { email: input.email },
      select: {
        id: true,
        passwordHash: true,
        emailVerifiedAt: true,
        accountStatus: true,
        failedLoginAttempts: true,
        lockedUntil: true,
        deletedAt: true,
        profile: {
          select: { handle: true, displayName: true },
        },
        roleAssignments: {
          where: { revokedAt: null },
          select: { role: true },
        },
      },
    });

    const now = new Date();
    if (!user || user.deletedAt !== null) {
      await this.passwordService.verifyAgainstDummy(input.password);
      throw new UnauthorizedException('Invalid email or password');
    }

    if (user.lockedUntil && user.lockedUntil > now) {
      await this.passwordService.verifyAgainstDummy(input.password);
      await this.audit.record({
        actorUserId: user.id,
        action: 'AUTH_LOGIN_LOCKED',
        targetType: 'user',
        targetId: user.id,
        ipAddress: meta.ipAddress,
      });
      throw new UnauthorizedException('Invalid email or password');
    }

    const passwordValid = await this.passwordService.verifyPassword(
      user.passwordHash,
      input.password,
    );
    if (!passwordValid) {
      const nextAttempts = user.failedLoginAttempts + 1;
      const shouldLock = nextAttempts >= MAX_FAILED_LOGIN_ATTEMPTS;

      await this.prisma.user.update({
        where: { id: user.id },
        data: {
          failedLoginAttempts: shouldLock ? 0 : nextAttempts,
          lockedUntil: shouldLock ? new Date(now.getTime() + LOCKOUT_DURATION_MS) : null,
        },
      });

      await this.audit.record({
        actorUserId: user.id,
        action: 'AUTH_LOGIN_FAILED',
        targetType: 'user',
        targetId: user.id,
        metadata: { outcome: shouldLock ? 'locked' : 'invalid_password' },
        ipAddress: meta.ipAddress,
      });

      throw new UnauthorizedException('Invalid email or password');
    }

    if (user.accountStatus === 'PENDING_VERIFICATION' || !user.emailVerifiedAt) {
      throw new ForbiddenException('Please verify your email before signing in');
    }

    if (user.accountStatus === 'SUSPENDED' || user.accountStatus === 'DELETED') {
      throw new ForbiddenException('This account is not permitted to sign in');
    }

    await this.prisma.user.update({
      where: { id: user.id },
      data: {
        failedLoginAttempts: 0,
        lockedUntil: null,
      },
    });

    const session = await this.sessionService.createSession(user.id, meta);
    await this.audit.record({
      actorUserId: user.id,
      action: 'AUTH_LOGIN_SUCCESS',
      targetType: 'session',
      targetId: session.sessionId,
      ipAddress: meta.ipAddress,
    });

    return {
      session,
      user: {
        userId: user.id,
        emailVerified: true,
        accountStatus: user.accountStatus as AccountStatus,
        roles: user.roleAssignments.map((assignment) => assignment.role as UserRole),
        handle: user.profile?.handle ?? '',
        displayName: user.profile?.displayName ?? '',
        csrfToken: session.csrfToken,
      },
    };
  }

  async logout(principal: AuthPrincipal, meta: RequestMetadata): Promise<void> {
    await this.sessionService.revokeSession(principal.sessionId, principal.userId);
    await this.audit.record({
      actorUserId: principal.userId,
      action: 'AUTH_LOGOUT',
      targetType: 'session',
      targetId: principal.sessionId,
      ipAddress: meta.ipAddress,
    });
  }

  async logoutAll(principal: AuthPrincipal, meta: RequestMetadata): Promise<{ revoked: number }> {
    const revoked = await this.sessionService.revokeAllUserSessions(principal.userId);
    await this.audit.record({
      actorUserId: principal.userId,
      action: 'AUTH_LOGOUT_ALL',
      targetType: 'user',
      targetId: principal.userId,
      metadata: { revokedCount: revoked },
      ipAddress: meta.ipAddress,
    });
    return { revoked };
  }

  async forgotPassword(
    input: ForgotPasswordRequest,
    meta: RequestMetadata,
  ): Promise<{ message: string }> {
    const user = await this.prisma.user.findUnique({
      where: { email: input.email },
      select: { id: true, email: true, accountStatus: true, deletedAt: true },
    });

    if (
      user &&
      user.deletedAt === null &&
      user.accountStatus !== 'DELETED' &&
      user.accountStatus !== 'SUSPENDED'
    ) {
      const token = await this.tokenService.issueToken(user.id, 'PASSWORD_RESET');
      const actionUrl = `${this.webBaseUrl}/reset-password?token=${encodeURIComponent(token)}`;
      await this.mailSender.send({
        to: user.email,
        subject: 'Reset your Milon Hobe password',
        actionUrl,
        kind: 'PASSWORD_RESET',
      });
      await this.audit.record({
        actorUserId: user.id,
        action: 'AUTH_PASSWORD_RESET_REQUESTED',
        targetType: 'user',
        targetId: user.id,
        ipAddress: meta.ipAddress,
      });
    }

    return { message: NEUTRAL_RECOVERY_MESSAGE };
  }

  async resetPassword(
    input: ResetPasswordRequest,
    meta: RequestMetadata,
  ): Promise<{ message: string }> {
    const userId = await this.prisma.$transaction(async (tx) => {
      const consumedUserId = await this.tokenService.consumeToken(
        input.token,
        'PASSWORD_RESET',
        tx,
      );
      if (!consumedUserId) {
        return null;
      }

      const user = await tx.user.findUnique({
        where: { id: consumedUserId },
        select: { email: true },
      });
      if (!user) {
        return null;
      }

      this.passwordService.assertPasswordPolicy(input.newPassword, user.email);
      const passwordHash = await this.passwordService.hashPassword(input.newPassword);

      await tx.user.update({
        where: { id: consumedUserId },
        data: {
          passwordHash,
          passwordChangedAt: new Date(),
          failedLoginAttempts: 0,
          lockedUntil: null,
        },
      });

      const revoked = await tx.session.updateMany({
        where: { userId: consumedUserId, revokedAt: null },
        data: { revokedAt: new Date() },
      });

      await this.audit.record(
        {
          actorUserId: consumedUserId,
          action: 'AUTH_PASSWORD_RESET_COMPLETED',
          targetType: 'user',
          targetId: consumedUserId,
          metadata: { revokedCount: revoked.count },
          ipAddress: meta.ipAddress,
        },
        tx,
      );

      return consumedUserId;
    });

    if (!userId) {
      throw new BadRequestException('Reset link is invalid or has expired');
    }

    return { message: 'Password updated. Please sign in with your new password.' };
  }

  async changePassword(
    principal: AuthPrincipal,
    input: ChangePasswordRequest,
    meta: RequestMetadata,
  ): Promise<{ session: CreatedSession; message: string }> {
    const user = await this.prisma.user.findUnique({
      where: { id: principal.userId },
      select: { id: true, email: true, passwordHash: true },
    });
    if (!user) {
      throw new UnauthorizedException('Authentication required');
    }

    const valid = await this.passwordService.verifyPassword(
      user.passwordHash,
      input.currentPassword,
    );
    if (!valid) {
      throw new UnauthorizedException('Current password is incorrect');
    }

    this.passwordService.assertPasswordPolicy(input.newPassword, user.email);
    const passwordHash = await this.passwordService.hashPassword(input.newPassword);

    await this.prisma.user.update({
      where: { id: user.id },
      data: { passwordHash, passwordChangedAt: new Date() },
    });

    const revokedOthers = await this.sessionService.revokeAllUserSessions(
      user.id,
      principal.sessionId,
    );
    const rotatedSession = await this.sessionService.rotateSession(
      user.id,
      principal.sessionId,
      meta,
    );

    await this.audit.record({
      actorUserId: user.id,
      action: 'AUTH_PASSWORD_CHANGED',
      targetType: 'user',
      targetId: user.id,
      metadata: { revokedCount: revokedOthers },
      ipAddress: meta.ipAddress,
    });

    return { session: rotatedSession, message: 'Password changed successfully.' };
  }

  async getAuthSummary(principal: AuthPrincipal): Promise<AuthSummaryResponse> {
    const profile = await this.prisma.userProfile.findUnique({
      where: { userId: principal.userId },
      select: { handle: true, displayName: true },
    });

    return {
      userId: principal.userId,
      emailVerified: principal.emailVerified,
      accountStatus: principal.accountStatus,
      roles: principal.roles,
      handle: profile?.handle ?? '',
      displayName: profile?.displayName ?? '',
    };
  }
}
