import { BadRequestException } from '@nestjs/common';
import type { AuditService } from '../audit/audit.service';
import type { PrismaService } from '../database/prisma.service';
import { PreferencesService } from './preferences.service';

const USER_A = '00000000-0000-4000-8000-000000000001';

describe('PreferencesService (random matching opt-in)', () => {
  it('defaults allowRandomMatching to false when no preference row exists', async () => {
    const prisma = {
      userConnectionPreferences: { findUnique: jest.fn().mockResolvedValue(null) },
      userPrivateAttributes: { findUnique: jest.fn().mockResolvedValue(null) },
    };
    const audit = { record: jest.fn() };
    const service = new PreferencesService(
      prisma as unknown as PrismaService,
      audit as unknown as AuditService,
    );

    const prefs = await service.getConnectionPreferences(USER_A);
    expect(prefs.allowRandomMatching).toBe(false);
    expect(prefs.preferredMinAge).toBe(18);
    expect(prefs.preferredMaxAge).toBeNull();
  });

  it('updates allowRandomMatching without modifying profileVisibility or isDiscoverable', async () => {
    const tx = {
      userConnectionPreferences: { upsert: jest.fn().mockResolvedValue({}) },
      userPrivateAttributes: { update: jest.fn() },
      userProfile: { update: jest.fn() },
    };
    const prisma = {
      userConnectionPreferences: {
        findUnique: jest
          .fn()
          .mockResolvedValueOnce({
            allowRandomMatching: false,
            globalDiscovery: true,
            preferredCountryCodes: [],
            preferredLanguageCodes: [],
            preferredMinAge: 18,
            preferredMaxAge: null,
            preferredGenderIdentities: [],
          })
          .mockResolvedValueOnce({
            allowRandomMatching: true,
            globalDiscovery: true,
            preferredCountryCodes: [],
            preferredLanguageCodes: [],
            preferredMinAge: 18,
            preferredMaxAge: null,
            preferredGenderIdentities: [],
          }),
      },
      userPrivateAttributes: {
        findUnique: jest.fn().mockResolvedValue({ preferredConnectionCategories: [] }),
      },
      $transaction: jest.fn(async (cb: (client: typeof tx) => Promise<void>) => cb(tx)),
    };
    const audit = { record: jest.fn().mockResolvedValue(undefined) };
    const service = new PreferencesService(
      prisma as unknown as PrismaService,
      audit as unknown as AuditService,
    );

    const updated = await service.updateConnectionPreferences(USER_A, {
      allowRandomMatching: true,
    });
    expect(updated.allowRandomMatching).toBe(true);
    expect(tx.userProfile.update).not.toHaveBeenCalled();
  });

  it('rejects preferredMaxAge < preferredMinAge', async () => {
    const prisma = {
      userConnectionPreferences: {
        findUnique: jest.fn().mockResolvedValue({
          allowRandomMatching: false,
          globalDiscovery: true,
          preferredCountryCodes: [],
          preferredLanguageCodes: [],
          preferredMinAge: 28,
          preferredMaxAge: null,
          preferredGenderIdentities: [],
        }),
      },
      userPrivateAttributes: {
        findUnique: jest.fn().mockResolvedValue({ preferredConnectionCategories: [] }),
      },
    };
    const audit = { record: jest.fn() };
    const service = new PreferencesService(
      prisma as unknown as PrismaService,
      audit as unknown as AuditService,
    );

    await expect(
      service.updateConnectionPreferences(USER_A, { preferredMaxAge: 22 }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});
