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

## 6. Phase 05 Step 1 — Personality Assessment Foundation

Implemented inside `PersonalityModule` (`apps/api/src/personality/`) with shared contracts (`packages/shared/src/constants/personality.ts`, `packages/shared/src/schemas/personality.ts`). Strictly non-clinical social-discovery reflection — never medical, psychological, or diagnostic, and never claims to guarantee relationship compatibility.

- **Foundational REST endpoints:**
  - `GET /api/v1/personality/questionnaire/current` — latest `PUBLISHED` questionnaire version, dimensions, and public-safe questions/options (no scoring weights; includes `minSelections`/`maxSelections`).
  - `POST /api/v1/personality/assessment/attempts` — consent-gated (`PERSONALITY_ASSESSMENT_DATA_USE`), idempotently starts or resumes a single `IN_PROGRESS` attempt per `(userId, questionnaireId)` with progress summary.
  - `GET /api/v1/personality/assessment/attempts/:id` — consent-gated, owner-only attempt metadata, rich `progress` breakdown, and saved answers (`404` on foreign attempts, `403` when consent withdrawn).
  - `GET /api/v1/personality/assessment/attempts/:id/progress` — consent-gated, owner-only lightweight progress & completion-readiness snapshot (omits raw answers; floor-rounded `completionPercent`, `readyToComplete` true only when `IN_PROGRESS` and `remainingRequiredCount === 0`).
  - `GET /api/v1/personality/assessment/attempts/:id/questionnaire` — consent-gated, owner-only immutable questionnaire version bound to the attempt (never silently switches versions when newer versions publish).
  - `POST /api/v1/personality/assessment/attempts/:id/answers` — consent-gated, owner-locked (`FOR UPDATE`), version-validated, question-type-checked, `minSelections`/`maxSelections`-enforced idempotent answer save returning `changeStatus` (`CREATED` | `UPDATED` | `UNCHANGED`) while `IN_PROGRESS` (`409` on terminal attempts).
  - `POST /api/v1/personality/assessment/attempts/:id/complete` — consent-gated, row-locked atomic completion executing the pure scoring engine (`v1.0.0`), inserting an immutable `assessment_results` row, transitioning `IN_PROGRESS -> COMPLETED`, and returning the stored result idempotently on retries (`409` on `ABANDONED`).
  - `POST /api/v1/personality/assessment/attempts/:id/abandon` — consent-gated, row-locked explicit abandonment (`IN_PROGRESS -> ABANDONED`, idempotent; `409` on `COMPLETED`).
  - `GET /api/v1/personality/assessment/attempts/:id/result` — consent-gated, owner-only immutable result summary (dimension scores `0..100`, algorithm version, completion timestamp, non-clinical disclaimer; zero raw answers or weights).
- **Scoring engine (`personality-scoring.engine.ts`, algorithm `v1.0.0`):**
  - Pure, deterministic, zero randomness, zero population normalization, zero sensitive-identity inputs.
  - `LIKERT_5`: integer `1..5`, reverse scoring `6 - value` when `reverseScored = true`, bounds `[1, 5]`.
  - `SINGLE_CHOICE`: selected option `scoreValue`, bounds `[min, max]`, reverse `min + max - value`.
  - `MULTI_CHOICE`: arithmetic mean of selected unique options (prevents selection-count inflation), bounds `[min, max]`, reverse `min + max - mean`.
  - Dimension normalization: `round2((sum(weight * (raw - min)) / sum(weight * (max - min))) * 100)`. Unanswered optional questions excluded; missing required answers fail loudly; dimensions with zero valid evidence omitted.
  - Future algorithm versions insert new `assessment_results` rows keyed by `(attempt_id, algorithm_version)` without overwriting historical rows.
- **Deferred to later Phase 05 steps:** Compatibility integration into Phase 04 matching worker/ranking, AI-assisted matching, and Step 7 light-theme assessment UI.
- **Phase 05 Step 4 — Compatibility Scoring Engine (internal-only, ephemeral):**
  - Pure engine (`apps/api/src/personality/personality-compatibility.engine.ts`, separate version `PERSONALITY_COMPATIBILITY_ALGORITHM_VERSION = 'v1.0.0'`).
  - Symmetric similarity formula over shared valid dimensions only: `similarity(d) = 100 - |scoreA(d) - scoreB(d)|`, `overallScore = round2(sum(similarity(d) * weight(d)) / sum(weight(d)))`.
  - Equal positive weights (`1.0` across all 5 core dimensions in `PERSONALITY_COMPATIBILITY_CONFIG_V1`), conservative `minCommonDimensions = 3` (`60%` coverage). Rejects incompatible questionnaire versions or personality scoring algorithm versions rather than guessing conversions.
  - Internal DI service (`PersonalityCompatibilityService`, exported by `PersonalityModule`, **no public controller endpoint**): enforces active 18+ eligibility, active `PERSONALITY_ASSESSMENT_DATA_USE` consent for **both** participants, bidirectional `BlocksService` exclusion, completed assessment results, ephemeral in-memory calculation (no compatibility DB table or cache), and zero exposure of either user's raw dimension scores.
  - **Limitation:** Measures questionnaire-response similarity only — not a scientifically validated relationship predictor. Not yet integrated into Phase 04 `MatchingWorkerService`.
