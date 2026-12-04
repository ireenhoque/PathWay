# Server working rules

- Follow the project-wide `AGENTS.md` in the repository root and the approved planning documents in `../docs/`.
- This app owns the Express API, middleware, services, domain rules, persistence, and server-side environment configuration.
- This stage is scaffolding only: do not add MongoDB connection logic, authentication, business models, booking features, cron logic, or email delivery.
- Keep the API base path at `/api/v1`. Local Next.js rewrites target this base; production exposes it same-origin through Vercel.
- Validate all future backend inputs and enforce authorization on every non-public route in this app, never in the client.
- Keep secrets out of source. `.env.example` contains placeholders only.
- Use strict TypeScript and do not use `any` as an escape hatch.
- Before reporting done, run the scripts that exist in this app's `package.json`.
