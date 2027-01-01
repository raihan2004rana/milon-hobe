# Changelog

All notable changes to Milon Hobe are recorded in this file.

## [0.4.0-step9] — Phase 04 Step 9: Matching Queue HTTP API & UI Integration (2027-01-01)

### Added

- `POST /api/v1/matching/queue` (`10/min`, Session + CSRF, strict empty `{}` or omitted body rejecting client-supplied `userId`) wired to existing `MatchingQueueService.enqueueUser()`.
- `DELETE /api/v1/matching/queue` (`15/min`, Session + CSRF) wired to existing `MatchingQueueService.dequeueUser()`, safely cancelling only `WAITING` sessions without affecting `MATCH_FOUND`, `ACCEPTED`, or `ACTIVE` matches.
- Discover UI integration: functional `Start matching` button (`IDLE`), `Cancel matching` with inline confirmation (`WAITING`), strict response validation (`parseJoinQueueResponse`, `parseCancelQueueResponse`), stale-poll invalidation on mutations, and `403` eligibility reason messaging.
- Backend unit tests (`matching.controller.spec.ts`, expanded `matching-queue.service.spec.ts`), real PG/Redis queue API E2E suite (`matching-queue-api.integration.e2e-spec.ts`), and updated frontend utility tests (`matching-utils.spec.ts`).
- Updated `docs/API_DOCUMENTATION.md`.

## [0.4.0-step8] — Phase 04 Step 8: Discover Frontend UI & Integration (2026-12-31)

### Added

- Responsive light-theme-only `/discover` route (`apps/web/src/app/discover/page.tsx`) with Discover header, account menu (`POST /auth/logout`), mobile drawer navigation, and functional links only.
- Modular Discover components under `apps/web/src/components/discover/`: `DiscoverHeader`, `MatchingStatusBadge`, `PeerProfileCard`, `MatchingHistorySection`, `MatchingWorkspace`, and pure validated helper module `matching-utils.ts`.
- Live API integration with `GET /matching/status`, `POST /matching/accept`, `POST /matching/skip`, `POST /matching/disconnect`, and cursor-paginated `GET /matching/history` using existing cookie/CSRF `apiRequest` and strict shared Zod schemas.
- Adaptive non-overlapping status polling with stale-response sequence guards and `visibilitychange` pausing, inline disconnect confirmation dialog, reduced-motion Framer Motion transitions, and honest notes for not-yet-exposed queue join/cancel endpoints.
- Added `Discover` navigation link in `apps/web/src/app/settings/layout.tsx` and Vitest unit tests in `matching-utils.spec.ts`.

## [0.4.0-step7] — Phase 04 Step 7: Matching Session Lifecycle & API (2026-12-31)

### Added

- `MatchingSessionActionRequestSchema` (strict `{ sessionId }` UUID payload) in `packages/shared/src/schemas/matching.ts` + schema unit test assertions.
- `MatchingSessionService` (`apps/api/src/matching/matching-session.service.ts`) implementing deadlock-free advisory + row-locked lifecycle transitions (`MATCH_FOUND -> ACCEPTED -> ACTIVE`, `SKIPPED`, `DISCONNECTED`, lazy `EXPIRED`), idempotent repeated requests, atomic dual-slot release, `MatchingHistory` + `MatchingEvent` persistence, non-PII `AuditService` logging, Redis cooldown writes, and strictly allowlisted safe peer cards.
- `MatchingController` & `MatchingModule` exposing `GET /matching/status`, `POST /matching/accept`, `POST /matching/skip`, `POST /matching/disconnect`, and `GET /matching/history` with existing session auth, CSRF, throttling, and Zod validation.
- Unit tests (`matching-session.service.spec.ts`), real PostgreSQL 17 + Redis 7 lifecycle E2E suite (`matching-lifecycle.integration.e2e-spec.ts`), and Step 6 Lua/finalization regression tests in `matching-queue.integration.e2e-spec.ts`.
- Documented Step 7 endpoints in `docs/API_DOCUMENTATION.md`.

## [0.4.0-step6] — Phase 04 Step 6: Two-Phase Redis Queue & Reconciliation (2026-12-31)

