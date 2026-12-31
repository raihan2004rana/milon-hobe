import { z } from 'zod';
import {
  ACCOUNT_STATUSES,
  AUTH_LIMITS,
  CONNECTION_CATEGORIES,
  CONSENT_TYPES,
  GENDER_IDENTITIES,
  HANDLE_REGEX,
  RESERVED_HANDLES,
  SEXUAL_ORIENTATIONS,
  USER_ROLES,
} from '../constants/auth';
import { evaluateAgeEligibility } from '../utils/age';

export const EmailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .email('Enter a valid email address')
  .max(254);

export const HandleSchema = z
  .string()
  .trim()
  .regex(
    HANDLE_REGEX,
    'Handle must be 3-30 characters using lowercase letters, numbers, or underscores',
  )
  .refine((val) => !RESERVED_HANDLES.has(val), 'This handle is reserved');

export const PasswordSchema = z
  .string()
  .min(
    AUTH_LIMITS.passwordMinLength,
    `Password must be at least ${AUTH_LIMITS.passwordMinLength} characters`,
  )
  .max(
    AUTH_LIMITS.passwordMaxLength,
    `Password must be at most ${AUTH_LIMITS.passwordMaxLength} characters`,
  );

export const CountryCodeSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z]{2}$/, 'Use a 2-letter ISO country code');

export const LanguageCodeSchema = z
  .string()
  .trim()
  .regex(/^[a-z]{2,3}(-[A-Z]{2})?$/, 'Use a valid BCP 47 language tag (e.g., en, bn, en-US)');

export const DisplayNameSchema = z
  .string()
  .trim()
  .min(AUTH_LIMITS.displayNameMinLength)
  .max(AUTH_LIMITS.displayNameMaxLength);

export const BioSchema = z.string().trim().max(AUTH_LIMITS.bioMaxLength);

export const SelfDescribeSchema = z.string().trim().max(AUTH_LIMITS.selfDescribeMaxLength);

export const DateOfBirthSchema = z
  .string()
  .trim()
  .superRefine((value, ctx) => {
    const result = evaluateAgeEligibility(value);
    if (!result.eligible) {
      const messageMap = {
        INVALID_FORMAT: 'Date of birth must use YYYY-MM-DD format',
        INVALID_CALENDAR_DATE: 'Enter a valid calendar date',
        FUTURE_DATE: 'Date of birth cannot be in the future',
        UNDERAGE: `You must be at least ${AUTH_LIMITS.minAgeYears} years old to use Milon Hobe`,
        OUT_OF_RANGE: 'Enter a valid date of birth',
      } as const;
      ctx.addIssue({ code: 'custom', message: messageMap[result.reason] });
    }
  });

export const TokenSchema = z.string().trim().min(24, 'Invalid token').max(256, 'Invalid token');

export const RegisterRequestSchema = z.strictObject({
  email: EmailSchema,
  password: PasswordSchema,
  handle: HandleSchema,
  displayName: DisplayNameSchema,
  countryCode: CountryCodeSchema,
  preferredLanguage: LanguageCodeSchema.default('en'),
  dateOfBirth: DateOfBirthSchema,
  genderIdentity: z.enum(GENDER_IDENTITIES).nullable().optional(),
  genderSelfDescribe: SelfDescribeSchema.nullable().optional(),
  sexualOrientation: z.enum(SEXUAL_ORIENTATIONS).nullable().optional(),
  orientationSelfDescribe: SelfDescribeSchema.nullable().optional(),
  preferredConnectionCategories: z.array(z.enum(CONNECTION_CATEGORIES)).max(5).optional(),
  useGenderForMatching: z.boolean().optional(),
  useOrientationForMatching: z.boolean().optional(),
  acceptTerms: z.literal(true, { error: 'You must accept the Terms of Service' }),
  acceptPrivacyPolicy: z.literal(true, { error: 'You must accept the Privacy Policy' }),
  confirmAge18Plus: z.literal(true, { error: 'You must confirm that you are 18 or older' }),
  consentMatchingDataUse: z.boolean().optional(),
});
export type RegisterRequest = z.infer<typeof RegisterRequestSchema>;