- **Planned Step 7 frontend integration:** Light-theme-only route under `apps/web/src/app/assessment/` reusing `apiRequest` (cookie + `X-CSRF-Token`), `DiscoverHeader`-style responsive navigation (`>= 44×44px` touch targets, `aria-controls`), explicit consent opt-in screen for `PERSONALITY_ASSESSMENT_DATA_USE`, non-clinical disclaimer banner, and strict Zod parsing against `@milon-hobe/shared`. No scoring logic or weights ever ship to the browser.

## 7. Phase 05 Step 5 — AI-Assisted Personality & Matching Insights (Fallback-Only Default)

Implemented inside `apps/api/src/personality/ai/` and `apps/api/src/personality/` as an optional, ephemeral, strictly explanatory layer on top of the unchanged deterministic scoring (`v1.0.0`) and compatibility (`v1.0.0`) engines:

- **Provider-independent abstraction (`apps/api/src/personality/ai/`):**
  - `AiProvider` interface (`ai-provider.interface.ts`) with NO tools/actions/database access and bounded `executeWithAbortTimeout()`.
  - `AiProviderRegistry` (`ai-provider.registry.ts`) driven strictly by validated env config (`AI_INSIGHTS_ENABLED=false`, `AI_PROVIDER=none`, `AI_TIMEOUT_MS=5000`, `AI_MAX_INPUT_CHARS=4000`, `AI_MAX_OUTPUT_CHARS=2500`). **No external paid AI SDK or provider credentials are installed or enabled.**
  - `insight-payload.builder.ts` separates static server-owned system instructions from untrusted JSON payloads and converts scores/similarities strictly into broad qualitative/similarity bands (`LEANING_LOW` / `BALANCED` / `LEANING_HIGH`; `EXPLORE_DIFFERENCES` / `COMPLEMENTARY_BALANCE` / `STRONG_OVERLAP`). Raw numeric scores, answers, PII, gender identity, and sexual orientation are never sent to providers.
  - `ai-output.validator.ts` enforces strict JSON parsing, max output chars, strict Zod schemas (`PersonalityInsightOutputSchema`, `MatchingInsightOutputSchema`), control-char/HTML/script checks, prompt-injection/secret-leak checks, numeric-score-leak rejection, and banned clinical/diagnostic/guarantee phrases.
  - `deterministic-insight.fallback.ts` (`FALLBACK_TEMPLATE_VERSION = 'v1.0.0'`) returns clearly labeled `DETERMINISTIC_FALLBACK` template reflections (never `AI_GENERATED`).
- **Services & endpoints (ephemeral — zero insight DB table or Redis cache):**
  - `POST /api/v1/personality/assessment/attempts/:id/insights` (`PersonalityInsightService`) — owner-only, strict empty body, requires active verified account + **both** `PERSONALITY_ASSESSMENT_DATA_USE` and `PERSONALITY_AI_INSIGHT_DATA_PROCESSING` consents (rechecked after provider execution to prevent TOCTOU withdrawal races).
  - `POST /api/v1/personality/matching/sessions/:sessionId/insights` (`MatchingInsightService`) — authorized **only** for participants of an existing `MATCH_FOUND`, `ACCEPTED`, or `ACTIVE` `MatchingSession` (no arbitrary user-pair lookup). Reuses `PersonalityCompatibilityService` directly without altering any score. Returns an identical non-revealing `UNAVAILABLE` response whenever any peer-side consent, block, eligibility, version, or dimension check fails.
- **Current external AI status:** **Not operational / disabled by default.** Real external inference requires registering an approved `AiProvider` adapter, setting `AI_INSIGHTS_ENABLED=true`, `AI_PROVIDER=<id>`, and supplying credentials strictly through secure server environment configuration after privacy/DPA review.

## 8. Phase 05 Step 6 — Frontend Assessment, Consent & Insight Experience

