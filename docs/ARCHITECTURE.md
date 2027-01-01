# Architecture — Milon Hobe

**Status:** Phase 02 (Database Architecture & Authentication Foundation)

## 1. Architectural Style

Milon Hobe uses a **modular monolith** backend (`apps/api`) paired with a **Next.js App Router** frontend (`apps/web`) and shared contract package (`packages/shared`).

```mermaid
flowchart LR
  Web["apps/web (Next.js App Router, Light Theme Auth UI)"]
  API["apps/api (NestJS 11 Modular Monolith)"]
  Shared["packages/shared (Schemas, Constants, 18+ UTC Utils)"]
  PG[("PostgreSQL 17 (Prisma 7 + adapter-pg)")]
  Redis[("Redis 7 (Planned: Queues, Presence, Rate Limits, Socket.IO)")]

  Web -- "HTTPS REST + HttpOnly Cookie + X-CSRF-Token" --> API
  Web -.-> Shared
  API -.-> Shared
  API --> PG
  API -.-> Redis
```

## 2. Implemented Backend Modules (`apps/api/src`)

- `database/` — `PrismaService` using Prisma `7.10.1` + `@prisma/adapter-pg` + `pg` Pool (`prisma.config.ts` holds datasource URL), with readiness probe (`SELECT 1`).
- `audit/` — `AuditService` persisting append-only non-PII events with metadata key allowlist and salted IP hashes.
- `mail/` — `MailSender` interface + `DevConsoleMailSender` (never logs raw URLs in production).
- `auth/` — `AuthController`, `AuthService`, `PasswordService` (`@node-rs/argon2`), `SessionService`, `TokenService`.
- `interests/` — `InterestsController` and `InterestsService` serving the curated 40-item catalog and transactional user selection (`0..12`).
- `users/` — `MeController`, `UsersService`, and `PreferencesService` for session management, profile updates, visibility toggles, languages, connection preferences, onboarding workflow, isolated private attributes (consent-gated), consent ledger, and account soft-delete.
- `profiles/` — `ProfilesController` and `ProfilesService` enforcing `HIDDEN` / `SIGNED_IN_ONLY` / `PUBLIC`, `show*` toggles, optional viewer session lookup, and rate-limited handle availability check.
- `health/` — `/health` (liveness) and `/health/ready` (PostgreSQL readiness).
- `common/` — `SessionAuthGuard`, `CsrfGuard`, `RolesGuard`, `ZodValidationPipe`, decorators (`@Public`, `@Roles`, `@CurrentUser`), crypto helpers, exception filter.

## 3. Implemented Frontend Auth Routes (`apps/web/src/app/(auth)`)

Minimal light-theme-only forms using `credentials: 'include'` and double-submit `mh_csrf` cookie → `X-CSRF-Token` header (never `localStorage`):

- `/login`
- `/register` (separate optional gender identity & sexual orientation fields, private by default)
- `/verify-email`
- `/forgot-password`
- `/reset-password`

## 4. Planned for Later Phases

- Global random matching, personality questionnaire & compatibility scoring, Socket.IO real-time chat + Redis adapter, exclusive connections, contextual AI moderation, identity verification, consent-based meetings, admin analytics, WebRTC.

## 5. Phase 04 Step 6 — Two-Phase Redis Queue & Reconciliation (Verified)

Implemented inside internal `MatchingQueueModule` (no HTTP endpoints yet — APIs belong to Step 7):

- **Namespace:** Versioned `mh:v1:match:*` keys using UUID-validated key builders (`MatchingRedisKeys`).
- **Source of truth split:**
  - **PostgreSQL 17** owns durable `WAITING` sessions, `UserActiveMatchingSlot` locks, survivor-merge (`MATCH_FOUND` with canonical `userAId < userBId`), and singleton `MATCH_CREATED` events.
  - **Redis 7** stores minimal non-PII operational tickets (`sessionId`, `userId`, `enqueuedAt`, `ticketVersion`, `status`, `claimId`, `claimExpiresAt` — **no email, DOB, gender identity, sexual orientation, or bio**).
- **Timings (centralized in `MATCH_QUEUE_CONFIG`):** ticket TTL `120s`, claim lease `10s`, reservation terminal TTL `300s`, max queue wait `600s`, accept timeout `30s`, DB heartbeat throttle `20s`, reconciliation interval `15s`, sweeper lock TTL `15s`, batch size `100`.
- **Atomic Lua scripts (`matching-lua.scripts.ts`):** `RESERVE_PAIR_LUA`, `FINALIZE_RESERVATION_LUA`, `RESTORE_RESERVATION_LUA`, `REMOVE_TICKET_IF_WAITING_LUA`, `RELEASE_LOCK_IF_OWNER_LUA`.
- **Failure recovery:** Failed Redis enqueue after PG commit preserves the durable `WAITING` row and returns `503` so the reconciliation sweeper rehydrates it once Redis recovers. Failed PG survivor-merge restores only tickets PG confirms remain `WAITING`. Finalized (`COMPLETED`) reservations cannot be restored by expired leases.
- **Update (Phase 04 Steps 7–10 Tasks 2–5):** `MatchingModule` / `MatchingController` expose `POST /matching/queue`, `DELETE /matching/queue`, `GET /matching/status`, `POST /matching/accept`, `POST /matching/skip`, `POST /matching/disconnect`, and `GET /matching/history` wired to the Discover UI (`/discover`). `MatchingSessionService.getStatus()` refreshes the `WAITING` ticket heartbeat (`20s` DB throttle, never extending `expiresAt`). `MatchingWorkerService` runs inside `MatchingQueueModule` (disabled under `NODE_ENV=test` or `MATCH_WORKER_ENABLED=false`) using its own distributed lock (`mh:v1:match:lock:worker`, `15s` TTL, `10s` cycle budget, atomic `RENEW_LOCK_IF_OWNER_LUA` / `RELEASE_LOCK_IF_OWNER_LUA`), single-flight guard, bounded exponential backoff, pre-fetched eligibility + in-memory `evaluateMutualCompatibility` filtering, `attemptReserveAndMatch()` final validation, graceful `onModuleDestroy()` cycle drain, and a non-PII `getHealthSnapshot()`. **Hardened rotating scan cursor (Tasks 4–5):** `SCAN_QUEUE_WINDOW_LUA` uses an `O(log N + limit)` `ZRANK(lastMember)` fast path (handling arbitrarily large equal-score groups with zero permanent skips) plus `anchorMid` / `anchorStart` `ZRANK` fallbacks if `lastMember` is removed, and a bounded equal-score fallback that never silently jumps into strictly greater scores before the equal-score group finishes. `SET_WORKER_CURSOR_IF_OWNER_LUA` updates/clears `{ score, member, anchorMid, anchorStart }` in `mh:v1:match:cursor:worker` (`300s` TTL) strictly when the caller owns `mh:v1:match:lock:worker`. **Remaining limitation:** if all 3 saved anchors (`lastMember`, `anchorMid`, `anchorStart`) are deleted simultaneously _and_ `>510` users share the exact same millisecond timestamp, the bounded fallback restarts cleanly from the beginning of the queue rather than silently jumping past unvisited equal scores; cross-window pair matching remains deferred.
