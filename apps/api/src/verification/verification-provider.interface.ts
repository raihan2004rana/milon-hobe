import type { VerificationStatus, VerificationType } from '@milon-hobe/shared';

export interface VerificationStartRequest {
  requestId: string;
  userId: string;
  verificationType: VerificationType;
  timeoutMs: number;
}

export interface VerificationStartResult {
  providerId: string;
  providerRef: string;
  status: Extract<VerificationStatus, 'PENDING' | 'IN_REVIEW'>;
}

export interface VerificationWebhookPayload {
  providerRef: string;
  outcome: Extract<
    VerificationStatus,
    'VERIFIED' | 'REJECTED' | 'REQUIRES_RESUBMISSION' | 'EXPIRED'
  >;
  rejectionReasonCategory?: string;
}

export interface VerificationProviderAdapter {
  readonly providerId: string;
  readonly supports: readonly VerificationType[];
  startVerification(input: VerificationStartRequest): Promise<VerificationStartResult>;
}
