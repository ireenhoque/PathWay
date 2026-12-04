# Authentication architecture and implementation plan — Bus Ticket Booking Application

Status: **Stage 10 implementation-ready planning document only.** This document resolves the configuration questions left open in Stage 9 and records the final Better Auth contract for the next implementation stage. It does **not** implement authentication, install dependencies, change package manifests or lockfiles, add source code, deploy anything, or change approved decisions.

Source of truth: `AGENTS.md`, `docs/requirements.md`, `docs/domain-and-rules.md`, `docs/decision-log.md`, `docs/architecture.md`, `docs/api.yaml`, `docs/testing.md`, and `docs/deployment.md`. Decisions **D-01 through D-17 remain approved and authoritative**.

Date of official documentation check: **2026-11-30**.

## 1. Scope and conclusion

### 1.1 Final architecture

Use **Better Auth on the Express backend**, mounted once at:

```text
/api/v1/auth
```

The browser continues to call the same-origin path:

```text
/api/v1/auth/*
```

In production, Next.js rewrites `/api/v1/:path*` to the backend Vercel Function using `API_BACKEND_ORIGIN`, exactly as documented in `docs/deployment.md`. In local development, `/api/v1/:path*` rewrites to `http://localhost:4000/api/v1`.

Better Auth's public base URL (`BETTER_AUTH_URL`) is the **frontend** origin where the browser calls `/api/v1/*`. The Express backend origin remains a separate client deployment setting (`API_BACKEND_ORIGIN`) used only by the rewrite.

Final stack decisions:

- Better Auth **email/password** authentication.
- Better Auth **Google OAuth** authentication (D-18), configured on the Express backend with server-only credentials; email/password remains supported.
- Better Auth **MongoDB-backed, database sessions** with `@better-auth/mongo-adapter`.
- **No Better Auth admin plugin.** Role, active state, and operator linkage are custom server-owned fields on the single Better Auth `user` identity.
- A small custom Better Auth plugin exposes the four approved contract aliases (`register`, `login`, `logout`, `me`).
- Application-owned RBAC/ownership middleware enforces D-06/D-09/D-15 on every non-public `/api/v1` route.
- No custom JWT system and no Better Auth JWT plugin.
- The Express server is migrated to **ESM** as part of authentication implementation.

### 1.2 Readiness statement

All Stage 10 configuration questions are resolved. No genuine conflict with D-01 through D-18 was found; every resolution below is an implementation detail or a documentation-consistency correction. D-18 adds Google OAuth without changing D-01 through D-17.

Implementation may begin. Production/Preview frontend origins, the public frontend auth origin (`BETTER_AUTH_URL`), the separate backend origin (`API_BACKEND_ORIGIN` in the client project), and all secret values must still be supplied in Vercel at deployment time; none are invented here. No Vercel deployment, domain, environment variable, cron run, or production auth flow has been verified.

## 2. Authoritative inputs and verification basis

### 2.1 Approved product rules used

- **FR-1 / D-01:** Passenger self-registration only; one-time environment-driven Admin bootstrap; Admin provisions Operators; roles are server-owned and never accepted from client input.
- **FR-6 / D-06, D-09:** Passengers see only their own bookings/tickets; Operators see only their own trips and bookings for their own trips; Admins have platform-wide reads but do not create/edit trips.
- **FR-7 / D-15:** Deactivated accounts cannot authenticate or perform new actions; sessions are invalidated; confirmed records are preserved; deactivated Operators' trips are not bookable.
- **D-16 / D-17:** Two-project Vercel topology and same-origin `/api/v1`; lazy expiry plus scheduled cleanup remain separate from auth.
- `api.yaml` auth routes: `POST /auth/register`, `POST /auth/login`, `POST /auth/logout`, `GET /auth/me`, all under `/api/v1`.

### 2.2 Current source state

- Client: Next.js 16.4.6, React 19.3.1, same-origin `/api/v1/:path*` rewrite already present in `client/next.config.ts`.
- Server: Express 5.3.0, TypeScript 5.9.3, current `server/tsconfig.json` uses `module: "commonjs"` and `moduleResolution: "node"`.
- Server entry: `server/src/server.ts` default-exports the Express app for Vercel and starts a listener only under `require.main === module`.
- Current server middleware: `app.use(express.json())` is registered before routes.
- Current dependencies contain no auth, MongoDB, or test package.
- `server/.env.example` already includes `SESSION_SECRET`, `MONGODB_URI`, bootstrap Admin values, `RESEND_API_KEY`, `EMAIL_FROM`, and `CRON_SECRET`.

### 2.3 Official Better Auth documentation checked

