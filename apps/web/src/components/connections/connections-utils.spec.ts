import { describe, expect, it } from 'vitest';
import { ApiClientError } from '../../lib/api-client';
import {
  describeConnectionError,
  formatConnectionDate,
  getConnectionStatusMeta,
  parseConnectionBySession,
  parseConnectionDto,
  parseConnectionList,
} from './connections-utils';

const UUID_A = '11111111-1111-4111-8111-111111111111';
const UUID_B = '22222222-2222-4222-8222-222222222222';

const VALID_DTO = {
  id: UUID_A,
  matchingSessionId: UUID_B,
  status: 'PENDING' as const,
  role: 'RECIPIENT' as const,
  peer: {
    handle: 'alex_92',
    displayName: 'Alex',
    preferredLanguage: 'en',
  },
  createdAt: '2027-01-01T00:00:00.000Z',
  expiresAt: '2027-01-08T00:00:00.000Z',
  activatedAt: null,
  declinedAt: null,
  cancelledAt: null,
  endedAt: null,
  updatedAt: '2027-01-01T00:00:00.000Z',
  disclaimer: 'An Exclusive Connection is a voluntary mutual platform connection state only.',
};

describe('connections-utils', () => {
  it('maps statuses neutrally without blaming or leaking safety reasons', () => {
    expect(getConnectionStatusMeta('ACTIVE').label).toBe('Active');
    expect(getConnectionStatusMeta('PENDING', 'RECIPIENT').label).toBe('Invitation received');
    expect(getConnectionStatusMeta('PENDING', 'INITIATOR').label).toBe('Invitation pending');
    expect(getConnectionStatusMeta('SAFETY_ENDED').label).toBe('Ended');
    expect(getConnectionStatusMeta('ENDED').label).toBe('Ended');
    expect(getConnectionStatusMeta('DECLINED').label).toBe('Declined');
  });

  it('validates DTOs strictly and rejects leaked internal/private fields', () => {
    expect(parseConnectionDto(VALID_DTO).id).toBe(UUID_A);
    expect(() => parseConnectionDto({ ...VALID_DTO, endedByUserId: UUID_B })).toThrow();
    expect(parseConnectionBySession({ connection: null }).connection).toBeNull();
    expect(
      parseConnectionList({
        invitationsIncoming: [VALID_DTO],
        invitationsOutgoing: [],
        activeConnections: [],
        pastConnections: [],
      }).invitationsIncoming,
    ).toHaveLength(1);
  });

  it('formats dates and maps API errors safely', () => {
    expect(formatConnectionDate(null)).toBe('—');
    expect(formatConnectionDate('2027-01-01T00:00:00.000Z')).toContain('2027');
    expect(describeConnectionError(new ApiClientError(401, 'Unauthorized'))).toContain(
      'session has expired',
    );
    expect(describeConnectionError(new Error('offline'))).toContain('Check your connection');
  });
});