Light-theme-only Next.js App Router experience integrated directly with the existing Phase 05 Steps 1–5 APIs (`apiRequest` with `HttpOnly` session cookie + `X-CSRF-Token`, strict shared Zod parsing, minimal inline SVG icons, zero new dependencies):

- `/assessment` (`AssessmentIntroWorkspace`) — Non-clinical intro, 5 core dimension cards, independent `PersonalityConsentPanel`, and read-only resume/latest-result detection via `GET /api/v1/personality/assessment/attempts` (minimal owner-only addition so loading `/assessment` never auto-creates an attempt).
- `/assessment/[id]` (`AssessmentQuestionWorkspace`) — Dynamic attempt-bound questionnaire (`LIKERT_5`, `SINGLE_CHOICE`, `MULTI_CHOICE` enforcing actual `minSelections`/`maxSelections` and `isRequired`), authoritative backend progress bar, Prev/Next & jump navigation, answer review mode, idempotent save/update, explicit completion, and abandon confirmation dialog.
- `/assessment/[id]/result` (`AssessmentResultWorkspace`) — Owner-only non-clinical reflection bars (`role="meter"`, qualitative band text), embedded independent `PERSONALITY_AI_INSIGHT_DATA_PROCESSING` consent control, and explicit user-triggered individual insight request (`POST /api/v1/personality/assessment/attempts/:id/insights`) clearly distinguishing `AI_GENERATED` from `DETERMINISTIC_FALLBACK` ("Personalized reflection" — deterministic templates, not external AI).
- `/settings/privacy` — Embeds the independent `PersonalityConsentPanel` below the existing visibility/private-attributes form so consent changes are never bundled with profile saves.
- `/discover` (`MatchingInsightPanel`) — Shown strictly during `MATCH_FOUND`, `ACCEPTED`, and `ACTIVE` sessions (cleared immediately on session/state change), explicit user-triggered request to `POST /api/v1/personality/matching/sessions/:sessionId/insights`, zero peer user IDs, and neutral non-revealing `UNAVAILABLE` handling.

## 9. Phase 06 — Exclusive Connections & Mutual Connection Lifecycle

Implemented inside `ConnectionsModule` (`apps/api/src/connections/`) with shared contracts (`packages/shared/src/constants/connections.ts`, `packages/shared/src/schemas/connections.ts`) and light-theme frontend routes (`/connections`, `/connections/[id]`, and `ExclusiveConnectionPanel` inside `/discover` when `ACTIVE`):

- **Product boundary:** Voluntary, mutual, revocable platform connection state only — never implies romantic commitment, ownership, outside-platform exclusivity, or access to private personal data.
- **Lifecycle:** `PENDING` (explicit initiator invitation, `7-day` TTL) → `ACTIVE` (strictly recipient explicit accept) | `DECLINED` | `CANCELLED` | `EXPIRED` | `SAFETY_ENDED`; `ACTIVE` → `ENDED` (either participant immediately, zero approval required) | `SAFETY_ENDED`. All terminal states are locked against reactivation.
- **Endpoints:** `GET /connections`, `GET /connections/session/:sessionId`, `GET /connections/:id`, `POST /connections/invitations`, `POST /connections/invitations/:id/accept`, `POST /connections/invitations/:id/decline`, `POST /connections/invitations/:id/cancel`, `POST /connections/:id/end`.
- **Concurrency:** Canonical pair advisory locks (`pg_advisory_xact_lock`, namespace `601`), `FOR UPDATE` row locks, and PostgreSQL partial unique index `exclusive_connections_one_live_per_pair_idx`.
- **Safety integration:** `BlocksService.blockByHandle()` and `UsersService.softDeleteAccount()` atomically transition live `PENDING`/`ACTIVE` connections to `SAFETY_ENDED` (`endedByUserId: null`, non-revealing).
- **Notifications (honest status):** No external push/email/in-app notification delivery service is configured; authoritative in-app state on `/connections` and `/discover` is the current source of truth. Real-time chat remains planned for a future phase.

## 10. Phase 07 — Safety, Reporting, Trust & Moderation System

Implemented inside `SafetyModule` (`apps/api/src/safety/`) with shared contracts (`packages/shared/src/constants/safety.ts`, `packages/shared/src/schemas/safety.ts`) and light-theme routes (`/safety` and `/moderation`):

