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

## 6. Phase 05 Step 1 Additions (Applied & Verified)

Migration `20270101044314_phase_05_personality_assessment_foundation` added strictly additive schema changes on both `milon_hobe_dev` and `milon_hobe_test`:

- Extended `ConsentType` enum with `PERSONALITY_ASSESSMENT_DATA_USE`.
- Added enums `AssessmentQuestionnaireStatus` (`DRAFT`, `PUBLISHED`, `RETIRED`), `AssessmentQuestionType` (`LIKERT_5`, `SINGLE_CHOICE`, `MULTI_CHOICE`), and `AssessmentAttemptStatus` (`IN_PROGRESS`, `COMPLETED`, `ABANDONED`).
- Added 7 normalized tables:

| Table                       | Purpose                                                                                      | Boundary                             |
| --------------------------- | -------------------------------------------------------------------------------------------- | ------------------------------------ |
| `personality_dimensions`    | Non-clinical social-discovery trait catalog (5 seeded dimensions)                            | Internal / Reference                 |
| `assessment_questionnaires` | Versioned questionnaires (`(key, version)` unique) with disclaimer & status                  | Reference (immutable once published) |
| `assessment_questions`      | Version-bound questions (`scoring_weight`, `reverse_scored` server-only)                     | Reference (weights never exposed)    |
| `assessment_options`        | Question options (`score_value` server-only)                                                 | Reference (weights never exposed)    |
| `assessment_attempts`       | Per-user version-locked attempts (`IN_PROGRESS`, `COMPLETED`, `ABANDONED`)                   | **Private (owner-only)**             |
| `assessment_answers`        | One answer row per `(attempt_id, question_id)` (`LIKERT_5`, `SINGLE_CHOICE`, `MULTI_CHOICE`) | **Private (owner-only)**             |
| `assessment_results`        | Versioned server-computed dimension scores (`(attempt_id, algorithm_version)` unique)        | **Private (owner-only)**             |

- Custom PostgreSQL hardening:
  - Partial unique index `assessment_attempts_single_in_progress_idx` on `("user_id", "questionnaire_id") WHERE "status" = 'IN_PROGRESS'`.
  - Key/range/timestamp `CHECK` constraints (`version >= 1`, `scoring_weight > 0`, `likert_value BETWEEN 1 AND 5`, `published_at` and terminal timestamps consistency).
  - Immutability triggers blocking edits/deletes on `PUBLISHED`/`RETIRED` questionnaires (allowing only `PUBLISHED -> RETIRED`), their questions, and their options (including cross-parent moves), plus triggers blocking mutations to terminal attempts and their answers while allowing `ON DELETE CASCADE` on account deletion.
- Deterministic idempotent seed in `apps/api/prisma/seed.mjs`: seeds 5 non-clinical dimensions and publishes `milon_discovery_core` v1 (10 questions), skipping immutable content safely on reruns. Zero fake user assessment results are seeded.
- **Step 2 additive migration (`20270101051119_phase_05_step2_question_selection_bounds`):** added `min_selections` (default `1`) and `max_selections` (default `5`) on `assessment_questions` with `CHECK (min_selections >= 0 AND max_selections >= 1 AND max_selections >= min_selections AND max_selections <= 5)`. Because `milon_discovery_core` v1 is immutable once published, existing v1 rows were not modified directly.
- **Step 3 additive migration (`20270101052500_phase_05_step3_immutable_results`):** added PL/pgSQL trigger `assessment_results_immutability_trg` preventing updates to `id`, `attempt_id`, `user_id`, `questionnaire_id`, `questionnaire_version`, `algorithm_version`, `dimension_scores`, or `calculated_at` while permitting `is_latest_for_algorithm` toggle for future algorithm migrations and `ON DELETE CASCADE` on user account deletion.
- **Step 5 additive migration (`20270101054330_phase_05_step5_ai_insight_consent`):** added `PERSONALITY_AI_INSIGHT_DATA_PROCESSING` to the `ConsentType` enum so users can grant and revoke AI-assisted explanatory processing separately via the existing append-only `user_consents` ledger. **No AI insight storage table or cache was added** — insights are generated ephemerally so consent withdrawal stops access immediately with zero retained private insight rows.

