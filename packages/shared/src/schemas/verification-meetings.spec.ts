import { describe, expect, it } from 'vitest';
import { isValidMeetingTransition } from '../constants/meetings';
import { isValidVerificationTransition } from '../constants/verification';
import {
  CreateMeetingRequestSchema,
  RequestContactNotificationSchema,
  ScheduleMeetingRequestSchema,
} from './meetings';
import { CreateVerificationRequestSchema, ReviewVerificationRequestSchema } from './verification';

const UUID_A = '11111111-1111-4111-8111-111111111111';

describe('phase 08 verification and meetings shared contracts', () => {
  it('enforces valid forward-only verification transitions', () => {
    expect(isValidVerificationTransition('PENDING', 'IN_REVIEW')).toBe(true);
    expect(isValidVerificationTransition('IN_REVIEW', 'VERIFIED')).toBe(true);
    expect(isValidVerificationTransition('VERIFIED', 'EXPIRED')).toBe(true);
    expect(isValidVerificationTransition('REJECTED', 'VERIFIED')).toBe(false);
    expect(isValidVerificationTransition('CANCELLED', 'PENDING')).toBe(false);
  });

  it('rejects client-supplied verified flags on verification requests', () => {
    expect(
      CreateVerificationRequestSchema.safeParse({
        verificationType: 'ADULT_AGE_VERIFICATION',
      }).success,
    ).toBe(true);
    expect(
      CreateVerificationRequestSchema.safeParse({
        verificationType: 'ADULT_AGE_VERIFICATION',
        verified: true,
      }).success,
    ).toBe(false);
    expect(
      ReviewVerificationRequestSchema.safeParse({
        decision: 'REJECTED',
      }).success,
    ).toBe(false);
    expect(
      ReviewVerificationRequestSchema.safeParse({
        decision: 'REJECTED',
        rejectionReasonCategory: 'DOCUMENT_UNREADABLE',
      }).success,
    ).toBe(true);
  });

  it('enforces meeting transitions and strict schemas', () => {
    expect(isValidMeetingTransition('PENDING', 'ACCEPTED')).toBe(true);
    expect(isValidMeetingTransition('ACCEPTED', 'SCHEDULED')).toBe(true);
    expect(isValidMeetingTransition('SCHEDULED', 'COMPLETED')).toBe(true);
    expect(isValidMeetingTransition('CANCELLED', 'SCHEDULED')).toBe(false);
    expect(isValidMeetingTransition('SAFETY_CANCELLED', 'ACCEPTED')).toBe(false);

    expect(
      CreateMeetingRequestSchema.safeParse({
        exclusiveConnectionId: UUID_A,
        meetingType: 'COFFEE_OR_TEA',
      }).success,
    ).toBe(true);
    expect(
      CreateMeetingRequestSchema.safeParse({
        exclusiveConnectionId: UUID_A,
        meetingType: 'COFFEE_OR_TEA',
        status: 'ACCEPTED',
      }).success,
    ).toBe(false);
    expect(
      ScheduleMeetingRequestSchema.safeParse({
        proposedTime: '2027-02-01T15:00:00.000Z',
        proposedVenueLabel: 'Central Public Cafe',
      }).success,
    ).toBe(true);
    expect(
      RequestContactNotificationSchema.safeParse({
        emergencyContactId: UUID_A,
        confirmManualAuthorization: false,
      }).success,
    ).toBe(false);
    expect(
      RequestContactNotificationSchema.safeParse({
        emergencyContactId: UUID_A,
        confirmManualAuthorization: true,
      }).success,
    ).toBe(true);
  });
});
