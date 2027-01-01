import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { createHmac } from 'crypto';
import type { ConfigService } from '@nestjs/config';
import type { VerificationProviderAdapter } from './verification-provider.interface';
import { VerificationProviderRegistry } from './verification-provider.registry';
import {
  computeProviderAttestationHash,
  hasValidProviderAttestation,
  VerificationService,
} from './verification.service';

const USER_ID = '11111111-1111-4111-8111-111111111111';
const REVIEWER_ID = '22222222-2222-4222-8222-222222222222';
const REQ_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const NOW = new Date('2027-01-01T12:00:00.000Z');
const FUTURE = new Date('2027-02-01T12:00:00.000Z');
const PAST = new Date('2026-12-01T12:00:00.000Z');

function makeConfig(overrides: Record<string, unknown> = {}): ConfigService {
  const map: Record<string, unknown> = {
    IDENTITY_VERIFICATION_ENABLED: false,
    AGE_VERIFICATION_ENABLED: false,
    LIVENESS_VERIFICATION_ENABLED: false,
    IDENTITY_VERIFICATION_PROVIDER: 'none',
    VERIFICATION_TIMEOUT_MS: 5000,
    ...overrides,
  };
  return { get: (k: string) => map[k] } as unknown as ConfigService;
}

function makeFakeAdapter(providerId = 'acme'): VerificationProviderAdapter {
  return {
    providerId,
    supports: ['ADULT_AGE_VERIFICATION', 'IDENTITY_VERIFICATION'],
    startVerification: jest.fn().mockResolvedValue({
      providerId,
      providerRef: 'prov-ref-1',
      status: 'IN_REVIEW',
    }),
  };
}

function makeAttestedRow(overrides: Record<string, unknown> = {}) {
  const base = {
    id: REQ_ID,
    userId: USER_ID,
    verificationType: 'IDENTITY_VERIFICATION' as const,
    status: 'IN_REVIEW',
    providerId: 'acme',
    providerRef: 'prov-ref-1',
    providerVerifiedAt: NOW,
    verifiedAt: NOW,
    expiresAt: FUTURE,
    revokedAt: null,
    ...overrides,
  };
  const hash =
    overrides['providerAttestationHash'] !== undefined
      ? (overrides['providerAttestationHash'] as string | null)
      : computeProviderAttestationHash({
          requestId: base.id,
          userId: base.userId,
          verificationType: base.verificationType,
          providerId: base.providerId ?? '',
          providerRef: base.providerRef ?? '',
          providerVerifiedAt: base.providerVerifiedAt ?? NOW,
        });
  return { ...base, providerAttestationHash: hash };
}

function makeReviewHarness(
  existingRow: Record<string, unknown>,
  registry: VerificationProviderRegistry,
) {
  const tx = {
    verificationRequest: {
      findUnique: jest.fn().mockResolvedValue(existingRow),
      update: jest.fn().mockResolvedValue({
        id: REQ_ID,
        verificationType: existingRow['verificationType'] ?? 'IDENTITY_VERIFICATION',
        status: 'VERIFIED',
        rejectionReasonCategory: null,
        verifiedAt: NOW,
        expiresAt: FUTURE,
        cancelledAt: null,
        createdAt: NOW,
        updatedAt: NOW,
      }),
    },
  };
  const prisma = {
    $transaction: jest.fn((fn: (client: typeof tx) => unknown) => fn(tx)),
  };
  const audit = { record: jest.fn().mockResolvedValue(undefined) };
  const service = new VerificationService(prisma as never, registry, audit as never);
  return { service, tx, audit };
}

