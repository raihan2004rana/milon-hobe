# Database Design — Milon Hobe

**Status:** Phase 02 (Schema Implemented, Migrated & Verified Against Live PostgreSQL 17)  
**Database Engine:** PostgreSQL 17 (via Prisma `7.10.1` + `@prisma/adapter-pg`)

## 1. Current Schema State

`apps/api/prisma/schema.prisma` defines the Phase 02 domain schema, and `apps/api/prisma.config.ts` configures the datasource URL per Prisma 7 conventions. Migration `20261231080603_phase_02_auth_foundation` has been applied to both `milon_hobe_dev` and `milon_hobe_test` on Docker PostgreSQL 17 (`127.0.0.1:5433`). **No identity documents, government IDs, selfies, matching tables, chat tables, or moderation tables exist in this phase.**

## 2. Implemented Models

| Table                     | Purpose                                                                                                                                                                                                 | Sensitive / Public Boundary                         |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| `users`                   | Auth credentials, email verification state, lockout counters, account status, soft-delete timestamp                                                                                                     | **Private** (never exposed directly)                |
| `user_profiles`           | Public-safe handle (`[a-z0-9_]{3,30}`), chosen display name, country code, language, bio, discoverability                                                                                               | **Public projection** (allowlisted `select`)        |
| `user_private_attributes` | `date_of_birth` (`@db.Date`), `is_adult_verified`, distinct `gender_identity` (+ self-describe), distinct nullable `sexual_orientation` (+ self-describe), opt-in matching flags, connection categories | **Private** (never joined on public profile routes) |
| `user_role_assignments`   | RBAC roles (`USER`, `MODERATOR`, `TRUST_SAFETY_REVIEWER`, `ADMIN`, `SUPER_ADMIN`) with grantor & revocation timestamp                                                                                   | **Internal**                                        |
| `user_consents`           | Append-only versioned consent ledger (`TERMS`, `PRIVACY_POLICY`, `AGE_18_ATTESTATION`, `MATCHING_DATA_USE`) with salted IP hash                                                                         | **Private / Append-only**                           |
| `sessions`                | Opaque server-side sessions storing **only** SHA-256 `token_hash` and `csrf_token_hash`, idle/expiry/revoked timestamps, truncated UA, salted IP hash                                                   | **Private / Security**                              |
| `auth_tokens`             | Single-use SHA-256 hashed tokens (`EMAIL_VERIFICATION` 24h, `PASSWORD_RESET` 30m)                                                                                                                       | **Private / Security**                              |
| `audit_logs`              | Append-only non-PII security event trail (`actor_user_id`, `action`, `target_type`, `target_id`, allowlisted metadata, salted IP hash)                                                                  | **Internal / Append-only**                          |

## 3. PostgreSQL Constraints (Applied & Verified)

- `users_email_lowercase_check`: `CHECK ("email" = lower("email"))`
- `users_failed_login_attempts_non_negative_check`: `CHECK ("failed_login_attempts" >= 0)`
- `user_profiles_handle_format_check`: `CHECK ("handle" ~ '^[a-z0-9_]{3,30}$')`
- `user_private_attributes_dob_not_future_check`: `CHECK ("date_of_birth" <= CURRENT_DATE)`
- `user_role_assignments_active_unique_idx`: partial unique index on `("user_id", "role") WHERE "revoked_at" IS NULL`

## 4. Planned Schema Principles (Phase 03+)

- Atomic exclusive connections enforced via PostgreSQL transactions and partial unique indexes.
- Normalized `(user_a_id, user_b_id)` ordering for symmetric blocks, matches, and exclusive connections.
- Provider-backed identity verification metadata with strict encryption, retention, and deletion policies.

## 5. Phase 03 Additions (Applied & Verified)

Migration `20261231081457_phase_03_profile_preferences` added strictly additive schema changes on both `milon_hobe_dev` and `milon_hobe_test`:

- Extended `user_profiles` with `profile_visibility` (default `HIDDEN`), `show_country`, `show_bio`, `show_interests`, `onboarding_step` (`0..4`), and `onboarding_completed_at`.
- Added curated `interests` catalog (40 idempotently seeded rows across 8 categories via `apps/api/prisma/seed.mjs`) and `user_interests` join table.
- Added `user_languages` with partial unique index `user_languages_single_primary_idx` (`WHERE is_primary = true`).
- Added private 1:1 `user_connection_preferences` (`preferred_min_age` default `18`, `preferred_max_age` default `NULL`, `global_discovery` default `true`; reuses `user_private_attributes.preferred_connection_categories` with zero duplication).
- Custom `CHECK` constraints verified: `user_profiles_onboarding_step_range_check`, `interests_slug_format_check`, `user_connection_preferences_min_age_check`, `user_connection_preferences_max_age_check`.
