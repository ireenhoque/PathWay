# Deployment architecture — two Vercel projects

Status: **Stage 8 configuration prepared; not deployed.** This document records the confirmed topology and the exact Vercel settings to use. It does not claim that any deployment, domain, cron run, or production environment variable was verified on Vercel.

This document implements the already-approved D-16 (Next.js + Express on Vercel with MongoDB Atlas) and D-17 (lazy expiration + scheduled cleanup). It does not change decisions D-01 through D-17, the `/api/v1` contract in `api.yaml`, or the sibling `client/` / `server/` folder layout.

## 1. Topology

Two independent Vercel Projects are created from **one PathWay Git repository**, using different Root Directories:

| Vercel project | Git repository | Root Directory in Vercel | Role |
| --- | --- | --- | --- |
| Project 1 — client | `PathWay` | `client` | Next.js App Router UI |
| Project 2 — server | `PathWay` | `server` | Express API as a Vercel Node.js Function |

Both Vercel projects import the PathWay monorepo; the outer `module-56/` repository and the legacy single-application repositories are not Vercel sources.

Request flow in production:

```text
Browser
  → same-origin https://<frontend-domain>/api/v1/:path*
  → Next.js production rewrite (server-side)
  → https://<backend-domain>/api/v1/:path*
  → Express app in the backend Vercel Function
```

The browser never calls the backend domain directly. Keeping the API same-origin preserves the approved contract in `api.yaml`, avoids CORS, and keeps the session cookie first-party to the frontend domain.

## 2. Express as a Vercel Node.js Function

Verified against the current Vercel Node.js/Express documentation:

- Vercel supports Express apps on the Node.js runtime and bundles the whole Express app into a **single Vercel Function**.
- Vercel detects an Express default export from a recognized entry file such as `server.ts` at the project root or under `src/`.
- TypeScript entry files under that recognized entry point are supported without a custom runtime.
- No `@vercel/node`, `serverless-http`, or other adapter dependency is required.

### Required entry point

`server/src/server.ts` is the serverless entry point:

```ts
import { fileURLToPath } from "node:url";
import { createApp } from "./app.js";
import { env } from "./config/env.js";

const app = createApp();

export default app;

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  app.listen(env.port, env.host, () => { /* local startup log */ });
}
```

- `export default app` gives Vercel the Express instance to invoke.
- Authentication requires ESM, so the server must set `"type": "module"`, use `NodeNext` module resolution with explicit `.js` relative import extensions, and replace `require.main === module` with an `import.meta.url` guard.
- The ESM guard keeps `app.listen` for `npm run dev` and `npm start` only. Vercel imports the module rather than executing it as the main script, so no port listener starts inside the function.
- `server/src/app.ts` still owns routes and middleware. The existing health route remains at `GET /api/v1/health`.
- Vercel's Express preset forwards the incoming request path to the Express router, so `/api/v1/:path*` is preserved. No `api/index.ts` shim or catch-all rewrite is needed.

No `server/vercel.json` is added at this stage. Framework and root directory are set in the Vercel dashboard as specified below.

## 3. Client rewrite configuration

`client/next.config.ts` now returns the same `/api/v1/:path*` rewrite in both environments:

| Environment | Destination | Source of value |
| --- | --- | --- |
| Local development | `http://localhost:4000/api/v1/:path*` | `LOCAL_API_BASE_URL` (default in code and `.env.example`) |
| Vercel Production/Preview | `<API_BACKEND_ORIGIN>/api/v1/:path*` | `API_BACKEND_ORIGIN` environment variable in the client Vercel project |

Rules:

- `API_BACKEND_ORIGIN` is origin-only: scheme + host, no path, query, or hash. The client always appends `/api/v1/:path*` itself.
- The production value is never hardcoded in source. `client/.env.example` contains a placeholder only.
- A missing or malformed `API_BACKEND_ORIGIN` throws during a production build. This is intentional fail-fast behavior.
- Vercel captures environment variables at build time. Set the variable in the client project **before** building/deploying, including for Preview environments if preview builds are enabled.
- The existing local rewrite is unchanged and was revalidated after this change.

