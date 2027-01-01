export const AI_PROVIDERS = Symbol('AI_PROVIDERS');

export type AiGenerationPurpose = 'PERSONALITY_REFLECTION' | 'MATCHING_EXPLANATION';

export interface AiGenerationRequest {
  readonly purpose: AiGenerationPurpose;
  readonly promptVersion: string;
  /** Static, server-owned instructions. Never concatenate user data into this field. */
  readonly systemInstruction: string;
  /** Minimal, non-identifying JSON string payload treated strictly as untrusted data. */
  readonly untrustedDataPayload: string;
  readonly maxOutputChars: number;
  readonly timeoutMs: number;
  readonly signal: AbortSignal;
}

export interface AiGenerationResult {
  readonly rawText: string;
  readonly providerId: string;
  readonly model: string;
}

export type AiProviderErrorCode =
  'TIMEOUT' | 'RATE_LIMITED' | 'AUTH_FAILED' | 'UNAVAILABLE' | 'INVALID_RESPONSE';

/**
 * Safe error wrapper carrying only a categorized code.
 * Never embeds provider credentials, raw prompts, raw responses, or stack traces.
 */
export class AiProviderError extends Error {
  constructor(
    public readonly code: AiProviderErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'AiProviderError';
  }
}

/**
 * Vendor-independent interface for future approved AI providers.
 * - Providers receive NO tools, NO application actions, and NO database access.
 * - Output MUST be strictly structured JSON validated server-side before returning.
 */
export interface AiProvider {
  readonly id: string;
  readonly model: string;
  readonly isExternal: boolean;
  isConfigured(): boolean;
  generateStructuredJson(request: AiGenerationRequest): Promise<AiGenerationResult>;
}

/**
 * Executes an async provider call with a strict AbortController timeout.
 * Always clears the timer and unrefs it so shutdown/tests never hang.
 */
export async function executeWithAbortTimeout<T>(
  timeoutMs: number,
  fn: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  const controller = new AbortController();
  let timer: NodeJS.Timeout | undefined;

  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new AiProviderError('TIMEOUT', 'AI provider request timed out'));
      controller.abort();
    }, timeoutMs);
    timer.unref();
  });

  try {
    return await Promise.race([fn(controller.signal), timeoutPromise]);
  } finally {
    if (timer) {
      clearTimeout(timer);
    }
  }
}
