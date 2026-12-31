# API Documentation — Milon Hobe

**Status:** Phase 02 (Auth, User Account, Private Attributes, Consents & Public Profile Endpoints Implemented)  
**Base URL (local dev):** `http://localhost:4000/api/v1`

## 1. Conventions & Security Headers

- Prefix: `/api/v1`
- Validation: Strict Zod schemas rejecting unknown fields (`400 Bad Request`)
- Authentication: Opaque `HttpOnly; SameSite=Lax` cookie (`mh_session`). Raw tokens are never stored in the database.
- CSRF protection: State-changing cookie-authenticated requests require matching `Origin` and `X-CSRF-Token` header matching the session's hashed CSRF token (mirrored in non-HttpOnly `mh_csrf` cookie for same-origin web UI).
- Error format: Standard `ApiErrorSchema` envelope (`statusCode`, `error`, `message`, `timestamp`, `path`).

## 2. Implemented Endpoints

### Health

- `GET /health` (`@Public`) — API liveness check
- `GET /health/ready` (`@Public`) — Readiness check executing `SELECT 1` against PostgreSQL (`503` when DB unavailable)

### Authentication (`/auth`)

| Method | Path                        | Auth           | Rate Limit | Notes                                                                                                                                                          |
| ------ | --------------------------- | -------------- | ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST` | `/auth/register`            | `@Public`      | 5 / 15m    | Enforces 18+ UTC check, Argon2id hash, assigns `USER` role only, strict anti-enumeration (`202 Accepted` on new or duplicate email; `409` on duplicate handle) |
| `POST` | `/auth/verify-email`        | `@Public`      | 10 / 15m   | Atomically consumes single-use 24h email verification token                                                                                                    |
| `POST` | `/auth/resend-verification` | `@Public`      | 3 / 15m    | Generic `202 Accepted` anti-enumeration response                                                                                                               |
| `POST` | `/auth/login`               | `@Public`      | 10 / 15m   | Constant-time Argon2id check, lockout after 5 failures (15 min), mints fresh session + CSRF cookie                                                             |
| `POST` | `/auth/logout`              | Session + CSRF | Default    | Revokes current session, clears cookies                                                                                                                        |
| `POST` | `/auth/logout-all`          | Session + CSRF | Default    | Revokes all active sessions for user, clears cookies                                                                                                           |
| `POST` | `/auth/forgot-password`     | `@Public`      | 3 / 15m    | Generic `202 Accepted`; issues single-use 30m reset token for eligible accounts                                                                                |
| `POST` | `/auth/reset-password`      | `@Public`      | 10 / 15m   | Atomically consumes reset token, updates Argon2id hash, revokes **all** sessions                                                                               |
| `POST` | `/auth/change-password`     | Session + CSRF | 5 / 15m    | Verifies current password, revokes other sessions, rotates current session                                                                                     |
| `GET`  | `/auth/me`                  | Session        | Default    | Safe summary (`userId`, `emailVerified`, `accountStatus`, `roles`, `handle`, `displayName`)                                                                    |

### Own Account & Privacy (`/users/me`)

- `GET /users/me/sessions` — Lists active sessions (no raw tokens, hashes, or IPs)
- `DELETE /users/me/sessions/:id` — Revokes a session owned by the authenticated user (IDOR-protected)
- `GET /users/me/profile` / `PATCH /users/me/profile` — Reads/updates public-safe profile fields
- `GET /users/me/private-attributes` / `PATCH /users/me/private-attributes` — Reads/updates separate `genderIdentity`, `sexualOrientation`, matching opt-in flags, and connection categories (**DOB is never editable here**)
- `GET /users/me/consents` / `POST /users/me/consents` — Views and appends versioned consent entries
- `DELETE /users/me` — Soft-deactivates account after password verification and revokes all sessions

### Public Profiles (`/profiles`)

- `GET /profiles/:handle` (`@Public`) — Returns **strict allowlist only**: `{ handle, displayName, countryCode, preferredLanguage, bio }`. Never exposes email, DOB, password hash, private identity attributes, or account status.

## 3. Planned Endpoints (Not Yet Implemented)

- Global random matching, personality questionnaire & compatibility scoring, real-time Socket.IO chat, exclusive connections, AI moderation/appeals, identity verification, consent-based meetings, and admin analytics.

## 4. Phase 03 Endpoints (Implemented & Verified)

| Method          | Path                             | Access                         | Notes                                                                                                                                                                     |
| --------------- | -------------------------------- | ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET`           | `/interests`                     | `@Public`                      | Active curated interest catalog (40 seeded entries)                                                                                                                       |
| `GET`           | `/profiles/check-handle?handle=` | `@Public` (30/min)             | Returns `{ available: boolean }`                                                                                                                                          |
| `GET`           | `/profiles/:handle`              | `@Public` _(optional session)_ | Enforces `HIDDEN` (`404`), `SIGNED_IN_ONLY` (`404` anon / `200` member), `PUBLIC`, and `showCountry`/`showBio`/`showInterests` toggles. Never exposes private attributes. |
| `PATCH`         | `/users/me/visibility`           | Session + CSRF                 | Updates `profileVisibility` & `show*` toggles; blocks non-`HIDDEN` until onboarding completes; syncs `isDiscoverable` transactionally                                     |
| `GET` / `PUT`   | `/users/me/interests`            | Session / + CSRF               | Optional `0..12` unique curated slugs replaced transactionally                                                                                                            |
| `GET` / `PUT`   | `/users/me/languages`            | Session / + CSRF               | `1..6` unique BCP 47 tags with exactly one `isPrimary`; syncs `UserProfile.preferredLanguage`                                                                             |
| `GET` / `PATCH` | `/users/me/preferences`          | Session / + CSRF               | Private connection preferences (`preferredMinAge >= 18`, `preferredMaxAge >= min` or `null`, global/countries/languages/genders + reused `preferredConnectionCategories`) |
| `GET`           | `/users/me/onboarding`           | Session                        | Onboarding progress, missing fields, visibility                                                                                                                           |
| `POST`          | `/users/me/onboarding/step`      | Session + CSRF                 | Saves step progress (`1..4`)                                                                                                                                              |
| `POST`          | `/users/me/onboarding/complete`  | Session + CSRF                 | Marks onboarding complete; defaults `profileVisibility` to `HIDDEN`                                                                                                       |

