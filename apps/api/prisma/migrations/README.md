# Prisma Migrations Guide (Phase 02)

Docker Desktop was not running during Phase 02 implementation, so the initial migration has **not** yet been generated or applied against a live PostgreSQL 17 instance.

Once Docker Desktop is running (and `.env` is configured on port `5433` so existing PostgreSQL 18 on `5432` is untouched):

```powershell
# 1. Start Docker PostgreSQL 17 (+ automatic milon_hobe_test creation via init-test-db.sql)
pnpm.cmd run infra:up

# 2. Generate the initial migration SQL without applying yet
pnpm.cmd --filter @milon-hobe/api exec prisma migrate dev --name phase_02_auth_foundation --create-only
```

Before applying, append these PostgreSQL-specific constraints to the bottom of the generated `migration.sql`:

```sql
-- Enforce normalized lowercase emails at the database level
ALTER TABLE "users"
  ADD CONSTRAINT "users_email_lowercase_check" CHECK ("email" = lower("email"));

-- Enforce valid handle format at the database level
ALTER TABLE "user_profiles"
  ADD CONSTRAINT "user_profiles_handle_format_check" CHECK ("handle" ~ '^[a-z0-9_]{3,30}$');

-- Reject future birth dates at the database level (exact 18+ UTC check lives in domain service)
ALTER TABLE "user_private_attributes"
  ADD CONSTRAINT "user_private_attributes_dob_not_future_check" CHECK ("date_of_birth" <= CURRENT_DATE);

-- Prevent duplicate active role assignments per user
CREATE UNIQUE INDEX "user_role_assignments_active_unique_idx"
  ON "user_role_assignments" ("user_id", "role")
  WHERE "revoked_at" IS NULL;
```

Then apply to both development and isolated test databases:

```powershell
pnpm.cmd --filter @milon-hobe/api exec prisma migrate dev
$env:DATABASE_URL = "postgresql://milon_hobe:change_me_local_only@localhost:5433/milon_hobe_test?schema=public"
pnpm.cmd --filter @milon-hobe/api exec prisma migrate deploy
```