describe('VerificationModule trust-boundary hardening', () => {
  it('returns honest disabled availability by default', () => {
    const registry = new VerificationProviderRegistry(makeConfig());
    const availability = registry.getAvailability();
    expect(availability.providerConfigured).toBe(false);
    expect(availability.identityVerificationEnabled).toBe(false);
    expect(availability.ageVerificationEnabled).toBe(false);
    expect(availability.livenessVerificationEnabled).toBe(false);
  });

  it('requires active consent and returns 503 when provider is unconfigured', async () => {
    const prisma = {
      userConsent: {
        findFirst: jest.fn().mockResolvedValueOnce(null).mockResolvedValueOnce({ granted: true }),
      },
      verificationRequest: { findFirst: jest.fn() },
    };
    const audit = { record: jest.fn().mockResolvedValue(undefined) };
    const registry = new VerificationProviderRegistry(makeConfig());
    const service = new VerificationService(prisma as never, registry, audit as never);

    await expect(service.createRequest(USER_ID, 'IDENTITY_VERIFICATION')).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await expect(service.createRequest(USER_ID, 'IDENTITY_VERIFICATION')).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'VERIFICATION_PROVIDER_UNAVAILABLE' }),
    );
  });

  it('rejects providerless VERIFIED approval with 503 when provider is disabled/unregistered', async () => {
    const registry = new VerificationProviderRegistry(makeConfig());
    const { service, tx } = makeReviewHarness(
      makeAttestedRow({
        providerId: null,
        providerRef: null,
        providerVerifiedAt: null,
        providerAttestationHash: null,
      }),
      registry,
    );

    await expect(
      service.reviewVerification(REVIEWER_ID, REQ_ID, { decision: 'VERIFIED' }, '127.0.0.1', NOW),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(tx.verificationRequest.update).not.toHaveBeenCalled();

    // Enabled config flag without registered adapter must also fail closed with 503.
    const unregisteredRegistry = new VerificationProviderRegistry(
      makeConfig({ IDENTITY_VERIFICATION_ENABLED: true, IDENTITY_VERIFICATION_PROVIDER: 'acme' }),
    );
    const h2 = makeReviewHarness(makeAttestedRow(), unregisteredRegistry);
    await expect(
      h2.service.reviewVerification(
        REVIEWER_ID,
        REQ_ID,
        { decision: 'VERIFIED' },
        '127.0.0.1',
        NOW,
      ),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it('rejects missing providerId, missing providerRef, mismatched providerId, missing attestation, invalid hash, and expired requests with 409', async () => {
    const registry = new VerificationProviderRegistry(
      makeConfig({ IDENTITY_VERIFICATION_ENABLED: true, IDENTITY_VERIFICATION_PROVIDER: 'acme' }),
    );
    registry.registerAdapter(makeFakeAdapter('acme'));

    const cases = [
      { label: 'missing providerId', row: makeAttestedRow({ providerId: null }) },
      { label: 'missing providerRef', row: makeAttestedRow({ providerRef: null }) },
      { label: 'mismatched providerId', row: makeAttestedRow({ providerId: 'other_provider' }) },
      {
        label: 'non-null ref without providerVerifiedAt',
        row: makeAttestedRow({ providerVerifiedAt: null, providerAttestationHash: null }),
      },
      {
        label: 'tampered attestation hash',
        row: makeAttestedRow({ providerAttestationHash: 'a'.repeat(64) }),
      },
      {
        label: 'expired request',
        row: makeAttestedRow({ expiresAt: PAST }),
      },
      {
        label: 'revoked request',
        row: makeAttestedRow({ revokedAt: NOW }),
      },
    ];

    for (const c of cases) {
      const { service, tx } = makeReviewHarness(c.row, registry);
      await expect(
        service.reviewVerification(REVIEWER_ID, REQ_ID, { decision: 'VERIFIED' }, '127.0.0.1', NOW),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(tx.verificationRequest.update).not.toHaveBeenCalled();
    }
  });

  it('permits valid provider-attested VERIFIED approval, rejection, and resubmission; forbids self-review', async () => {
    const registry = new VerificationProviderRegistry(
      makeConfig({ IDENTITY_VERIFICATION_ENABLED: true, IDENTITY_VERIFICATION_PROVIDER: 'acme' }),
    );
    registry.registerAdapter(makeFakeAdapter('acme'));

    // Self-review forbidden
    const selfHarness = makeReviewHarness(makeAttestedRow(), registry);
    await expect(
      selfHarness.service.reviewVerification(
        USER_ID,
        REQ_ID,
        { decision: 'VERIFIED' },
        '127.0.0.1',
        NOW,
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);

    // Valid provider-attested approval succeeds
    const validHarness = makeReviewHarness(makeAttestedRow(), registry);
    const approved = await validHarness.service.reviewVerification(
      REVIEWER_ID,
      REQ_ID,
      { decision: 'VERIFIED' },
      '127.0.0.1',
      NOW,
    );
    expect(approved.status).toBe('VERIFIED');

    // Rejection & resubmission still work even when provider is disabled
    const disabledRegistry = new VerificationProviderRegistry(makeConfig());
    const rejectHarness = makeReviewHarness(
      makeAttestedRow({
        providerId: null,
        providerRef: null,
        providerVerifiedAt: null,
        providerAttestationHash: null,
      }),
      disabledRegistry,
    );
    rejectHarness.tx.verificationRequest.update.mockResolvedValueOnce({
      id: REQ_ID,
      verificationType: 'IDENTITY_VERIFICATION',
      status: 'REJECTED',
      rejectionReasonCategory: 'DOCUMENT_UNREADABLE',
      verifiedAt: null,
      expiresAt: null,
      cancelledAt: null,
      createdAt: NOW,
      updatedAt: NOW,
    });
    const rejected = await rejectHarness.service.reviewVerification(
      REVIEWER_ID,
      REQ_ID,
      { decision: 'REJECTED', rejectionReasonCategory: 'DOCUMENT_UNREADABLE' },
      '127.0.0.1',
      NOW,
    );
    expect(rejected.status).toBe('REJECTED');

    rejectHarness.tx.verificationRequest.update.mockResolvedValueOnce({
      id: REQ_ID,
      verificationType: 'IDENTITY_VERIFICATION',
      status: 'REQUIRES_RESUBMISSION',
      rejectionReasonCategory: 'DOCUMENT_UNREADABLE',
      verifiedAt: null,
      expiresAt: null,
      cancelledAt: null,
      createdAt: NOW,
      updatedAt: NOW,
    });
    const resub = await rejectHarness.service.reviewVerification(
      REVIEWER_ID,
      REQ_ID,
      { decision: 'REQUIRES_RESUBMISSION', rejectionReasonCategory: 'DOCUMENT_UNREADABLE' },
      '127.0.0.1',
      NOW,
    );
    expect(resub.status).toBe('REQUIRES_RESUBMISSION');
  });

  it('verifies HMAC-SHA256 webhook signature, replay window, and rejects unauthenticated callbacks', async () => {
    const secret = 'test_webhook_secret_at_least_16_chars';
    const registry = new VerificationProviderRegistry(
      makeConfig({
        IDENTITY_VERIFICATION_ENABLED: true,
        IDENTITY_VERIFICATION_PROVIDER: 'acme',
        VERIFICATION_WEBHOOK_SECRET: secret,
      }),
    );
    registry.registerAdapter(makeFakeAdapter('acme'));
    const payload = JSON.stringify({ providerRef: 'prov-ref-1', outcome: 'VERIFIED' });
    const ts = Math.floor(NOW.getTime() / 1000);
    const sig = createHmac('sha256', secret).update(`${ts}.${payload}`).digest('hex');

    expect(
      registry.verifyWebhookSignature({
        providerId: 'acme',
        timestampHeader: String(ts),
        signatureHeader: `sha256=${sig}`,
        rawPayload: payload,
        nowMs: NOW.getTime(),
      }),
    ).toBe(true);

    expect(
      registry.verifyWebhookSignature({
        providerId: 'acme',
        timestampHeader: String(ts - 600),
        signatureHeader: `sha256=${sig}`,
        rawPayload: payload,
        nowMs: NOW.getTime(),
      }),
    ).toBe(false);

    const { service } = makeReviewHarness(makeAttestedRow(), registry);
    await expect(
      service.handleWebhookCallback({
        providerId: 'acme',
        timestampHeader: String(ts),
        signatureHeader: `sha256=${'0'.repeat(64)}`,
        rawPayload: payload,
        body: { providerRef: 'prov-ref-1', outcome: 'VERIFIED' },
        now: NOW,
      }),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('resolves latest status independently per type even with >30 mixed records and rejects expired/unattested age rows', async () => {
    const validAgeRow = makeAttestedRow({
      id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      verificationType: 'ADULT_AGE_VERIFICATION',
      status: 'VERIFIED',
      expiresAt: FUTURE,
    });
    const identityRow = makeAttestedRow({
      id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
      verificationType: 'IDENTITY_VERIFICATION',
      status: 'PENDING',
    });
    const prisma = {
      user: {
        findUnique: jest.fn().mockResolvedValue({
          accountStatus: 'ACTIVE',
          deletedAt: null,
          privateAttributes: { dateOfBirth: new Date('1995-03-15T00:00:00.000Z') },
        }),
      },
      verificationRequest: {
        findMany: jest
          .fn()
          // First call: distinct latestPerType query (not limited by take:30)
          .mockResolvedValueOnce([validAgeRow, identityRow])
          // Second call: history query (30 newer non-age rows)
          .mockResolvedValueOnce(
            Array.from({ length: 30 }, (_, i) => ({
              id: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
              verificationType: 'IDENTITY_VERIFICATION',
              status: 'CANCELLED',
              rejectionReasonCategory: null,
              verifiedAt: null,
              expiresAt: null,
              cancelledAt: NOW,
              createdAt: NOW,
              updatedAt: NOW,
            })),
          ),
      },
    };
    const registry = new VerificationProviderRegistry(makeConfig());
    const audit = { record: jest.fn().mockResolvedValue(undefined) };
    const service = new VerificationService(prisma as never, registry, audit as never);

    const overview = await service.getOverview(USER_ID, NOW);
    expect(overview.adultEligibilityStatus).toBe('TRUSTED_VERIFIED');
    expect(overview.ageStatus).toBe('VERIFIED');
    expect(overview.identityStatus).toBe('PENDING');
    expect(overview.livenessStatus).toBe('NOT_STARTED');
    expect(overview.requests).toHaveLength(30);

    // Expired age verification cannot grant TRUSTED_VERIFIED
    expect(
      hasValidProviderAttestation(
        makeAttestedRow({ verificationType: 'ADULT_AGE_VERIFICATION', providerRef: null }),
        NOW,
      ),
    ).toBe(false);

    prisma.verificationRequest.findMany
      .mockResolvedValueOnce([
        makeAttestedRow({
          id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
          verificationType: 'ADULT_AGE_VERIFICATION',
          status: 'VERIFIED',
          expiresAt: PAST,
        }),
      ])
      .mockResolvedValueOnce([]);
    const expiredOverview = await service.getOverview(USER_ID, NOW);
    expect(expiredOverview.ageStatus).toBe('EXPIRED');
    expect(expiredOverview.adultEligibilityStatus).toBe('SELF_DECLARED_UNVERIFIED');
  });
});