### Added

- Internal `MatchingQueueModule` (no HTTP endpoints yet) wiring existing `RedisService`, `PrismaService`, `BlocksService`, and matching services.
- Versioned Redis queue constants & UUID-validated key builders (`matching-queue.constants.ts`) and 5 documented atomic Lua scripts (`matching-lua.scripts.ts`).
- `MatchingQueueService` implementing two-phase enqueue (PG commit before Redis ticket), idempotent duplicate reuse, heartbeat TTL (`120s`) with throttled PG `lastHeartbeatAt` (`20s`), atomic pair reservation (`10s` lease), deadlock-safe PostgreSQL survivor-merge with bounded retry, post-commit idempotent finalization, and PG-verified rollback recovery.
- `MatchingReconciliationService` running every `15s` under an in-process reentrancy guard and owner-only distributed Redis lock (`RELEASE_LOCK_IF_OWNER_LUA`) to expire timed-out `WAITING` sessions, rehydrate missing tickets after Redis loss, reconcile expired `CLAIMING` leases, and remove stale queue entries in batches of `100`.
- Extended `RedisClientLike` typing in `RedisService` (zero new dependencies, single Redis connection) and added optional `allowedActiveSessionId` support on `MatchingEligibilityService` for atomic in-flight merge validation.
- Unit tests (`matching-queue.service.spec.ts`, `matching-reconciliation.service.spec.ts`) and real Redis 7 + PostgreSQL 17 integration suite (`matching-queue.integration.e2e-spec.ts`).

## [0.3.0] — Phase 03: User Profile & Preferences Foundation (2026-12-31)

### Added

- Additive Prisma migration `20261231081457_phase_03_profile_preferences` applied to `milon_hobe_dev` and `milon_hobe_test`: visibility & onboarding columns on `user_profiles` (default `HIDDEN`), curated `interests` + `user_interests`, `user_languages` (single primary partial unique index), and private 1:1 `user_connection_preferences` (`preferred_min_age` default `18`, `preferred_max_age` default `null`).
- Idempotent seed script (`apps/api/prisma/seed.mjs`) with 40 curated interests across 8 categories (no extra dependencies).
- Shared Phase 03 constants & strict Zod schemas (`packages/shared/src/constants/profile.ts`, `schemas/profile.ts`) + unit tests.
- NestJS `InterestsModule`, `PreferencesService`, visibility/language/preference/onboarding endpoints on `/users/me/*`, consent-gated matching flags (`MATCHING_DATA_USE`), handle availability check (`/profiles/check-handle`), and visibility-aware `/profiles/:handle`.
- Responsive light-theme-only UI (minimal inline styling, zero new icon dependencies): `/onboarding`, `/settings/profile`, `/settings/preferences`, `/settings/privacy`, `/settings/security`, and `/u/[handle]`.
- Real PostgreSQL integration test suite `apps/api/test/profile-preferences.integration.e2e-spec.ts` verifying catalog seed, handle checks, transactional interests/languages, consent gating, onboarding default `HIDDEN`, visibility matrix (`HIDDEN` / `SIGNED_IN_ONLY` / `PUBLIC` + field toggles), and PostgreSQL `CHECK`/partial-unique constraints.

## [0.2.0] — Phase 02: Database Architecture & Authentication Foundation (2026-12-31)

### Added

