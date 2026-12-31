import { describe, expect, it } from 'vitest';
import { isValidMatchingTransition, MATCHING_SESSION_STATUSES } from '../constants/matching';
import {
  BlockedUsersResponseSchema,
  BlockUserRequestSchema,
  CancelMatchingQueueResponseSchema,
  JoinMatchingQueueRequestSchema,
  JoinMatchingQueueResponseSchema,
  MatchingActionResponseSchema,
  MatchingHistoryItemSchema,
  MatchingHistoryQuerySchema,
  MatchingPeerCardSchema,
  MatchingSessionActionRequestSchema,
  MatchingSessionStatusSchema,
  MatchingStatusResponseSchema,
} from './matching';

const SAMPLE_SESSION_ID = '550e8400-e29b-41d4-a716-446655440000';
const SAMPLE_ISO = '2026-12-31T08:40:00.000Z';

describe('matching lifecycle states and transitions', () => {
  it('supports all eight approved lifecycle states and rejects unknown states', () => {
    expect(MATCHING_SESSION_STATUSES).toEqual([
      'WAITING',
      'MATCH_FOUND',
      'ACCEPTED',
      'ACTIVE',
      'SKIPPED',
      'DISCONNECTED',
      'EXPIRED',
      'CANCELLED',
    ]);
    for (const status of MATCHING_SESSION_STATUSES) {
      expect(MatchingSessionStatusSchema.safeParse(status).success).toBe(true);
    }
    expect(MatchingSessionStatusSchema.safeParse('PENDING').success).toBe(false);
  });

  it('validates allowed and disallowed state transitions', () => {
    expect(isValidMatchingTransition('WAITING', 'MATCH_FOUND')).toBe(true);
    expect(isValidMatchingTransition('WAITING', 'CANCELLED')).toBe(true);
    expect(isValidMatchingTransition('WAITING', 'EXPIRED')).toBe(true);
    expect(isValidMatchingTransition('MATCH_FOUND', 'ACCEPTED')).toBe(true);
    expect(isValidMatchingTransition('MATCH_FOUND', 'SKIPPED')).toBe(true);
    expect(isValidMatchingTransition('ACCEPTED', 'ACTIVE')).toBe(true);
    expect(isValidMatchingTransition('ACTIVE', 'DISCONNECTED')).toBe(true);

    // Invalid shortcuts & transitions from terminal states
    expect(isValidMatchingTransition('WAITING', 'ACTIVE')).toBe(false);
    expect(isValidMatchingTransition('MATCH_FOUND', 'ACTIVE')).toBe(false);
    expect(isValidMatchingTransition('SKIPPED', 'WAITING')).toBe(false);
    expect(isValidMatchingTransition('DISCONNECTED', 'ACTIVE')).toBe(false);
    expect(isValidMatchingTransition('CANCELLED', 'MATCH_FOUND')).toBe(false);
    expect(isValidMatchingTransition('EXPIRED', 'ACCEPTED')).toBe(false);
  });
});

