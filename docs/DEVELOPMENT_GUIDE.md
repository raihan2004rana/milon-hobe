# Development Guide — Milon Hobe (Windows)

**Status:** Phase 04 Step 5 backed up (Phases 01–03 + Phase 04 Steps 1–5 verified)

## 1. Prerequisites

- **Node.js** `>= 22` (verified locally on Node `v26.14.0`; TypeScript is pinned to `5.9.x` for compatibility with `typescript-eslint` and `ts-jest`)
- **Corepack / pnpm** (`packageManager` pinned to `pnpm@12.31.0`)
- **Git** for Windows
- **Docker Desktop** (for isolated local PostgreSQL 17 and Redis 7 containers)

### Windows PowerShell Execution Policy Note

If PowerShell blocks `pnpm.ps1` / `npm.ps1` because ExecutionPolicy is `Restricted`, either:

- Use the `.cmd` wrappers (`pnpm.cmd`, `npm.cmd`, `corepack.cmd`) — **no system policy change needed**, or
- Optionally run once in your own terminal: `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned`

### Note on Legacy Windows Redis

Do **not** rely on outdated Windows Redis builds. Use the Docker Compose Redis 7 service in `infrastructure/docker/docker-compose.yml`.

## 2. Clone-to-Run Local Setup

From the repository root in Windows PowerShell:

```powershell
# 1. Create your local environment file (placeholders only; NEVER commit .env)
Copy-Item .env.example .env

# 2. Install locked workspace dependencies
pnpm.cmd install --frozen-lockfile

# 3. Validate and start Docker PostgreSQL 17 (127.0.0.1:5433) and Redis 7 (127.0.0.1:6380)
#    On first start, init-test-db.sql also creates milon_hobe_test automatically.
pnpm.cmd run infra:validate
pnpm.cmd run infra:up

# 4. Generate Prisma Client
pnpm.cmd --filter @milon-hobe/api run prisma:generate

# 5. Apply all committed migrations to dev (and test) databases
$env:DATABASE_URL = "postgresql://milon_hobe:change_me_local_only@127.0.0.1:5433/milon_hobe_dev?schema=public"
pnpm.cmd --filter @milon-hobe/api exec prisma migrate deploy
pnpm.cmd --filter @milon-hobe/api run prisma:seed

$env:DATABASE_URL = "postgresql://milon_hobe:change_me_local_only@127.0.0.1:5433/milon_hobe_test?schema=public"
pnpm.cmd --filter @milon-hobe/api exec prisma migrate deploy
pnpm.cmd --filter @milon-hobe/api run prisma:seed

# 6. Start development servers (in separate terminals)
pnpm.cmd run dev:api   # http://localhost:4000/api/v1
pnpm.cmd run dev:web   # http://localhost:3000
```

> **Port note:** `.env.example` and `infrastructure/docker/docker-compose.yml` default to **`5433` (PostgreSQL 17)** and **`6380` (Redis 7)** so they do not collide with any existing local PostgreSQL (`5432`) or Redis (`6379`) services.

During local development, verification and password-reset links are emitted by `DevConsoleMailSender` to the API console log (disabled in production).

## 3. Verification & Common Commands

| Command                     | Purpose                                                        |
| --------------------------- | -------------------------------------------------------------- |
| `pnpm.cmd run dev:web`      | Start Next.js dev server (`http://localhost:3000`)             |
| `pnpm.cmd run dev:api`      | Start NestJS API watch server (`http://localhost:4000/api/v1`) |
| `pnpm.cmd run format:check` | Check Prettier formatting                                      |
| `pnpm.cmd run lint`         | Run ESLint across the workspace                                |
| `pnpm.cmd run typecheck`    | Build `@milon-hobe/shared` and typecheck all workspaces        |
| `pnpm.cmd run test`         | Run unit tests across `shared`, `web`, and `api`               |
| `pnpm.cmd run build`        | Build `shared`, `api`, and `web` for production                |
| `pnpm.cmd run infra:down`   | Stop local Docker Compose services                             |

### Running Real PostgreSQL & Redis E2E Tests

```powershell
$env:DATABASE_TEST_URL = "postgresql://milon_hobe:change_me_local_only@127.0.0.1:5433/milon_hobe_test?schema=public"
$env:REDIS_URL = "redis://127.0.0.1:6380"
pnpm.cmd run test:e2e
```

## 4. Branching & Quality Gate

- `main`: verified, working state only.
- Work incrementally on short-lived branches.
- Before committing, run: `format:check`, `lint`, `typecheck`, `test`, `test:e2e`, `prisma:validate`, and `build`.
- Never commit `.env`, secrets, tokens, keys, or database dumps.