## 7. Phase 06 Additions (Applied & Verified)

Migration `20270101091215_phase_06_exclusive_connections` added strictly additive schema changes on both `milon_hobe_dev` and `milon_hobe_test`:

- Added enum `ExclusiveConnectionStatus` (`PENDING`, `ACTIVE`, `DECLINED`, `CANCELLED`, `ENDED`, `EXPIRED`, `SAFETY_ENDED`).
- Added table `exclusive_connections` referencing `matching_sessions(id)` and canonical pair `users(id)` (`user_a_id`, `user_b_id`, `initiator_user_id`, `recipient_user_id`, nullable `ended_by_user_id`). Stores **zero** private reasons, contact details, location, gender identity, sexual orientation, raw personality answers, or compatibility scores.
- Custom PostgreSQL hardening verified:
  - `exclusive_connections_canonical_pair_check`: `CHECK ("user_a_id" < "user_b_id")`
  - `exclusive_connections_participants_check`: ensures initiator and recipient are distinct members of `(user_a_id, user_b_id)`
  - `exclusive_connections_active_requires_mutual_accept_check`: ensures `ACTIVE` requires non-null `recipient_accepted_at` and `activated_at`
  - Partial unique index `exclusive_connections_one_live_per_pair_idx` on `("user_a_id", "user_b_id") WHERE "status" IN ('PENDING', 'ACTIVE')`
  - PL/pgSQL trigger `exclusive_connections_lifecycle_trg` preventing terminal state reactivation or identity column mutation.

## 8. Phase 07 Additions (Applied & Verified)

Migration `20270101093456_phase_07_safety_moderation` added strictly additive schema changes on both `milon_hobe_dev` and `milon_hobe_test`:

- Added enums `SafetyReportCategory`, `SafetyReportStatus`, `SafetyReportPriority`, `SafetyEvidenceType`, `ModerationActionType`, `ModerationActionStatus`, `ModerationAppealStatus`.
- Added 5 normalized tables: `safety_reports`, `report_evidence_refs`, `moderation_notes`, `moderation_actions`, `moderation_appeals`.
- Custom PostgreSQL hardening verified:
  - `safety_reports_no_self_report_check`: prevents self-reporting
  - `moderation_actions_temp_suspension_requires_expiry_check`: requires `expires_at` on `TEMPORARY_SUSPENSION`
  - Partial unique index `safety_reports_no_duplicate_open_idx`: blocks duplicate open reports per `(reporter_user_id, target_user_id, category)`
  - Partial unique index `moderation_appeals_one_live_per_action_idx`: allows at most one active appeal per `moderation_action_id`
  - PL/pgSQL trigger `report_evidence_refs_immutable_trg`: prevents silent updates to submitted evidence references.

## 9. Phase 08 Additions (Applied & Verified)

Migration `20270101095622_phase_08_verification_and_meetings` added strictly additive schema changes on both `milon_hobe_dev` and `milon_hobe_test`:

- Extended `ConsentType` enum with `IDENTITY_VERIFICATION_DATA_PROCESSING`, `AGE_VERIFICATION_DATA_PROCESSING`, `MEETING_DATA_PROCESSING`, `LOCATION_SHARING`, `EMERGENCY_CONTACT_DATA_PROCESSING`, and `SAFETY_NOTIFICATION_AUTHORIZATION`.
- Added enums `VerificationType`, `VerificationStatus`, `VerificationRejectionReason`, `MeetingStatus`, `MeetingType`, `EmergencyContactMethod`, and `SafetyCheckInType`.
- Added 6 tables: `verification_requests` (opaque `provider_id`/`provider_ref` only — zero raw IDs/selfies/biometrics), `meeting_preferences`, `meeting_requests` (canonical `user_a_id < user_b_id`), `meeting_location_shares`, `emergency_contacts`, and `safety_check_in_events`.
- Custom PostgreSQL hardening applied:
  - `verification_requests_one_live_per_user_type_idx` (partial unique `WHERE status IN ('PENDING','IN_REVIEW','REQUIRES_RESUBMISSION')`).
  - `meeting_requests_canonical_pair_check` & `meeting_requests_participants_check`.
  - `meeting_requests_one_live_per_pair_idx` (partial unique `WHERE status IN ('PENDING','ACCEPTED','SCHEDULED')`).
  - `meeting_requests_lifecycle_trg` blocking reactivation of terminal meeting statuses.
  - `verification_requests_lifecycle_trg` blocking reactivation of `REJECTED`/`EXPIRED`/`CANCELLED` verification requests.
