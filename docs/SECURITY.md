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
