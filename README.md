# Milon Hobe

**Meet Beyond Boundaries.**  
A global, 18+ social discovery platform designed for meaningful human connections, privacy, consent, safety, and accessibility.

> **Current status:** Phase 01–09 complete (Auth/DB foundation, Profiles/Preferences, Random Matching Engine, versioned Personality Assessment & AI-assisted explanatory insight layer with `/assessment` UI, mutual Exclusive Connections across `/connections` & `/discover`, Safety/Reporting/Trust & Moderation across `/safety` & `/moderation`, Verification/Adult Safeguards/Consent-Based Meetings across `/verification` & `/meetings`, and real-time 1:1 Messaging, delivery/read receipts, typing, privacy-aware presence, reactions, edit/delete, and in-app notifications at `/messages`). Messages are **NOT end-to-end encrypted** (server-readable, protected by access control & TLS in production). External AI inference (`AI_INSIGHTS_ENABLED=false`, `AI_MODERATION_ENABLED=false`, `AI_PROVIDER=none`), identity/age verification providers (`IDENTITY_VERIFICATION_ENABLED=false`, `AGE_VERIFICATION_ENABLED=false`, `LIVENESS_VERIFICATION_ENABLED=false`, `IDENTITY_VERIFICATION_PROVIDER=none`), live location sharing (`LOCATION_SHARING_ENABLED=false`), emergency notifications (`EMERGENCY_NOTIFICATIONS_ENABLED=false`), and external push/email/SMS/voice/video remain **disabled/unconfigured by default**.
> Media attachments, voice/video calls, end-to-end encryption, external push delivery, and admin analytics remain **planned**.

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
- [Changelog](docs/CHANGELOG.md)