## 4. Exact Vercel project settings

### Project 1 — client

| Setting | Value |
| --- | --- |
| Import | PathWay monorepo (same repository as the server project) |
| Root Directory | `client` |
| Include files outside the root directory in the Build Step | Off (not needed) |
| Framework Preset | **Next.js** |
| Build Command | `npm run build` |
| Output Directory | Leave the Next.js default; do not override |
| Install Command | `npm install` (`client/package-lock.json` is committed) |
| Node.js Version | **22.x** |
| Ignored Build Step | Leave default; no custom ignore command |
| `vercel.json` | None required |

### Project 2 — server

| Setting | Value |
| --- | --- |
| Import | PathWay monorepo (same repository as the client project) |
| Root Directory | `server` |
| Include files outside the root directory in the Build Step | Off (not needed) |
| Framework Preset | **Express** (zero-config Express detection) |
| Build Command | Leave Vercel's Express default / blank override. Do **not** use `npm run build` as the function build command. |
| Output Directory | Leave default / blank override |
| Install Command | `npm install` (`server/package-lock.json` is committed) |
| Node.js Version | **22.x** |
| Ignored Build Step | Leave default; no custom ignore command |
| `vercel.json` | None required now; see the cron section before adding one |

The server's `npm run build`/`npm start` scripts remain for local compile and runtime verification. Vercel's Express preset builds its own function bundle from `src/server.ts`.

Both Vercel projects import the PathWay monorepo with separate Root Directories: `client` for the frontend and `server` for the backend. Do not point either project at the outer `module-56/` repository.

## 5. Environment variables

Variables are scoped to their own Vercel project. Never put server secrets in the client project or in `NEXT_PUBLIC_*` variables.

### Client project (`client/`)

| Name | Environment | Secret? | Purpose |
| --- | --- | --- | --- |
| `API_BACKEND_ORIGIN` | Production and Preview | No, but deployment-specific | Backend origin only, e.g. `https://<backend>.vercel.app`; client appends `/api/v1/:path*` |
| `NEXT_PUBLIC_API_BASE_PATH` | Optional | No | Documented same-origin base `/api/v1`; default is already `/api/v1` |
| `LOCAL_API_BASE_URL` | Local only | No | Development rewrite target; do not set on Vercel |

Use a stable backend domain for `API_BACKEND_ORIGIN`. A per-deployment backend preview URL cannot be hardcoded; if preview client builds are enabled, give the Preview environment a stable backend preview URL or use the production backend origin for smoke testing.

### Server project (`server/`)

| Name | Environment | Secret? | Purpose |
| --- | --- | --- | --- |
| `NODE_ENV` | Set by Vercel | No | Runtime environment |
| `HOST`, `PORT` | Local only | No | Local listener; ignored by the Vercel Function |
| `MONGODB_URI` | Production/Preview when persistence lands | Yes | MongoDB Atlas connection |
| `BETTER_AUTH_SECRET` | Production/Preview when auth lands | Yes | Better Auth secret, session/cookie signing, and application CSRF HMAC; `SESSION_SECRET` is a legacy fallback only |
| `BETTER_AUTH_URL` or `AUTH_URL` | Production/Preview when auth lands | No | Origin-only **public frontend** auth URL; no `/api/v1/auth` path; also derives the Google callback URL. The backend origin is configured separately as `API_BACKEND_ORIGIN` in the client project |
| `AUTH_TRUSTED_ORIGINS` | Production/Preview when auth lands | No | Exact frontend origins allowed by Better Auth origin/CSRF checks; must include the `BETTER_AUTH_URL` origin |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Production/Preview when Google OAuth is enabled | Yes | Server-only Google provider credentials; register `<frontend-origin>/api/v1/auth/callback/google` as the OAuth redirect URI |
| `RESEND_API_KEY` | Production/Preview when email lands | Yes | Transactional email |
| `EMAIL_FROM` | Production/Preview when email lands | No | Verified sender |
| `CRON_SECRET` | Production; see cron section | Yes | Protects the scheduled endpoint |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `ADMIN_DISPLAY_NAME` | Bootstrap only | Password is secret | One-time idempotent admin bootstrap |

