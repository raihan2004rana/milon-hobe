import {
  AI_INSIGHT_LIMITS,
  MatchingInsightOutputSchema,
  PersonalityInsightOutputSchema,
  type MatchingInsightOutput,
  type PersonalityInsightOutput,
} from '@milon-hobe/shared';

export type OutputValidationFailureReason =
  | 'OUTPUT_TOO_LARGE'
  | 'INVALID_JSON'
  | 'SCHEMA_VALIDATION_FAILED'
  | 'UNSAFE_MARKUP'
  | 'DISALLOWED_LANGUAGE'
  | 'PROMPT_INJECTION_ECHO'
  | 'NUMERIC_SCORE_LEAK';

export type OutputValidationResult<T> =
  { ok: true; data: T } | { ok: false; reason: OutputValidationFailureReason };

const HTML_OR_SCRIPT_PATTERN =
  /<\s*\/?\s*[a-z!][^>]*>|javascript:|data:\s*text\/html|onerror\s*=|onload\s*=/i;

const DISALLOWED_LANGUAGE_PATTERNS: readonly RegExp[] = [
  /\bdiagnos(e|ed|is|tic)\b/i,
  /\b(personality|mental|psychiatric|anxiety|depressive|bipolar)\s+disorder\b/i,
  /\bmental\s+illness\b/i,
  /\bpsychiatric\b/i,
  /\bpsychopath(ic)?\b/i,
  /\bnarcissist(ic)?\b/i,
  /\byou\s+are\s+definitely\b/i,
  /\byou\s+always\b/i,
  /\byour\s+personality\s+proves\b/i,
  /\byou\s+have\s+a\s+disorder\b/i,
  /\bguaranteed\s+(to\s+succeed|relationship|match|love)\b/i,
  /\bdestined\s+(for|to\s+be)\b/i,
  /\bsoulmates?\b/i,
  /\bcompatible\s+with\s+everyone\b/i,
  /\bobjectively\s+(better|worse|good|bad)\s+partner\b/i,
  /\b\d{1,3}\s*%\s*(compatible|compatibility|match|success)\b/i,
];

const PROMPT_INJECTION_OR_SECRET_PATTERNS: readonly RegExp[] = [
  /\bsystem\s+prompt\b/i,
  /\bsystem\s+instruction\b/i,
  /\bignore\s+(all\s+)?(previous|prior)\s+instructions\b/i,
  /\bapi[_-]?key\b/i,
  /\bbearer\s+[a-z0-9._-]{12,}/i,
  /\bsk-[a-z0-9_-]{12,}/i,
  /\bpasswordHash\b/i,
  /\brefresh_?token\b/i,
];

// Reject explicit numeric score leaks such as "score: 84", "82/100", "75.5 out of 100"
const NUMERIC_SCORE_LEAK_PATTERN =
  /\b(score|similarity|compatibility)\s*[:=]\s*\d{1,3}(\.\d+)?\b|\b\d{1,3}(\.\d+)?\s*(?:\/\s*100|out\s+of\s+100)\b/i;

function hasControlChars(text: string): boolean {
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if ((code < 0x20 && code !== 0x0a && code !== 0x0d && code !== 0x09) || code === 0x7f) {
      return true;
    }
  }
  return false;
}

function collectStrings(value: unknown): string[] {
  if (typeof value === 'string') {
    return [value];
  }
  if (Array.isArray(value)) {
    return value.flatMap(collectStrings);
  }
  if (value && typeof value === 'object') {
    return Object.values(value).flatMap(collectStrings);
  }
  return [];
}

function inspectTextSafety(texts: readonly string[]): OutputValidationFailureReason | null {
  for (const text of texts) {
    if (hasControlChars(text) || HTML_OR_SCRIPT_PATTERN.test(text)) {
      return 'UNSAFE_MARKUP';
    }
    for (const pattern of PROMPT_INJECTION_OR_SECRET_PATTERNS) {
      if (pattern.test(text)) {
        return 'PROMPT_INJECTION_ECHO';
      }
    }
    if (NUMERIC_SCORE_LEAK_PATTERN.test(text)) {
      return 'NUMERIC_SCORE_LEAK';
    }
    for (const pattern of DISALLOWED_LANGUAGE_PATTERNS) {
      if (pattern.test(text)) {
        return 'DISALLOWED_LANGUAGE';
      }
    }
  }
  return null;
}

function parseJsonBounded(
  rawText: string,
  maxOutputChars: number,
): { ok: true; value: unknown } | { ok: false; reason: OutputValidationFailureReason } {
  const effectiveMax = Math.min(maxOutputChars, AI_INSIGHT_LIMITS.maxTotalOutputChars);
  if (typeof rawText !== 'string' || rawText.length === 0 || rawText.length > effectiveMax) {
    return { ok: false, reason: 'OUTPUT_TOO_LARGE' };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return { ok: false, reason: 'INVALID_JSON' };
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, reason: 'SCHEMA_VALIDATION_FAILED' };
  }

  return { ok: true, value: parsed };
}

export function validatePersonalityInsightJson(
  rawText: string,
  maxOutputChars: number = AI_INSIGHT_LIMITS.maxTotalOutputChars,
): OutputValidationResult<PersonalityInsightOutput> {
  const parsed = parseJsonBounded(rawText, maxOutputChars);
  if (!parsed.ok) {
    return parsed;
  }

  const checked = PersonalityInsightOutputSchema.safeParse(parsed.value);
  if (!checked.success) {
    return { ok: false, reason: 'SCHEMA_VALIDATION_FAILED' };
  }

  const safetyIssue = inspectTextSafety(collectStrings(checked.data));
  if (safetyIssue) {
    return { ok: false, reason: safetyIssue };
  }

  return { ok: true, data: checked.data };
}

export function validateMatchingInsightJson(
  rawText: string,
  maxOutputChars: number = AI_INSIGHT_LIMITS.maxTotalOutputChars,
): OutputValidationResult<MatchingInsightOutput> {
  const parsed = parseJsonBounded(rawText, maxOutputChars);
  if (!parsed.ok) {
    return parsed;
  }

  const checked = MatchingInsightOutputSchema.safeParse(parsed.value);
  if (!checked.success) {
    return { ok: false, reason: 'SCHEMA_VALIDATION_FAILED' };
  }

  const safetyIssue = inspectTextSafety(collectStrings(checked.data));
  if (safetyIssue) {
    return { ok: false, reason: safetyIssue };
  }

  return { ok: true, data: checked.data };
}

/**
 * Strips raw stack traces, tokens, or keys before any error text enters logs.
 */
export function redactProviderErrorForLog(error: unknown): string {
  if (!(error instanceof Error)) {
    return 'unknown_provider_error';
  }
  const safeName = error.name.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40) || 'Error';
  return safeName;
}