- Express integration: <https://better-auth.com/docs/integrations/express.md>
- MongoDB adapter: <https://better-auth.com/docs/adapters/mongo.md>
- Session management: <https://better-auth.com/docs/concepts/session-management.md>
- Cookies: <https://better-auth.com/docs/concepts/cookies.md>
- Options reference: <https://better-auth.com/docs/reference/options.md>
- Security/CSRF: <https://better-auth.com/docs/reference/security.md>
- API/concepts API: <https://better-auth.com/docs/concepts/api.md>
- Dynamic base URL: <https://better-auth.com/docs/guides/dynamic-base-url.md>
- Hooks: <https://better-auth.com/docs/concepts/hooks.md>
- Plugins/custom endpoints: <https://better-auth.com/docs/concepts/plugins.md>
- CLI: <https://better-auth.com/docs/concepts/cli.md>
- JWT plugin: <https://better-auth.com/docs/plugins/jwt.md>
- Express 5 routing: <https://expressjs.com/en/guide/routing.html>
- Better Auth source: cookie creation and prefix logic, router middleware, origin/CSRF middleware, sign-up/sign-in/session routes, field parsing, and admin plugin field merging on `main`.

### 2.4 Verified Better Auth behavior

These are official-documentation/source findings, not project choices:

- Better Auth requires **ESM**; CommonJS is not supported by the Express integration.
- The Node handler is `toNodeHandler(auth)` and session lookup uses `auth.api.getSession({ headers: fromNodeHeaders(req.headers) })`.
- The handler must be mounted **before** `express.json()`; body parsers consume the request stream.
- In Express 5.3.0, `/api/v1/auth/*splat` matches `/api/v1/auth/sign-in/email`, `/api/v1/auth/get-session`, `/api/v1/auth/register`, and `/api/v1/auth/ok`. It does **not** match `/api/v1/auth`, `/api/v1/auth/`, or `/api/v1/authok`.
- The MongoDB adapter is `@better-auth/mongo-adapter`; `mongodbAdapter(db, { client })` enables transactions on Atlas replica sets/sharded clusters.
- Adapter index creation starts asynchronously when the auth instance is created. Requests do not wait for the build. Uniqueness is only effective after the indexes exist.
- Sessions are database-backed by default. `session_token` is an opaque, signed session identifier. `session_data` exists only when `session.cookieCache` is enabled; cookie cache can preserve a revoked session until its own `maxAge`.
- `auth.api` server calls support `returnHeaders: true`, `asResponse: true`, `{ headers, response }`, `Headers.getSetCookie()`, and `isAPIError` from `better-auth/api`.
- `signUpEmail` accepts configured `user.additionalFields`. Field parsing honors `input: false`: configured defaults are applied and client-supplied values are rejected.
- Router-level origin/CSRF middleware applies to core and plugin endpoints. Better Auth validates `Origin`/`Referer` and Fetch Metadata; it does **not** issue an `X-CSRF-Token` value.
- `disabledPaths` is enforced by the HTTP router. Server-side `auth.api` calls are not router requests, so disabling a native HTTP path does not by itself remove the corresponding server API call.
- Custom cookie names are configured through `advanced.cookies.<cookie>.name`. The default name is `better-auth.session_token`. When secure cookies are enabled, Better Auth prepends `__Secure-` to the configured name.
- Plugin schema fields are merged after user-defined fields and are input-enabled unless explicitly marked otherwise. The admin plugin therefore creates an avoidable role-write surface for this product.

### 2.5 Final project decisions

These are project choices made in Stage 10; they do not change D-01 through D-17:

- One authoritative identity: the Better Auth `user` document. No parallel product `users` collection.
- No admin plugin; server-owned custom fields with `input: false`.
- Native HTTP `sign-up/email` and `sign-in/email` are disabled; only the four contract aliases are the public auth API.
- Cookie cache is disabled; every protected request re-reads `role`, `active`, and `operatorId` from the database.
- Deactivation and role/operator changes revoke sessions and require re-authentication.
- Better Auth's origin/CSRF checks stay enabled; the approved application-issued `csrfToken` / `X-CSRF-Token` contract is layered on top.
- Cookie name remains exactly `session` by overriding Better Auth's automatic `__Secure-` prefix while setting the `Secure` attribute explicitly.
- Cron authentication uses `Authorization: Bearer <CRON_SECRET>` only, matching `docs/deployment.md` and Vercel Schedules.

## 3. Decision compatibility

No conflict with D-01 through D-17 was identified. The following are technical contract/configuration resolutions, not product-decision changes:

| Area | Approved/current state | Better Auth native state | Final resolution |
| --- | --- | --- | --- |
| Server module format | CommonJS currently | ESM required | Migrate server to ESM during implementation; preserve `export default app` |
| Auth path | `/api/v1/auth/*` contract aliases | Default `/api/auth/*` | `basePath: "/api/v1/auth"`; mount `/api/v1/auth/*splat` |
| Endpoint names | `register`, `login`, `logout`, `me` | `sign-up/email`, `sign-in/email`, `sign-out`, `get-session` | Custom Better Auth plugin endpoints delegate to core `auth.api` calls |
| Native public sign-up/sign-in | Passenger-only, no admin signup | Public native email endpoints | Disable native HTTP paths with `disabledPaths`; keep server API calls for aliases |
| Identity collection | Product `users` in architecture | Better Auth `user` | Better Auth `user` is authoritative; update architecture accordingly |
| Role storage | `passenger`, `operator`, `admin` | Admin plugin defaults `user`, `admin` | Custom server-owned `role` field with `input: false`; no admin plugin |
| Cookie name | `cookieAuth.name: session` | `better-auth.session_token`, optionally `__Secure-` prefixed | Configure exact name `session`; explicit `Secure` attribute without automatic prefix |
| CSRF token | `AuthUserResponse.csrfToken` and `X-CSRF-Token` | Built-in origin/Fetch Metadata checks, no token | Keep built-in checks enabled and add application-issued signed token |
| Deactivation | `active` + linked `operators.active` | Admin plugin `banned`/`banUser` | Transactional application service owns `active`, linked operator state, and session deletion |
| Secret name | `SESSION_SECRET` | `BETTER_AUTH_SECRET` or `AUTH_SECRET` | Pass existing `SESSION_SECRET` explicitly as `secret` |
| Cron header | `api.yaml` had `X-Cron-Secret`; deployment had Bearer | n/a | Standardize on `Authorization: Bearer <CRON_SECRET>` |

## 4. Mount point and native HTTP surface

### 4.1 Exact mount

Mount the Better Auth handler once, before `express.json()`:

```text
app.use("/api/v1/auth/*splat", toNodeHandler(auth))
```

Rules:

- Use `basePath: "/api/v1/auth"`.
- Keep `BETTER_AUTH_URL`/`AUTH_URL` **origin-only** and set it to the public frontend origin; a path in `baseURL` overrides `basePath`.
- Keep `/api/v1/health` outside the auth handler and unchanged.
- Express 5.3.0 wildcard behavior is verified in §2.4; add a smoke test for the matching and non-matching paths listed there.

### 4.2 Public auth API

Only these four auth routes are part of `api.yaml`:

| Approved route | Implementation | Required behavior |
| --- | --- | --- |
| `POST /api/v1/auth/register` | Custom plugin endpoint `/register` calling `auth.api.signUpEmail` | Map `displayName` to core `name`; accept only `email`, `password`, `displayName`, optional `phone`; force `passenger`; set session cookie; return `AuthUserResponse` with `201` |
| `POST /api/v1/auth/login` | Custom plugin endpoint `/login` calling `auth.api.signInEmail` | Pre-check active state; generic `401` for invalid credentials or inactive account; set session cookie; return `AuthUserResponse` |
| `POST /api/v1/auth/logout` | Custom plugin endpoint `/logout` calling `auth.api.signOut` | Require current session and `X-CSRF-Token`; clear cookie; return `204` |
| `GET /api/v1/auth/me` | Custom plugin endpoint `/me` calling `auth.api.getSession({ disableCookieCache: true })` | Return normalized `AuthUserResponse`; `401` when no active session |

Alias requirements:

- Run inside the Better Auth router so router-level origin/Fetch Metadata checks apply.
- Delegate password hashing, verification, session creation, and cookie issuance to Better Auth. Do not reimplement them.
- Use `returnHeaders: true` and copy `Set-Cookie` values from `headers.getSetCookie()` into the plugin response.
- Normalize `user.name` to `displayName` and include server-owned `role`, `active`, `operatorId`, and optional `phone`.
- Map errors to `api.yaml`: `UNAUTHENTICATED`, `VALIDATION_ERROR`, `CONFLICT`, `FORBIDDEN`. Never leak password hashes, session tokens, or internal details.
- Reject `role`, `active`, `operatorId`, `status`, `paymentStatus`, and other server-owned fields at request validation. `input: false` is defense in depth, not the only check.
- Validate `X-CSRF-Token` on `/logout`.

### 4.3 Native endpoints

Set `disabledPaths` so native `POST /sign-up/email` and `POST /sign-in/email` are not reachable over HTTP. Keep the four alias paths under `/api/v1/auth`.

- `GET /ok` may remain for handler smoke testing.
- Other native Better Auth endpoints are not part of the product contract. Do not add them to `api.yaml` or the UI.
- If unused native endpoints are disabled with `disabledPaths`, verify first that no server-side alias call is broken. `auth.api` calls are not router requests.
- Raw admin-plugin endpoints do not exist in this design because the admin plugin is not used.

## 5. Better Auth configuration decisions

### 5.1 Core options

Configure the Better Auth instance with:

- `basePath: "/api/v1/auth"`.
- `baseURL` from a server-only, origin-only env value.
- `secret` from `BETTER_AUTH_SECRET` (the approved Better Auth secret); `SESSION_SECRET` is accepted only as a legacy fallback for existing deployments.
- `emailAndPassword.enabled: true`.
- `emailAndPassword.requireEmailVerification: false`; email verification is outside the approved MVP.
- Default scrypt password hashing and default password constraints; enforce `RegisterRequest.minLength: 8` at the alias boundary.
- `plugins`: only the small custom alias plugin. No admin plugin, JWT plugin, bearer plugin, MFA, passkey, magic link, username, or password-reset plugin. Google OAuth is configured through Better Auth's built-in `socialProviders.google` option, not a custom plugin (D-18).
- `disabledPaths`: at minimum `/sign-up/email` and `/sign-in/email`.
- Telemetry disabled or left at the documented default only if it does not affect the product contract; no product decision depends on it.