describe('matching and block Zod schemas', () => {
  it('accepts empty strict join request and rejects unexpected fields including orientation', () => {
    expect(JoinMatchingQueueRequestSchema.safeParse({}).success).toBe(true);
    expect(JoinMatchingQueueRequestSchema.safeParse({ userId: SAMPLE_SESSION_ID }).success).toBe(
      false,
    );
    expect(
      JoinMatchingQueueRequestSchema.safeParse({ sexualOrientation: 'BISEXUAL' }).success,
    ).toBe(false);
    expect(JoinMatchingQueueRequestSchema.safeParse({ genderIdentity: 'WOMAN' }).success).toBe(
      false,
    );
  });

  it('validates join response and rejects terminal states on enqueue', () => {
    expect(
      JoinMatchingQueueResponseSchema.safeParse({
        sessionId: SAMPLE_SESSION_ID,
        status: 'WAITING',
        expiresAt: SAMPLE_ISO,
      }).success,
    ).toBe(true);
    expect(
      JoinMatchingQueueResponseSchema.safeParse({
        sessionId: SAMPLE_SESSION_ID,
        status: 'SKIPPED',
        expiresAt: SAMPLE_ISO,
      }).success,
    ).toBe(false);
  });

  it('validates discriminated matching status responses', () => {
    expect(MatchingStatusResponseSchema.safeParse({ state: 'IDLE' }).success).toBe(true);
    expect(
      MatchingStatusResponseSchema.safeParse({
        state: 'MATCH_FOUND',
        sessionId: SAMPLE_SESSION_ID,
        expiresAt: SAMPLE_ISO,
        selfAccepted: false,
        peerAccepted: true,
        peer: {
          handle: 'milon_friend',
          displayName: 'Rafiq',
          preferredLanguage: 'bn',
          countryCode: 'BD',
        },
      }).success,
    ).toBe(true);
    expect(
      MatchingStatusResponseSchema.safeParse({ state: 'IDLE', sessionId: SAMPLE_SESSION_ID })
        .success,
    ).toBe(false);
  });

  it('strictly rejects private fields on matching peer card', () => {
    const base = {
      handle: 'milon_friend',
      displayName: 'Rafiq',
      preferredLanguage: 'en',
    };
    expect(MatchingPeerCardSchema.safeParse(base).success).toBe(true);
    expect(MatchingPeerCardSchema.safeParse({ ...base, email: 'a@b.com' }).success).toBe(false);
    expect(MatchingPeerCardSchema.safeParse({ ...base, dateOfBirth: '1998-01-01' }).success).toBe(
      false,
    );
    expect(MatchingPeerCardSchema.safeParse({ ...base, genderIdentity: 'MAN' }).success).toBe(
      false,
    );
    expect(
      MatchingPeerCardSchema.safeParse({ ...base, sexualOrientation: 'HETEROSEXUAL' }).success,
    ).toBe(false);
    expect(MatchingPeerCardSchema.safeParse({ ...base, userId: SAMPLE_SESSION_ID }).success).toBe(
      false,
    );
  });

  it('validates action, cancel, history, and block schemas strictly', () => {
    expect(
      MatchingActionResponseSchema.safeParse({
        sessionId: SAMPLE_SESSION_ID,
        status: 'ACTIVE',
      }).success,
    ).toBe(true);
    expect(
      MatchingSessionActionRequestSchema.safeParse({
        sessionId: SAMPLE_SESSION_ID,
      }).success,
    ).toBe(true);
    expect(
      MatchingSessionActionRequestSchema.safeParse({
        sessionId: SAMPLE_SESSION_ID,
        userId: SAMPLE_SESSION_ID,
      }).success,
    ).toBe(false);
    expect(
      MatchingSessionActionRequestSchema.safeParse({
        sessionId: 'not-a-uuid',
      }).success,
    ).toBe(false);
    expect(
      CancelMatchingQueueResponseSchema.safeParse({
        cancelled: true,
        sessionId: SAMPLE_SESSION_ID,
      }).success,
    ).toBe(true);

    expect(MatchingHistoryQuerySchema.parse({})).toEqual({ limit: 20 });
    expect(MatchingHistoryQuerySchema.safeParse({ limit: 100 }).success).toBe(false);

    const historyItem = {
      sessionId: SAMPLE_SESSION_ID,
      outcome: 'DISCONNECTED',
      endedAt: SAMPLE_ISO,
      peerHandle: 'milon_friend',
      peerDisplayName: 'Rafiq',
    };
    expect(MatchingHistoryItemSchema.safeParse(historyItem).success).toBe(true);
    expect(
      MatchingHistoryItemSchema.safeParse({
        ...historyItem,
        endedByUserId: SAMPLE_SESSION_ID,
      }).success,
    ).toBe(false);
    expect(
      MatchingHistoryItemSchema.safeParse({
        ...historyItem,
        outcome: 'CANCELLED',
      }).success,
    ).toBe(false);

    expect(BlockUserRequestSchema.safeParse({ handle: 'valid_user_1' }).success).toBe(true);
    expect(BlockUserRequestSchema.safeParse({ handle: 'Invalid-Handle' }).success).toBe(false);
    expect(
      BlockedUsersResponseSchema.safeParse({
        items: [{ handle: 'valid_user_1', displayName: 'User', blockedAt: SAMPLE_ISO }],
      }).success,
    ).toBe(true);
  });
});