export const LoginRequestSchema = z.strictObject({
  email: EmailSchema,
  password: z.string().min(1, 'Password is required').max(AUTH_LIMITS.passwordMaxLength),
});
export type LoginRequest = z.infer<typeof LoginRequestSchema>;

export const VerifyEmailRequestSchema = z.strictObject({
  token: TokenSchema,
});
export type VerifyEmailRequest = z.infer<typeof VerifyEmailRequestSchema>;

export const ResendVerificationRequestSchema = z.strictObject({
  email: EmailSchema,
});
export type ResendVerificationRequest = z.infer<typeof ResendVerificationRequestSchema>;

export const ForgotPasswordRequestSchema = z.strictObject({
  email: EmailSchema,
});
export type ForgotPasswordRequest = z.infer<typeof ForgotPasswordRequestSchema>;

export const ResetPasswordRequestSchema = z.strictObject({
  token: TokenSchema,
  newPassword: PasswordSchema,
});
export type ResetPasswordRequest = z.infer<typeof ResetPasswordRequestSchema>;

export const ChangePasswordRequestSchema = z.strictObject({
  currentPassword: z.string().min(1).max(AUTH_LIMITS.passwordMaxLength),
  newPassword: PasswordSchema,
});
export type ChangePasswordRequest = z.infer<typeof ChangePasswordRequestSchema>;

export const UpdateProfileRequestSchema = z.strictObject({
  handle: HandleSchema.optional(),
  displayName: DisplayNameSchema.optional(),
  countryCode: CountryCodeSchema.optional(),
  preferredLanguage: LanguageCodeSchema.optional(),
  bio: BioSchema.nullable().optional(),
});
export type UpdateProfileRequest = z.infer<typeof UpdateProfileRequestSchema>;

export const UpdatePrivateAttributesRequestSchema = z.strictObject({
  genderIdentity: z.enum(GENDER_IDENTITIES).nullable().optional(),
  genderSelfDescribe: SelfDescribeSchema.nullable().optional(),
  sexualOrientation: z.enum(SEXUAL_ORIENTATIONS).nullable().optional(),
  orientationSelfDescribe: SelfDescribeSchema.nullable().optional(),
  useGenderForMatching: z.boolean().optional(),
  useOrientationForMatching: z.boolean().optional(),
  preferredConnectionCategories: z.array(z.enum(CONNECTION_CATEGORIES)).max(5).optional(),
});
export type UpdatePrivateAttributesRequest = z.infer<typeof UpdatePrivateAttributesRequestSchema>;

export const RecordConsentRequestSchema = z.strictObject({
  consentType: z.enum(CONSENT_TYPES),
  policyVersion: z.string().trim().min(1).max(32),
  granted: z.boolean(),
});
export type RecordConsentRequest = z.infer<typeof RecordConsentRequestSchema>;

export const DeleteAccountRequestSchema = z.strictObject({
  password: z.string().min(1).max(AUTH_LIMITS.passwordMaxLength),
});
export type DeleteAccountRequest = z.infer<typeof DeleteAccountRequestSchema>;

export const PublicProfileResponseSchema = z.strictObject({
  handle: z.string(),
  displayName: z.string(),
  countryCode: z.string(),
  preferredLanguage: z.string(),
  bio: z.string().nullable(),
});
export type PublicProfileResponse = z.infer<typeof PublicProfileResponseSchema>;

export const AuthSummaryResponseSchema = z.strictObject({
  userId: z.string().uuid(),
  emailVerified: z.boolean(),
  accountStatus: z.enum(ACCOUNT_STATUSES),
  roles: z.array(z.enum(USER_ROLES)),
  handle: z.string(),
  displayName: z.string(),
  csrfToken: z.string().optional(),
});
export type AuthSummaryResponse = z.infer<typeof AuthSummaryResponseSchema>;
