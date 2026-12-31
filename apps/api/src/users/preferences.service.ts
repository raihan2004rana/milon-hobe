import { BadRequestException, Injectable } from '@nestjs/common';
import type {
  ConnectionCategory,
  GenderIdentity,
  InterestCategory,
  InterestItem,
  LanguageProficiency,
  ProfileVisibility,
  UpdateConnectionPreferencesRequest,
  UpdateLanguagesRequest,
  UpdateVisibilityRequest,
  UserLanguageItem,
} from '@milon-hobe/shared';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../database/prisma.service';

export interface ConnectionPreferencesView {
  allowRandomMatching: boolean;
  globalDiscovery: boolean;
  preferredCountryCodes: string[];
  preferredLanguageCodes: string[];
  preferredMinAge: number;
  preferredMaxAge: number | null;
  preferredGenderIdentities: GenderIdentity[];
  preferredConnectionCategories: ConnectionCategory[];
}

export interface VisibilityView {
  profileVisibility: ProfileVisibility;
  showCountry: boolean;
  showBio: boolean;
  showInterests: boolean;
  isDiscoverable: boolean;
}

export interface OnboardingStatusView {
  onboardingStep: number;
  onboardingCompletedAt: Date | null;
  profileVisibility: ProfileVisibility;
  isDiscoverable: boolean;
  missingFields: string[];
}

export interface ExtendedOwnProfileView {
  handle: string;
  displayName: string;
  countryCode: string;
  preferredLanguage: string;
  bio: string | null;
  profileVisibility: ProfileVisibility;
  showCountry: boolean;
  showBio: boolean;
  showInterests: boolean;
  onboardingStep: number;
  onboardingCompletedAt: Date | null;
  isDiscoverable: boolean;
  languages: UserLanguageItem[];
  interests: InterestItem[];
}

@Injectable()
export class PreferencesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async getExtendedOwnProfile(userId: string): Promise<ExtendedOwnProfileView | null> {
    const profile = await this.prisma.userProfile.findUnique({
      where: { userId },
      select: {
        handle: true,
        displayName: true,
        countryCode: true,
        preferredLanguage: true,
        bio: true,
        profileVisibility: true,
        showCountry: true,
        showBio: true,
        showInterests: true,
        onboardingStep: true,
        onboardingCompletedAt: true,
        isDiscoverable: true,
      },
    });
    if (!profile) {
      return null;
    }

    const [languages, interestRows] = await Promise.all([
      this.getLanguages(userId),
      this.prisma.userInterest.findMany({
        where: { userId, interest: { isActive: true } },
        orderBy: [{ interest: { category: 'asc' } }, { interest: { sortOrder: 'asc' } }],
        select: { interest: { select: { slug: true, label: true, category: true } } },
      }),
    ]);