- **Additive Trust-Boundary Hardening Migration (`20270101101633_phase_08_verification_trust_boundary`):**
  - Added `provider_verified_at` (`TIMESTAMP(3)`), `provider_attestation_hash` (`VARCHAR(64)`), and `revoked_at` (`TIMESTAMP(3)`) plus index `verification_requests_user_id_verification_type_created_at_idx`.
  - Added `CHECK` constraint `verification_requests_verified_evidence_check`: requires `provider_id` (non-empty, `<> 'none'`), `provider_ref`, `provider_verified_at`, 64-char hex `provider_attestation_hash`, `verified_at`, and `revoked_at IS NULL` for any `VERIFIED` row.
  - Upgraded `enforce_verification_request_lifecycle()` trigger to also block transitions into `VERIFIED` without full unrevoked attestation and make `user_id`, `verification_type`, `provider_id`, `provider_ref`, `provider_verified_at`, and `provider_attestation_hash` immutable once `provider_verified_at` is recorded.

## 10. Phase 09 Additions (Advanced Communication — Applied & Verified)

Migration `20270102023201_phase_09_advanced_communication` applied cleanly to both `milon_hobe_dev` and `milon_hobe_test`:

- Extended `SafetyEvidenceType` with `CONVERSATION_REF` and `MESSAGE_REF`.
- Added enums `ConversationStatus` (`ACTIVE`, `ENDED`, `SAFETY_ENDED`), `MessageType` (`TEXT`, `SYSTEM`), and `NotificationType` (`NEW_MESSAGE`, `MESSAGE_REACTION`, `CONNECTION_ACTIVE`).
- Added `show_presence_status` (`Boolean`, default `true`) on `user_profiles`.
- Added 5 tables: `conversations` (unique `exclusive_connection_id`, canonical pair `participant_a_id < participant_b_id`), `conversation_participants` (per-user read/delivered cursors, `muted_at`, `archived_at`), `messages` (unique `(conversation_id, sender_id, client_message_id)`, soft-delete via `deleted_at`), `message_reactions` (unique `(message_id, user_id, reaction)`), and `notifications` (unique `(user_id, notification_type, message_id)`, zero message bodies stored).
- Custom PostgreSQL hardening applied & verified:
  - `conversations_canonical_pair_check` (`participant_a_id < participant_b_id`)
  - `conversations_ended_timestamp_check` (`status = 'ACTIVE' OR ended_at IS NOT NULL`)
  - `messages_content_non_empty_check` (`length(btrim(content)) > 0 AND char_length(content) <= 2000`)
  - `message_reactions_allowlist_check` (restricted to `👍`, `❤️`, `😂`, `😮`, `😢`, `🙏`)
  - Partial unique indexes `messages_non_null_client_id_idx` and `notifications_non_null_message_dedup_idx` (explicitly handling PostgreSQL `NULL` semantics)
  - `conversations_lifecycle_trg` blocking reactivation of `ENDED` / `SAFETY_ENDED` conversations.

## Phase 10 — Audit Log Immutability & Indexing

Migration `20270102030610_phase_10_audit_immutability_and_ops` applied cleanly to both `milon_hobe_dev` and `milon_hobe_test` (`13` total migrations):

- Added optional additive columns to `audit_logs`: `outcome` (`VARCHAR(32)`), `reason` (`VARCHAR(120)`), `request_id` (`VARCHAR(64)`).
- Added indexes: `audit_logs_target_type_target_id_created_at_idx`, `audit_logs_created_at_idx`.
- Applied trigger `audit_logs_immutable_trg` (`prevent_audit_log_mutation()`): blocks all `DELETE` operations and all `UPDATE` operations except exact FK anonymization (`actor_user_id -> NULL` with all other columns unchanged).