- Installed minimal Phase 02 API dependencies: `@prisma/adapter-pg@7.10.1`, `pg`, `cookie-parser`, `@nestjs/throttler`, `@node-rs/argon2` (verified natively on Node.js `v26.14.0`), `@types/pg`, `@types/cookie-parser`.
- Shared auth contracts and enums (`packages/shared/src/constants/auth.ts`, `schemas/auth.ts`) and strict UTC 18+ age eligibility helper with leap-year rules (`utils/age.ts`) plus unit tests.
- Complete Phase 02 Prisma 7 PostgreSQL schema (`users`, `user_profiles`, `user_private_attributes`, `user_role_assignments`, `user_consents`, `sessions`, `auth_tokens`, `audit_logs`) with client generation and documented SQL `CHECK`/partial-unique constraints (`apps/api/prisma/migrations/README.md`).
- Docker Compose defaults switched to `5433` / `6380` with `init-test-db.sql` for automatic `milon_hobe_test` provisioning without affecting existing local services.
- NestJS modules: `DatabaseModule` (`@prisma/adapter-pg`), `AuditModule` (allowlisted non-PII metadata + salted IP hashing), `MailModule` (`DevConsoleMailSender`), `AuthModule` (Argon2id, opaque HttpOnly sessions, hashed single-use tokens, anti-enumeration, lockout, rotation, revocation), `UsersModule` (`/users/me/*`), `ProfilesModule` (strict public allowlist `/profiles/:handle`), and `/health/ready`.
- Global deny-by-default security guards (`ThrottlerGuard`, `SessionAuthGuard`, `CsrfGuard`, `RolesGuard`) and `ZodValidationPipe`.
- Minimal light-theme-only authentication UI pages (`/login`, `/register`, `/verify-email`, `/forgot-password`, `/reset-password`) and cookie/CSRF fetch client (`apps/web/src/lib/api-client.ts`).
- Unit tests covering age eligibility, auth schemas, Argon2id hashing/policy, CSRF, RBAC, audit redaction, crypto utils, and cookie parsing, plus real PostgreSQL integration test suite (`apps/api/test/auth.integration.e2e-spec.ts`, gated on `DATABASE_TEST_URL`).

- Initial Prisma migration `20261231080603_phase_02_auth_foundation` generated, reviewed, hardened with PostgreSQL `CHECK` constraints and partial unique index, and applied to both `milon_hobe_dev` and `milon_hobe_test` on Docker PostgreSQL 17 (`127.0.0.1:5433`).
- Real PostgreSQL integration & E2E tests verified against `milon_hobe_test` (readiness probe, registration, anti-enumeration, underage/mass-assignment rejection, email verification & replay prevention, login cookie/CSRF, public profile privacy isolation, cross-user session IDOR protection, logout revocation, password reset & session revocation, account lockout after 5 failures, DB `CHECK` constraint and partial unique index enforcement).

## [0.1.0] — Phase 01: Project Foundation (2026-12-31)

### Added

- `pnpm` workspace monorepo structure (`apps/web`, `apps/api`, `packages/shared`, `infrastructure/docker`, `docs`, `.github/workflows`).
- Root TypeScript strict config (`tsconfig.base.json`), ESLint flat config (`eslint.config.mjs`), Prettier config, `.editorconfig`, `.gitattributes`, `.node-version`, `.gitignore`, and `.env.example`.
- `packages/shared` with brand constants, light-theme color palette tokens, planned module list, and Zod schemas (`HealthResponseSchema`, `ApiErrorSchema`, `NodeEnvSchema`) with Vitest unit tests.
- `apps/api` NestJS 11 foundation with `helmet`, explicit CORS allowlist, `1mb` JSON limit, global exception filter, Zod env validation, `GET /api/v1/health`, initial Prisma 7 schema and `prisma.config.ts`, Jest unit tests, and Supertest e2e health test.
- `apps/web` Next.js App Router foundation shell enforcing the light theme palette (`#FFFFFF`, `#F8F8FC`, `#8064D8`, `#F3A9CB`, `#242333`, `#777789`, `#ECECF2`), `Inter` and `Manrope` typography, `MotionConfig reducedMotion="user"`, basic HTTP security headers, Zod public env validation, and Vitest unit test.
- Local Docker Compose definition (`infrastructure/docker/docker-compose.yml`) for PostgreSQL 17 and Redis 7 bound to `127.0.0.1` with healthchecks and named volumes.
- GitHub Actions CI workflow (`.github/workflows/ci.yml`) for lint, typecheck, unit tests, and build.
- Initial project documentation (`README.md`, `PRD.md`, `ARCHITECTURE.md`, `SECURITY.md`, `API_DOCUMENTATION.md`, `DATABASE_DESIGN.md`, `DEVELOPMENT_GUIDE.md`, `CHANGELOG.md`).

### Notes

- No platform domain modules (auth, matching, chat, moderation, verification, etc.) are implemented yet.