### 5.2 Identity model

The Better Auth `user` collection is the **only** authoritative identity store.

| Contract field | Storage | Client writable? | Rule |
| --- | --- | --- | --- |
| `id` | Better Auth user `id` | No | Opaque identifier used by `operators.userId`, bookings, and tickets |
| `email` | Better Auth core `email` | Yes, at registration | Normalized lowercase; unique index |
| `displayName` | Better Auth core `name` | Yes, at registration | Normalized in API responses back to `displayName` |
| `phone` | Custom `user.additionalFields.phone` | Yes | Optional; only accepted from approved register input |
| `role` | Custom `user.additionalFields.role` | **No** (`input: false`) | Enum `passenger`/`operator`/`admin`; default `passenger` |
| `active` | Custom `user.additionalFields.active` | **No** (`input: false`) | Default `true`; deactivation is an Admin service operation |
| `operatorId` | Custom `user.additionalFields.operatorId` | **No** (`input: false`) | Optional; set only by Admin promotion service |

Rules:

- Password hashes are owned by Better Auth's `account` records, not by a product `users` collection.
- Do not create or synchronize a second product `users` collection.
- `operators.userId` references the Better Auth `user.id`.
- `role`, `active`, and `operatorId` are written only through server-owned services.
- Response mapping is explicit: Better Auth `name` → contract `displayName`.

### 5.3 Why no admin plugin

The admin plugin is not used:

- Its roles default to `admin`/`user` and would require custom access control for this product's three roles.
- Plugin schema fields are merged after user fields and are input-enabled by default, creating an avoidable path for client-supplied role/state writes.
- Its `banned`/`banUser` model does not atomically update the linked `operators.active` flag or preserve the product's exact deactivation semantics.
- The only needed admin operations are already approved product endpoints under `/api/v1/admin/*`.

Custom `input: false` fields plus application services satisfy D-01 and D-15 with a smaller and safer surface.

### 5.4 MongoDB adapter

Use `@better-auth/mongo-adapter` with `mongodbAdapter(db, { client })` from a shared `MongoClient` created from `MONGODB_URI`.

Requirements:

- Pass `client` so Better Auth can use transactions on MongoDB Atlas replica sets/sharded clusters.
- Do not add SQL-style migrations for Better Auth collections; the Mongo adapter creates its indexes.
- Adapter index creation is asynchronous. Startup/bootstrap must explicitly await index readiness or create/await the canonical indexes through the Mongo driver before relying on uniqueness. At minimum:
  - `user.email` unique.
  - `session.token` unique.
  - Product indexes from `docs/architecture.md` as their features are implemented.
- Do not assume concurrent duplicate registration is safe until the unique email index is confirmed.
- Bootstrap must run only after index readiness plus an atomic conditional create/lock.

### 5.5 Sessions

Use Better Auth database-backed sessions:

- Default `session.expiresIn` (7 days) and `session.updateAge` (1 day) are acceptable unless explicitly changed later.
- Keep default `freshAge` unless a sensitive admin operation later requires re-authentication.
- Do not enable `secondaryStorage` or stateless sessions in the MVP.
- Set `session.cookieCache.enabled: false` because immediate revocation is required by D-15.
- Call `auth.api.getSession` with `disableCookieCache: true` in protected middleware/services.
- Do not trust session contents for role/active decisions. Re-read `role`, `active`, and `operatorId` from the database on every protected request.
- Session revocation on deactivation, promotion, or role change is mandatory; see §5.8.

### 5.6 Cookies

Better Auth defaults and the required override:

- Default primary cookie: `better-auth.session_token`.
- Production default with secure cookies enabled: `__Secure-better-auth.session_token`.
- Required contract cookie: exactly `session`.

Final configuration decision:

```text
advanced.useSecureCookies = false                  // suppresses automatic __Secure- name prefix
advanced.cookies.session_token.name = "session"    // exact api.yaml cookieAuth.name
advanced.cookies.session_token.attributes.secure = true in Production/Preview HTTPS, false for local HTTP
advanced.cookies.session_token.attributes.httpOnly = true
advanced.cookies.session_token.attributes.sameSite = "lax"
advanced.cookies.session_token.attributes.path = "/"
```

This is supported by Better Auth's documented custom-cookie override order: the explicit cookie `name` replaces the generated name, and explicit cookie `attributes` override defaults. Setting `useSecureCookies: false` here does **not** make the cookie insecure; it only prevents the automatic `__Secure-` name prefix. The `Secure` attribute is set explicitly from the environment.

Additional rules:

- No `Domain` attribute; do not enable `crossSubDomainCookies`.
- Do not expose the session token to JavaScript.
- The Next.js rewrite keeps the response same-origin from the browser's perspective. With no `Domain`, the browser stores the cookie for the frontend domain.
- Verify through the rewrite that the browser receives exactly `session` and that `Origin` is preserved.
- Auth and protected API responses should send `Cache-Control: no-store`.

### 5.7 Trusted origins and CSRF

`trustedOrigins` must contain exact frontend origins:

- Local: `http://localhost:3000` and `http://localhost:3100`.
- Production: the exact frontend Vercel Production origin.
- Preview: exact configured Preview origins, or a narrowly scoped pattern explicitly approved later.
- Do not use a blanket `https://*.vercel.app`.
- Do not rely on inferred origins. The backend `baseURL` origin is trusted by Better Auth, but the browser `Origin` is the frontend origin because the request is same-origin through the rewrite.

Never set:

- `advanced.disableCSRFCheck: true`
- `advanced.disableOriginCheck: true`
- `advanced.crossSubDomainCookies.enabled: true`

Application CSRF contract:

- Better Auth's origin/Fetch Metadata checks remain active for all router endpoints, including aliases.
- Additionally issue a signed `csrfToken` in `AuthUserResponse` on register, login, and `me`.
- Bind the token to the current session and sign it with `SESSION_SECRET`.
- Require `X-CSRF-Token` on all state-changing `/api/v1` routes: auth logout, bookings, payment confirmation, and admin mutations.
- Validate logout's token inside the alias plugin endpoint; validate all other routes in Express middleware after session resolution.
- Keep the token separate from the `httpOnly` session cookie; it is not an authentication credential.
- If the project later removes `csrfToken` from `api.yaml`, that is an explicit documentation-contract change, not a D-01–D-17 change.

### 5.8 Bootstrap, promotion, deactivation, and role changes

#### Initial Admin

- Keep the one-time env-driven bootstrap from D-01.
- Run after Mongo index readiness.
- If no Admin exists, create it with `ADMIN_EMAIL`, `ADMIN_PASSWORD`, and `ADMIN_DISPLAY_NAME`.
- If an Admin already exists, do nothing; bootstrap variables may then be absent.
- No public Admin signup; no client-supplied role.
- Protect concurrent bootstrap with the unique email index and an atomic conditional create/lock.

#### Operator promotion

- `POST /api/v1/admin/operators` promotes an existing Better Auth user.
- Accept only approved `PromoteOperatorRequest` fields.
- In one transaction, set the user's server-owned `role = "operator"` and `operatorId`, and create the linked `operators` profile.
- Revoke all sessions for that user. Role changes are never carried in a stale cookie or cache.
- Every subsequent request re-reads `role` and `operatorId`.

#### Deactivation and reactivation

For `PATCH /api/v1/admin/users/{userId}` and `PATCH /api/v1/admin/operators/{operatorId}`:

1. In one MongoDB transaction, set the Better Auth user's `active = false`, set linked `operators.active = false` for Operators, and delete all `session` documents for that user.
2. Do not modify bookings, tickets, payments, trips, or reference records.
3. Block sign-in for inactive users with a generic `401`.
4. Block new actions in middleware even if a stale cookie is presented.
5. Keep confirmed bookings/tickets readable to Admin.
6. Keep trips owned by a deactivated Operator as records but exclude them from public bookability; booking creation returns `TRIP_NOT_BOOKABLE`.
7. Reactivation does not restore old sessions; the user signs in again.

Better Auth's native session-revocation helpers may be used for non-transactional revocation, but the transactional application service is authoritative whenever linked user/operator state changes.

### 5.9 RBAC enforcement

Application middleware/services enforce this matrix. Better Auth supplies identity and session validation; it does not make product authorization decisions.

| Route category | Anonymous | Passenger | Operator | Admin | Deactivated |
| --- | --- | --- | --- | --- | --- |
| `/auth/register`, `/auth/login` | Allowed | Allowed | Allowed | Allowed | Login blocked |
| `/auth/logout`, `/auth/me` | Denied | Allowed | Allowed | Allowed | Denied |
| Public station/route/trip reads | Allowed | Allowed | Allowed | Allowed | No new actions |
| Booking create/payment confirm | Denied | Own bookings only | Denied | Denied | Denied |
| Booking/ticket reads | Denied | Own only | Own trips' bookings only | All | Admin may read preserved records |
| Trip create/update | Denied | Denied | Own trips only | Denied | Denied |
| `GET /buses` | Denied | Denied | Assigned buses only | All | Denied |
| `/admin/users`, `/admin/operators` | Denied | Denied | Denied | Allowed | Denied |
| `/admin/stations`, `/admin/routes`, `/admin/buses` | Denied | Denied | Denied | Allowed | Denied |
| Cron route | Only with Bearer cron secret | n/a | n/a | n/a | n/a |

Enforcement rules:

