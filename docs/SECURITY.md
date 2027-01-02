# Security & Privacy — Milon Hobe

**Status:** Phase 02 (Authentication & Privacy Baseline Implemented)

## 1. Controls Implemented

### Phase 01 Controls

- `helmet` security headers, disabled `x-powered-by`, explicit `WEB_ORIGIN` CORS allowlist, `1mb` JSON limit, global exception filter stripping stack traces.
- Web security headers (`nosniff`, `DENY`, `strict-origin-when-cross-origin`, `Permissions-Policy`).
- Fail-fast Zod env validation (production rejects missing `DATABASE_URL` or default `IP_HASH_SALT`).
- Local Docker Compose bound to `127.0.0.1` only.

### Phase 02 Controls

- **Password hashing:** Argon2id via `@node-rs/argon2` (`64 MiB`, `timeCost: 3`, `parallelism: 1`) verified natively on Node.js `v26.14.0`.
- **Password policy:** 12–128 characters, rejects common denylist passwords and passwords containing the email local part.
- **Opaque server-side sessions:** 32-byte CSPRNG cookie tokens (`HttpOnly; SameSite=Lax; Path=/; Secure` in production). Database stores **only SHA-256 hashes**.
- **Single-use hashed auth tokens:** Email verification (24h) and password reset (30m) invalidated on reissue and consumed atomically inside transactions (`consumedAt IS NULL AND expiresAt > now`).
- **Session lifecycle:** Fresh session on login, idle timeout (7d), absolute lifetime (30d), single-session & logout-all revocation, session rotation on password change, full revocation on password reset or account deactivation.
- **CSRF protection:** Global `CsrfGuard` checks `Origin` / `Referer` allowlist and compares hashed `X-CSRF-Token` header via `crypto.timingSafeEqual` on cookie-authenticated mutations.
- **Strict anti-enumeration & timing safety:** Generic `202` responses on register/resend/forgot-password; dummy Argon2id verification on missing users or duplicate emails.
- **Lockout & rate limiting:** `@nestjs/throttler` per-route limits + progressive temporary lockout (15 min after 5 failed attempts).
- **Deny-by-default RBAC:** Global `SessionAuthGuard`, `CsrfGuard`, and `RolesGuard` with explicit `@Public()` opt-out; self-registration only grants `USER`.
- **Validation & mass-assignment defense:** Zod `strictObject` schemas reject unknown fields (e.g., `role`, `accountStatus`, `isAdultVerified`, `dateOfBirth` on profile/private updates).
- **Privacy separation:** Distinct `genderIdentity` and `sexualOrientation` columns private by default; explicit Prisma `select` allowlist on `/profiles/:handle`; DOB immutable and private; zero identity documents stored in Phase 02.
- **Audit logging:** Append-only `AuditLog` with allowlisted non-PII metadata keys and salted SHA-256 IP hashes.

## 2. Planned Security Controls (Phase 03+)

- Redis-backed rate limiting (replacing in-memory throttler for multi-instance scale).
- Production transactional email provider adapter (`MailSender`).
- Tuned Content Security Policy (CSP).
- Encrypted, provider-backed identity verification with strict retention/deletion.
- Contextual AI moderation evidence access controls and human review/appeal workflows.

### Phase 03 Controls

- **Privacy-by-default visibility:** New profiles default to `HIDDEN` and remain non-discoverable until onboarding completes and the user explicitly selects `PUBLIC` or `SIGNED_IN_ONLY`.
- **Transactional synchronization:** `profileVisibility` and `isDiscoverable` update atomically inside Prisma transactions; `isDiscoverable` cannot be set directly through `PATCH /users/me/profile`.
- **Consent-gated matching flags:** Enabling `useGenderForMatching` or `useOrientationForMatching` requires an active (`granted: true`) `MATCHING_DATA_USE` consent record.
- **Anonymous/hidden parity:** `HIDDEN`, `PENDING_VERIFICATION`, `SUSPENDED`, `DELETED`, and anonymous views of `SIGNED_IN_ONLY` profiles all return `404 Profile not found`.
- **Per-field visibility allowlist:** Public responses omit `countryCode`, `bio`, or `interests` when the user toggles them off, and never return email, DOB, gender identity, sexual orientation, preferences, account status, or internal UUIDs.

### Phase 05 Step 1 Controls (Personality Assessment Foundation)

