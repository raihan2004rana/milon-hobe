/**
 * Atomic Redis Lua scripts for two-phase random matching queue coordination.
 *
 * Security & privacy guarantee:
 * Tickets store ONLY minimal operational fields (sessionId, userId, enqueuedAt,
 * ticketVersion, status, claimId, claimExpiresAt). No email, DOB, gender identity,
 * sexual orientation, bio, or consent records ever enter Redis.
 */

/**
 * Atomically reserves two distinct WAITING tickets as CLAIMING under a single lease.
 *
 * KEYS:
 *   1: queueKey       (ZSET)
 *   2: claimingKey    (ZSET)
 *   3: ticketAKey     (HASH)
 *   4: ticketBKey     (HASH)
 *   5: reservationKey (HASH)
 *
 * ARGV:
 *   1: userAId
 *   2: userBId
 *   3: claimId
 *   4: nowMs
 *   5: leaseExpiresMs
 *   6: leaseTtlSeconds
 *   7: reservationTtlSeconds
 *
 * Returns array:
 *   - { 'OK', sessionAId, sessionBId, enqueuedA, enqueuedB }
 *   - { 'ERR', reasonCode }
 */
export const RESERVE_PAIR_LUA = `
local queueKey = KEYS[1]
local claimingKey = KEYS[2]
local ticketAKey = KEYS[3]
local ticketBKey = KEYS[4]
local reservationKey = KEYS[5]

local userAId = ARGV[1]
local userBId = ARGV[2]
local claimId = ARGV[3]
local nowMs = ARGV[4]
local leaseExpiresMs = tonumber(ARGV[5])
local leaseTtlSec = tonumber(ARGV[6])
local reservationTtlSec = tonumber(ARGV[7])

if userAId == userBId then
  return { 'ERR', 'SAME_USER' }
end

if redis.call('EXISTS', reservationKey) == 1 then
  return { 'ERR', 'RESERVATION_EXISTS' }
end

local statusA = redis.call('HGET', ticketAKey, 'status')
if not statusA then
  redis.call('ZREM', queueKey, userAId)
  return { 'ERR', 'MISSING_TICKET_A' }
end
if statusA ~= 'WAITING' then
  return { 'ERR', 'ALREADY_CLAIMED_A' }
end

local statusB = redis.call('HGET', ticketBKey, 'status')
if not statusB then
  redis.call('ZREM', queueKey, userBId)
  return { 'ERR', 'MISSING_TICKET_B' }
end
if statusB ~= 'WAITING' then
  return { 'ERR', 'ALREADY_CLAIMED_B' }
end

local sessionAId = redis.call('HGET', ticketAKey, 'sessionId')
local sessionBId = redis.call('HGET', ticketBKey, 'sessionId')
local enqueuedA = redis.call('HGET', ticketAKey, 'enqueuedAt')
local enqueuedB = redis.call('HGET', ticketBKey, 'enqueuedAt')

if not sessionAId or sessionAId == '' or not enqueuedA or enqueuedA == '' then
  return { 'ERR', 'INVALID_TICKET_A' }
end
if not sessionBId or sessionBId == '' or not enqueuedB or enqueuedB == '' then
  return { 'ERR', 'INVALID_TICKET_B' }
end

-- Transition both tickets to CLAIMING atomically.
redis.call('HSET', ticketAKey, 'status', 'CLAIMING', 'claimId', claimId, 'claimExpiresAt', tostring(leaseExpiresMs))
redis.call('HSET', ticketBKey, 'status', 'CLAIMING', 'claimId', claimId, 'claimExpiresAt', tostring(leaseExpiresMs))

-- Ensure tickets do not vanish before the lease can be reconciled.
local minTicketTtl = leaseTtlSec + 30
local ttlA = redis.call('TTL', ticketAKey)
if ttlA < minTicketTtl then
  redis.call('EXPIRE', ticketAKey, minTicketTtl)
end
local ttlB = redis.call('TTL', ticketBKey)
if ttlB < minTicketTtl then
  redis.call('EXPIRE', ticketBKey, minTicketTtl)
end

redis.call('ZREM', queueKey, userAId, userBId)
redis.call('ZADD', claimingKey, leaseExpiresMs, userAId, leaseExpiresMs, userBId)

redis.call('HSET', reservationKey,
  'claimId', claimId,
  'userAId', userAId,
  'userBId', userBId,
  'sessionAId', sessionAId,
  'sessionBId', sessionBId,
  'enqueuedA', enqueuedA,
  'enqueuedB', enqueuedB,
  'status', 'CLAIMING',
  'createdAt', nowMs,
  'expiresAt', tostring(leaseExpiresMs)
)
redis.call('EXPIRE', reservationKey, reservationTtlSec)

return { 'OK', sessionAId, sessionBId, enqueuedA, enqueuedB }
`;

/**
 * Idempotently finalizes a Redis reservation AFTER PostgreSQL commit.
 * Deletes tickets ONLY if their claimId matches this reservation.
 *
 * KEYS: [queueKey, claimingKey, ticketAKey, ticketBKey, reservationKey]
 * ARGV: [userAId, userBId, claimId, nowMs, terminalTtlSeconds]
 */
