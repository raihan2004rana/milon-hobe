import { Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  HANDLE_REGEX,
  RESERVED_HANDLES,
  type InterestCategory,
  type PublicProfileView,
} from '@milon-hobe/shared';
import { sha256Hex } from '../common/utils/crypto.util';
import { PrismaService } from '../database/prisma.service';

@Injectable()
export class ProfilesService {
  private readonly cookieName: string;
  private readonly idleTimeoutMs: number;

  constructor(
    private readonly prisma: PrismaService,
    config: ConfigService,
  ) {
    this.cookieName = config.get<string>('SESSION_COOKIE_NAME') ?? 'mh_session';
    const idleDays = config.get<number>('SESSION_IDLE_DAYS') ?? 7;
    this.idleTimeoutMs = idleDays * 24 * 60 * 60 * 1000;
  }

  async checkHandleAvailability(rawHandle: string): Promise<{ available: boolean }> {
    const normalized = rawHandle.trim().toLowerCase();
    if (!HANDLE_REGEX.test(normalized) || RESERVED_HANDLES.has(normalized)) {
      return { available: false };
    }
    const existing = await this.prisma.userProfile.findUnique({
      where: { handle: normalized },
      select: { userId: true },
    });
    return { available: existing === null };
  }

  async hasValidViewerSession(cookies: Record<string, unknown> | undefined): Promise<boolean> {
    const rawToken = cookies?.[this.cookieName];
    if (typeof rawToken !== 'string' || rawToken.length < 24 || rawToken.length > 256) {
      return false;
    }

    const now = new Date();
    const session = await this.prisma.session.findUnique({
      where: { tokenHash: sha256Hex(rawToken) },
      select: {
        revokedAt: true,
        expiresAt: true,
        lastActiveAt: true,
        user: {
          select: {
            accountStatus: true,
            deletedAt: true,
          },
        },
      },
    });

    if (
      !session ||
      session.revokedAt !== null ||
      session.expiresAt <= now ||
      now.getTime() - session.lastActiveAt.getTime() > this.idleTimeoutMs
    ) {
      return false;
    }

    return (
      session.user.deletedAt === null &&
      session.user.accountStatus !== 'SUSPENDED' &&
      session.user.accountStatus !== 'DELETED'
    );
  }

  /**
   * Returns an explicit allowlist of public-safe profile fields ONLY.
   * Enforces profileVisibility (HIDDEN / SIGNED_IN_ONLY / PUBLIC) and per-field toggles.
   * Never exposes email, passwordHash, DOB, genderIdentity, sexualOrientation,
   * connection preferences, accountStatus, or internal UUIDs.
   */
  async getPublicProfileByHandle(
    handle: string,
    viewerAuthenticated: boolean,
  ): Promise<PublicProfileView> {
    const profile = await this.prisma.userProfile.findFirst({
      where: {
        handle: handle.trim().toLowerCase(),
        isDiscoverable: true,
        onboardingCompletedAt: { not: null },
        profileVisibility: viewerAuthenticated ? { in: ['PUBLIC', 'SIGNED_IN_ONLY'] } : 'PUBLIC',
        user: {
          accountStatus: 'ACTIVE',
          deletedAt: null,
        },
      },
      select: {
        userId: true,
        handle: true,
        displayName: true,
        countryCode: true,
        preferredLanguage: true,
        bio: true,
        showCountry: true,
        showBio: true,
        showInterests: true,
      },
    });

    if (!profile) {
      throw new NotFoundException('Profile not found');
    }

    const result: PublicProfileView = {
      handle: profile.handle,
      displayName: profile.displayName,
      preferredLanguage: profile.preferredLanguage,
    };

    if (profile.showCountry) {
      result.countryCode = profile.countryCode;
    }
    if (profile.showBio) {
      result.bio = profile.bio;
    }
    if (profile.showInterests) {
      const interestRows = await this.prisma.userInterest.findMany({
        where: { userId: profile.userId, interest: { isActive: true } },
        orderBy: [{ interest: { category: 'asc' } }, { interest: { sortOrder: 'asc' } }],
        select: { interest: { select: { slug: true, label: true, category: true } } },
      });
      result.interests = interestRows.map((row) => ({
        slug: row.interest.slug,
        label: row.interest.label,
        category: row.interest.category as InterestCategory,
      }));
    }

    return result;
  }
}
