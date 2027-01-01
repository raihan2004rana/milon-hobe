import { describe, expect, it } from 'vitest';
import { ApiClientError } from '../../lib/api-client';
import {
  buildDiscoverNavItems,
  describeApiError,
  formatHistoryTimestamp,
  formatRemainingSeconds,
  getPeerInitials,
  getPollIntervalMs,
  isLatestRequestSequence,
  parseCancelQueueResponse,
  parseJoinQueueResponse,
  parseMatchingHistory,
  parseMatchingStatus,
  pickSafePeerCard,
  shouldClearFeedbackOnTransition,
  shouldPollMatchingStatus,
} from './matching-utils';

const SAMPLE_SESSION_ID = '550e8400-e29b-41d4-a716-446655440000';
const SAMPLE_ISO = '2026-12-31T12:00:00.000Z';

describe('Discover matching utils', () => {
  it('computes safe initials without external avatar APIs', () => {
    expect(getPeerInitials('Rafiq Ahmed')).toBe('RA');
    expect(getPeerInitials('Anika')).toBe('AN');
    expect(getPeerInitials('   ')).toBe('?');
  });

  it('strictly allows only public-safe peer card fields and rejects private attributes', () => {
    const valid = {
      handle: 'anika_s',
      displayName: 'Anika',
      preferredLanguage: 'en',
      countryCode: 'BD',
      bio: 'Hello world',
      interests: [{ slug: 'books', label: 'Books', category: 'BOOKS_LEARNING' }],
    };
    expect(pickSafePeerCard(valid)).toEqual(valid);
    expect(pickSafePeerCard({ ...valid, userId: SAMPLE_SESSION_ID })).toBeNull();
    expect(pickSafePeerCard({ ...valid, email: 'private@example.com' })).toBeNull();
    expect(pickSafePeerCard({ ...valid, dateOfBirth: '1997-01-01' })).toBeNull();
    expect(pickSafePeerCard({ ...valid, genderIdentity: 'WOMAN' })).toBeNull();
    expect(pickSafePeerCard({ ...valid, sexualOrientation: 'BISEXUAL' })).toBeNull();
  });

  it('parses all five backend matching states and rejects invalid payloads', () => {
    expect(parseMatchingStatus({ state: 'IDLE' })).toEqual({ state: 'IDLE' });

    for (const state of ['WAITING', 'MATCH_FOUND', 'ACCEPTED', 'ACTIVE'] as const) {
      const payload = {
        state,
        sessionId: SAMPLE_SESSION_ID,
        expiresAt: SAMPLE_ISO,
        selfAccepted: state === 'ACCEPTED' || state === 'ACTIVE',
        peerAccepted: state === 'ACTIVE',
        ...(state !== 'WAITING'
          ? {
              peer: {
                handle: 'peer_1',
                displayName: 'Peer One',
                preferredLanguage: 'en',
              },
            }
          : {}),
      };
      expect(parseMatchingStatus(payload).state).toBe(state);
    }

    expect(() => parseMatchingStatus({ state: 'UNKNOWN' })).toThrow();
  });

  it('parses matching history pagination and rejects internal ownership fields', () => {
    const validHistory = {
      items: [
        {
          sessionId: SAMPLE_SESSION_ID,
          outcome: 'DISCONNECTED',
          endedAt: SAMPLE_ISO,
          peerHandle: 'peer_1',
          peerDisplayName: 'Peer One',
        },
      ],
      nextCursor: SAMPLE_SESSION_ID,
    };
    expect(parseMatchingHistory(validHistory)).toEqual(validHistory);
    expect(() =>
      parseMatchingHistory({
        items: [{ ...validHistory.items[0], endedByUserId: SAMPLE_SESSION_ID }],
        nextCursor: null,
      }),
    ).toThrow();
  });

  it('formats countdowns and timestamps safely', () => {
    const base = Date.parse('2026-12-31T12:00:00.000Z');
    expect(formatRemainingSeconds('2026-12-31T12:01:05.000Z', base)).toBe('1:05');
    expect(formatRemainingSeconds('2026-12-31T11:59:00.000Z', base)).toBe('0:00');
    expect(formatRemainingSeconds('not-a-date', base)).toBeNull();
    expect(formatHistoryTimestamp('2026-12-31T12:00:00.000Z')).not.toBe('Unknown time');
    expect(formatHistoryTimestamp('bad-date')).toBe('Unknown time');
  });

  it('controls polling by state, tab visibility, and stale request sequence guard', () => {
    expect(shouldPollMatchingStatus('IDLE', true)).toBe(false);
    expect(shouldPollMatchingStatus('WAITING', false)).toBe(false);
    expect(shouldPollMatchingStatus('WAITING', true)).toBe(true);
    expect(shouldPollMatchingStatus('MATCH_FOUND', true)).toBe(true);
    expect(shouldPollMatchingStatus('ACCEPTED', true)).toBe(true);
    expect(shouldPollMatchingStatus('ACTIVE', true)).toBe(true);

    expect(getPollIntervalMs('MATCH_FOUND')).toBe(3_000);
    expect(getPollIntervalMs('ACCEPTED')).toBe(3_000);
    expect(getPollIntervalMs('WAITING')).toBe(5_000);
    expect(getPollIntervalMs('ACTIVE')).toBe(10_000);
    expect(getPollIntervalMs('IDLE')).toBe(0);

    expect(isLatestRequestSequence(5, 5)).toBe(true);
    expect(isLatestRequestSequence(4, 5)).toBe(false);
  });

  it('validates join and cancel queue responses strictly', () => {
    expect(
      parseJoinQueueResponse({
        sessionId: SAMPLE_SESSION_ID,
        status: 'WAITING',
        expiresAt: SAMPLE_ISO,
      }),
    ).toEqual({
      sessionId: SAMPLE_SESSION_ID,
      status: 'WAITING',
      expiresAt: SAMPLE_ISO,
    });
    expect(() =>
      parseJoinQueueResponse({
        sessionId: SAMPLE_SESSION_ID,
        status: 'SKIPPED',
        expiresAt: SAMPLE_ISO,
      }),
    ).toThrow();
    expect(parseCancelQueueResponse({ cancelled: true, sessionId: SAMPLE_SESSION_ID })).toEqual({
      cancelled: true,
      sessionId: SAMPLE_SESSION_ID,
    });
    expect(parseCancelQueueResponse({ cancelled: false })).toEqual({ cancelled: false });
    expect(() => parseCancelQueueResponse({ cancelled: 'yes' })).toThrow();
  });

  it('maps HTTP errors including 403 eligibility reasons into safe user-facing messages', () => {
    expect(describeApiError(new ApiClientError(401, 'raw'))).toContain('sign in again');
    expect(describeApiError(new ApiClientError(403, 'raw'))).toContain('Security verification');
    expect(
      describeApiError(
        new ApiClientError(403, 'User is not eligible for matching: RANDOM_MATCHING_DISABLED'),
      ),
    ).toContain('Enable it in Preferences');
    expect(
      describeApiError(
        new ApiClientError(403, 'User is not eligible for matching: REQUIRED_CONSENT_MISSING'),
      ),
    ).toContain('consents');
    expect(describeApiError(new ApiClientError(404, 'raw'))).toContain('no longer available');
    expect(describeApiError(new ApiClientError(409, 'Matching proposal has expired'))).toBe(
      'Matching proposal has expired',
    );
    expect(describeApiError(new ApiClientError(429, 'raw'))).toContain('Too many requests');
    expect(describeApiError(new ApiClientError(503, 'db down'))).toContain(
      'temporarily unavailable',
    );
    expect(describeApiError(new Error('offline'))).toContain('Check your connection');
  });

  it('builds only functional navigation routes', () => {
    expect(buildDiscoverNavItems(null)).toEqual([
      { href: '/discover', label: 'Discover' },
      { href: '/connections', label: 'Connections' },
      { href: '/assessment', label: 'Assessment' },
      { href: '/discover#matching-history', label: 'History' },
      { href: '/settings/preferences', label: 'Preferences' },
    ]);
    expect(buildDiscoverNavItems('raihan_dev')).toContainEqual({
      href: '/u/raihan_dev',
      label: 'My profile',
    });
  });

  it('clears state-scoped success feedback on state transitions while keeping errors visible', () => {
    // Queue banner clears once MATCH_FOUND arrives
    expect(
      shouldClearFeedbackOnTransition('MATCH_FOUND', {
        kind: 'success',
        message: 'You are now in the matching queue. Searching for a compatible match.',
        forState: 'WAITING',
      }),
    ).toBe(true);

    // Waiting-for-peer acceptance banner clears once ACTIVE arrives
    expect(
      shouldClearFeedbackOnTransition('ACTIVE', {
        kind: 'success',
        message: 'You accepted this match. Waiting for the other person to accept.',
        forState: 'ACCEPTED',
      }),
    ).toBe(true);

    // Disconnect banner stays visible while in IDLE, clears when re-entering WAITING
    const discFeedback = {
      kind: 'success' as const,
      message: 'Disconnected from this session.',
      forState: 'IDLE' as const,
    };
    expect(shouldClearFeedbackOnTransition('IDLE', discFeedback)).toBe(false);
    expect(shouldClearFeedbackOnTransition('WAITING', discFeedback)).toBe(true);

    // Genuine error banners NEVER auto-clear during background polling transitions
    expect(
      shouldClearFeedbackOnTransition('WAITING', {
        kind: 'error',
        message: 'Too many requests. Please wait a moment and try again.',
      }),
    ).toBe(false);

    // Null feedback never triggers a clear
    expect(shouldClearFeedbackOnTransition('MATCH_FOUND', null)).toBe(false);
  });
});
