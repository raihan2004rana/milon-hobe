import {
  CancelMatchingQueueResponseSchema,
  JoinMatchingQueueResponseSchema,
  MatchingHistoryResponseSchema,
  MatchingPeerCardSchema,
  MatchingStatusResponseSchema,
  type CancelMatchingQueueResponse,
  type JoinMatchingQueueResponse,
  type MatchingHistoryResponse,
  type MatchingPeerCard,
  type MatchingStatusResponse,
} from '@milon-hobe/shared';
import { ApiClientError } from '../../lib/api-client';

export type DiscoverState = MatchingStatusResponse['state'];

export interface WorkspaceFeedback {
  kind: 'success' | 'error';
  message: string;
  /**
   * Lifecycle state this success message belongs to. Automatically cleared when
   * matching advances out of this state so obsolete banners never linger.
   */
  forState?: DiscoverState;
}

/**
 * Returns whether transient feedback should be cleared on a matching state transition.
 * Genuine error banners stay visible until dismissed/replaced by the next user action.
 */
export function shouldClearFeedbackOnTransition(
  nextState: DiscoverState,
  feedback: WorkspaceFeedback | null,
): boolean {
  if (!feedback || feedback.kind === 'error') {
    return false;
  }
  return feedback.forState !== undefined && feedback.forState !== nextState;
}

export interface DiscoverNavItem {
  href: string;
  label: string;
}

/**
 * Extracts safe 1-2 character uppercase initials from displayName without external services.
 */
export function getPeerInitials(displayName: string): string {
  const cleaned = displayName.trim();
  if (!cleaned) {
    return '?';
  }
  const parts = cleaned.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0]!.charAt(0)}${parts[1]!.charAt(0)}`.toUpperCase();
  }
  return cleaned.slice(0, 2).toUpperCase();
}

/**
 * Strictly validates peer card payloads against the shared public-safe allowlist schema.
 * Rejects any unexpected private field (userId, email, DOB, genderIdentity, sexualOrientation).
 */
export function pickSafePeerCard(raw: unknown): MatchingPeerCard | null {
  const parsed = MatchingPeerCardSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

/**
 * Validates matching status payloads against the shared discriminated union contract.
 */
export function parseMatchingStatus(raw: unknown): MatchingStatusResponse {
  const parsed = MatchingStatusResponseSchema.safeParse(raw);
  if (!parsed.success) {
    throw new Error('Received an unexpected matching status format.');
  }
  return parsed.data;
}

/**
 * Validates POST /matching/queue payloads against the shared response contract.
 */
export function parseJoinQueueResponse(raw: unknown): JoinMatchingQueueResponse {
  const parsed = JoinMatchingQueueResponseSchema.safeParse(raw);
  if (!parsed.success) {
    throw new Error('Received an unexpected queue response format.');
  }
  return parsed.data;
}

/**
 * Validates DELETE /matching/queue payloads against the shared response contract.
 */
export function parseCancelQueueResponse(raw: unknown): CancelMatchingQueueResponse {
  const parsed = CancelMatchingQueueResponseSchema.safeParse(raw);
  if (!parsed.success) {
    throw new Error('Received an unexpected cancellation response format.');
  }
  return parsed.data;
}

/**
 * Validates matching history payloads against the shared response contract.
 */
export function parseMatchingHistory(raw: unknown): MatchingHistoryResponse {
  const parsed = MatchingHistoryResponseSchema.safeParse(raw);
  if (!parsed.success) {
    throw new Error('Received an unexpected matching history format.');
  }
  return parsed.data;
}

/**
 * Returns remaining countdown text (mm:ss) or null when already expired / invalid.
 */
export function formatRemainingSeconds(
  expiresAtIso: string,
  nowMs: number = Date.now(),
): string | null {
  const targetMs = Date.parse(expiresAtIso);
  if (Number.isNaN(targetMs)) {
    return null;
  }
  const remainingSec = Math.max(0, Math.floor((targetMs - nowMs) / 1000));
  if (remainingSec === 0) {
    return '0:00';
  }
  const mins = Math.floor(remainingSec / 60);
  const secs = remainingSec % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

/**
 * Formats an ISO timestamp into a concise, deterministic UTC date/time label.
 */
export function formatHistoryTimestamp(isoString: string): string {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) {
    return 'Unknown time';
  }
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(date);
}

/**
 * Determines whether background polling should run for the current state and tab visibility.
 */
export function shouldPollMatchingStatus(state: DiscoverState, isTabVisible: boolean): boolean {
  if (!isTabVisible) {
    return false;
  }
  return state !== 'IDLE';
}

/**
 * Returns restrained adaptive polling interval in milliseconds per lifecycle state.
 */
export function getPollIntervalMs(state: DiscoverState): number {
  switch (state) {
    case 'MATCH_FOUND':
    case 'ACCEPTED':
      return 3_000;
    case 'WAITING':
      return 5_000;
    case 'ACTIVE':
      return 10_000;
    default:
      return 0;
  }
}

/**
 * Guards async refresh responses so stale out-of-order responses never overwrite newer state.
 */
export function isLatestRequestSequence(responseSeq: number, currentSeq: number): boolean {
  return responseSeq === currentSeq;
}

const ELIGIBILITY_ERROR_MESSAGES: Record<string, string> = {
  RANDOM_MATCHING_DISABLED:
    'Random matching is turned off. Enable it in Preferences before starting.',
  EMAIL_UNVERIFIED: 'Please verify your email address before joining random matching.',
  ONBOARDING_INCOMPLETE: 'Please complete your profile onboarding before joining random matching.',
  REQUIRED_CONSENT_MISSING: 'Please review and accept the required privacy and age consents first.',
  UNDERAGE: 'Random matching is available only to verified 18+ members.',
  ACCOUNT_INACTIVE: 'Your account is not currently eligible for random matching.',
  ACTIVE_MATCH_SLOT_EXISTS: 'You already have an active matching session.',
};

/**
 * Maps HTTP/API errors into safe, actionable user messages without leaking server internals.
 */
export function describeApiError(error: unknown): string {
  if (error instanceof ApiClientError) {
    switch (error.statusCode) {
      case 401:
        return 'Your session has expired. Please sign in again to continue.';
      case 403: {
        const prefix = 'User is not eligible for matching: ';
        if (error.message.startsWith(prefix)) {
          const code = error.message.slice(prefix.length).trim();
          return (
            ELIGIBILITY_ERROR_MESSAGES[code] ??
            'Your account is not currently eligible for random matching.'
          );
        }
        return 'Security verification failed. Please refresh the page and try again.';
      }
      case 404:
        return 'This matching session is no longer available.';
      case 409:
        return error.message || 'This matching state changed. Status has been refreshed.';
      case 429:
        return 'Too many requests. Please wait a moment and try again.';
      default:
        return error.statusCode >= 500
          ? 'The matching service is temporarily unavailable. Please try again shortly.'
          : error.message;
    }
  }
  return 'Unable to reach the server. Check your connection and try again.';
}

/**
 * Builds only functional navigation destinations backed by implemented routes.
 */
export function buildDiscoverNavItems(handle?: string | null): DiscoverNavItem[] {
  const items: DiscoverNavItem[] = [
    { href: '/discover', label: 'Discover' },
    { href: '/connections', label: 'Connections' },
    { href: '/assessment', label: 'Assessment' },
    { href: '/discover#matching-history', label: 'History' },
    { href: '/settings/preferences', label: 'Preferences' },
  ];
  if (handle && handle.trim().length > 0) {
    items.push({ href: `/u/${encodeURIComponent(handle)}`, label: 'My profile' });
  }
  return items;
}
