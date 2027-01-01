import { MATCHING_DEFAULTS } from '@milon-hobe/shared';

export const MATCHING_REDIS_NAMESPACE = 'mh:v1:match';
export const MATCH_TICKET_SCHEMA_VERSION = '1';

export const MATCH_QUEUE_CONFIG = {
  ticketTtlSeconds: MATCHING_DEFAULTS.heartbeatTtlSeconds, // 120s
  maxQueueWaitSeconds: MATCHING_DEFAULTS.maxQueueWaitSeconds, // 600s
  acceptTimeoutSeconds: MATCHING_DEFAULTS.acceptTimeoutSeconds, // 30s
  claimLeaseSeconds: 10,
  reservationTerminalTtlSeconds: 300,
  reconcileIntervalMs: 15_000,
  sweeperLockTtlMs: 15_000,
  workerLockTtlMs: 15_000,
  workerCursorTtlSeconds: 300,
  workerCycleBudgetMs: 10_000,
  workerBackoffBaseMs: 1_000,
  workerBackoffMaxMs: 30_000,
  workerShutdownTimeoutMs: 5_000,
  heartbeatDbThrottleMs: 20_000,
  reconcileBatchSize: 100,
  candidateWindowSize: 50,
  maxTxRetries: 3,
  txRetryBaseDelayMs: 50,
} as const;

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function assertValidUuid(value: string, label: string): string {
  if (!UUID_REGEX.test(value)) {
    throw new Error(`Invalid ${label} identifier`);
  }
  return value.toLowerCase();
}

export function canonicalPair(idA: string, idB: string): [string, string] {
  const normA = assertValidUuid(idA, 'userAId');
  const normB = assertValidUuid(idB, 'userBId');
  return normA < normB ? [normA, normB] : [normB, normA];
}

/**
 * Versioned Redis key builders.
 * Only validated UUIDs are ever interpolated into key names.
 */
export const MatchingRedisKeys = {
  queue: (): string => `${MATCHING_REDIS_NAMESPACE}:queue`,
  claiming: (): string => `${MATCHING_REDIS_NAMESPACE}:claiming`,
  ticket: (userId: string): string =>
    `${MATCHING_REDIS_NAMESPACE}:ticket:${assertValidUuid(userId, 'userId')}`,
  reservation: (claimId: string): string =>
    `${MATCHING_REDIS_NAMESPACE}:reservation:${assertValidUuid(claimId, 'claimId')}`,
  sweeperLock: (): string => `${MATCHING_REDIS_NAMESPACE}:lock:sweeper`,
  workerLock: (): string => `${MATCHING_REDIS_NAMESPACE}:lock:worker`,
  workerCursor: (): string => `${MATCHING_REDIS_NAMESPACE}:cursor:worker`,
  cooldown: (idA: string, idB: string): string => {
    const [minId, maxId] = canonicalPair(idA, idB);
    return `${MATCHING_REDIS_NAMESPACE}:cooldown:${minId}:${maxId}`;
  },
} as const;
