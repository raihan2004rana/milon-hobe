import { Inject, Injectable, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AI_INSIGHT_LIMITS } from '@milon-hobe/shared';
import { AI_PROVIDERS, type AiProvider } from './ai-provider.interface';

export interface AiRuntimeConfig {
  readonly enabled: boolean;
  readonly providerId: string;
  readonly timeoutMs: number;
  readonly maxInputChars: number;
  readonly maxOutputChars: number;
}

export interface AiAvailabilitySnapshot {
  readonly enabled: boolean;
  readonly providerConfigured: boolean;
  readonly mode: 'EXTERNAL' | 'FALLBACK_ONLY';
}

/**
 * Resolves the active approved AI provider strictly from environment config.
 * Default runtime state has AI_INSIGHTS_ENABLED=false and AI_PROVIDER=none,
 * with zero external SDKs registered. Never exposes API keys or internal URLs.
 */
@Injectable()
export class AiProviderRegistry {
  private readonly providerMap = new Map<string, AiProvider>();

  constructor(
    private readonly config: ConfigService,
    @Optional() @Inject(AI_PROVIDERS) providers?: readonly AiProvider[],
  ) {
    for (const provider of providers ?? []) {
      const key = provider.id.trim().toLowerCase();
      if (key.length > 0 && key !== 'none') {
        this.providerMap.set(key, provider);
      }
    }
  }

  getRuntimeConfig(): AiRuntimeConfig {
    const enabled = this.config.get<boolean>('AI_INSIGHTS_ENABLED') ?? false;
    const providerId = (this.config.get<string>('AI_PROVIDER') ?? 'none').trim().toLowerCase();
    const timeoutMs = this.config.get<number>('AI_TIMEOUT_MS') ?? 5_000;
    const maxInputChars =
      this.config.get<number>('AI_MAX_INPUT_CHARS') ?? AI_INSIGHT_LIMITS.maxInputChars;
    const maxOutputChars =
      this.config.get<number>('AI_MAX_OUTPUT_CHARS') ?? AI_INSIGHT_LIMITS.maxTotalOutputChars;

    return {
      enabled,
      providerId,
      timeoutMs,
      maxInputChars,
      maxOutputChars,
    };
  }

  resolveActiveProvider(): AiProvider | null {
    const runtime = this.getRuntimeConfig();
    if (!runtime.enabled || runtime.providerId === 'none') {
      return null;
    }

    const candidate = this.providerMap.get(runtime.providerId);
    if (!candidate || !candidate.isConfigured()) {
      return null;
    }

    return candidate;
  }

  getAvailabilitySnapshot(): AiAvailabilitySnapshot {
    const runtime = this.getRuntimeConfig();
    const active = this.resolveActiveProvider();
    return {
      enabled: runtime.enabled,
      providerConfigured: active !== null,
      mode: active !== null ? 'EXTERNAL' : 'FALLBACK_ONLY',
    };
  }
}