`BETTER_AUTH_URL` is the public frontend origin where the browser calls `/api/v1`; Express remains reachable through the client rewrite. `AUTH_TRUSTED_ORIGINS` must include that same frontend origin. `API_BACKEND_ORIGIN` stays in the client project and points to the backend function origin; it is not a server variable and never replaces `BETTER_AUTH_URL`.

`server/.env.example` contains placeholders only. Real values belong in the appropriate Vercel project environment, not in source or documentation.

## 6. Protected scheduled cleanup (D-17)

The cron endpoint is not implemented in this stage, so no schedule is being deployed now. This is how it will be configured in the **backend Vercel project** when the handler exists:

1. Set `CRON_SECRET` in the server Vercel project for the Production environment. Use at least 16 characters and only header-safe characters.
2. Add a static Vercel **Schedule** with a path target in `server/vercel.json`:

   ```json
   {
     "$schema": "https://openapi.vercel.sh/vercel.json",
     "framework": "express",
     "schedules": {
       "expire-holds": {
         "path": "/api/v1/internal/cron/expire-holds",
         "schedule": "*/15 * * * *",
         "requestMethod": "POST"
       }
     }
   }
   ```

   The cron expression is an implementation choice; use a cadence allowed by the Vercel plan and short enough for the 10-minute hold cleanup goal. Lazy expiry remains the correctness path.

3. Use Vercel **Schedules**, not legacy Cron Jobs. Path schedules send `POST` by default, matching the approved `POST /internal/cron/expire-holds` contract. Legacy Cron Jobs send `GET` and would not match this route.
4. Vercel sends `Authorization: Bearer <CRON_SECRET>` on each path invocation. The backend middleware must reject any request that does not match both the header and the server's `CRON_SECRET` before doing work. The schedule path is publicly reachable, so this check is mandatory.
5. Keep the operation idempotent and reconciliation-based: Vercel delivery is best effort and can duplicate or delay a run. This matches the approved conditional expiry rule in `api.yaml` and `architecture.md`.
6. Redeploy the server after adding the schedule and verify the first run in the Schedules/Function logs.

The approved docs leave the exact cron endpoint path as an implementation detail (`architecture.md` §7, item 5). The selected header is `Authorization: Bearer <CRON_SECRET>`, matching Vercel Schedules; `api.yaml` and `architecture.md` are aligned to that contract. No approved decision is changed by this deployment document.

## 7. Deployment order

1. Commit and push changes to the PathWay monorepo. Both Vercel projects import this repository with Root Directories `client` and `server`; the outer `module-56/` repository is not a Vercel source.
2. Create/configure the **server** Vercel project first with the settings in §4. Add only the environment variables that the current scaffold actually consumes; add feature secrets when their handlers are implemented.
3. Deploy the server project. Record its stable production domain; do not paste it into source.
4. Create/configure the **client** Vercel project with the settings in §4. Set `API_BACKEND_ORIGIN` to the server project's origin, for example `https://<backend>.vercel.app`.
5. Deploy the client project. If Preview builds are enabled, set a Preview value for `API_BACKEND_ORIGIN` too.
6. Set `BETTER_AUTH_URL` in the **server** Vercel project to the frontend origin recorded in step 5, and include that origin in `AUTH_TRUSTED_ORIGINS`; redeploy the server. This makes the Google callback URL `<frontend-origin>/api/v1/auth/callback/google`. Register that URI in Google Cloud Console before browser testing.
7. Run the smoke tests in §8 against both the backend domain and the frontend domain.
8. After the cron handler is implemented, add the schedule/secret from §6 to the server project, redeploy, and invoke the schedule manually once.

## 8. Production smoke tests

