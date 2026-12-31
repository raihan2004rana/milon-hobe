export const MATCHING_SESSION_STATUSES = [
  'WAITING',
  'MATCH_FOUND',
  'ACCEPTED',
  'ACTIVE',
  'SKIPPED',
  'DISCONNECTED',
  'EXPIRED',
  'CANCELLED',
] as const;
export type MatchingSessionStatus = (typeof MATCHING_SESSION_STATUSES)[number];

export const NON_TERMINAL_MATCHING_STATUSES = [
  'WAITING',
  'MATCH_FOUND',
  'ACCEPTED',
  'ACTIVE',
] as const;
export type NonTerminalMatchingStatus = (typeof NON_TERMINAL_MATCHING_STATUSES)[number];

export const TERMINAL_MATCHING_STATUSES = [
  'SKIPPED',
  'DISCONNECTED',
  'EXPIRED',
  'CANCELLED',
] as const;
export type TerminalMatchingStatus = (typeof TERMINAL_MATCHING_STATUSES)[number];

export const MATCHING_HISTORY_OUTCOMES = ['SKIPPED', 'DISCONNECTED', 'EXPIRED'] as const;
export type MatchingHistoryOutcome = (typeof MATCHING_HISTORY_OUTCOMES)[number];

export const MATCHING_CLIENT_STATES = ['IDLE', ...MATCHING_SESSION_STATUSES] as const;
export type MatchingClientState = (typeof MATCHING_CLIENT_STATES)[number];

export const MATCHING_END_REASONS = [
  'USER_CANCELLED',
  'MERGED_INTO_MATCH',
  'USER_SKIPPED',
  'USER_DISCONNECTED',
  'USER_BLOCKED',
  'QUEUE_TIMEOUT',
  'ACCEPT_TIMEOUT',
  'ACCOUNT_UNAVAILABLE',
] as const;
export type MatchingEndReason = (typeof MATCHING_END_REASONS)[number];

export const MATCHING_EVENT_TYPES = [
  'ENQUEUED',
  'CANCELLED',
  'MATCH_CREATED',
  'ACCEPTED',
  'SKIPPED',
  'ACTIVATED',
  'DISCONNECTED',
  'EXPIRED',
] as const;
export type MatchingEventType = (typeof MATCHING_EVENT_TYPES)[number];

export const ALLOWED_MATCHING_TRANSITIONS: Record<
  MatchingSessionStatus,
  readonly MatchingSessionStatus[]
> = {
  WAITING: ['MATCH_FOUND', 'CANCELLED', 'EXPIRED'],
  MATCH_FOUND: ['ACCEPTED', 'SKIPPED', 'EXPIRED'],
  ACCEPTED: ['ACTIVE', 'SKIPPED', 'EXPIRED'],
  ACTIVE: ['DISCONNECTED'],
  SKIPPED: [],
  DISCONNECTED: [],
  EXPIRED: [],
  CANCELLED: [],
} as const;

export function isValidMatchingTransition(
  from: MatchingSessionStatus,
  to: MatchingSessionStatus,
): boolean {
  return ALLOWED_MATCHING_TRANSITIONS[from].includes(to);
}

export const MATCHING_DEFAULTS = {
  maxQueueWaitSeconds: 600,
  heartbeatTtlSeconds: 120,
  acceptTimeoutSeconds: 30,
  cooldownSeconds: 3600,
  historyDefaultLimit: 20,
  historyMaxLimit: 50,
} as const;
