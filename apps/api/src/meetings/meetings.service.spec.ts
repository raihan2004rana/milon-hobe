import {
  BadRequestException,
  ConflictException,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { maskContactValue } from './emergency-contacts.service';
import { MeetingsService } from './meetings.service';

const USER_A = '11111111-1111-4111-8111-111111111111';
const USER_B = '22222222-2222-4222-8222-222222222222';
const CONN_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const MEETING_ID = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const CONTACT_ID = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const NOW = new Date('2027-01-01T12:00:00.000Z');
const FUTURE = new Date('2027-01-08T12:00:00.000Z');

function makeConfig(overrides: Record<string, unknown> = {}): ConfigService {
  const map: Record<string, unknown> = {
    LOCATION_SHARING_ENABLED: false,
    EMERGENCY_NOTIFICATIONS_ENABLED: false,
    ...overrides,
  };
  return { get: (k: string) => map[k] } as unknown as ConfigService;
}

function makeVerificationMock(overrides: Record<string, unknown> = {}) {
  return {
    hasTrustedAdultAgeVerification: jest.fn().mockResolvedValue(true),
    isAgeVerificationProviderAvailable: jest.fn().mockReturnValue(true),
    ...overrides,
  };
}

function makeEligibleUsers() {
  return [
    {
      id: USER_A,
      accountStatus: 'ACTIVE',
      emailVerifiedAt: NOW,
      deletedAt: null,
      privateAttributes: { dateOfBirth: new Date('1995-03-15T00:00:00.000Z') },
    },
    {
      id: USER_B,
      accountStatus: 'ACTIVE',
      emailVerifiedAt: NOW,
      deletedAt: null,
      privateAttributes: { dateOfBirth: new Date('1996-05-10T00:00:00.000Z') },
    },
  ];
}

describe('MeetingsService & EmergencyContact masking', () => {
  it('masks email and phone emergency contact values', () => {
    expect(maskContactValue('EMAIL', 'alice.smith@example.com')).toBe('al***@example.com');
    expect(maskContactValue('PHONE', '+1 555 123 4567')).toBe('***4567');
  });

  it('rejects meeting creation if exclusive connection is not ACTIVE', async () => {
    const tx = {
      $executeRaw: jest.fn().mockResolvedValue(1),
      exclusiveConnection: { findUnique: jest.fn().mockResolvedValue({ status: 'PENDING' }) },
    };
    const prisma = {
      exclusiveConnection: {
        findUnique: jest.fn().mockResolvedValue({
          id: CONN_ID,
          userAId: USER_A,
          userBId: USER_B,
          status: 'PENDING',
        }),
      },
      $transaction: jest.fn((fn: (client: typeof tx) => unknown) => fn(tx)),
    };
    const audit = { record: jest.fn().mockResolvedValue(undefined) };
    const service = new MeetingsService(
      prisma as never,
      audit as never,
      makeVerificationMock() as never,
      makeConfig(),
    );

    await expect(
      service.createMeetingRequest(
        USER_A,
        { exclusiveConnectionId: CONN_ID, meetingType: 'COFFEE_OR_TEA' },
        '127.0.0.1',
        NOW,
      ),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('blocks SELF_DECLARED_UNVERIFIED users with 503 when provider disabled and 409 when provider enabled', async () => {
    const tx = {
      $executeRaw: jest.fn().mockResolvedValue(1),
      exclusiveConnection: { findUnique: jest.fn().mockResolvedValue({ status: 'ACTIVE' }) },
      userBlock: { findFirst: jest.fn().mockResolvedValue(null) },
      userConsent: { findFirst: jest.fn().mockResolvedValue({ granted: true }) },
      user: { findMany: jest.fn().mockResolvedValue(makeEligibleUsers()) },
    };
    const prisma = {
      exclusiveConnection: {
        findUnique: jest.fn().mockResolvedValue({
          id: CONN_ID,
          userAId: USER_A,
          userBId: USER_B,
          status: 'ACTIVE',
        }),
      },
      $transaction: jest.fn((fn: (client: typeof tx) => unknown) => fn(tx)),
    };
    const audit = { record: jest.fn().mockResolvedValue(undefined) };

    // Provider disabled -> 503
    const svcDisabled = new MeetingsService(
      prisma as never,
      audit as never,
      makeVerificationMock({
        hasTrustedAdultAgeVerification: jest.fn().mockResolvedValue(false),
        isAgeVerificationProviderAvailable: jest.fn().mockReturnValue(false),
      }) as never,
      makeConfig(),
    );
    await expect(
      svcDisabled.createMeetingRequest(
        USER_A,
        { exclusiveConnectionId: CONN_ID, meetingType: 'COFFEE_OR_TEA' },
        '127.0.0.1',
        NOW,
      ),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);

    // Provider enabled but peer lacks trusted age verification -> 409
    const verifOneMissing = makeVerificationMock({
      hasTrustedAdultAgeVerification: jest
        .fn()
        .mockResolvedValueOnce(true)
        .mockResolvedValueOnce(false),
      isAgeVerificationProviderAvailable: jest.fn().mockReturnValue(true),
    });
    const svcMissingPeer = new MeetingsService(
      prisma as never,
      audit as never,
      verifOneMissing as never,
      makeConfig(),
    );
    await expect(
      svcMissingPeer.createMeetingRequest(
        USER_A,
        { exclusiveConnectionId: CONN_ID, meetingType: 'COFFEE_OR_TEA' },
        '127.0.0.1',
        NOW,
      ),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('requires trusted adult verification for both participants during acceptMeeting', async () => {
    const tx = {
      $executeRaw: jest.fn().mockResolvedValue(1),
      $queryRaw: jest.fn().mockResolvedValue([
        {
          id: MEETING_ID,
          exclusive_connection_id: CONN_ID,
          user_a_id: USER_A,
          user_b_id: USER_B,
          initiator_user_id: USER_A,
          recipient_user_id: USER_B,
          status: 'PENDING',
          meeting_type: 'COFFEE_OR_TEA',
          proposed_time: null,
          proposed_venue_label: null,
          user_a_confirmed_at: null,
          user_b_confirmed_at: null,
          expires_at: FUTURE,
        },
      ]),
      userBlock: { findFirst: jest.fn().mockResolvedValue(null) },
      exclusiveConnection: { findUnique: jest.fn().mockResolvedValue({ status: 'ACTIVE' }) },
      user: { findMany: jest.fn().mockResolvedValue(makeEligibleUsers()) },
    };
    const prisma = {
      meetingRequest: {
        findUnique: jest.fn().mockResolvedValue({ userAId: USER_A, userBId: USER_B }),
      },
      $transaction: jest.fn((fn: (client: typeof tx) => unknown) => fn(tx)),
    };
    const audit = { record: jest.fn().mockResolvedValue(undefined) };
    const service = new MeetingsService(
      prisma as never,
      audit as never,
      makeVerificationMock({
        hasTrustedAdultAgeVerification: jest.fn().mockResolvedValue(false),
        isAgeVerificationProviderAvailable: jest.fn().mockReturnValue(true),
      }) as never,
      makeConfig(),
    );

    await expect(
      service.acceptMeeting(USER_B, MEETING_ID, '127.0.0.1', NOW),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('returns 503 for location sharing when disabled and requires active consent', async () => {
    const prisma = {
      meetingRequest: {
        findUnique: jest.fn().mockResolvedValue({
          id: MEETING_ID,
          userAId: USER_A,
          userBId: USER_B,
          status: 'SCHEDULED',
        }),
      },
      userConsent: {
        findFirst: jest.fn().mockResolvedValueOnce(null).mockResolvedValueOnce({ granted: true }),
      },
    };
    const audit = { record: jest.fn().mockResolvedValue(undefined) };
    const service = new MeetingsService(
      prisma as never,
      audit as never,
      makeVerificationMock() as never,
      makeConfig(),
    );

    await expect(
      service.shareLocation(USER_A, MEETING_ID, { approxLabel: 'City Park', durationMinutes: 60 }),
    ).rejects.toBeInstanceOf(BadRequestException);

    await expect(
      service.shareLocation(USER_A, MEETING_ID, { approxLabel: 'City Park', durationMinutes: 60 }),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it('logs manual emergency contact notification honestly as NOT_SENT_PROVIDER_DISABLED', async () => {
    const prisma = {
      meetingRequest: {
        findUnique: jest
          .fn()
          .mockResolvedValue({ id: MEETING_ID, userAId: USER_A, userBId: USER_B }),
      },
      emergencyContact: {
        findFirst: jest.fn().mockResolvedValue({ id: CONTACT_ID }),
      },
      userConsent: {
        findFirst: jest.fn().mockResolvedValue({ granted: true }),
      },
      safetyCheckInEvent: {
        create: jest.fn().mockResolvedValue({ id: 'evt-1', recordedAt: NOW }),
      },
    };
    const audit = { record: jest.fn().mockResolvedValue(undefined) };
    const service = new MeetingsService(
      prisma as never,
      audit as never,
      makeVerificationMock() as never,
      makeConfig(),
    );

    const res = await service.requestContactNotification(
      USER_A,
      MEETING_ID,
      { emergencyContactId: CONTACT_ID, confirmManualAuthorization: true },
      '127.0.0.1',
      NOW,
    );
    expect(res.deliveryStatus).toBe('NOT_SENT_PROVIDER_DISABLED');
    expect(res.eventType).toBe('CONTACT_NOTIFICATION_REQUESTED');
    expect(res.message).toMatch(/NO external SMS or email was sent/i);
  });
});
