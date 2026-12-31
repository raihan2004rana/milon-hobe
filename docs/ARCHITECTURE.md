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