- **User Safety Center (`/safety`):** Block/unblock management (reusing `BlocksModule`), confidential reporting (`11` categories, optional context, metadata-only verified evidence refs), own report status history, enforcement notices with lazy expiration, and independent appeal submission.
- **Moderation Workspace (`/moderation`):** Server-enforced RBAC (`MODERATOR`, `TRUST_SAFETY_REVIEWER`, `ADMIN`, `SUPER_ADMIN`). Includes overview counts, filterable report queue, report detail with immutable evidence refs (logging `MODERATION_EVIDENCE_ACCESSED`), assignment, forward-only status transitions, internal private notes, proportionate enforcement actions (`WARNING`, `ACCOUNT_RESTRICTION`, `TEMPORARY_SUSPENSION`, `PERMANENT_SUSPENSION`, `REPORT_DISMISSED`, `NO_ACTION`), and independent-reviewer appeals (`TRUST_SAFETY_REVIEWER` / `ADMIN` / `SUPER_ADMIN` only; original decision-maker cannot review their own appeal).
- **Evidence storage (honest status):** Metadata-only platform references (`PROFILE_REF`, `MATCHING_SESSION_REF`, `EXCLUSIVE_CONNECTION_REF`) verified server-side for relationship/ownership and locked immutable via DB trigger. Binary file/screenshot uploads are **not implemented** (no object storage configured).
- **AI-assisted moderation (honest status):** Disabled by default (`AI_MODERATION_ENABLED=false`). `ModerationTriageService` uses transparent deterministic category rules (`analysisMode: 'DETERMINISTIC_RULES'`) for queue prioritization only — never decides guilt or autonomously enforces penalties.

## 7. Phase 08 — Identity Verification, Adult Safeguards & Consent-Based Meetings

Implemented inside `VerificationModule` (`apps/api/src/verification/`) and `MeetingsModule` (`apps/api/src/meetings/`) with shared contracts (`packages/shared/src/constants/verification.ts`, `schemas/verification.ts`, `constants/meetings.ts`, `schemas/meetings.ts`):

- **Verification boundary (disabled by default, fail-closed):** `VerificationProviderRegistry` exposes honest `503` unavailability when `IDENTITY_VERIFICATION_ENABLED=false`, `AGE_VERIFICATION_ENABLED=false`, `LIVENESS_VERIFICATION_ENABLED=false`, or `IDENTITY_VERIFICATION_PROVIDER=none`. Includes HMAC-SHA256 + timestamp replay-window webhook verification (`timingSafeEqual`) ready for a real external provider adapter. **Reviewers cannot independently approve a request to `VERIFIED`:** approval requires a configured registered adapter, matching `providerId`, non-empty `providerRef`, non-expired/unrevoked state, and a valid SHA-256 `providerAttestationHash` recorded only via authenticated provider callback binding `(requestId, userId, verificationType, providerId, providerRef, providerVerifiedAt)`. Rejection and resubmission remain available to authorized reviewers.
- **Verification routes:** `/api/v1/verification/status`, `/age-status`, `POST /requests`, `GET /requests/:id`, `POST /requests/:id/cancel`, `@Public()` `POST /webhooks/:providerId`, plus RBAC-gated `/api/v1/moderation/verifications` (metadata only) and `POST /api/v1/moderation/verifications/:id/review` (`TRUST_SAFETY_REVIEWER`/`ADMIN`/`SUPER_ADMIN`, separation of duties enforced).
- **Independent overview status query:** `getOverview()` retrieves the latest row per `VerificationType` independently via `distinct: ['verificationType']`, separate from the paginated `take: 30` history list.
- **Meetings & private emergency contacts:** Requires an `ACTIVE` `ExclusiveConnection`, active email-verified 18+ adults, **authoritative non-expired/non-revoked `ADULT_AGE_VERIFICATION` (`TRUSTED_VERIFIED`) for both participants** (checked atomically inside the transaction — self-declared DOB, `privateAttributes.isAdultVerified`, and `IDENTITY_VERIFICATION` alone never suffice), explicit `MEETING_DATA_PROCESSING` consent, and canonical pair advisory locks (namespace `801`). Meeting creation, acceptance, scheduling, and confirmation fail closed (`503` when age verification provider is disabled, `409` when provider is enabled but either participant is unverified). Safe exits (decline, cancel, complete, manual check-in, safe completion, location revocation) remain available. Both participants must confirm proposed schedule/venue before `ACCEPTED -> SCHEDULED`. Live location sharing (`LOCATION_SHARING_ENABLED=false`) returns honest `503` after consent check; revocation always works. Emergency contacts are strictly owner-only (max 5, masked values in DTOs). Manual contact notification requests log honestly as `NOT_SENT_PROVIDER_DISABLED` while `EMERGENCY_NOTIFICATIONS_ENABLED=false`.
- **Cross-module safety hooks:** Blocking, ending an `ExclusiveConnection`, account soft-delete (also deletes emergency contacts), and moderation suspension atomically mark live meetings `SAFETY_CANCELLED` and revoke active location shares inside their existing transactions.
- **Light-theme frontend routes:** `/verification`, `/meetings`, `/meetings/[id]`, `/settings/meeting-preferences`, `/settings/emergency-contacts`, and Verification metadata queue inside `/moderation`.

