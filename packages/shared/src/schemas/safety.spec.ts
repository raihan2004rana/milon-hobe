import { describe, expect, it } from 'vitest';
import {
  isAppealableActionType,
  isValidAppealStatusTransition,
  isValidReportStatusTransition,
  suggestDeterministicPriority,
} from '../constants/safety';
import {
  ApplyModerationActionRequestSchema,
  CreateSafetyReportRequestSchema,
  SubmitAppealRequestSchema,
} from './safety';

const UUID_A = '11111111-1111-4111-8111-111111111111';

describe('safety and moderation shared contracts', () => {
  it('enforces valid report and appeal status transitions', () => {
    expect(isValidReportStatusTransition('SUBMITTED', 'UNDER_REVIEW')).toBe(true);
    expect(isValidReportStatusTransition('UNDER_REVIEW', 'ACTION_TAKEN')).toBe(true);
    expect(isValidReportStatusTransition('CLOSED', 'UNDER_REVIEW')).toBe(false);
    expect(isValidAppealStatusTransition('SUBMITTED', 'OVERTURNED')).toBe(true);
    expect(isValidAppealStatusTransition('UPHELD', 'OVERTURNED')).toBe(false);
    expect(isAppealableActionType('WARNING')).toBe(true);
    expect(isAppealableActionType('NO_ACTION')).toBe(false);
  });

  it('rejects client-supplied reporterUserId, status, and unpaired resource references', () => {
    expect(
      CreateSafetyReportRequestSchema.safeParse({
        targetHandle: 'alice_24',
        category: 'HARASSMENT',
      }).success,
    ).toBe(true);

    expect(
      CreateSafetyReportRequestSchema.safeParse({
        targetHandle: 'alice_24',
        category: 'SPAM',
        reporterUserId: UUID_A,
      }).success,
    ).toBe(false);

    expect(
      CreateSafetyReportRequestSchema.safeParse({
        targetHandle: 'alice_24',
        category: 'SPAM',
        resourceType: 'MATCHING_SESSION_REF',
      }).success,
    ).toBe(false);

    expect(
      CreateSafetyReportRequestSchema.safeParse({
        targetHandle: 'alice_24',
        category: 'INVALID_CATEGORY',
      }).success,
    ).toBe(false);
  });

  it('requires durationHours for TEMPORARY_SUSPENSION and validates appeals strictly', () => {
    expect(
      ApplyModerationActionRequestSchema.safeParse({
        actionType: 'TEMPORARY_SUSPENSION',
        reasonCategory: 'harassment',
        userExplanation: 'Your account is temporarily suspended following review.',
      }).success,
    ).toBe(false);

    expect(
      ApplyModerationActionRequestSchema.safeParse({
        actionType: 'TEMPORARY_SUSPENSION',
        reasonCategory: 'harassment',
        userExplanation: 'Your account is temporarily suspended following review.',
        durationHours: 48,
      }).success,
    ).toBe(true);

    expect(
      SubmitAppealRequestSchema.safeParse({
        moderationActionId: UUID_A,
        explanation: 'Please review the context of this interaction.',
      }).success,
    ).toBe(true);

    expect(suggestDeterministicPriority('THREATS_OR_INTIMIDATION')).toBe('HIGH');
    expect(suggestDeterministicPriority('SPAM')).toBe('LOW');
  });
});