- **Consent-gated participation:** Starting an attempt, retrieving attempt details/progress/questionnaire, and saving answers all require an active latest `PERSONALITY_ASSESSMENT_DATA_USE` consent record in the append-only `user_consents` ledger (re-checked inside write transactions to prevent TOCTOU races; denials emit non-PII `PERSONALITY_ASSESSMENT_CONSENT_DENIED` audit events).
- **Strict privacy isolation:** Attempts, answers, and future results are private to their owner (`404` on foreign attempt IDs). Never returned in public profile APIs, peer cards, or matching history.
- **Zero scoring-weight leakage:** `GET /api/v1/personality/questionnaire/current` uses explicit `select` allowlists omitting `scoreValue`, `scoringWeight`, and `reverseScored`. Shared Zod schemas reject client-supplied `userId`, `scoreValue`, or unknown fields.
- **DB-enforced immutability:** PostgreSQL triggers prevent altering or deleting published/retired questionnaire versions, questions, or options, prevent mutating answers on `COMPLETED`/`ABANDONED` attempts, and prevent altering historical `assessment_results` scores, versions, or ownership.
- **Non-clinical & non-sensitive disclaimer:** Milon Hobe's personality questionnaire is a non-clinical personal reflection tool — not a psychological or psychiatric assessment, does not diagnose any condition or personality disorder, does not prove compatibility, does not guarantee relationship success, and must not determine a user's worth or eligibility for human connection. Gender identity, sexual orientation, ethnicity, and religion are never used as scoring inputs.
- **Pairwise compatibility isolation (Phase 05 Step 4):** `PersonalityCompatibilityService` is strictly internal (no arbitrary user-to-user HTTP endpoint), requires active verified 18+ eligibility, bidirectional block exclusion, and active `PERSONALITY_ASSESSMENT_DATA_USE` consent from **both** participants, runs ephemerally in memory (no persisted compatibility rows or cache), omits raw answers/dimension scores, and never integrates sensitive identity attributes. Similarity scores are explicitly not scientifically validated relationship predictors.
- **Audit logging & known limitations:** `PERSONALITY_ASSESSMENT_STARTED` records no raw answers or option values. Known audit-log hardening items tracked for pre-production: (1) `audit_logs` is append-only at the application layer only (no PostgreSQL `UPDATE`/`DELETE` trigger or privilege guard yet), (2) no audit-log retention/archival policy is defined yet, and (3) `AuditService.record()` catches persistence errors without rethrowing, so an audit-insert failure would not abort an outer transaction.

### Phase 05 Step 5 Controls (AI-Assisted Personality & Matching Insights)

- **Separate revocable AI consent:** `PERSONALITY_AI_INSIGHT_DATA_PROCESSING` (`2027-01-v1`, default NOT GRANTED) is distinct from `PERSONALITY_ASSESSMENT_DATA_USE`. Both consents are required before generating individual or pairwise insights, rechecked immediately before returning output to prevent TOCTOU withdrawal/deactivation/block races.
- **Strict data minimization & sensitive-attribute exclusion:** Providers receive only static server-owned system instructions and minimal qualitative/similarity bands inside explicit untrusted-data framing (`untrustedDataOnly: true`). Raw answers, exact numeric scores, `overallScore`, email, DOB, gender identity, sexual orientation, location, and internal user IDs are never included.
- **Non-revealing pairwise authorization:** Matching insights accept only an existing `MatchingSession` ID where the caller is a participant (`MATCH_FOUND`, `ACCEPTED`, `ACTIVE`) — never arbitrary peer user IDs. Any peer consent withdrawal, missing assessment, block, ineligibility, or version mismatch returns the exact same non-revealing `UNAVAILABLE` payload.
- **Prompt-injection & output safety:** AI providers have zero tools, actions, or DB access. Responses are bounded by timeout (`AbortController`), size limits, strict Zod schemas (no extra keys), HTML/script/control-character rejection, secret/injection-echo rejection, numeric-score-leak rejection, and non-clinical/non-guarantee language checks. Raw provider errors and credentials are redacted before logging.
- **Ephemeral generation (no stale retained insights):** No insight rows are persisted to PostgreSQL or cached in Redis. External AI inference is disabled by default (`AI_INSIGHTS_ENABLED=false`, `AI_PROVIDER=none`); deterministic templates are always labeled `DETERMINISTIC_FALLBACK`, never `AI_GENERATED`.

### Phase 06 Controls (Exclusive Connections)

