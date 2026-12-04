# PathWay — Bus Ticket Booking

PathWay is the monorepo for the approved bus ticket booking application. It holds two independent applications, `client/` and `server/`, with separate manifests, lockfiles, dependencies, and configurations. There is no shared workspace or root package manifest.

```text
PathWay/
├── client/                 Next.js App Router + TypeScript + Tailwind CSS
│   ├── src/app/            App Router pages and global styles
│   ├── src/components/     Presentational components
│   ├── src/lib/            Typed API client and session helpers
│   ├── public/
│   ├── AGENTS.md           Client working rules
│   ├── README.md
│   ├── .env.example        Placeholders only
│   └── package.json / package-lock.json
├── server/                 Express.js + TypeScript
│   ├── src/
│   ├── test/
│   ├── AGENTS.md           Server working rules
│   ├── .env.example        Placeholders only
│   └── package.json / package-lock.json
├── docs/                   Consolidated approved planning documents (D-01 through D-17, plus D-18)
├── AGENTS.md               Project-wide working rules
├── README.md
└── .gitignore              Root ignore rules (does not ignore the apps)
```

## Setup

Install and run each application from its own directory:

```bash
cd client
npm install
npm run dev        # http://localhost:3000

cd ../server
npm install
npm run dev        # http://localhost:4000/api/v1/health
```

Copy `.env.example` to `.env` in each app when local overrides are needed. Never commit real secrets.

## Scripts

### Client

| Script | Command | Purpose |
| --- | --- | --- |
| `dev` | `next dev` | Start the Next.js development server |
| `build` | `next build` | Production build |
| `start` | `next start` | Serve a production build |
| `lint` | `eslint` | Lint the client app |
| `typecheck` | `tsc --noEmit` | Strict TypeScript check |

### Server

| Script | Command | Purpose |
| --- | --- | --- |
| `dev` | `tsx watch src/server.ts` | Start the Express API with reload |
| `build` | `tsc -p tsconfig.json` | Compile TypeScript to `dist/` |
| `start` | `node dist/server.js` | Serve the compiled API |
| `lint` | `eslint .` | Lint the server app |
| `typecheck` | `tsc --noEmit` | Strict TypeScript check |

## API and deployment boundary

- The API base path is `/api/v1` in every environment.
- In local development, Next.js rewrites `/api/v1/*` to `http://localhost:4000/api/v1/*` to avoid CORS friction.
- In production, the browser keeps calling the same-origin `/api/v1` path; Vercel routes it to the Express Node.js Function. No conflicting deployment configuration is introduced.
- Vercel uses two projects importing this repository with different Root Directories: `client` for the frontend and `server` for the backend. Each project uses its own app-level lockfile.
- MongoDB, authentication, booking, payment, email, and cron behavior follow the approved documents in `docs/`.

## Planning documents

All approved documents are consolidated in `docs/`: `architecture.md`, `api.yaml`, `ui-spec.md`, `testing.md`, `requirements.md`, `domain-and-rules.md`, `authentication.md`, `deployment.md`, `decision-log.md`, and `final-review.md`. Decisions D-01 through D-17 remain authoritative; D-18 adds Google OAuth.
