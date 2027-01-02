import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { randomUUID } from 'crypto';
import {
  AUTH_LIMITS,
  computeExactAgeYearsUtc,
  isValidVerificationTransition,
  VERIFICATION_PRIVACY_NOTICE,
  VERIFICATION_REJECTION_REASONS,
  type ConsentType,
  type ModerationVerificationItemDto,
  type ReviewVerificationRequest,
  type VerificationOverviewResponse,
  type VerificationRejectionReason,
  type VerificationRequestDto,
  type VerificationStatus,
  type VerificationType,
} from '@milon-hobe/shared';
import { AuditService } from '../audit/audit.service';
import { safeEqualHex, sha256Hex } from '../common/utils/crypto.util';
import { PrismaService } from '../database/prisma.service';
import { VerificationProviderRegistry } from './verification-provider.registry';

const REQUEST_SELECT = {
  id: true,
  verificationType: true,
  status: true,
  rejectionReasonCategory: true,
  verifiedAt: true,
  expiresAt: true,
  cancelledAt: true,
  createdAt: true,
  updatedAt: true,
} as const;

const TRUST_EVIDENCE_SELECT = {
  id: true,
  userId: true,
  verificationType: true,
  status: true,
  providerId: true,
  providerRef: true,
  providerVerifiedAt: true,
  providerAttestationHash: true,
  verifiedAt: true,
  expiresAt: true,
  revokedAt: true,
} as const;

interface TrustEvidenceRow {
  id: string;
  userId: string;
  verificationType: string;
  status: string;
  providerId: string | null;
  providerRef: string | null;
  providerVerifiedAt: Date | null;
  providerAttestationHash: string | null;
  verifiedAt: Date | null;
  expiresAt: Date | null;
  revokedAt: Date | null;
}

export function computeProviderAttestationHash(params: {
  requestId: string;
  userId: string;
  verificationType: VerificationType;
  providerId: string;
  providerRef: string;
  providerVerifiedAt: Date;
}): string {
  const canonical = [
    'mh-verif-v1',
    params.requestId,
    params.userId,
    params.verificationType,
    params.providerId.trim().toLowerCase(),
    params.providerRef.trim(),
    params.providerVerifiedAt.toISOString(),
  ].join('|');
  return sha256Hex(canonical);
}

export function hasValidProviderAttestation(row: TrustEvidenceRow, now: Date): boolean {
  if (
    !row.providerId ||
    !row.providerRef ||
    !row.providerVerifiedAt ||
    !row.providerAttestationHash
  ) {
    return false;
  }
  const normalizedProviderId = row.providerId.trim().toLowerCase();
  if (normalizedProviderId.length === 0 || normalizedProviderId === 'none') {
    return false;
  }
  if (row.providerRef.trim().length === 0) {
    return false;
  }
  if (row.providerVerifiedAt > now) {
    return false;
  }
  if (!/^[a-f0-9]{64}$/.test(row.providerAttestationHash)) {
    return false;
  }
  const expected = computeProviderAttestationHash({
    requestId: row.id,
    userId: row.userId,
    verificationType: row.verificationType as VerificationType,
    providerId: normalizedProviderId,
    providerRef: row.providerRef,
    providerVerifiedAt: row.providerVerifiedAt,
  });
  return safeEqualHex(row.providerAttestationHash, expected);
}

function requiredConsentForType(type: VerificationType): ConsentType {
  if (type === 'ADULT_AGE_VERIFICATION') {
    return 'AGE_VERIFICATION_DATA_PROCESSING';
  }
  return 'IDENTITY_VERIFICATION_DATA_PROCESSING';
}

function deriveEffectiveStatus(row: TrustEvidenceRow | undefined, now: Date): VerificationStatus {
  if (!row) {
    return 'NOT_STARTED';
  }
  if (row.status !== 'VERIFIED') {
    return row.status as VerificationStatus;
  }
  if (row.revokedAt !== null || (row.expiresAt !== null && row.expiresAt <= now)) {
    return 'EXPIRED';
  }
  if (!hasValidProviderAttestation(row, now)) {
    return 'REQUIRES_RESUBMISSION';
  }
  return 'VERIFIED';
}

