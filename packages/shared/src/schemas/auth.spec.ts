import { describe, expect, it } from 'vitest';
import { HandleSchema, RegisterRequestSchema, UpdatePrivateAttributesRequestSchema } from './auth';

describe('auth shared schemas', () => {
  const validRegistration = {
    email: 'User@Example.com',
    password: 'a very strong passphrase 2026',
    handle: 'milon_user_01',
    displayName: 'Amina',
    countryCode: 'bd',
    preferredLanguage: 'bn',
    dateOfBirth: '1998-05-15',
    acceptTerms: true,
    acceptPrivacyPolicy: true,
    confirmAge18Plus: true,
  };

  it('accepts valid registration and normalizes email and countryCode', () => {
    const parsed = RegisterRequestSchema.safeParse(validRegistration);
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.email).toBe('user@example.com');
      expect(parsed.data.countryCode).toBe('BD');
    }
  });

  it('rejects unknown privileged fields on registration (mass assignment defense)', () => {
    const parsed = RegisterRequestSchema.safeParse({
      ...validRegistration,
      role: 'ADMIN',
      isAdultVerified: true,
    });
    expect(parsed.success).toBe(false);
  });

  it('rejects invalid or reserved handles', () => {
    expect(HandleSchema.safeParse('ab').success).toBe(false);
    expect(HandleSchema.safeParse('UpperCase').success).toBe(false);
    expect(HandleSchema.safeParse('bad-handle').success).toBe(false);
    expect(HandleSchema.safeParse('admin').success).toBe(false);
    expect(HandleSchema.safeParse('valid_name_9').success).toBe(true);
  });

  it('rejects DOB edits via private attributes update schema', () => {
    const parsed = UpdatePrivateAttributesRequestSchema.safeParse({
      genderIdentity: 'NON_BINARY',
      sexualOrientation: 'PREFER_NOT_TO_SAY',
      dateOfBirth: '1990-01-01',
    });
    expect(parsed.success).toBe(false);
  });
});
