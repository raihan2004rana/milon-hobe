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

/**
 * Atomically extends a distributed lock TTL ONLY if held by ownerToken.
 *
 * KEYS: [lockKey]
 * ARGV: [ownerToken, ttlMs]
 */
export const RENEW_LOCK_IF_OWNER_LUA = `
if redis.call('GET', KEYS[1]) == ARGV[1] then
  return redis.call('PEXPIRE', KEYS[1], tonumber(ARGV[2]))
else
  return 0
end
`;

/**
 * Reads a bounded FIFO window of candidates from the queue ZSET starting strictly
 * after the stored (score, member) cursor, handling arbitrary-size equal-score groups,
 * equal-score lexicographical ties, removed cursor members, empty queues, and wrap-around.
 *
 * Primary path: O(log N + limit) via ZRANK on lastMember.
 * Fallback path (when lastMember was removed): O(log N + limit) via ZRANK on saved
 * anchorMid / anchorStart, then bounded ZRANGEBYSCORE without EVER silently jumping
 * past unprocessed equal-score members.
 *
 * Read-only on cursorKey: caller commits the next cursor ONLY after finishing the window.
 *
 * KEYS:
 *   1: queueKey  (ZSET)
 *   2: cursorKey (HASH: score, member, anchorMid, anchorStart)
 *
 * ARGV:
 *   1: limit (positive integer)
 *
 * Returns flat array:
 *   { reachedEnd ('1'|'0'), userId1, score1, userId2, score2, ... }
 *   When the bounded fallback hits maxEqualSteps without passing lastMember, returns
 *   { '0' } with zero entries (signalling caller NOT to jump past unvisited equal scores).
 */