    return {
      ...profile,
      profileVisibility: profile.profileVisibility as ProfileVisibility,
      languages,
      interests: interestRows.map((row) => ({
        slug: row.interest.slug,
        label: row.interest.label,
        category: row.interest.category as InterestCategory,
      })),
    };
  }

  async getLanguages(userId: string): Promise<UserLanguageItem[]> {
    const rows = await this.prisma.userLanguage.findMany({
      where: { userId },
      orderBy: [{ isPrimary: 'desc' }, { languageCode: 'asc' }],
      select: { languageCode: true, proficiency: true, isPrimary: true },
    });

    if (rows.length === 0) {
      const profile = await this.prisma.userProfile.findUnique({
        where: { userId },
        select: { preferredLanguage: true },
      });
      if (profile) {
        return [
          {
            languageCode: profile.preferredLanguage,
            proficiency: 'NATIVE',
            isPrimary: true,
          },
        ];
      }
    }

    return rows.map((row) => ({
      languageCode: row.languageCode,
      proficiency: row.proficiency as LanguageProficiency,
      isPrimary: row.isPrimary,
    }));
  }

  async replaceLanguages(
    userId: string,
    input: UpdateLanguagesRequest,
    ipAddress?: string,
  ): Promise<UserLanguageItem[]> {
    const primary = input.languages.find((item) => item.isPrimary);
    if (!primary) {
      throw new BadRequestException('Exactly one language must be marked as primary');
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.userLanguage.deleteMany({ where: { userId } });
      await tx.userLanguage.createMany({
        data: input.languages.map((item) => ({
          userId,
          languageCode: item.languageCode,
          proficiency: item.proficiency,
          isPrimary: item.isPrimary,
        })),
      });
      await tx.userProfile.update({
        where: { userId },
        data: { preferredLanguage: primary.languageCode },
      });
      await this.audit.record(
        {
          actorUserId: userId,
          action: 'USER_LANGUAGES_UPDATED',
          targetType: 'user_languages',
          targetId: userId,
          metadata: { count: input.languages.length },
          ipAddress,
        },
        tx,
      );
    });

    return input.languages;
  }

  async getConnectionPreferences(userId: string): Promise<ConnectionPreferencesView> {
    const [prefs, attrs] = await Promise.all([
      this.prisma.userConnectionPreferences.findUnique({
        where: { userId },
        select: {
          allowRandomMatching: true,
          globalDiscovery: true,
          preferredCountryCodes: true,
          preferredLanguageCodes: true,
          preferredMinAge: true,
          preferredMaxAge: true,
          preferredGenderIdentities: true,
        },
      }),
      this.prisma.userPrivateAttributes.findUnique({
        where: { userId },
        select: { preferredConnectionCategories: true },
      }),
    ]);

    return {
      allowRandomMatching: prefs?.allowRandomMatching ?? false,
      globalDiscovery: prefs?.globalDiscovery ?? true,
      preferredCountryCodes: prefs?.preferredCountryCodes ?? [],
      preferredLanguageCodes: prefs?.preferredLanguageCodes ?? [],
      preferredMinAge: prefs?.preferredMinAge ?? 18,
      preferredMaxAge: prefs?.preferredMaxAge ?? null,
      preferredGenderIdentities: (prefs?.preferredGenderIdentities ?? []) as GenderIdentity[],
      preferredConnectionCategories: (attrs?.preferredConnectionCategories ??
        []) as ConnectionCategory[],
    };
  }

  async updateConnectionPreferences(
    userId: string,
    input: UpdateConnectionPreferencesRequest,
    ipAddress?: string,
  ): Promise<ConnectionPreferencesView> {
    const current = await this.getConnectionPreferences(userId);
    const nextMinAge = input.preferredMinAge ?? current.preferredMinAge;
    const nextMaxAge =
      input.preferredMaxAge !== undefined ? input.preferredMaxAge : current.preferredMaxAge;

    if (nextMaxAge !== null && nextMaxAge < nextMinAge) {
      throw new BadRequestException(
        'Maximum preferred age must be greater than or equal to minimum preferred age',
      );
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.userConnectionPreferences.upsert({
        where: { userId },
        create: {
          userId,
          allowRandomMatching: input.allowRandomMatching ?? false,
          globalDiscovery: input.globalDiscovery ?? true,
          preferredCountryCodes: input.preferredCountryCodes ?? [],
          preferredLanguageCodes: input.preferredLanguageCodes ?? [],
          preferredMinAge: nextMinAge,
          preferredMaxAge: nextMaxAge,
          preferredGenderIdentities: input.preferredGenderIdentities ?? [],
        },
        update: {
          ...(input.allowRandomMatching !== undefined
            ? { allowRandomMatching: input.allowRandomMatching }
            : {}),
          ...(input.globalDiscovery !== undefined
            ? { globalDiscovery: input.globalDiscovery }
            : {}),
          ...(input.preferredCountryCodes !== undefined
            ? { preferredCountryCodes: input.preferredCountryCodes }
            : {}),
          ...(input.preferredLanguageCodes !== undefined
            ? { preferredLanguageCodes: input.preferredLanguageCodes }
            : {}),
          ...(input.preferredMinAge !== undefined
            ? { preferredMinAge: input.preferredMinAge }
            : {}),
          ...(input.preferredMaxAge !== undefined
            ? { preferredMaxAge: input.preferredMaxAge }
            : {}),
          ...(input.preferredGenderIdentities !== undefined
            ? { preferredGenderIdentities: input.preferredGenderIdentities }
            : {}),
        },
      });

      if (input.preferredConnectionCategories !== undefined) {
        await tx.userPrivateAttributes.update({
          where: { userId },
          data: { preferredConnectionCategories: input.preferredConnectionCategories },
        });
      }

      await this.audit.record(
        {
          actorUserId: userId,
          action: 'USER_PREFERENCES_UPDATED',
          targetType: 'user_connection_preferences',
          targetId: userId,
          ipAddress,
        },
        tx,
      );
    });

    return this.getConnectionPreferences(userId);
  }

  async updateVisibility(
    userId: string,
    input: UpdateVisibilityRequest,
    ipAddress?: string,
  ): Promise<VisibilityView> {
    const updated = await this.prisma.$transaction(async (tx) => {
      const existing = await tx.userProfile.findUnique({
        where: { userId },
        select: {
          profileVisibility: true,
          onboardingCompletedAt: true,
        },
      });
      if (!existing) {
        throw new BadRequestException('Profile not found');
      }

      const nextVisibility = (input.profileVisibility ??
        existing.profileVisibility) as ProfileVisibility;

      // Profile remains HIDDEN and non-discoverable until onboarding is completed.
      if (nextVisibility !== 'HIDDEN' && existing.onboardingCompletedAt === null) {
        throw new BadRequestException(
          'Complete onboarding before making your profile visible to others',
        );
      }

      const nextDiscoverable =
        nextVisibility !== 'HIDDEN' && existing.onboardingCompletedAt !== null;

      const row = await tx.userProfile.update({
        where: { userId },
        data: {
          profileVisibility: nextVisibility,
          isDiscoverable: nextDiscoverable,
          ...(input.showCountry !== undefined ? { showCountry: input.showCountry } : {}),
          ...(input.showBio !== undefined ? { showBio: input.showBio } : {}),
          ...(input.showInterests !== undefined ? { showInterests: input.showInterests } : {}),
        },
        select: {
          profileVisibility: true,
          showCountry: true,
          showBio: true,
          showInterests: true,
          isDiscoverable: true,
        },
      });

      await this.audit.record(
        {
          actorUserId: userId,
          action: 'PROFILE_VISIBILITY_UPDATED',
          targetType: 'user_profile',
          targetId: userId,
          metadata: { visibility: nextVisibility },
          ipAddress,
        },
        tx,
      );

      return row;
    });

    return {
      ...updated,
      profileVisibility: updated.profileVisibility as ProfileVisibility,
    };
  }

  async getOnboardingStatus(userId: string): Promise<OnboardingStatusView> {
    const profile = await this.prisma.userProfile.findUnique({
      where: { userId },
      select: {
        displayName: true,
        countryCode: true,
        preferredLanguage: true,
        profileVisibility: true,
        onboardingStep: true,
        onboardingCompletedAt: true,
        isDiscoverable: true,
      },
    });
    if (!profile) {
      throw new BadRequestException('Profile not found');
    }

    const missingFields: string[] = [];
    if (!profile.displayName || profile.displayName.trim().length < 2) {
      missingFields.push('displayName');
    }
    if (!profile.countryCode || profile.countryCode.trim().length !== 2) {
      missingFields.push('countryCode');
    }
    if (!profile.preferredLanguage) {
      missingFields.push('preferredLanguage');
    }

    return {
      onboardingStep: profile.onboardingStep,
      onboardingCompletedAt: profile.onboardingCompletedAt,
      profileVisibility: profile.profileVisibility as ProfileVisibility,
      isDiscoverable: profile.isDiscoverable,
      missingFields,
    };
  }

  async saveOnboardingStep(
    userId: string,
    step: number,
    ipAddress?: string,
  ): Promise<OnboardingStatusView> {
    await this.prisma.userProfile.update({
      where: { userId },
      data: { onboardingStep: step },
    });
    await this.audit.record({
      actorUserId: userId,
      action: 'ONBOARDING_STEP_SAVED',
      targetType: 'user_profile',
      targetId: userId,
      metadata: { step },
      ipAddress,
    });
    return this.getOnboardingStatus(userId);
  }

  async completeOnboarding(
    userId: string,
    profileVisibility: ProfileVisibility,
    ipAddress?: string,
  ): Promise<OnboardingStatusView> {
    const status = await this.getOnboardingStatus(userId);
    if (status.missingFields.length > 0) {
      throw new BadRequestException(
        `Complete required profile fields first: ${status.missingFields.join(', ')}`,
      );
    }

    const now = new Date();
    // Completing onboarding never exposes a profile automatically; visibility defaults to HIDDEN.
    const nextDiscoverable = profileVisibility !== 'HIDDEN';

    await this.prisma.$transaction(async (tx) => {
      await tx.userProfile.update({
        where: { userId },
        data: {
          onboardingStep: 4,
          onboardingCompletedAt: status.onboardingCompletedAt ?? now,
          profileVisibility,
          isDiscoverable: nextDiscoverable,
        },
      });
      await this.audit.record(
        {
          actorUserId: userId,
          action: 'ONBOARDING_COMPLETED',
          targetType: 'user_profile',
          targetId: userId,
          metadata: { visibility: profileVisibility },
          ipAddress,
        },
        tx,
      );
    });

    return this.getOnboardingStatus(userId);
  }
}