Use the actual domains produced by Vercel.

```bash
# 1. Backend function is reachable and uses the approved base path.
curl -i https://<backend-domain>/api/v1/health
# Expect 200 and:
# {"status":"ok","service":"bus-ticket-booking-api","apiBasePath":"/api/v1"}

# 2. Frontend renders.
curl -i https://<frontend-domain>/
# Expect 200 and the "Bus Ticket Booking" title in the HTML.

# 3. Frontend rewrite preserves same-origin /api/v1 and reaches the backend.
curl -i https://<frontend-domain>/api/v1/health
# Expect the same 200 JSON as step 1.

# 4. Browser check: open https://<frontend-domain>/ and inspect Network.
# The health request URL must begin with https://<frontend-domain>/api/v1/,
# never with the backend domain.

# 5. After the cron handler exists:
curl -i -X POST https://<backend-domain>/api/v1/internal/cron/expire-holds
# Expect 401 without the secret.
curl -i -X POST https://<backend-domain>/api/v1/internal/cron/expire-holds \
  -H "Authorization: Bearer $CRON_SECRET"
# Expect 200 with the documented CronExpiryResult body.
```

Also verify in the Vercel dashboard that:

- Both projects show the expected Root Directory.
- The client deployment used the intended `API_BACKEND_ORIGIN` value for its environment.
- The server function logs show requests at `/api/v1/...`, not a rewritten `/api/index` path.
- No server secret appears in client build output or environment settings.

## 9. Local validation performed for this stage

No Vercel deployment was executed. The following local checks were run after the Stage 8 changes:

| Check | Result |
| --- | --- |
| `client`: `npm run lint` | Pass |
| `client`: `npm run typecheck` | Pass |
| `client`: `npm run build` with `API_BACKEND_ORIGIN=https://backend.example.com` | Pass |
| `client`: `npm run build` with `API_BACKEND_ORIGIN=http://localhost:4000` | Pass |
| `server`: `npm run lint` | Pass |
| `server`: `npm run typecheck` | Pass |
| `server`: `npm run build` | Pass |
| `server`: `npm run dev` health check | `200` at `/api/v1/health` |
| `server`: `npm start` from compiled `dist/` | `200` at `/api/v1/health` |
| Development rewrite after config change | `GET http://localhost:3100/api/v1/health` → `200` from Express |
| Production rewrite simulation | `next build` with `API_BACKEND_ORIGIN=http://localhost:4000`, then `next start`; `GET http://localhost:3200/api/v1/health` → `200` from Express |
| Missing `test` script | Neither app has a `test` script; no tests were run |

## 10. Remaining concerns

- **Vercel deployment is unverified.** Actual project creation, environment values, domains, and function behavior must be checked in Vercel.
- **Build-time env capture.** Changing `API_BACKEND_ORIGIN` requires a client redeploy because the rewrite is captured during `next build`.
- **Preview URLs.** Backend preview URLs are per-deployment; use a stable preview/staging origin for client preview builds rather than hardcoding an ephemeral URL.
- **External rewrite caching.** Vercel can honor upstream cache headers on external rewrites for newer projects. Future authenticated/booking API responses should send `Cache-Control: no-store` where appropriate.
- **Serverless persistence.** MongoDB Atlas connection reuse, function timeouts, and transaction retries remain implementation concerns when persistence is added; no database logic exists in this stage.
- **Cron.** A path schedule is public and depends entirely on `CRON_SECRET`; do not add the schedule before the protected handler exists.

## 11. Files changed in Stage 8

- Updated `client/next.config.ts`: production rewrite via `API_BACKEND_ORIGIN`, development rewrite preserved, fail-fast validation.
- Updated `client/.env.example`: added the `API_BACKEND_ORIGIN` placeholder.
- Updated `server/src/server.ts`: default-exported the Express app as the Vercel Function entry point; kept the local listener guarded.
- Created `docs/deployment.md`: this document.

No existing planning document, approved decision, package manifest, dependency set, or business feature was changed.