export const FINALIZE_RESERVATION_LUA = `
local queueKey = KEYS[1]
local claimingKey = KEYS[2]
local ticketAKey = KEYS[3]
local ticketBKey = KEYS[4]
local reservationKey = KEYS[5]

local userAId = ARGV[1]
local userBId = ARGV[2]
local claimId = ARGV[3]
local nowMs = ARGV[4]
local terminalTtlSec = tonumber(ARGV[5])

local resStatus = redis.call('HGET', reservationKey, 'status')
if resStatus == 'COMPLETED' then
  return 'ALREADY_COMPLETED'
end
if resStatus == 'RELEASED' then
  return 'ALREADY_RELEASED'
end

-- Mark COMPLETED even if the reservation key had expired, preventing future restoration.
redis.call('HSET', reservationKey,
  'claimId', claimId,
  'userAId', userAId,
  'userBId', userBId,
  'status', 'COMPLETED',
  'completedAt', nowMs
)
redis.call('EXPIRE', reservationKey, terminalTtlSec)

if redis.call('HGET', ticketAKey, 'claimId') == claimId then
  redis.call('DEL', ticketAKey)
  redis.call('ZREM', claimingKey, userAId)
  redis.call('ZREM', queueKey, userAId)
end

if redis.call('HGET', ticketBKey, 'claimId') == claimId then
  redis.call('DEL', ticketBKey)
  redis.call('ZREM', claimingKey, userBId)
  redis.call('ZREM', queueKey, userBId)
end

return 'COMPLETED'
`;

/**
 * Idempotently releases a failed or expired reservation, restoring tickets ONLY
 * when PostgreSQL confirms they remain valid WAITING sessions.
 * Never restores a reservation already marked COMPLETED.
 *
 * KEYS: [queueKey, claimingKey, ticketAKey, ticketBKey, reservationKey]
 * ARGV: [userAId, userBId, claimId, restoreA ('1'|'0'), restoreB ('1'|'0'), nowMs, ticketTtlSec, terminalTtlSec]
 */
export const RESTORE_RESERVATION_LUA = `
local queueKey = KEYS[1]
local claimingKey = KEYS[2]
local ticketAKey = KEYS[3]
local ticketBKey = KEYS[4]
local reservationKey = KEYS[5]

local userAId = ARGV[1]
local userBId = ARGV[2]
local claimId = ARGV[3]
local restoreA = ARGV[4]
local restoreB = ARGV[5]
local nowMs = ARGV[6]
local ticketTtlSec = tonumber(ARGV[7])
local terminalTtlSec = tonumber(ARGV[8])

local resStatus = redis.call('HGET', reservationKey, 'status')
if resStatus == 'COMPLETED' then
  return 'ALREADY_COMPLETED'
end
if resStatus == 'RELEASED' then
  return 'ALREADY_RELEASED'
end

local function handleSide(userId, ticketKey, shouldRestore)
  if redis.call('HGET', ticketKey, 'claimId') ~= claimId then
    return
  end
  redis.call('ZREM', claimingKey, userId)
  if shouldRestore == '1' then
    local enqueuedAt = tonumber(redis.call('HGET', ticketKey, 'enqueuedAt') or nowMs)
    redis.call('HSET', ticketKey, 'status', 'WAITING', 'claimId', '', 'claimExpiresAt', '')
    redis.call('EXPIRE', ticketKey, ticketTtlSec)
    redis.call('ZADD', queueKey, enqueuedAt, userId)
  else
    redis.call('DEL', ticketKey)
    redis.call('ZREM', queueKey, userId)
  end
end

handleSide(userAId, ticketAKey, restoreA)
handleSide(userBId, ticketBKey, restoreB)

redis.call('HSET', reservationKey,
  'claimId', claimId,
  'userAId', userAId,
  'userBId', userBId,
  'status', 'RELEASED',
  'releasedAt', nowMs
)
redis.call('EXPIRE', reservationKey, terminalTtlSec)

return 'RELEASED'
`;

/**
 * Safely removes a ticket only if it is not currently CLAIMING under an active reservation.
 *
 * KEYS: [queueKey, claimingKey, ticketKey]
 * ARGV: [userId, expectedSessionId]
 */
export const REMOVE_TICKET_IF_WAITING_LUA = `
local queueKey = KEYS[1]
local claimingKey = KEYS[2]
local ticketKey = KEYS[3]
local userId = ARGV[1]
local expectedSessionId = ARGV[2]

local status = redis.call('HGET', ticketKey, 'status')
if not status then
  redis.call('ZREM', queueKey, userId)
  return 'MISSING'
end

local sessionId = redis.call('HGET', ticketKey, 'sessionId')
if expectedSessionId ~= '' and sessionId ~= expectedSessionId then
  return 'SESSION_MISMATCH'
end

if status == 'CLAIMING' then
  return 'CLAIMING'
end

redis.call('DEL', ticketKey)
redis.call('ZREM', queueKey, userId)
redis.call('ZREM', claimingKey, userId)
return 'REMOVED'
`;

/**
 * Atomically releases a distributed lock ONLY if held by ownerToken.
 *
 * KEYS: [lockKey]
 * ARGV: [ownerToken]
 */
export const RELEASE_LOCK_IF_OWNER_LUA = `
if redis.call('GET', KEYS[1]) == ARGV[1] then
  return redis.call('DEL', KEYS[1])
else
  return 0
end
`;