- **Mutual opt-in & unilateral exit:** Initiators can never accept their own invitation (`403` + DB `CHECK` constraint). Either participant may immediately end an `ACTIVE` connection without the other's permission (even if platform consents or matching session changed).
- **Session-derived anti-IDOR:** Invitations require a legitimate `ACTIVE` `MatchingSession` ID where the caller is a participant — arbitrary peer `userId` injection is rejected (`z.strictObject`). Non-participants and blocked peers receive `404`.
- **Concurrency & terminal immutability:** Canonical pair advisory locks (namespace `601`) + `FOR UPDATE` + partial unique index prevent duplicate live connections and race conditions between simultaneous invite/accept/decline/end/block operations. DB trigger blocks terminal reactivation.
- **Privacy & non-blaming safety:** Peer projection omits email, DOB, phone, gender identity, sexual orientation, raw answers, compatibility scores, and `endedByUserId`. Block and account deactivation atomically mark live connections `SAFETY_ENDED` with `endedByUserId: null`, rendered neutrally as `"Ended"`.
- **Audit logging:** Non-PII events (`EXCLUSIVE_CONNECTION_INVITED`, `EXCLUSIVE_CONNECTION_ACTIVATED`, `EXCLUSIVE_CONNECTION_DECLINED`, `EXCLUSIVE_CONNECTION_CANCELLED`, `EXCLUSIVE_CONNECTION_ENDED`) log allowlisted `outcome` only; prior `audit_logs` limitations remain unchanged.

### Phase 07 Controls (Safety, Reporting & Moderation)

- **Least-privilege moderator RBAC:** Ordinary `USER` accounts receive `403` on every `/api/v1/moderation/*` endpoint. Basic `MODERATOR` accounts cannot issue `PERMANENT_SUSPENSION` or review appeals (`TRUST_SAFETY_REVIEWER`, `ADMIN`, or `SUPER_ADMIN` required). **No privileged accounts or default moderator passwords are seeded.** Operators must assign roles explicitly via secure server-side DB administration (`INSERT INTO user_role_assignments ...`) after identity verification.
- **Independent appeals & fairness:** Original enforcement actors cannot review appeals of their own actions (`403`). Overturning restores `accountStatus = 'ACTIVE'` (if no other active restriction remains) while preserving the original enforcement history (`status = 'OVERTURNED'`).
- **Reporter & note privacy:** Reported users never see reporter identity, private descriptions, internal notes, or other reports. Evidence access logs non-PII `MODERATION_EVIDENCE_ACCESSED`.
- **No autonomous AI punishment:** `AI_MODERATION_ENABLED` defaults to `false`. Deterministic rules suggest queue priority only — human review is mandatory for every enforcement decision.
- **Evidence security:** Metadata-only verified platform references (no binary uploads, no public URLs, no SSRF surface). DB trigger enforces immutability after submission.

### Phase 08 Controls (Verification, Adult Safeguards & Consent-Based Meetings)

- **Zero raw identity document storage:** `verification_requests` stores only opaque `provider_id`/`provider_ref`, `provider_verified_at`, `provider_attestation_hash`, `revoked_at`, status, and rejection reason category — never ID images, document numbers, selfies, or biometric templates.
- **Self-declared vs. trusted adult verification:** Registration sets `user_private_attributes.is_adult_verified = true` solely from self-declared birth date to track onboarding age attestation; this **does not** constitute trusted verification and **never** satisfies meeting eligibility. Trusted adult verification (`TRUSTED_VERIFIED`) strictly requires UTC exact age >= 18 plus a non-expired, unrevoked, provider-attested `ADULT_AGE_VERIFICATION` row. `IDENTITY_VERIFICATION` alone never grants adult eligibility.
- **Fail-closed reviewer approval & DB defense in depth:** Reviewers cannot independently mark a verification request `VERIFIED`. Both `VerificationService.reviewVerification()` and PostgreSQL (`verification_requests_verified_evidence_check` + `enforce_verification_request_lifecycle()`) reject transitions to `VERIFIED` unless a configured registered adapter matches `provider_id`, `provider_ref` is present, the request is unrevoked/unexpired, and the SHA-256 `provider_attestation_hash` matches `(requestId, userId, verificationType, providerId, providerRef, providerVerifiedAt)`. Authorized reviewers retain `REJECTED` and `REQUIRES_RESUBMISSION` actions; separation of duties blocks self-review (`403`).
- **Honest disabled provider defaults & meeting fail-closed policy:** `IDENTITY_VERIFICATION_ENABLED`, `AGE_VERIFICATION_ENABLED`, `LIVENESS_VERIFICATION_ENABLED`, `LOCATION_SHARING_ENABLED`, and `EMERGENCY_NOTIFICATIONS_ENABLED` all default to `false` (`IDENTITY_VERIFICATION_PROVIDER=none`). Protected meeting operations (`create`, `accept`, `schedule`, `confirm`) re-check trusted adult age verification for both participants inside the transaction and fail closed (`503` while unconfigured, `409` when either participant lacks trusted verification). Safe exits (`decline`, `cancel`, `complete`, `check-in`, `safe-completion`, `revokeLocationShare`) remain available.
- **Webhook authenticity & replay safety:** `VerificationProviderRegistry.verifyWebhookSignature()` enforces `crypto.timingSafeEqual` HMAC-SHA256 verification and a ±300s timestamp replay window. Note: `verification.controller.ts` currently computes the payload string via `JSON.stringify(body)`; production provider onboarding should enable Express raw-body capture to preserve exact signed bytes.
- **Separation of duties:** Reviewers cannot approve or reject their own verification requests (`403`). Ordinary `USER` accounts receive `403` on `/api/v1/moderation/verifications*`.
- **Mutual consent & safety cancellation:** Meetings strictly require an `ACTIVE` `ExclusiveConnection`, explicit `MEETING_DATA_PROCESSING` consent, and dual schedule confirmation. Blocking, ending the exclusive connection, moderation suspension, and soft-delete atomically transition live meetings to `SAFETY_CANCELLED` and revoke active location shares.
- **Emergency contact privacy:** Max 5 owner-only records, masked values in DTOs, never exposed to peers or ordinary moderators, deleted on account soft-delete, and never contacted autonomously (manual authorization logs `NOT_SENT_PROVIDER_DISABLED` while unconfigured).

