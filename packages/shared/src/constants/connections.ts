export const EXCLUSIVE_CONNECTION_STATUSES = [
  'PENDING',
  'ACTIVE',
  'DECLINED',
  'CANCELLED',
  'ENDED',
  'EXPIRED',
  'SAFETY_ENDED',
] as const;
export type ExclusiveConnectionStatus = (typeof EXCLUSIVE_CONNECTION_STATUSES)[number];

export const EXCLUSIVE_CONNECTION_ROLES = ['INITIATOR', 'RECIPIENT'] as const;
export type ExclusiveConnectionRole = (typeof EXCLUSIVE_CONNECTION_ROLES)[number];

export const EXCLUSIVE_CONNECTION_CONFIG = {
  invitationTtlDays: 7,
  maxListLimit: 50,
} as const;

/**
 * Validated forward-only state transitions for Exclusive Connections.
 * Terminal states cannot reactivate; starting again requires a new explicit invitation
 * and mutual acceptance from an eligible ACTIVE matching session.
 */
export const VALID_EXCLUSIVE_CONNECTION_TRANSITIONS: Readonly<
  Record<ExclusiveConnectionStatus, readonly ExclusiveConnectionStatus[]>
> = {
  PENDING: ['ACTIVE', 'DECLINED', 'CANCELLED', 'EXPIRED', 'SAFETY_ENDED'],
  ACTIVE: ['ENDED', 'SAFETY_ENDED'],
  DECLINED: [],
  CANCELLED: [],
  ENDED: [],
  EXPIRED: [],
  SAFETY_ENDED: [],
};

export function isValidExclusiveConnectionTransition(
  from: ExclusiveConnectionStatus,
  to: ExclusiveConnectionStatus,
): boolean {
  return VALID_EXCLUSIVE_CONNECTION_TRANSITIONS[from].includes(to);
}

export function isLiveExclusiveConnectionStatus(status: ExclusiveConnectionStatus): boolean {
  return status === 'PENDING' || status === 'ACTIVE';
}

export const EXCLUSIVE_CONNECTION_DISCLAIMER =
  'An Exclusive Connection is a voluntary, mutual platform connection state only. It does not imply romantic commitment, ownership, control over another person, exclusivity outside Milon Hobe, or access to private personal information. Either participant may end it immediately at any time without the other person’s permission.';
