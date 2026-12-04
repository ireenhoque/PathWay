# AGENTS.md

## Scope
- PathWay is the monorepo for the bus ticket booking application.
- It contains two independent applications: `client/` (Next.js App Router + TypeScript + Tailwind CSS UI) and `server/` (Express.js + TypeScript API with MongoDB persistence).
- The applications stay independent: each owns its own `package.json`, `package-lock.json`, dependencies, scripts, and application-level configuration. Do not introduce a shared workspace, hoisted dependencies, or a root package manifest.
- Approved planning documents are consolidated in `docs/` (decisions D-01 through D-17, plus D-18 for Google OAuth). Read them before changing behavior, contracts, or architecture.

## Repository layout
- `client/` — frontend application; Vercel Root Directory is `client`.
- `server/` — backend application; Vercel Root Directory is `server`.
- `docs/` — consolidated project documentation, including `api.yaml` and `deployment.md`.
- Root `AGENTS.md`, `README.md`, and `.gitignore` are project-level coordination files only.

## Working rules
- Implement only the task explicitly requested. Do not add routes, endpoints, models, UI, packages, or unrelated refactors.
- State assumptions before implementation. Ask before changing the stack, project layout, data model, auth approach, or adding/removing dependencies.
- Keep client and server manifests, lockfiles, and configurations independent.

## Architecture
- Keep clear boundaries: App Router pages/components render UI; Express owns API routes and business rules; a MongoDB data layer owns persistence.
- React components must not contain business logic (booking, seat allocation, pricing, authorization). Move it to backend services/routes and call it from components.
- Validate all backend input (body, params, query) and enforce authorization on every non-public route. Never rely on client-side checks.
- Keep secrets (MongoDB URI, JWT/signing keys, API keys) out of source. Use environment variables and a committed `.env.example` with placeholders only; fail fast when required env vars are missing.

## Quality gates
- Use strict TypeScript (`strict: true`) in both frontend and backend. Do not use `any` as an escape hatch.
- Add/update tests whenever booking, seat availability, pricing, or authorization logic changes. Do not treat UI-only changes as coverage for these paths.
- Before reporting done, run the lint, typecheck, and test commands that actually exist in each app's package scripts. If a command is unavailable, say so explicitly.
