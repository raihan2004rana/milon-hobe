# Milon Hobe

**Meet Beyond Boundaries.**  
A global, 18+ social discovery platform designed for meaningful human connections, privacy, consent, safety, and accessibility.

> **Current status:** Phases 01–10 implemented locally (including Phase 10 Admin Console at `/admin`, strict least-privilege RBAC, immutable append-only `audit_logs` trigger, correlation IDs, raw-body verification webhook hardening, `/api/v1/admin/health` diagnostics, strict production env fail-closed validation, CSP/HSTS headers, multi-stage non-root Dockerfiles, production Compose topology, and backup/recovery runbooks). See [docs/DEPLOYMENT_AND_RECOVERY.md](docs/DEPLOYMENT_AND_RECOVERY.md) for external provider blockers and launch checklist. Messages are **NOT end-to-end encrypted** (server-readable, protected by access control & TLS in production). External AI inference, identity/age verification providers, live location sharing, emergency notifications, object storage, external APM, and external push/email/SMS/voice/video remain **disabled/unconfigured by default**.

## Repository Structure

```text
.
├── apps/
│   ├── web/                 # Next.js (App Router, React, TypeScript, Tailwind CSS, Framer Motion)
│   └── api/                 # NestJS modular monolith (REST API + Prisma foundation)
├── packages/
│   └── shared/              # Shared TypeScript constants and Zod schemas (@milon-hobe/shared)
├── infrastructure/
│   └── docker/              # Local PostgreSQL & Redis Docker Compose setup
├── docs/                    # Architecture, PRD, security, API, database, dev guide, changelog
├── .github/workflows/       # CI pipeline (lint, typecheck, test, build)
└── .env.example             # Environment variable template (never commit .env)
```

## Design Identity

Milon Hobe uses a **light theme only** (no dark theme):

- Primary background: `#FFFFFF`
- Secondary background: `#F8F8FC`
- Primary accent violet: `#8064D8`
- Secondary accent pink: `#F3A9CB`
- Primary text: `#242333`
- Secondary text: `#777789` (paired with accessible foreground tokens where needed for contrast)
- Border: `#ECECF2`
- Typography: `Inter`, `Manrope`

## Quick Start (Windows PowerShell)

See [docs/DEVELOPMENT_GUIDE.md](docs/DEVELOPMENT_GUIDE.md) for full Windows setup instructions.

```powershell
# 1. Copy the environment template (never commit .env)
Copy-Item .env.example .env

# 2. Install workspace dependencies (use pnpm.cmd if PowerShell blocks .ps1 scripts)
pnpm.cmd install

# 3. Start local PostgreSQL & Redis via Docker Compose
pnpm.cmd run infra:up

# 4. Run validation checks
pnpm.cmd run lint
pnpm.cmd run typecheck
pnpm.cmd run test
pnpm.cmd run build
```

## Documentation Index

- [Product Requirements (PRD)](docs/PRD.md)
- [Architecture](docs/ARCHITECTURE.md)
- [Security & Privacy](docs/SECURITY.md)
- [API Documentation](docs/API_DOCUMENTATION.md)
- [Database Design](docs/DATABASE_DESIGN.md)
- [Development Guide](docs/DEVELOPMENT_GUIDE.md)
- [Deployment & Recovery Runbook](docs/DEPLOYMENT_AND_RECOVERY.md)
- [Changelog](docs/CHANGELOG.md)