@Injectable()
export class VerificationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly registry: VerificationProviderRegistry,
    private readonly audit: AuditService,
  ) {}

  isAgeVerificationProviderAvailable(): boolean {
    return Boolean(this.registry.resolveAdapter('ADULT_AGE_VERIFICATION'));
  }

  /**
   * Authoritative server-side trusted adult (18+) verification check.
   * Accepts an optional transaction client so callers such as MeetingsService
   * can enforce the check atomically inside their own transaction.
   */
  async hasTrustedAdultAgeVerification(
    userId: string,
    now: Date = new Date(),
    tx?: Prisma.TransactionClient,
  ): Promise<boolean> {
    const client = tx ?? this.prisma;
    const latestAge = await client.verificationRequest.findFirst({
      where: {
        userId,
        verificationType: 'ADULT_AGE_VERIFICATION',
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: TRUST_EVIDENCE_SELECT,
    });
    return deriveEffectiveStatus(latestAge ?? undefined, now) === 'VERIFIED';
  }

  async getOverview(userId: string, now: Date = new Date()): Promise<VerificationOverviewResponse> {
    const [user, latestPerType, history] = await Promise.all([
      this.prisma.user.findUnique({
        where: { id: userId },
        select: {
          accountStatus: true,
          deletedAt: true,
          privateAttributes: {
            select: { dateOfBirth: true },
          },
        },
      }),
      // Single non-truncated query retrieving the latest row per VerificationType independently.
      this.prisma.verificationRequest.findMany({
        where: { userId },
        distinct: ['verificationType'],
        orderBy: [{ verificationType: 'asc' }, { createdAt: 'desc' }, { id: 'desc' }],
        select: TRUST_EVIDENCE_SELECT,
      }),
      // Separate bounded history query for UI display only.
      this.prisma.verificationRequest.findMany({
        where: { userId },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: 30,
        select: REQUEST_SELECT,
      }),
    ]);

    if (!user || user.deletedAt !== null) {
      throw new NotFoundException('Account not found');
    }

    const latestByType = new Map<VerificationType, TrustEvidenceRow>();
    for (const row of latestPerType) {
      latestByType.set(row.verificationType as VerificationType, row);
    }

    const ageStatus = deriveEffectiveStatus(latestByType.get('ADULT_AGE_VERIFICATION'), now);
    const identityStatus = deriveEffectiveStatus(latestByType.get('IDENTITY_VERIFICATION'), now);
    const livenessStatus = deriveEffectiveStatus(
      latestByType.get('OPTIONAL_SELFIE_LIVENESS_VERIFICATION'),
      now,
    );

    const ageYears = user.privateAttributes
      ? computeExactAgeYearsUtc(user.privateAttributes.dateOfBirth, now)
      : null;

    let adultEligibilityStatus: VerificationOverviewResponse['adultEligibilityStatus'] =
      'INELIGIBLE';
    if (
      ageYears !== null &&
      ageYears >= AUTH_LIMITS.minAgeYears &&
      ageYears <= AUTH_LIMITS.maxAgeYears
    ) {
      adultEligibilityStatus =
        ageStatus === 'VERIFIED' ? 'TRUSTED_VERIFIED' : 'SELF_DECLARED_UNVERIFIED';
    }

    return {
      adultEligibilityStatus,
      identityStatus,
      ageStatus,
      livenessStatus,
      availability: this.registry.getAvailability(),
      requests: history.map((r) => this.mapDto(r)),
      privacyNotice: VERIFICATION_PRIVACY_NOTICE,
    };
  }

  async getRequestById(userId: string, requestId: string): Promise<VerificationRequestDto> {
    const req = await this.prisma.verificationRequest.findFirst({
      where: { id: requestId, userId },
      select: REQUEST_SELECT,
    });
    if (!req) {
      throw new NotFoundException('Verification request not found');
    }
    return this.mapDto(req);
  }

  async createRequest(
    userId: string,
    verificationType: VerificationType,
    ipAddress?: string,
  ): Promise<VerificationRequestDto> {
    const consentType = requiredConsentForType(verificationType);
    const latestConsent = await this.prisma.userConsent.findFirst({
      where: { userId, consentType },
      orderBy: [{ recordedAt: 'desc' }, { id: 'desc' }],
      select: { granted: true },
    });

    if (!latestConsent || !latestConsent.granted) {
      throw new BadRequestException(
        `Explicit active ${consentType} consent is required before starting verification.`,
      );
    }

    const adapter = this.registry.resolveAdapter(verificationType);
    if (!adapter) {
      await this.audit.record({
        actorUserId: userId,
        action: 'VERIFICATION_PROVIDER_UNAVAILABLE',
        targetType: 'VerificationRequest',
        targetId: null,
        metadata: { outcome: verificationType },
        ipAddress,
      });
      throw new ServiceUnavailableException(
        'External verification provider is not configured or disabled for this verification type. No verification request was simulated.',
      );
    }

    const existingLive = await this.prisma.verificationRequest.findFirst({
      where: {
        userId,
        verificationType,
        status: { in: ['PENDING', 'IN_REVIEW', 'REQUIRES_RESUBMISSION'] },
      },
      select: { id: true },
    });

    if (existingLive) {
      throw new ConflictException(
        'An active verification request of this type already exists. Cancel it before starting a new one.',
      );
    }

    const requestId = randomUUID();
    const started = await adapter.startVerification({
      requestId,
      userId,
      verificationType,
      timeoutMs: this.registry.getTimeoutMs(),
    });

    const created = await this.prisma.verificationRequest.create({
      data: {
        id: requestId,
        userId,
        verificationType,
        status: started.status,
        providerId: started.providerId,
        providerRef: started.providerRef,
      },
      select: REQUEST_SELECT,
    });

    await this.audit.record({
      actorUserId: userId,
      action: 'VERIFICATION_REQUEST_CREATED',
      targetType: 'VerificationRequest',
      targetId: created.id,
      metadata: { outcome: created.status },
      ipAddress,
    });

    return this.mapDto(created);
  }

  async cancelRequest(
    userId: string,
    requestId: string,
    ipAddress?: string,
    now: Date = new Date(),
  ): Promise<VerificationRequestDto> {
    const updated = await this.prisma.$transaction(async (tx) => {
      const existing = await tx.verificationRequest.findFirst({
        where: { id: requestId, userId },
        select: { id: true, status: true },
      });
      if (!existing) {
        throw new NotFoundException('Verification request not found');
      }
      if (existing.status === 'CANCELLED') {
        return tx.verificationRequest.findUniqueOrThrow({
          where: { id: existing.id },
          select: REQUEST_SELECT,
        });
      }
      if (!isValidVerificationTransition(existing.status as VerificationStatus, 'CANCELLED')) {
        throw new ConflictException(
          `Verification request in status ${existing.status} cannot be cancelled`,
        );
      }

      const next = await tx.verificationRequest.update({
        where: { id: existing.id },
        data: { status: 'CANCELLED', cancelledAt: now },
        select: REQUEST_SELECT,
      });

      await this.audit.record(
        {
          actorUserId: userId,
          action: 'VERIFICATION_REQUEST_CANCELLED',
          targetType: 'VerificationRequest',
          targetId: next.id,
          metadata: { outcome: 'CANCELLED' },
          ipAddress,
        },
        tx,
      );

      return next;
    });

    return this.mapDto(updated);
  }

  async handleWebhookCallback(params: {
    providerId: string;
    timestampHeader: string | undefined;
    signatureHeader: string | undefined;
    rawPayload: string;
    body: {
      providerRef: string;
      outcome: 'VERIFIED' | 'REJECTED' | 'REQUIRES_RESUBMISSION' | 'EXPIRED';
      rejectionReasonCategory?: string;
    };
    ipAddress?: string;
    now?: Date;
  }): Promise<{ accepted: boolean; status: VerificationStatus }> {
    const now = params.now ?? new Date();
    const valid = this.registry.verifyWebhookSignature({
      providerId: params.providerId,
      timestampHeader: params.timestampHeader,
      signatureHeader: params.signatureHeader,
      rawPayload: params.rawPayload,
      nowMs: now.getTime(),
    });

    if (!valid) {
      throw new UnauthorizedException('Invalid verification webhook signature or timestamp');
    }

    const normalizedProviderId = params.providerId.trim().toLowerCase();
    const result = await this.prisma.$transaction(async (tx) => {
      const req = await tx.verificationRequest.findUnique({
        where: {
          providerId_providerRef: {
            providerId: normalizedProviderId,
            providerRef: params.body.providerRef,
          },
        },
        select: TRUST_EVIDENCE_SELECT,
      });

      if (!req) {
        throw new NotFoundException('Verification reference not found');
      }

      const verificationType = req.verificationType as VerificationType;
      const adapter = this.registry.resolveAdapter(verificationType);
      if (params.body.outcome === 'VERIFIED' && !adapter) {
        throw new ServiceUnavailableException(
          'External verification provider is not configured or disabled for this verification type.',
        );
      }

      const currentStatus = req.status as VerificationStatus;
      if (currentStatus === params.body.outcome) {
        return { accepted: true, status: currentStatus };
      }

      if (!isValidVerificationTransition(currentStatus, params.body.outcome)) {
        return { accepted: true, status: currentStatus };
      }

      if (params.body.outcome === 'VERIFIED') {
        if (req.revokedAt !== null || (req.expiresAt !== null && req.expiresAt <= now)) {
          throw new ConflictException(
            'Expired or revoked verification requests cannot be marked verified.',
          );
        }
      }

      const safeReason =
        params.body.rejectionReasonCategory &&
        VERIFICATION_REJECTION_REASONS.includes(
          params.body.rejectionReasonCategory as VerificationRejectionReason,
        )
          ? (params.body.rejectionReasonCategory as VerificationRejectionReason)
          : null;

      const attestationData =
        params.body.outcome === 'VERIFIED'
          ? {
              providerVerifiedAt: req.providerVerifiedAt ?? now,
              providerAttestationHash:
                req.providerAttestationHash ??
                computeProviderAttestationHash({
                  requestId: req.id,
                  userId: req.userId,
                  verificationType,
                  providerId: normalizedProviderId,
                  providerRef: params.body.providerRef,
                  providerVerifiedAt: req.providerVerifiedAt ?? now,
                }),
              verifiedAt: now,
            }
          : { verifiedAt: null };

      await tx.verificationRequest.update({
        where: { id: req.id },
        data: {
          status: params.body.outcome,
          rejectionReasonCategory:
            params.body.outcome === 'REJECTED' || params.body.outcome === 'REQUIRES_RESUBMISSION'
              ? (safeReason ?? 'PROVIDER_INCONCLUSIVE')
              : null,
          ...attestationData,
        },
      });

      await this.audit.record(
        {
          actorUserId: null,
          action: 'VERIFICATION_WEBHOOK_PROCESSED',
          targetType: 'VerificationRequest',
          targetId: req.id,
          metadata: { outcome: params.body.outcome },
          ipAddress: params.ipAddress,
        },
        tx,
      );

      return { accepted: true, status: params.body.outcome };
    });

    return result;
  }

  async listModerationVerifications(
    limit = 50,
    now: Date = new Date(),
  ): Promise<ModerationVerificationItemDto[]> {
    const safeLimit = Math.min(Math.max(limit, 1), 100);
    const rows = await this.prisma.verificationRequest.findMany({
      orderBy: [{ createdAt: 'desc' }],
      take: safeLimit,
      select: {
        ...TRUST_EVIDENCE_SELECT,
        rejectionReasonCategory: true,
        createdAt: true,
        updatedAt: true,
        user: {
          select: {
            profile: { select: { handle: true } },
          },
        },
      },
    });

    const configuredProviderId = this.registry.getConfiguredProviderId();

    return rows.map((row) => {
      const verificationType = row.verificationType as VerificationType;
      const adapter = this.registry.resolveAdapter(verificationType);
      const hasEvidence =
        Boolean(row.providerId) &&
        row.providerId!.trim().toLowerCase() === configuredProviderId &&
        hasValidProviderAttestation(row, now);
      const isLiveReviewable = row.status === 'PENDING' || row.status === 'IN_REVIEW';
      const notExpiredOrRevoked =
        row.revokedAt === null && (row.expiresAt === null || row.expiresAt > now);

      return {
        id: row.id,
        userHandle: row.user.profile?.handle ?? 'member',
        verificationType,
        status: row.status as VerificationStatus,
        providerId: row.providerId,
        hasProviderEvidence: hasEvidence,
        providerVerifiedAt: row.providerVerifiedAt ? row.providerVerifiedAt.toISOString() : null,
        canApprove: Boolean(adapter) && hasEvidence && isLiveReviewable && notExpiredOrRevoked,
        rejectionReasonCategory: row.rejectionReasonCategory as VerificationRejectionReason | null,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
      };
    });
  }

  async reviewVerification(
    reviewerUserId: string,
    requestId: string,
    input: ReviewVerificationRequest,
    ipAddress?: string,
    now: Date = new Date(),
  ): Promise<VerificationRequestDto> {
    const updated = await this.prisma.$transaction(async (tx) => {
      const existing = await tx.verificationRequest.findUnique({
        where: { id: requestId },
        select: TRUST_EVIDENCE_SELECT,
      });

      if (!existing) {
        throw new NotFoundException('Verification request not found');
      }

      if (existing.userId === reviewerUserId) {
        throw new ForbiddenException('You cannot review your own verification request');
      }

      const currentStatus = existing.status as VerificationStatus;
      if (!isValidVerificationTransition(currentStatus, input.decision)) {
        throw new ConflictException(
          `Cannot transition verification request from ${currentStatus} to ${input.decision}`,
        );
      }

      if (input.decision === 'VERIFIED') {
        const verificationType = existing.verificationType as VerificationType;
        const adapter = this.registry.resolveAdapter(verificationType);
        if (!adapter) {
          throw new ServiceUnavailableException(
            'Verification approval is unavailable because the required external provider is not configured or disabled.',
          );
        }

        const configuredProviderId = this.registry.getConfiguredProviderId();
        if (
          !existing.providerId ||
          existing.providerId.trim().toLowerCase() === 'none' ||
          existing.providerId.trim().toLowerCase() !== configuredProviderId
        ) {
          throw new ConflictException(
            'Verification cannot be approved without a matching configured provider.',
          );
        }

        if (!existing.providerRef || existing.providerRef.trim().length === 0) {
          throw new ConflictException(
            'Verification cannot be approved without a provider reference.',
          );
        }

        if (
          existing.revokedAt !== null ||
          (existing.expiresAt !== null && existing.expiresAt <= now)
        ) {
          throw new ConflictException(
            'Expired or revoked verification requests cannot be approved.',
          );
        }

        if (!hasValidProviderAttestation(existing, now)) {
          throw new ConflictException(
            'Verification cannot be approved without authenticated provider verification evidence for this exact request and user.',
          );
        }
      }

      const next = await tx.verificationRequest.update({
        where: { id: existing.id },
        data: {
          status: input.decision,
          reviewedByUserId: reviewerUserId,
          rejectionReasonCategory:
            input.decision === 'VERIFIED' ? null : (input.rejectionReasonCategory ?? 'OTHER'),
          verifiedAt: input.decision === 'VERIFIED' ? now : null,
        },
        select: REQUEST_SELECT,
      });

      await this.audit.record(
        {
          actorUserId: reviewerUserId,
          action: 'VERIFICATION_REVIEWED',
          targetType: 'VerificationRequest',
          targetId: next.id,
          outcome: input.decision,
          ...(input.rejectionReasonCategory ? { reason: input.rejectionReasonCategory } : {}),
          metadata: {
            outcome: input.decision,
            ...(input.rejectionReasonCategory ? { reason: input.rejectionReasonCategory } : {}),
          },
          ipAddress,
          critical: true,
        },
        tx,
      );

      return next;
    });

    return this.mapDto(updated);
  }

  private mapDto(row: {
    id: string;
    verificationType: string;
    status: string;
    rejectionReasonCategory: string | null;
    verifiedAt: Date | null;
    expiresAt: Date | null;
    cancelledAt: Date | null;
    createdAt: Date;
    updatedAt: Date;
  }): VerificationRequestDto {
    return {
      id: row.id,
      verificationType: row.verificationType as VerificationType,
      status: row.status as VerificationStatus,
      rejectionReasonCategory: row.rejectionReasonCategory as VerificationRejectionReason | null,
      verifiedAt: row.verifiedAt ? row.verifiedAt.toISOString() : null,
      expiresAt: row.expiresAt ? row.expiresAt.toISOString() : null,
      cancelledAt: row.cancelledAt ? row.cancelledAt.toISOString() : null,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }
}
