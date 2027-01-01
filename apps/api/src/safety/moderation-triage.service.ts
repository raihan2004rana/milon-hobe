import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  suggestDeterministicPriority,
  type SafetyReportCategory,
  type SafetyReportPriority,
} from '@milon-hobe/shared';

export interface TriageSuggestion {
  readonly analysisMode: 'DETERMINISTIC_RULES' | 'AI_ASSISTED';
  readonly suggestedPriority: SafetyReportPriority;
  readonly aiModerationEnabled: boolean;
  readonly note: string;
}

/**
 * Optional, human-in-the-loop triage helper.
 * - AI moderation is DISABLED by default (AI_MODERATION_ENABLED=false) and shares the
 *   existing platform stance of zero unconfigured external provider calls.
 * - NEVER decides guilt, NEVER applies enforcement, and NEVER reads protected attributes
 *   (gender identity, sexual orientation, email, DOB, or personality scores).
 */
@Injectable()
export class ModerationTriageService {
  constructor(private readonly config: ConfigService) {}

  evaluateReportTriage(category: SafetyReportCategory): TriageSuggestion {
    const aiEnabled = this.config.get<boolean>('AI_MODERATION_ENABLED') ?? false;
    const suggestedPriority = suggestDeterministicPriority(category);

    return {
      analysisMode: 'DETERMINISTIC_RULES',
      suggestedPriority,
      aiModerationEnabled: aiEnabled,
      note: aiEnabled
        ? 'No external AI moderation adapter is currently registered; using deterministic category rules for queue prioritization only. Human review is required.'
        : 'AI moderation is disabled by default. Priority is suggested by deterministic category rules only and never constitutes proof or enforcement.',
    };
  }
}
