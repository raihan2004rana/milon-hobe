import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHmac, timingSafeEqual } from 'crypto';
import type { VerificationProviderAvailabilityDto, VerificationType } from '@milon-hobe/shared';
import type { VerificationProviderAdapter } from './verification-provider.interface';

const WEBHOOK_REPLAY_WINDOW_SECONDS = 300;

@Injectable()
export class VerificationProviderRegistry {
  private readonly identityEnabled: boolean;
  private readonly ageEnabled: boolean;
  private readonly livenessEnabled: boolean;
  private readonly providerId: string;
  private readonly webhookSecret: string | undefined;
  private readonly timeoutMs: number;
  private readonly adapters = new Map<string, VerificationProviderAdapter>();

  constructor(config: ConfigService) {
    this.identityEnabled = config.get<boolean>('IDENTITY_VERIFICATION_ENABLED') ?? false;
    this.ageEnabled = config.get<boolean>('AGE_VERIFICATION_ENABLED') ?? false;
    this.livenessEnabled = config.get<boolean>('LIVENESS_VERIFICATION_ENABLED') ?? false;
    this.providerId = (
      config.get<string>('IDENTITY_VERIFICATION_PROVIDER') ?? 'none'
    ).toLowerCase();
    this.webhookSecret = config.get<string>('VERIFICATION_WEBHOOK_SECRET');
    this.timeoutMs = config.get<number>('VERIFICATION_TIMEOUT_MS') ?? 5_000;
  }

  getTimeoutMs(): number {
    return this.timeoutMs;
  }

  getConfiguredProviderId(): string {
    return this.providerId;
  }

  registerAdapter(adapter: VerificationProviderAdapter): void {
    this.adapters.set(adapter.providerId.toLowerCase(), adapter);
  }

  getAvailability(): VerificationProviderAvailabilityDto {
    const adapter = this.providerId !== 'none' ? this.adapters.get(this.providerId) : undefined;
    const providerConfigured = Boolean(adapter);
    const anyEnabled = this.identityEnabled || this.ageEnabled || this.livenessEnabled;

    if (!anyEnabled || !providerConfigured) {
      return {
        identityVerificationEnabled: false,
        ageVerificationEnabled: false,
        livenessVerificationEnabled: false,
        providerConfigured: false,
        message:
          'External identity and age verification are currently unavailable because no verification provider is configured. Your account remains unverified until a real provider is enabled.',
      };
    }

    return {
      identityVerificationEnabled:
        this.identityEnabled && adapter!.supports.includes('IDENTITY_VERIFICATION'),
      ageVerificationEnabled:
        this.ageEnabled && adapter!.supports.includes('ADULT_AGE_VERIFICATION'),
      livenessVerificationEnabled:
        this.livenessEnabled && adapter!.supports.includes('OPTIONAL_SELFIE_LIVENESS_VERIFICATION'),
      providerConfigured: true,
      message: 'External verification provider is active.',
    };
  }

  resolveAdapter(verificationType: VerificationType): VerificationProviderAdapter | null {
    const availability = this.getAvailability();
    if (!availability.providerConfigured) {
      return null;
    }
    if (verificationType === 'IDENTITY_VERIFICATION' && !availability.identityVerificationEnabled) {
      return null;
    }
    if (verificationType === 'ADULT_AGE_VERIFICATION' && !availability.ageVerificationEnabled) {
      return null;
    }
    if (
      verificationType === 'OPTIONAL_SELFIE_LIVENESS_VERIFICATION' &&
      !availability.livenessVerificationEnabled
    ) {
      return null;
    }
    return this.adapters.get(this.providerId) ?? null;
  }

  verifyWebhookSignature(params: {
    providerId: string;
    timestampHeader: string | undefined;
    signatureHeader: string | undefined;
    rawPayload: string;
    nowMs?: number;
  }): boolean {
    if (!this.webhookSecret || this.providerId === 'none') {
      return false;
    }
    if (params.providerId.trim().toLowerCase() !== this.providerId) {
      return false;
    }
    if (!params.timestampHeader || !params.signatureHeader) {
      return false;
    }

    const parsedTs = Number(params.timestampHeader);
    if (!Number.isFinite(parsedTs) || !Number.isInteger(parsedTs)) {
      return false;
    }

    const nowSec = Math.floor((params.nowMs ?? Date.now()) / 1000);
    if (Math.abs(nowSec - parsedTs) > WEBHOOK_REPLAY_WINDOW_SECONDS) {
      return false;
    }

    const expectedHex = createHmac('sha256', this.webhookSecret)
      .update(`${parsedTs}.${params.rawPayload}`)
      .digest('hex');

    const providedHex = params.signatureHeader
      .replace(/^sha256=/i, '')
      .trim()
      .toLowerCase();
    if (!/^[a-f0-9]{64}$/.test(providedHex)) {
      return false;
    }

    const expectedBuf = Buffer.from(expectedHex, 'hex');
    const providedBuf = Buffer.from(providedHex, 'hex');
    if (expectedBuf.length !== providedBuf.length) {
      return false;
    }

    return timingSafeEqual(expectedBuf, providedBuf);
  }
}