Enabling `useGenderForMatching` or `useOrientationForMatching` on `PATCH /users/me/private-attributes` (or during registration) now requires active `MATCHING_DATA_USE` consent.

## 4. Phase 03 Endpoints (Implemented & Verified)

| Method          | Path                             | Access                         | Notes                                                                                                                                                                     |
| --------------- | -------------------------------- | ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET`           | `/interests`                     | `@Public`                      | Active curated interest catalog (40 seeded entries)                                                                                                                       |
| `GET`           | `/profiles/check-handle?handle=` | `@Public` (30/min)             | Returns `{ available: boolean }`                                                                                                                                          |
| `GET`           | `/profiles/:handle`              | `@Public` _(optional session)_ | Enforces `HIDDEN` (`404`), `SIGNED_IN_ONLY` (`404` anon / `200` member), `PUBLIC`, and `showCountry`/`showBio`/`showInterests` toggles. Never exposes private attributes. |
| `PATCH`         | `/users/me/visibility`           | Session + CSRF                 | Updates `profileVisibility` & `show*` toggles; blocks non-`HIDDEN` until onboarding completes; syncs `isDiscoverable` transactionally                                     |
| `GET` / `PUT`   | `/users/me/interests`            | Session / + CSRF               | Optional `0..12` unique curated slugs replaced transactionally                                                                                                            |
| `GET` / `PUT`   | `/users/me/languages`            | Session / + CSRF               | `1..6` unique BCP 47 tags with exactly one `isPrimary`; syncs `UserProfile.preferredLanguage`                                                                             |
| `GET` / `PATCH` | `/users/me/preferences`          | Session / + CSRF               | Private connection preferences (`preferredMinAge >= 18`, `preferredMaxAge >= min` or `null`, global/countries/languages/genders + reused `preferredConnectionCategories`) |
| `GET`           | `/users/me/onboarding`           | Session                        | Onboarding progress, missing fields, visibility                                                                                                                           |
| `POST`          | `/users/me/onboarding/step`      | Session + CSRF                 | Saves step progress (`1..4`)                                                                                                                                              |
| `POST`          | `/users/me/onboarding/complete`  | Session + CSRF                 | Marks onboarding complete; defaults `profileVisibility` to `HIDDEN`                                                                                                       |

Enabling `useGenderForMatching` or `useOrientationForMatching` on `PATCH /users/me/private-attributes` (or during registration) now requires active `MATCHING_DATA_USE` consent.