- Owner IDs and role values are derived from the database, never from body, query, params, or cookies alone.
- Admin has no trip create/edit right and no payment-confirmation right.
- Operator has no bus CRUD, user management, or reference-data management right.
- No role may cancel bookings or trips.

### 5.10 Google OAuth (D-18)

- Google is configured through the existing Better Auth instance as `socialProviders.google` using `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`. Both are server-only values and never appear in the client project or in `NEXT_PUBLIC_*` variables.
- Email/password, the four contract aliases, CSRF protection, origin validation, database sessions, RBAC, and account lifecycle behavior are unchanged.
- Better Auth composes the OAuth callback URL from its resolved `baseURL` (public frontend origin + `basePath`) and the provider's `/callback/google` route. With `basePath: "/api/v1/auth"` and `BETTER_AUTH_URL` set to the frontend origin, the callback URL is `<frontend-origin>/api/v1/auth/callback/google`:
  - Local development: `http://localhost:3000/api/v1/auth/callback/google`.
  - Production: the exact configured frontend `BETTER_AUTH_URL` plus `/api/v1/auth/callback/google`. Register this exact URI in the Google OAuth client; no production domain is invented here.
- Frontend flow: the browser calls `POST /api/v1/auth/sign-in/social` through the existing same-origin Next.js rewrite, is redirected to Google, and Google returns to the frontend-origin callback above. Next.js forwards that callback to Express through `/api/v1/:path*`. Because the callback response is seen by the browser as coming from the frontend origin, the `session` cookie is stored for the frontend host (no `Domain`, `HttpOnly`, `SameSite=Lax`, `Path=/`, `Secure` for HTTPS). `GET /api/v1/auth/me` through the same rewrite then sends that cookie and hydrates the UI. Google sign-in creates only a passenger identity: `role`, `active`, and `operatorId` remain server-owned and are never read from the OAuth profile.
- The alias router's native-path allowlist includes `/sign-in/social` and `/callback/google`; other native endpoints remain blocked.
- `AUTH_TRUSTED_ORIGINS` must include the frontend origin so the POST origin check and the `callbackURL` validation accept the flow. The backend origin is never used as Better Auth's public base URL.
- Browser verification is still required: unit tests cannot prove cookie host scoping or that the Next.js rewrite preserves the `code` and `state` callback query parameters.

## 6. Environment and Vercel fit

### 6.1 Request flow

```text
Browser
  → same-origin https://<frontend-domain>/api/v1/auth/*
  → Next.js rewrite
  → https://<backend-domain>/api/v1/auth/*
  → Better Auth handler inside the Express Vercel Function
```

This preserves:

- The sibling `client/` and `server/` Vercel projects.
- The same-origin `/api/v1` browser path.
- `client/next.config.ts` unchanged in shape.
- First-party cookies on the frontend domain.
- No CORS requirement for the browser.

### 6.2 Environment contract

Server-only values:

| Name | Purpose | Notes |
| --- | --- | --- |
| `MONGODB_URI` | MongoDB Atlas connection | Existing placeholder |
| `BETTER_AUTH_SECRET` | Better Auth `secret`, CSRF HMAC, cookie signing | Approved variable name; `SESSION_SECRET` is a legacy fallback only |
| `BETTER_AUTH_URL` or `AUTH_URL` | Public frontend origin for Better Auth | Origin only; no `/api/v1/auth` path; also derives the Google callback URL. The backend origin is configured separately as `API_BACKEND_ORIGIN` in the client project |
| `AUTH_TRUSTED_ORIGINS` | Exact frontend origins for Production/Preview | Add when auth is deployed; no invented origins |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Google OAuth provider credentials | Server-only; configured through Better Auth `socialProviders.google` |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `ADMIN_DISPLAY_NAME` | One-time bootstrap | Existing placeholders |
| `RESEND_API_KEY`, `EMAIL_FROM`, `CRON_SECRET` | Existing future features | Unchanged by auth |

Client values remain:

- `NEXT_PUBLIC_API_BASE_PATH=/api/v1`
- `API_BACKEND_ORIGIN`
- `LOCAL_API_BASE_URL`

No secret belongs in `client/`. `.env.example` files contain placeholders only and are not changed in this stage.

### 6.3 Preview deployments

- Production and Preview need explicit backend and frontend origins in their respective Vercel projects.
- `API_BACKEND_ORIGIN` in the client points to the stable backend origin for that environment.
- `AUTH_TRUSTED_ORIGINS` in the server includes the matching frontend origin that sends the browser request.
- If Preview frontend URLs are generated per deployment, they must be explicitly allowlisted or covered by an explicitly approved narrow pattern.
- No production deployment has been verified; this remains a deployment-time checklist.

## 7. API and UI mapping