## 8. Phase 09 — Advanced Communication (Real-Time 1:1 Messaging)

Implemented inside `ChatModule` (`apps/api/src/chat/`) and `NotificationsModule` (`apps/api/src/notifications/`) with shared contracts (`packages/shared/src/constants/chat.ts`, `packages/shared/src/schemas/chat.ts`):

- **Eligibility anchor:** Private 1:1 conversations strictly require an `ACTIVE` Phase 06 `ExclusiveConnection`, active non-deleted accounts, and zero bidirectional blocks. Canonical ordering (`participantAId < participantBId`) + advisory locks (namespace `901`) prevent duplicate creation under concurrency.
- **Persistent messaging:** `TEXT`/`SYSTEM` messages up to `2000` chars (`CHAT_MAX_MESSAGE_LENGTH`), strict Zod validation, idempotent `clientMessageId`, cursor pagination `(createdAt, id)`, owner-only edits within `15m` (`CHAT_EDIT_WINDOW_SECONDS`), soft-delete hiding content from peers while retaining DB rows for authorized safety evidence, and predefined emoji reactions (`max 24` per message).
- **Real-time delivery (`ChatGateway`, Socket.IO):** Authenticates via existing `HttpOnly` session cookie (no tokens in query parameters or `localStorage`), enforces origin allowlist and `CHAT_MAX_CONNECTIONS_PER_USER`, validates every event payload with Zod, derives server-side room names (`conv:<id>`, `user:<id>`), and re-checks eligibility on join/send/typing/react.
- **Redis pub/sub & ephemeral state (`ChatRedisService`):** Uses `mh:v1:chat:events` pub/sub for multi-instance fan-out, atomic Lua lease-based distributed socket cap & multi-session presence (`mh:v1:chat:presence:<userId>`, rounded 5-minute `lastActive` bucket; fails closed if Redis is down), atomic distributed typing throttle (`mh:v1:chat:typing_throttle:<convId>:<userId>` via `SET ... PX 1500 NX`), and TTL-bounded typing keys (`mh:v1:chat:typing:<convId>:<userId>`).
- **Delivery & read receipts:** Per-participant strictly monotonic `lastDeliveredMessageId` and `lastReadMessageId` cursors (`SENT`, `DELIVERED`, `READ`). Joining a room never marks messages `READ`.
- **In-app notifications:** Owner-only `notifications` table storing safe event titles only (no message bodies), respecting conversation mute settings, with deduplication per `(userId, notificationType, messageId)`.
- **Encryption honesty:** Messages are **NOT end-to-end encrypted**; they are server-readable and protected by TLS in production, access controls, and strict authorization.
- **Light-theme frontend:** `/messages` (desktop split pane + mobile list↔chat view, reconnect banner, retry via `clientMessageId`, edit/delete/react/mute/archive/report, notifications drawer) + presence visibility toggle in `/settings/privacy` + `"Open Messages"` CTA on active `/connections/[id]`.

## 9. Phase 10 — Admin Console & Deployment Readiness

- **AdminModule (`apps/api/src/admin/`):** Provides server-enforced endpoints under `/api/v1/admin` (`me`, `overview`, `users`, `users/:id`, `PATCH users/:id/status`, `POST/DELETE users/:id/roles`, `audit-logs`, `analytics`, `health`, `settings`). Reuses existing `/moderation/*` and `/moderation/verifications/*` APIs without duplicating moderation or verification modules.
- **Admin Console UI (`/admin`):** Responsive light-theme dashboard (`apps/web/src/components/admin/admin-dashboard.tsx`) covering Overview, Users, Reports & Moderation, Verification, Account Restrictions, Appeals, Audit Logs, System Health, Operational Analytics, and Settings & Providers.
- **Deployment & DR artifacts:** Multi-stage non-root Dockerfiles (`apps/api/Dockerfile`, `apps/web/Dockerfile`), `infrastructure/docker/docker-compose.prod.yml`, `.env.production.example`, PostgreSQL backup reference scripts (`infrastructure/scripts/`), and `docs/DEPLOYMENT_AND_RECOVERY.md`.
