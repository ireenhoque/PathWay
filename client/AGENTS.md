<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

# Client working rules

- Follow the project-wide `AGENTS.md` in the repository root and the approved planning documents in `../docs/`.
- This app owns presentation only: App Router pages, components, and the typed API client.
- Do not put booking, seat allocation, pricing, payment, email, expiry, or authorization logic in React components.
- All API reads and mutations go through the typed client at the same-origin `/api/v1` base. Local development rewrites that path to Express; production uses Vercel routing.
- Use strict TypeScript and do not use `any` as an escape hatch.
- Keep secrets out of source. `.env.example` contains placeholders only.
- Before reporting done, run the scripts that exist in this app's `package.json`.