- The client's typed API client continues to call `/api/v1` only.
- Server components fetch protected data through the same base and forward cookies; they do not parse tokens or make permission decisions.
- React components may hide controls for UX but are never the authorization boundary.
- No auth state is stored in `localStorage`; no bearer token is attached manually.
- The UI uses `GET /api/v1/auth/me` to hydrate `displayName`/`role`/`active` from the normalized response.
- Registration UI sends only `email`, `password`, `displayName`, and optional `phone`.
- Login UI sends only `email` and `password`.
- All state-changing UI requests include `X-CSRF-Token` from the typed client's in-memory auth state.
- On `401`, the client clears in-memory auth state and redirects to login; it does not retry with cached credentials.
- On `403`, the client shows an authorization error without attempting to widen scope through query parameters.

## 8. JWT decision

**Do not add JWT authentication.**

Rationale:

- Better Auth provides opaque, database-backed session cookies.
- The browser talks to the backend through a same-origin rewrite, so bearer tokens are unnecessary.
- The backend owns session validation, role lookup, active-state checks, and ownership checks.
- Deactivation requires immediate server-side revocation; JWTs complicate that requirement.
- The JWT plugin is intended for services needing externally verifiable tokens, which this MVP does not have.
- Cron authentication uses `CRON_SECRET`, not a user JWT.

A future service boundary that needs externally verifiable identity would require a new approved architecture decision before enabling any JWT plugin.

## 9. Required tests

There is currently no `test` script in either package. Add these when implementation introduces one.

### 9.1 Auth endpoint tests

| Scenario | Expected result |
| --- | --- |
| Register with valid passenger input | `201`; role `passenger`; cookie exactly `session`; no password/hash in response |
| Register with `role`, `active`, or `operatorId` | Rejected by validation; created record remains passenger/active with no operator |
| Duplicate email | `409` after indexes are ready |
| Login with valid credentials | `200`; session cookie; normalized `AuthUserResponse` with `csrfToken` |
| Login with invalid credentials | Generic `401`; no user enumeration or hash leakage |
| Login with inactive user | Generic `401`; no session created |
| `GET /auth/me` with valid session | `200`; current role/active/displayName/operatorId from server |
| `GET /auth/me` without session | `401` |
| Logout, then reuse cookie | Session invalid; protected request returns `401` |
| Logout without `X-CSRF-Token` | Rejected |
| Contract aliases resolve under `/api/v1/auth` | `register`, `login`, `logout`, `me` return documented statuses |
| Native `sign-up/email` and `sign-in/email` over HTTP | `404` from `disabledPaths` |
| `GET /api/v1/auth/ok` | Successful Better Auth handler smoke response |
| Google provider configuration | `socialProviders.google` uses `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET`; callback URL is `<BETTER_AUTH_URL>/api/v1/auth/callback/google`; email/password and aliases remain enabled |
| Alias router OAuth allowlist | `/sign-in/social` and `/callback/google` are reachable; unrelated native endpoints remain `404` |

### 9.2 Routing, cookie, session, and CSRF tests

| Scenario | Expected result |
| --- | --- |
| Express wildcard matching | `/api/v1/auth/*splat` matches alias and native paths; does not match `/api/v1/auth`, `/api/v1/auth/`, or `/api/v1/authok` |
| Cookie name through rewrite | Browser receives exactly `session`, not `better-auth.session_token` or `__Secure-session` |
| Cookie attributes | `httpOnly`; `Secure` in Production/Preview; `SameSite=Lax`; `Path=/`; no `Domain` |
| Cookie cache | Disabled; revoked/deactivated sessions do not remain usable |
| Session expiry | Expired session returns `401` |
| Deactivation | All sessions deleted; old cookie rejected |
| Role promotion/promotion reversal | Sessions revoked; old role cannot broaden access |
| State-changing request without `X-CSRF-Token` | Rejected |
| Invalid `X-CSRF-Token` | Rejected |
| Better Auth request with untrusted `Origin` | Rejected by origin/Fetch Metadata checks |
| Same-origin request with trusted frontend origin | Allowed |
| Auth/protected response caching | `Cache-Control: no-store` |
| Rewrite header preservation | `Origin`/`Referer` from browser reaches Better Auth; `Set-Cookie` reaches browser |

### 9.3 RBAC and ownership tests

- Passenger cannot read another passenger's booking or ticket.
- Operator cannot read or update another operator's trip or bookings.
- Admin cannot create/edit trips or confirm payments.
- Operator cannot create buses, manage users/reference data, or confirm payments.
- Client-supplied owner IDs, roles, and status fields cannot broaden access.
- Deactivated passenger/operator cannot perform new actions.
- Admin can still read preserved confirmed bookings/tickets after deactivation.
- Trips owned by a deactivated operator are not bookable and return `TRIP_NOT_BOOKABLE`.

### 9.4 Bootstrap, provisioning, and database tests

- Bootstrap creates exactly one initial Admin when none exists.
- Bootstrap with an existing Admin is a no-op.
- Bootstrap does not create a public signup route.
- Admin promotion creates the operator profile, sets role/operatorId server-side, and revokes sessions.
- Concurrent duplicate registration cannot create duplicate identities once indexes are ready.
- Mongo readiness check confirms `user.email` and `session.token` unique indexes before bootstrap/concurrency assertions.
- No admin credentials, bootstrap secrets, password hashes, or session tokens appear in logs or client bundles.

