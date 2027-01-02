# Milon Hobe — Production Deployment & Disaster Recovery Runbook

> **Important:** This repository contains **local/reference production deployment artifacts**. No cloud deployment, DNS configuration, external provider account, or live production backup has been executed.

---

## 1. Architecture Overview

- **Topology:** TLS-terminating reverse proxy (Nginx / Caddy / Cloud ALB) → `web` (Next.js, port `3000`) & `api` (NestJS + Socket.IO, port `4000`) → private internal Docker network → `postgres` (PostgreSQL 17, NO public port) & `redis` (Redis 7 AOF with `requirepass`, NO public port).
- **Files:**
  - [apps/api/Dockerfile](file:///d:/Milon%20Hobe/apps/api/Dockerfile) — multi-stage build, non-root `milonhobe` user, `/api/v1/health` healthcheck.
  - [apps/web/Dockerfile](file:///d:/Milon%20Hobe/apps/web/Dockerfile) — multi-stage build, non-root `milonhobe` user, `/` healthcheck.
  - [docker-compose.prod.yml](file:///d:/Milon%20Hobe/infrastructure/docker/docker-compose.prod.yml) — fail-closed required env vars, resource limits, one-shot `migrate` service.
  - [.env.production.example](file:///d:/Milon%20Hobe/.env.production.example) — placeholders only, categorized by requirement and sensitivity.

---

## 2. Database Role Separation (Critical for Audit Immutability)

PostgreSQL trigger `audit_logs_immutable_trg` blocks all `DELETE` operations and all `UPDATE` operations except FK `actor_user_id -> NULL` anonymization when a `users` row is deleted. **A database superuser can bypass triggers.**

For production, provision two PostgreSQL roles:

1. **`milon_hobe_owner` (`MIGRATION_DATABASE_URL`)** — used strictly during one-shot `prisma migrate deploy`.
2. **`milon_hobe_app` (`DATABASE_URL`)** — used by the running API:
   - Grant `SELECT, INSERT, UPDATE, DELETE` on normal app tables.
   - Grant **only `SELECT, INSERT`** on `audit_logs` (revoke `UPDATE, DELETE, TRUNCATE`).
   - Run `actor_user_id` anonymization only via the FK `ON DELETE SET NULL` constraint or controlled owner job.

---

## 3. First-Admin Bootstrap Procedure

There is **no public HTTP endpoint** to become an administrator.

1. Register and email-verify the intended owner account through normal authentication.
2. Run the one-time CLI script against the target database with explicit confirmation:
   ```powershell
   $env:DATABASE_URL="postgresql://milon_hobe_owner:***@HOST/DB?schema=public"
   $env:BOOTSTRAP_ADMIN_EMAIL="owner@yourdomain.example"
   $env:CONFIRM_BOOTSTRAP_SUPER_ADMIN="YES"
   node apps/api/scripts/bootstrap-super-admin.mjs
   ```
3. The script refuses to run if any active `SUPER_ADMIN` already exists, never sets or resets passwords, and writes an immutable `ADMIN_BOOTSTRAP_SUPER_ADMIN` audit event.

---

## 4. Production Migration Procedure

1. Take and verify an encrypted PostgreSQL backup (Section 5).
2. Run `prisma migrate status` against `MIGRATION_DATABASE_URL` to review pending migrations.
3. Run `prisma migrate deploy` (via the `migrate` Compose service or release job) — **never** run `prisma migrate dev` or `prisma migrate reset` in production.
4. Confirm `GET /api/v1/health/ready` returns `200` and `GET /api/v1/admin/health` reports `schemaCompatible: true`.

---

## 5. Backup, Encryption, Retention & Recovery

- **Scripts (reference templates — never run destructively against existing DBs):**
  - Linux/macOS: [backup-postgres.sh](file:///d:/Milon%20Hobe/infrastructure/scripts/backup-postgres.sh)
  - Windows PowerShell: [backup-postgres.ps1](file:///d:/Milon%20Hobe/infrastructure/scripts/backup-postgres.ps1)
- **PostgreSQL strategy:** Daily custom-format `pg_dump --format=custom --no-owner --no-acl` + SHA-256 checksum + GPG/KMS encryption before upload to restricted off-host object storage (e.g., S3 Object Lock / GCS Bucket Lock). Enable managed WAL archiving/PITR in cloud production.
- **Retention:** 30 daily encrypted snapshots, 12 monthly encrypted archives; `audit_logs` policy: `365` days hot, `7` years encrypted archive.
- **Redis recovery:** Redis stores ephemeral matching queue leases, presence TTLs, typing throttles, and pub/sub routing. PostgreSQL is the durable source of truth; on Redis loss, restart Redis and let the API reconcile queues/presence safely.
- **Recommended targets:**
  - **RPO:** `<= 15 minutes` (with WAL archiving/PITR) or `<= 24 hours` (daily dump only).
  - **RTO:** `<= 60 minutes` to restore PostgreSQL to an isolated instance, verify checksum, deploy migrations, and point API traffic.
- **Restore validation (must be done on an isolated temporary DB):**
  1. Verify SHA-256 checksum and decrypt into a restricted temp directory.
  2. Restore into a **fresh isolated** database using `pg_restore --clean --if-exists --no-owner --no-acl -d <isolated_temp_db> <dump_file>`.
  3. Confirm row counts, `_prisma_migrations` count (`13`), and `audit_logs_immutable_trg` trigger presence.
  4. Delete the decrypted temporary dump file immediately.

> **Current environment status:** Backup scripts are provided and reviewed, but **no automated cloud backup or isolated restore drill has been executed yet**. Do not claim production disaster recovery is verified until an isolated restore drill is completed.

---

## 6. External Provider Readiness Matrix

| Capability                             | Status                | Required for Global Launch | Notes                                                                                                        |
| -------------------------------------- | --------------------- | -------------------------- | ------------------------------------------------------------------------------------------------------------ |
| Identity & Age Verification Provider   | `DISABLED_BY_DEFAULT` | **Yes**                    | No real KYC/age provider adapter active; fail-closed enforced.                                               |
| External Email / SMS / Push Delivery   | `NOT_IMPLEMENTED`     | **Yes**                    | In-app notifications only; required for prod email verification, password reset, and suspended-user appeals. |
| Binary Evidence / Media Object Storage | `NOT_IMPLEMENTED`     | **Yes**                    | Safety evidence uses metadata references only.                                                               |
| External APM / Error Tracking / Alerts | `NOT_IMPLEMENTED`     | **Yes**                    | Structured logs + `/admin/health` exist; no Sentry/OTel/PagerDuty sink wired.                                |
| AI Personality Insights                | `DISABLED_BY_DEFAULT` | No                         | Uses deterministic non-clinical fallback templates.                                                          |
| AI Moderation Priority Triage          | `DISABLED_BY_DEFAULT` | No                         | Human review mandatory for all enforcement.                                                                  |
| Chat E2EE & Media Attachments          | `NOT_IMPLEMENTED`     | No (if disclosed)          | Server-readable text + reactions only; disclosed in UI.                                                      |
| Suspended-User Appeal Access Flow      | `NOT_IMPLEMENTED`     | Recommended                | Suspended sessions are revoked; requires scoped magic-link flow once email provider is active.               |
| Proactive Suspension-Expiry Worker     | `NOT_IMPLEMENTED`     | Recommended                | Manual admin restoration works; automatic expiry cron/worker not yet wired.                                  |

---

## 7. Global Launch Checklist

- [ ] Provision managed PostgreSQL 17 with PITR, TLS, encrypted off-host backups, and separate `owner` vs `app` DB roles.
- [ ] Complete an actual isolated `pg_restore` drill and record measured RTO.
- [ ] Provision managed Redis 7 with TLS (`rediss://`), auth password, and private VPC networking.
- [ ] Configure TLS reverse proxy with strict HTTPS redirect, HSTS, request size/timeout limits, and `TRUST_PROXY=true`.
- [ ] Populate secret manager from `.env.production.example` (fresh `IP_HASH_SALT` ≥ 32 chars, `COOKIE_SECURE=true`, `__Host-mh_session`).
- [ ] Wire SMTP/email provider (and optional SMS/push) + suspended-user appeal token flow.
- [ ] Contract and wire real external identity/age verification provider + production KMS-backed attestation key management.
- [ ] Wire external APM, structured log shipping, and uptime alerting for `/api/v1/health/ready`.
- [ ] Bootstrap the first `SUPER_ADMIN` via CLI script and audit the event.
- [ ] Run legal/privacy review (GDPR, regional adult-safety laws, 7-year audit retention vs erasure obligations).