export const SCAN_QUEUE_WINDOW_LUA = `
local queueKey = KEYS[1]
local cursorKey = KEYS[2]
local limit = tonumber(ARGV[1])
if not limit or limit < 1 then
  return { '1' }
end

local lastScoreStr = redis.call('HGET', cursorKey, 'score')
local lastMember = redis.call('HGET', cursorKey, 'member')
local anchorMid = redis.call('HGET', cursorKey, 'anchorMid') or ''
local anchorStart = redis.call('HGET', cursorKey, 'anchorStart') or ''

local results = {}
local count = 0

local function appendEntry(member, scoreStr)
  count = count + 1
  results[#results + 1] = member
  results[#results + 1] = scoreStr
end

local function packOutput(reachedEnd)
  local out = { reachedEnd }
  for i = 1, #results do
    out[#out + 1] = results[i]
  end
  return out
end

local function readFromStart()
  local raw = redis.call('ZRANGE', queueKey, 0, limit, 'WITHSCORES')
  local total = #raw / 2
  local take = total
  local reachedEnd = '1'
  if total > limit then
    take = limit
    reachedEnd = '0'
  end
  for i = 1, take * 2, 2 do
    appendEntry(raw[i], raw[i + 1])
  end
  return packOutput(reachedEnd)
end

local function isStrictlyAfter(member, scoreStr, targetMember, targetScoreNum)
  local s = tonumber(scoreStr)
  if s > targetScoreNum then
    return true
  end
  if s == targetScoreNum and member > targetMember then
    return true
  end
  return false
end

local function readAfterRank(startRank, targetMember, targetScoreNum)
  local foundExtra = false
  local rank = startRank
  local chunk = limit + 1
  local maxChunks = 4
  for _ = 1, maxChunks do
    local raw = redis.call('ZRANGE', queueKey, rank, rank + chunk - 1, 'WITHSCORES')
    local total = #raw / 2
    if total == 0 then
      break
    end
    for i = 1, total * 2, 2 do
      local m = raw[i]
      local sc = raw[i + 1]
      if isStrictlyAfter(m, sc, targetMember, targetScoreNum) then
        if count < limit then
          appendEntry(m, sc)
        else
          foundExtra = true
          break
        end
      end
    end
    if foundExtra or total < chunk then
      break
    end
    rank = rank + total
  end
  return foundExtra
end

-- No cursor saved: start FIFO from oldest entry.
if not lastScoreStr or not lastMember or lastMember == '' then
  return readFromStart()
end

local lastScoreNum = tonumber(lastScoreStr)
if not lastScoreNum then
  return readFromStart()
end

-- Primary O(log N + limit) path: cursor member still exists in queue.
local exactRank = redis.call('ZRANK', queueKey, lastMember)
if exactRank ~= false then
  local foundExtra = readAfterRank(exactRank + 1, lastMember, lastScoreNum)
  if count == 0 then
    return readFromStart()
  end
  return packOutput(foundExtra and '0' or '1')
end

-- Fallback 1: lastMember was removed; try saved anchorMid, then anchorStart (both O(log N)).
local anchors = { anchorMid, anchorStart }
for _, anchor in ipairs(anchors) do
  if anchor and anchor ~= '' then
    local aRank = redis.call('ZRANK', queueKey, anchor)
    if aRank ~= false then
      local foundExtra = readAfterRank(aRank + 1, lastMember, lastScoreNum)
      if count == 0 then
        return readFromStart()
      end
      return packOutput(foundExtra and '0' or '1')
    end
  end
end

-- Fallback 2: All saved anchors were removed simultaneously.
-- Scan bounded equal-score chunks strictly WITHOUT jumping past unprocessed equal scores.
local maxEqualSteps = 10
local equalChunk = limit + 1
local foundExtra = false
local reachedEndOfEqual = false

for step = 0, maxEqualSteps - 1 do
  local eq = redis.call('ZRANGEBYSCORE', queueKey, lastScoreStr, lastScoreStr, 'LIMIT', step * equalChunk, equalChunk)
  if #eq == 0 then
    reachedEndOfEqual = true
    break
  end
  for i = 1, #eq do
    local member = eq[i]
    if member > lastMember then
      if count < limit then
        appendEntry(member, lastScoreStr)
      else
        foundExtra = true
        break
      end
    end
  end
  if foundExtra then
    break
  end
  if #eq < equalChunk then
    reachedEndOfEqual = true
    break
  end
end

-- If bounded scan exhausted maxEqualSteps without reaching end of equal-score group,
-- NEVER skip forward into strictly greater scores (would permanently starve remaining ties).
if count == 0 and not reachedEndOfEqual then
  return readFromStart()
end

-- Fill remaining slots from strictly greater scores ONLY after equal-score group is exhausted.
if count < limit and not foundExtra and reachedEndOfEqual then
  local remaining = limit - count
  local raw = redis.call('ZRANGEBYSCORE', queueKey, '(' .. lastScoreStr, '+inf', 'WITHSCORES', 'LIMIT', 0, remaining + 1)
  local total = #raw / 2
  local take = total
  if total > remaining then
    take = remaining
    foundExtra = true
  end
  for i = 1, take * 2, 2 do
    appendEntry(raw[i], raw[i + 1])
  end
end

if count == 0 then
  return readFromStart()
end

return packOutput(foundExtra and '0' or '1')
`;

/**
 * Atomically updates or clears the worker scan cursor (plus fallback anchors)
 * ONLY if caller still owns lockKey. Prevents a deposed worker from corrupting cursor state.
 *
 * KEYS:
 *   1: lockKey   (STRING)
 *   2: cursorKey (HASH)
 *
 * ARGV:
 *   1: ownerToken
 *   2: mode ('SET' | 'CLEAR')
 *   3: score
 *   4: member
 *   5: ttlSeconds
 *   6: anchorMid (optional fallback anchor inside window)
 *   7: anchorStart (optional fallback anchor at start of window)
 */
export const SET_WORKER_CURSOR_IF_OWNER_LUA = `
if redis.call('GET', KEYS[1]) ~= ARGV[1] then
  return 0
end
if ARGV[2] == 'CLEAR' then
  redis.call('DEL', KEYS[2])
  return 1
end
redis.call('HSET', KEYS[2],
  'score', ARGV[3],
  'member', ARGV[4],
  'anchorMid', ARGV[6] or '',
  'anchorStart', ARGV[7] or ''
)
redis.call('EXPIRE', KEYS[2], tonumber(ARGV[5]))
return 1
`;