### 9.5 Deployment/rewrite smoke checks

- Local `GET /api/v1/health` still returns the existing health JSON.
- Local auth aliases work through the Next.js dev rewrite.
- Production-style rewrite simulation preserves `Origin`, `Set-Cookie`, and `Cache-Control: no-store`.
- Vercel Production and Preview frontend origins are present in `trustedOrigins` before enabling sign-in.
- Cron route rejects missing/invalid `Authorization: Bearer <CRON_SECRET>` and accepts the configured value.

## 10. Ordered implementation steps

1. Migrate the server to ESM:
   - Add `"type": "module"`.
   - Set `module` and `moduleResolution` to `NodeNext`.
   - Add explicit `.js` extensions to relative TypeScript imports.
   - Replace `require.main === module` with an `import.meta.url` local-listener guard.
   - Preserve `export default app` for Vercel.
2. Add auth dependencies later: `better-auth`, `@better-auth/mongo-adapter`, and `mongodb`. Do not add them in this stage.
3. Extend server env validation for `BETTER_AUTH_URL`/`AUTH_URL`, `AUTH_TRUSTED_ORIGINS`, and the existing `SESSION_SECRET`; fail fast when missing.
4. Create the shared `MongoClient`, await required index readiness, and construct `mongodbAdapter(db, { client })`.
5. Create the Better Auth instance with `basePath`, origin-only `baseURL`, `secret`, email/password, custom `input: false` fields, disabled native sign-up/sign-in, session/cookie settings, trusted origins, and no admin/JWT plugin.
6. Add the custom alias plugin; delegate to core `auth.api` calls, propagate `Set-Cookie`, normalize responses/errors, and validate logout CSRF.
7. Mount `toNodeHandler(auth)` at `/api/v1/auth/*splat` before `express.json()`.
8. Add session resolution and RBAC/ownership guards to every non-public `/api/v1` route.
9. Implement idempotent Admin bootstrap, Admin-driven Operator promotion, and transactional user/operator deactivation with session revocation.
10. Add the signed CSRF token layer for the approved contract header requirement.
11. Add tests from §9 and a `test` script; run lint, typecheck, test, and build in both apps.
12. Smoke-test local and production-style rewrites. Configure Vercel env vars and verify Production/Preview only after deployment is actually performed.

## 11. Remaining deployment-time blockers

These are inputs, not unresolved product decisions:

1. Exact Production and Preview frontend origins are not deployed or known; they must be provided for `AUTH_TRUSTED_ORIGINS`.
2. The public frontend auth origin must be supplied as an origin-only `BETTER_AUTH_URL`/`AUTH_URL`; the backend origin stays in the client project as `API_BACKEND_ORIGIN`.
3. Real secret values must be set in the server Vercel project; no secret is invented in source or docs.
4. Mongo Atlas connection and index readiness must be verified in the target environment.
5. The cron endpoint/schedule is not implemented or deployed; it must use only `Authorization: Bearer <CRON_SECRET>`.
6. Neither app currently has a `test` script; tests are added with implementation.

No product-decision blocker remains before Stage 11 implementation can begin.

## 12. Validation checklist for this plan

- [x] Identity model resolved to one authoritative Better Auth `user` identity.
- [x] ESM migration scope and Vercel default-export guard resolved.
- [x] Exact Express 5 wildcard and mount point resolved.
- [x] Native Better Auth sign-up/sign-in HTTP exposure resolved.
- [x] Role storage and server-owned `input: false` fields resolved; no admin plugin.
- [x] Cookies, trusted origins, environment names, and CSRF layering resolved.
- [x] Deactivation and role-change session invalidation resolved.
- [x] Mongo index readiness requirement resolved.
- [x] Cron header aligned to `Authorization: Bearer <CRON_SECRET>`.
- [x] RBAC matrix matches `requirements.md`, `domain-and-rules.md`, `architecture.md`, and D-06/D-09/D-15.
- [x] Tests cover auth, routing, authorization, ownership, expiry, deactivation, CSRF, bootstrap, and deployment rewrite behavior.
- [x] No custom JWT system is introduced.
- [x] Google OAuth is configured through Better Auth with server-only credentials and a frontend-origin callback URL; browser verification remains required.
- [x] D-01 through D-17 are unchanged; D-18 adds Google OAuth.

## 13. Files affected

Stage 9 created only:

- `docs/authentication.md`

Stage 10 updates documentation only:

- `docs/authentication.md` — final Stage 10 configuration and contract.
- `docs/api.yaml` — cron header aligned to Vercel Schedules Bearer contract.
- `docs/architecture.md` — Better Auth user identity and cron header consistency.
- `docs/deployment.md` — ESM listener guard, auth env entries, and cron header consistency.

No package manifest, lockfile, source file, environment example, dependency set, or approved product decision was changed in this stage.