### Phase 09 Controls (Advanced Communication & WebSocket Security)

- **NOT end-to-end encrypted:** Milon Hobe explicitly discloses that messages are server-readable (for history, delivery status, and safety review) and protected by application access controls and production TLS — never labeled "E2EE".
- **Relationship-anchored authorization:** Every HTTP and WebSocket read, send, edit, react, receipt, and subscribe operation verifies conversation membership, `ACTIVE` `ExclusiveConnection`, active non-deleted accounts, and zero bidirectional blocks. Non-participants receive `404`.
- **WebSocket hardening:** Authenticates via `HttpOnly` session cookie only (rejects query-string tokens), enforces allowed origins, validates all event payloads with strict Zod schemas, enforces **distributed Redis atomic Lua per-user connection cap** (`CHAT_MAX_CONNECTIONS_PER_USER`, fails closed with `REALTIME_UNAVAILABLE` if Redis is down), enforces **distributed Redis typing throttle** (`SET ... PX 1500 NX`), derives room names server-side, and never broadcasts peer internal UUIDs on typing/read/delivered events.
- **Privacy-aware presence:** Multi-session Redis sorted-set tracking with 5-minute rounded `lastActive` buckets. Hidden/blocked users return `HIDDEN` (never conflated with `OFFLINE`).
- **Safety & evidence protection:** Blocking, ending an `ExclusiveConnection`, moderation suspension, and account soft-delete atomically transition active conversations to `ENDED`/`SAFETY_ENDED`. Soft-deleted message content is hidden from peers (`content: null`) while rows remain preserved for authorized moderation evidence (`CONVERSATION_REF`, `MESSAGE_REF`). Message bodies are never written to notifications or audit logs.

## Phase 10 — Administrative RBAC, Audit Immutability & Production Hardening

- **Administrative RBAC:** Explicit least-privilege permission matrix (`ADMIN_ROLE_PERMISSIONS`) layered onto existing roles (`USER`, `MODERATOR`, `TRUST_SAFETY_REVIEWER`, `ADMIN`, `SUPER_ADMIN`). Enforced server-side via `@Roles(...)` + `hasAdminPermission()` in `AdminService`. Ordinary users receive zero permissions. First `SUPER_ADMIN` bootstrap is strictly CLI-only (`apps/api/scripts/bootstrap-super-admin.mjs`) with zero public HTTP endpoint.
- **Database-level audit immutability:** PostgreSQL trigger `audit_logs_immutable_trg` (`20270102030610_phase_10_audit_immutability_and_ops`) blocks all `DELETE` and all `UPDATE` operations except `ON DELETE SET NULL` anonymization of `actor_user_id` on account deletion. Critical privileged mutations pass `critical: true` to `AuditService.record()` so audit failures roll back the surrounding transaction. Production deployments must additionally use a non-owner runtime DB role without `UPDATE`/`DELETE`/`TRUNCATE` privileges on `audit_logs`.
- **Verification webhook raw-body HMAC:** `main.ts` captures exact request bytes (`req.rawBody`) and `VerificationController.handleWebhook()` verifies HMAC-SHA256 signatures against those exact bytes instead of re-serialized JSON.
- **Production fail-closed config & headers:** `validateEnv()` rejects non-HTTPS origins, `COOKIE_SECURE=false`, default/short `IP_HASH_SALT`, and enabled verification without a configured provider and `>= 32`-char `VERIFICATION_WEBHOOK_SECRET` in `NODE_ENV=production`. Next.js sets baseline `Content-Security-Policy` and production `Strict-Transport-Security`.
- **Correlation IDs & safe health endpoints:** `X-Request-Id` middleware echoes correlation IDs across responses, exceptions, and audit logs. Public `/health` and `/health/ready` never leak secrets, URLs, or migration counts; detailed diagnostics live at RBAC-gated `/api/v1/admin/health`.
