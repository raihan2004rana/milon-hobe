import { describe, expect, it } from 'vitest';
import {
  isLiveExclusiveConnectionStatus,
  isValidExclusiveConnectionTransition,
} from '../constants/connections';
import {
  ConnectionEmptyActionRequestSchema,
  CreateConnectionInvitationRequestSchema,
  ExclusiveConnectionDtoSchema,
} from './connections';

const UUID_A = '11111111-1111-4111-8111-111111111111';
const UUID_B = '22222222-2222-4222-8222-222222222222';

describe('exclusive connections shared contracts', () => {
  it('enforces forward-only lifecycle transitions with no terminal reactivation', () => {
    expect(isValidExclusiveConnectionTransition('PENDING', 'ACTIVE')).toBe(true);
    expect(isValidExclusiveConnectionTransition('PENDING', 'DECLINED')).toBe(true);
    expect(isValidExclusiveConnectionTransition('PENDING', 'CANCELLED')).toBe(true);
    expect(isValidExclusiveConnectionTransition('PENDING', 'EXPIRED')).toBe(true);
    expect(isValidExclusiveConnectionTransition('PENDING', 'SAFETY_ENDED')).toBe(true);
    expect(isValidExclusiveConnectionTransition('ACTIVE', 'ENDED')).toBe(true);
    expect(isValidExclusiveConnectionTransition('ACTIVE', 'SAFETY_ENDED')).toBe(true);

    // Terminal states can never reactivate
    expect(isValidExclusiveConnectionTransition('DECLINED', 'ACTIVE')).toBe(false);
    expect(isValidExclusiveConnectionTransition('ENDED', 'ACTIVE')).toBe(false);
    expect(isValidExclusiveConnectionTransition('CANCELLED', 'PENDING')).toBe(false);
    expect(isValidExclusiveConnectionTransition('EXPIRED', 'ACTIVE')).toBe(false);
    expect(isValidExclusiveConnectionTransition('SAFETY_ENDED', 'ACTIVE')).toBe(false);

    expect(isLiveExclusiveConnectionStatus('PENDING')).toBe(true);
    expect(isLiveExclusiveConnectionStatus('ACTIVE')).toBe(true);
    expect(isLiveExclusiveConnectionStatus('ENDED')).toBe(false);
  });

  it('rejects arbitrary peer IDs and client-controlled state fields', () => {
    expect(
      CreateConnectionInvitationRequestSchema.safeParse({ matchingSessionId: UUID_A }).success,
    ).toBe(true);
    expect(
      CreateConnectionInvitationRequestSchema.safeParse({
        matchingSessionId: UUID_A,
        recipientUserId: UUID_B,
      }).success,
    ).toBe(false);
    expect(
      CreateConnectionInvitationRequestSchema.safeParse({
        matchingSessionId: UUID_A,
        status: 'ACTIVE',
      }).success,
    ).toBe(false);

    expect(ConnectionEmptyActionRequestSchema.safeParse({}).success).toBe(true);
    expect(ConnectionEmptyActionRequestSchema.safeParse({ status: 'ACTIVE' }).success).toBe(false);
    expect(ConnectionEmptyActionRequestSchema.safeParse({ reason: 'private' }).success).toBe(false);
  });

  it('validates safe peer DTO and rejects private identity leaks', () => {
    const valid = {
      id: UUID_A,
      matchingSessionId: UUID_B,
      status: 'ACTIVE' as const,
      role: 'INITIATOR' as const,
      peer: {
        handle: 'maya_24',
        displayName: 'Maya',
        preferredLanguage: 'en',
        countryCode: 'BD',
      },
      createdAt: '2027-01-01T00:00:00.000Z',
      expiresAt: '2027-01-08T00:00:00.000Z',
      activatedAt: '2027-01-01T01:00:00.000Z',
      declinedAt: null,
      cancelledAt: null,
      endedAt: null,
      updatedAt: '2027-01-01T01:00:00.000Z',
      disclaimer: 'Voluntary mutual platform connection state only.',
    };
    expect(ExclusiveConnectionDtoSchema.safeParse(valid).success).toBe(true);
    expect(
      ExclusiveConnectionDtoSchema.safeParse({ ...valid, endedByUserId: UUID_B }).success,
    ).toBe(false);
    expect(
      ExclusiveConnectionDtoSchema.safeParse({
        ...valid,
        peer: { ...valid.peer, email: 'maya@example.com' },
      }).success,
    ).toBe(false);
  });
});
