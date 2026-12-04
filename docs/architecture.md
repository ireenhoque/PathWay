# System design — Bus Ticket Booking Application

Status: **Aligned with approved decisions D-01 through D-18.** Source of truth: `AGENTS.md`, `docs/requirements.md`, `docs/domain-and-rules.md`, and `docs/decision-log.md`. Every decision in `docs/decision-log.md` is approved and authoritative. This document defines architecture and contracts only; no application code is included. No product decision remains open; documented technical assumptions are listed in §7.

## 1. Frontend and backend architecture and module boundaries

### Frontend — Next.js App Router + TypeScript + Tailwind CSS

Strict TypeScript is required on both frontend and backend; `any` is not used as an escape hatch.

- `app/(public)/` — trip search, trip detail, registration, login, public station/route browsing.
- `app/(passenger)/` — the authenticated passenger's own bookings, ticket details, and payment confirmation UI.
- `app/(operator)/` — the operator's own trips, trip detail, read-only list of buses assigned to them, and bookings for their own trips.
- `app/(admin)/` — operator/user/station/route/bus management screens and platform-wide read views. No admin trip create/edit screens are included.
- `components/` — presentational and form components. Components render data and collect input; they contain **no** booking, pricing, seat, payment, email, or authorization logic.
- `lib/api/` — one typed client that mirrors `docs/api.yaml`. All reads and mutations go through it.
- `lib/session/` — reads the session cookie and CSRF token; no token parsing or permission decisions in UI code.

Data flow:

1. Server components fetch read-only data through the typed client, forwarding the session cookie.
2. Client components handle interaction only; mutations call the same typed client.
3. Server-side validation messages are displayed; the browser never decides whether a seat is available, whether a hold is active, or whether a payment succeeded.

### Backend — Express.js

| Layer | Responsibility | Must not do |
| --- | --- | --- |
| HTTP routes | Match paths, read validated inputs, call services, map results/errors to HTTP | Contain business rules or persistence queries |
| Middleware | Authentication, role/ownership checks, schema validation, CSRF check, cron-secret check, error normalization | Decide booking or seat outcomes |
| Services | Booking lifecycle, seat holds, lazy/cron expiration, payment confirmation, ticket issue, pricing snapshot, auth flows, bus/trip/reference management | Know HTTP status codes or render responses |
| Domain/policy | Status transitions, invariants, pure rules from `docs/domain-and-rules.md` and `docs/decision-log.md` | Depend on Express or MongoDB |
| Data/repositories | MongoDB queries, transactions, index usage | Enforce product rules outside declared invariants |
| Email adapter | Resend calls, bounded retries, safe failure logging | Change booking or payment truth; expose API keys |
| Config | Validate and expose environment-derived settings | Hold secrets in source; default silently when required values are missing |

Request flow (all protected operations):

```text
HTTP request
  → validation (body/params/query/headers)
  → authentication (session cookie) or cron-secret verification
  → authorization (role + ownership)
  → service/domain rules
  → transactional persistence
  → post-commit side effects (Resend email request with bounded retries, failures logged and ignored)
  → HTTP response (or normalized error)
```

### Deployment, configuration, and runtime boundaries

- Next.js is deployed on Vercel. The Express API is exposed through a Vercel Node/Serverless Function under the same-origin `/api/v1` base path. Business logic stays in Express, not in Next.js route handlers.
- MongoDB Atlas is the production database. Atlas provides the replica-set semantics required by multi-document transactions. Connections are reused across serverless invocations where possible.
- In local development, Next.js rewrites `/api/*` to the local Express base URL (`http://localhost:4000/api/v1`) to avoid CORS friction. This is a local convenience, not the production topology.
- No persistent in-process sweeper is assumed. Vercel Cron calls a secret-protected expiry endpoint; lazy expiry also runs on relevant reads and seat claims.
- Required configuration comes from environment variables and must fail fast when missing: `MONGODB_URI`, `BETTER_AUTH_SECRET`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `RESEND_API_KEY`, `EMAIL_FROM`, and `CRON_SECRET`. `SESSION_SECRET` is accepted only as a legacy fallback for Better Auth's secret. The origin-only **public frontend** auth URL (`BETTER_AUTH_URL` or `AUTH_URL`) and exact frontend origins (`AUTH_TRUSTED_ORIGINS`) are also required; the separate backend origin is configured in the client project as `API_BACKEND_ORIGIN`. The one-time admin bootstrap values (`ADMIN_EMAIL`, `ADMIN_PASSWORD`, `ADMIN_DISPLAY_NAME`) are required only when no admin account exists and may be absent or ignored afterward. A committed `.env.example` contains placeholders only; no secret or credential is stored in source.
- The approved hold duration is **10 minutes**. It is a server-owned constant (or an environment value validated to equal 10); clients cannot supply or extend it.
- The initial admin is created by a one-time, idempotent, environment-driven bootstrap. There is no public admin registration and no client-supplied role. Admin then provisions operators through the admin API.

### Shared contract

`docs/api.yaml` is the API contract. Frontend and backend types mirror it. A code-generation tool is not selected here; strict TypeScript types are required either way.

## 2. MongoDB collections, fields, relationships, indexes, constraints

Identifiers are opaque to clients. Fields below are conceptual storage fields, not application code.

### `user` (Better Auth identity)

- Fields: Better Auth core `id` and `email` (unique, normalized lowercase) and `name` (mapped to the API's `displayName`); custom server-owned fields `role` (`passenger` | `operator` | `admin`), `active`, and `operatorId?`; client-writable optional `phone`; timestamps. Password hashes are owned by Better Auth's `account` records, not by a product `users` collection.
- Indexes: unique `email` created by the Better Auth MongoDB adapter; `{ role: 1, active: 1 }` for product queries. Index readiness is awaited before bootstrap and before relying on concurrent-registration protection.
- Constraints: the Better Auth `user` document is the only authoritative identity; no parallel product `users` collection is created or synchronized. Self-registration always creates `passenger`; `role`, `active`, and `operatorId` are configured with `input: false` and never come from client input; inactive users cannot authenticate or perform new actions and their sessions are deleted; confirmed booking records are preserved and are not cancelled or altered.

### `operators`

- Fields: `userId` (unique ref `users`), `companyName`, `active`, timestamps.
- Indexes: unique `userId`; `{ active: 1 }`.
- Constraints: exactly one operator profile per operator user; admin deactivation updates both `users.active` and `operators.active`; operators are provisioned by admin, not by self-registration.

### `stations`

- Fields: `code` (unique), `name`, `city`, `active`, timestamps.
- Indexes: unique `code`; `{ city: 1 }`; `{ name: 1 }`.
- Constraints: `code`, `name`, and `city` are required. `code` is immutable after creation. Once a station is referenced by a trip, its identifying data (`code`, `name`, `city`) is frozen; only `active` may be toggled. Inactive stations cannot be used in new routes/trips, but existing trips/tickets that reference the station remain valid and bookable under normal trip rules.

### `routes`

- Fields: `name`, `stationIds` (ordered array of station IDs), `active`, timestamps.
- Indexes: `{ stationIds: 1 }` (multikey); `{ active: 1 }`.
- Constraints: at least two distinct stations; order is preserved. Once a route is referenced by a trip, its identifying data (`name`, `stationIds`) is frozen; only `active` may be toggled. Inactive routes cannot be used for new trips, but existing trips/tickets that reference the route remain valid and bookable under normal trip rules. Creating a new route is the way to represent a changed journey.

### `buses`

- Fields: `operatorId` (ref `operators`), `registrationNumber` (unique), `label`, `seatNumbers` (array of simple seat labels), timestamps.
- Indexes: unique `registrationNumber`; `{ operatorId: 1 }`.
- Constraints: admin-only creation and operator assignment; assigned operator must exist; `seatNumbers` must be non-empty, unique, and contain **at most 100** labels; no seat classes, tiers, or decks; no operator-facing bus CRUD.

### `trips`

- Fields: `operatorId`, `routeId`, `busId`, `originStationId`, `destinationStationId` (denormalized from the route at creation), `departureAt`, `arrivalAt`, `pricePerSeatTaka` (integer whole taka), `currency` (server-owned constant `BDT`), `status` (`scheduled` | `departed` | `completed`), timestamps.
- Indexes: `{ departureAt: 1, status: 1 }`; `{ operatorId: 1, departureAt: 1 }`; `{ routeId: 1, departureAt: 1 }`; `{ originStationId: 1, destinationStationId: 1, departureAt: 1 }`.
- Constraints: departure before arrival; price is a positive whole-taka integer; bus operator equals trip operator; only `scheduled` trips with a future departure and an active operator are bookable; status is derived server-side from time and is never client-supplied. Bus and route are fixed at creation: as a conservative MVP restriction, no reassignment endpoint is exposed, and reassignment after tickets are issued is prohibited. Trip endpoints are written once and never updated from client input.

### `tripSeats`

- Fields: `tripId`, `seatNumber`, `state` (`available` | `held` | `ticketed`), `bookingId?`, `ticketId?`, `holdExpiresAt?`, timestamps.
- Indexes: unique `{ tripId: 1, seatNumber: 1 }`; `{ tripId: 1, state: 1 }`; `{ holdExpiresAt: 1 }`.
- Constraints: one document per valid bus seat per trip; `held` requires `bookingId` and `holdExpiresAt` set to booking creation time + 10 minutes; `ticketed` requires `bookingId` and `ticketId` and has no `holdExpiresAt`; `available` has none of those claims. Documents are created from `buses.seatNumbers` when a trip is created.

### `bookings`

- Fields: `reference` (unique, human-readable), `passengerId` (ref `users`, derived from session), `operatorId` (denormalized for authorization/queries), `tripId`, `seatNumber` (exactly one), `idempotencyKey`, `status` (`pending_payment` | `confirmed` | `expired` | `completed`), `paymentStatus` (`unpaid` | `paid`), `pricePerSeatTaka`, `totalAmountTaka`, `currency` (constant `BDT`), `holdExpiresAt?`, `ticketId?`, `completedAt?`, timestamps.
- Indexes: unique `reference`; unique `{ passengerId: 1, idempotencyKey: 1 }`; `{ passengerId: 1, createdAt: -1 }`; `{ operatorId: 1, createdAt: -1 }`; `{ tripId: 1, status: 1 }`; `{ status: 1, holdExpiresAt: 1 }`.
- Constraints: exactly **one seat** per booking and exactly **one ticket** issued when it is confirmed; passenger identity comes from the authenticated session, with no guest checkout and no third-party passenger names; `totalAmountTaka` equals `pricePerSeatTaka` for the single seat; price snapshot is immutable; there is no per-person ticket limit, so the same passenger may create multiple bookings/tickets for the same trip only by claiming distinct seats; `expired` and `completed` are terminal; `confirmed` may only move to `completed`. No `cancelled` status or field exists.

### `payments`

- Fields: `bookingId` (unique ref `bookings`), `status` (`unpaid` | `paid`), `amountTaka`, `currency` (constant `BDT`), `confirmedAt?`, `confirmationSource` (`simulated_server`), timestamps.
- Indexes: unique `bookingId`; `{ status: 1 }`.
- Constraints: only the trusted server-side simulated confirmation flow may write `paid`; no client-supplied payment status, amount, or currency is accepted; no refund status exists; one payment record per booking.

### `tickets`

- Fields: `bookingId` (unique ref `bookings`), `passengerId` (ref `users`), `tripId` (ref `trips`), `seatNumber`, `issuedAt`, timestamps.
- Indexes: unique `bookingId`; unique `{ tripId: 1, seatNumber: 1 }`; `{ passengerId: 1, issuedAt: -1 }`.
- Constraints: exactly one ticket is issued when a booking first becomes `confirmed`; `passengerId` equals `booking.passengerId`; `seatNumber` equals `booking.seatNumber`; tickets are immutable and remain valid records after `completed`; no ticket is issued for `pending_payment` or `expired` bookings.

### Relationship summary

```text
user (Better Auth) 1 ── 1 operators (role = operator)
operators 1 ── < buses
operators 1 ── < trips
routes 1 ── < trips (with denormalized endpoints on trip)
buses 1 ── < trips
trips 1 ── < tripSeats
trips 1 ── < bookings
user (Better Auth) 1(passenger) ── < bookings
bookings 1 ── 1 payments
bookings 1 ── 0..1 tickets
tickets 1 ─ claims ─ 1 tripSeat (tripId + seatNumber)
```

## 3. REST API overview

Base path: `/api/v1` on Vercel (same-origin) and on local Express. JSON only. Full request/response schemas are in `docs/api.yaml`. Errors use one envelope: `{ "error": { "code", "message", "details?" } }`.

| Method | Path | Purpose | Access |
| --- | --- | --- | --- |
| POST | `/auth/register` | Register passenger | Public |
| POST | `/auth/login` | Start session; returns CSRF token | Public |
| POST | `/auth/logout` | End session | Authenticated |
| GET | `/auth/me` | Current user | Authenticated |
| GET | `/stations` | List stations for search/reference | Public |
| POST | `/admin/stations` | Create station | Admin |
| PATCH | `/admin/stations/{stationId}` | Update station fields allowed by freeze rule | Admin |
| GET | `/routes` | List routes | Public |
| POST | `/admin/routes` | Create route | Admin |
| PATCH | `/admin/routes/{routeId}` | Update route fields allowed by freeze rule | Admin |
| GET | `/buses` | List buses visible to caller | Operator (own) / Admin (all) |
| POST | `/admin/buses` | Create bus and assign to operator | Admin |
| GET | `/trips` | Public bookable search; Operator own-trip list; Admin all-trip list | Public / Operator / Admin |
| POST | `/trips` | Create scheduled trip | Operator owner |
| GET | `/trips/{tripId}` | Trip detail with current seat states | Public |
| PATCH | `/trips/{tripId}` | Update limited trip fields | Operator owner |
| POST | `/bookings` | Create pending booking and hold one seat | Passenger |
| GET | `/bookings` | List role-scoped bookings | Passenger / Operator / Admin |
| GET | `/bookings/{reference}` | Read one role-scoped booking | Passenger owner / Operator of trip / Admin |
| POST | `/bookings/{reference}/payment/confirm` | Server-controlled simulated confirmation | Passenger owner |
| GET | `/admin/operators` | List operator profiles | Admin |
| POST | `/admin/operators` | Promote user to operator | Admin |
| PATCH | `/admin/operators/{operatorId}` | Update operator profile/active state | Admin |
| GET | `/admin/users` | List users | Admin |
| PATCH | `/admin/users/{userId}` | Deactivate/activate user | Admin |
| POST | `/internal/cron/expire-holds` | Expire holds and derive booking completion | Vercel Cron secret only |

Not included: cancellation of bookings or trips, refunds, waitlists, overbooking, guest checkout, booking for another passenger, real payment gateway integration, client-supplied payment status, admin trip create/edit, operator bus CRUD, public API keys, SMS/push notifications, or analytics.

## 4. Authentication, authorization, and role-based access boundaries

- **Session transport:** Better Auth issues an httpOnly, `SameSite=Lax` session cookie named exactly `session` containing an opaque, database-backed, signed session identifier; the browser does not expose it to JavaScript. Cookie-cache is disabled, and authorization re-reads `role`, `active`, and `operatorId` from the database on every protected request. A separate application-issued signed CSRF token is returned in login/register/`me` responses and required in `X-CSRF-Token` on state-changing requests, in addition to Better Auth's origin/Fetch Metadata checks. Implementation details are recorded in `docs/authentication.md`.
- **Passwords:** stored only as hashes; never logged or returned.
- **Bootstrap and provisioning:** the one-time env-driven bootstrap creates the first admin idempotently. Admin promotes existing registered users to operators. No endpoint accepts a role from a client.
- **Google OAuth (D-18):** configured through Better Auth's built-in Google provider on the Express backend. Credentials are server-only; `BETTER_AUTH_URL` is the public frontend origin, so the callback URL is `<frontend-origin>/api/v1/auth/callback/google` and is forwarded to Express through the existing rewrite. Google identities use the single Better Auth `user` identity and cannot supply role, active state, or operator linkage.
- **Public operations:** registration, login, Google sign-in initiation/callback, station/route/trip reads only.
- **Passenger boundary:** may create a booking only for the authenticated account holder, and may confirm/read only bookings where `bookings.passengerId` matches the session user. No guest checkout, third-party passenger names, cancellation, or payment-status input.
- **Operator boundary:** may create/update only trips where `trips.operatorId` matches the operator profile; may list their own trips through role-scoped `GET /trips`; may list only buses assigned to that operator; may read bookings only for their own trips. Operators do not create buses, manage users/reference data, confirm payments, or cancel trips/bookings.
- **Admin boundary:** may manage users, operators, stations, routes, and buses; may read all trips/bookings/buses, including all trips through role-scoped `GET /trips`. Admins do not create/edit trips, confirm payments, or cancel bookings/trips.
- **Cron boundary:** `/internal/cron/expire-holds` requires the shared cron secret and is not a user-facing API.
- **Enforcement point:** authentication, role checks, and ownership checks run in backend middleware/services using server-side IDs, never client-supplied owner IDs. Hiding UI controls is not authorization.
- **Deactivated accounts:** deactivation blocks authentication/new actions and invalidates active sessions; changing `active` on a user or its linked operator profile atomically updates both flags. Existing confirmed booking/ticket records are preserved and remain available for admin visibility. No ticket is cancelled or altered by deactivation. Trips owned by a deactivated operator are not bookable: public search omits them, and booking creation rechecks operator status and returns `TRIP_NOT_BOOKABLE`.

## 5. Atomic seat reservation, concurrent booking protection, and transaction strategy

MongoDB multi-document transactions are used for all state changes that span seats, bookings, payments, and tickets. This requires a replica set, which MongoDB Atlas provides.

### Booking creation

1. Validate request; load trip; require `status = scheduled`, a future departure, and an active trip operator. Inactive route/station flags on an existing trip do not block booking.
2. Require exactly one `seatNumber` that belongs to the trip's bus seat set. Multiple tickets for the same passenger/trip are separate bookings with distinct seats and separate idempotency keys.
3. Apply lazy expiration to stale holds for the trip before evaluating availability.
4. In one transaction, look up or create the idempotency record for `{ passengerId, Idempotency-Key }`. If the key already maps to this request, return the original booking unchanged; if it maps to a different request, return `IDEMPOTENCY_CONFLICT`. This check and record creation are inside the same transaction as the seat claim and booking insert, so concurrent retries cannot both start a new booking.
5. In the same transaction, conditionally update the single `tripSeats` document matching `{ tripId, seatNumber, state: "available" }` to `state: "held"`, with `bookingId` and `holdExpiresAt = serverNow + 10 minutes`.
6. If that update matches zero documents, abort and return `SEAT_UNAVAILABLE`. The unique `{tripId, seatNumber}` index is a backstop, not the primary guard.
7. In the same transaction, insert `bookings` with `status: pending_payment`, `passengerId` from the session, immutable price snapshot, and the server-set deadline; insert `payments` with `status: unpaid`. The unique `{ passengerId, idempotencyKey }` index is a backstop that resolves a concurrent duplicate-key hit to the original booking or `IDEMPOTENCY_CONFLICT`.
8. Commit. On transient write conflict, retry with a bounded policy; otherwise return a conflict error.

Because the seat claim is a conditional update inside a transaction, two concurrent requests cannot both claim the same seat: one commits, the other sees zero matches and fails cleanly.

### Payment confirmation (simulated, trusted)

1. Re-read the booking and its trip in a transaction after enforcing passenger ownership.
2. If it is already `confirmed`/`paid`/`ticketed`, return the existing booking unchanged. Do not issue a second ticket or resend the email.
3. Require `status = pending_payment`. Other non-expired terminal states return `INVALID_TRANSITION`.
4. Re-check the deadline at confirmation time. If server time is **at or after** `holdExpiresAt`, release the held seat, mark the booking `expired`, and return `HOLD_EXPIRED`. No new booking is created and no payment is marked `paid`.
5. Require the trip to be `scheduled` with a future departure. If departure has passed or the trip is no longer scheduled, return `INVALID_TRANSITION` without releasing the seat early; the hold still expires only at `holdExpiresAt` under D-02.
6. If server time is **strictly before** `holdExpiresAt` and the trip is still valid, conditionally update booking `pending_payment → confirmed`, payment `unpaid → paid`, seat `held → ticketed`, and insert exactly one immutable ticket for the authenticated passenger.
7. Commit. After the commit and before the response is returned, request the confirmation email through **Resend** with bounded retries and safe failure logging. Provider failure is logged and ignored; it does not change booking/payment truth and does not block the confirmed response.
8. The request carries no status, amount, currency, or paid flag. No real gateway or webhook exists in the MVP.

### Expiration and lazy cleanup

- Lazy expiration runs on trip detail reads, seat claims, and relevant booking reads. It applies one idempotent operation: release a held seat and mark its booking `expired` only if the booking is still `pending_payment` and `now >= holdExpiresAt`.
- Vercel Cron calls `POST /internal/cron/expire-holds` with the shared cron secret. The endpoint performs the same idempotent conditional update in batches for all stale holds. The same scheduled/lazy pass also idempotently derives `confirmed → completed` and sets `completedAt` when server-side trip completion has passed.
- Both expiry paths use the same domain rule: a hold expires **at or after** the deadline, never before. A client countdown is informational only. Completion derivation is separate and only changes `confirmed` bookings whose trip has completed.
- Conditional updates decide the winner against a concurrent confirmation: either confirmation commits before the deadline and the seat becomes `ticketed`, or expiry commits at/after the deadline and the seat becomes `available`. Double release and double ticketing are prevented.
- Hold expiration is automatic release of an unpaid seat; it is not a cancellation, refund, or waitlist feature.

### Explicitly absent flows

There is no booking cancellation, trip cancellation, refund, refund status, partial cancellation, cancellation cutoff, waitlist, overbooking fallback, guest checkout, third-party passenger assignment, or client-supplied payment status in the MVP.

## 6. Important technical trade-offs

- **Express on Vercel vs Next.js route handlers:** keeps business logic out of React and preserves a clear ownership boundary. Serverless constraints (cold starts, function timeouts, connection reuse) are implementation concerns; no separate VM or container orchestration is assumed.
- **Cookie session vs `localStorage` bearer token:** cookie is safer against XSS but needs CSRF protection and SameSite configuration; cookie is chosen.
- **Per-seat documents vs embedding seat state on a trip:** per-seat documents enable a single conditional update per claim and simple seat indexes.
- **Multi-document transactions vs single-document inventory:** transactions express booking/payment/ticket/seat invariants directly and require Atlas replica-set semantics plus bounded retry logic.
- **Whole-taka BDT integers vs floating money or minor units:** avoids rounding and currency confusion. Amounts are positive integers in taka; `currency` is a server-owned `BDT` constant and is never accepted from clients.
- **Fixed 10-minute hold:** avoids hard-coding product ambiguity in UI/API while keeping the deadline server-authoritative. Required configuration is validated at startup.
- **One-seat booking shape:** avoids all-or-nothing multi-seat holds and partial-failure states. Multiple tickets are achieved through multiple bookings, not arrays.
- **Denormalized IDs and endpoints:** speed authorization and search but must be written consistently at creation and never updated from client input. Approved freezes (routes/stations) and bus immutability after tickets prevent sold journeys from silently changing.
- **Resend after commit:** gives a reliable proof-of-purchase email without making an external provider part of booking truth. Bounded retries and safe failure logging prevent duplicate sends and PII leakage.
- **Lazy expiry + Vercel Cron:** avoids a persistent sweeper while keeping held seats from blocking inventory indefinitely.
- **Tests:** business-critical paths require tests for seat allocation/concurrency, capacity enforcement, 10-minute hold/deadline boundary, payment transitions, ticket issuance, BDT totals, email-trigger behavior, authorization, and ownership. No test command can be run yet because no package scripts exist.

## 7. Approved decision traceability and technical assumptions

All product decisions are approved; none remains open.

| Decision | Where reflected |
| --- | --- |
| D-01 admin/operator provisioning | §1 config/bootstrap; §2 users/operators; §4; `/admin/operators` |
| D-02 10-minute hold; expiry at/after deadline | §1 config; §2 tripSeats/bookings; §5 booking/expiration; API booking/confirm/cron |
| D-03 reject late payment; no new booking | §5 payment confirmation step 4; API `HOLD_EXPIRED` |
| D-04 server-controlled simulated payment | §2 payments; §5 payment confirmation; API confirm endpoint (no body) |
| D-05 one booking = one ticket = one seat | §2 bookings/tickets; §5 booking creation; API `seatNumber`/`ticket` |
| D-06 authenticated account holder only | §2 bookings/tickets; §4 passenger boundary; API descriptions |
| D-07 multiple same-trip tickets allowed | §2 bookings; §5 booking creation; API `POST /bookings` description |
| D-08 Resend after confirmation, retries/logging | §1 email adapter/config; §5 payment confirmation step 6; API confirm description |
| D-09 operators own trips; admins users/reference | §3 API table; §4 RBAC; trip/admin endpoints |
| D-10 fixed price per seat per trip | §2 trips/bookings; §5 price snapshot; API price fields |
| D-11 BDT only, whole taka | §2 fields; §6 trade-off; API `pricePerSeatTaka`/`totalAmountTaka`/`Currency` |
| D-12 freeze used route/station data | §2 stations/routes (including active-flag clarification); §7 assumption 3; `PATCH /admin/stations/{stationId}`, `PATCH /admin/routes/{routeId}` |
| D-13 no bus reassignment after tickets | §2 trips; §5 absence of reassignment; `PATCH /trips/{tripId}` excludes `busId`/`routeId` |
| D-14 admin creates buses and assigns operators | §2 buses; §3 `GET /buses`, `POST /admin/buses`; §4 admin/operator boundaries |
| D-15 deactivated accounts | §2 users/operators/trips; §4 deactivated accounts; §5 booking creation; API `TRIP_NOT_BOOKABLE` |
| D-16 Next.js + Express on Vercel with Atlas | §1 deployment; §5 transaction strategy; API server list |
| D-17 lazy expiration + Vercel Cron | §1 deployment; §5 expiration/completion derivation; `/internal/cron/expire-holds` |
| D-18 Google OAuth | §1 config; §4 auth boundaries; `docs/authentication.md` §5.10 |

Technical assumptions that may be reviewed during implementation (no product decision required):

1. **Bus/route reassignment (explicit conservative MVP restriction):** D-13 prohibits reassignment after tickets are issued. The API exposes no bus/route reassignment at all; pre-ticket corrections are handled by recreating a trip. This is a stricter API surface, not a new capability.
2. `GET /buses` is included as a role-scoped read so operators can select their own buses during trip creation; operators still have no bus write access.
3. **Route/station active flags:** identifying fields are frozen once referenced by a trip under D-12, while `active` remains toggleable and is a future-use control only. Inactive stations/routes cannot be selected for new routes/trips, but existing trips and tickets remain valid and bookable under normal trip rules.
4. Trip `departed`/`completed` statuses are derived from server time; no endpoint accepts trip status from a client.
5. The cron endpoint path (`/internal/cron/expire-holds`), `Authorization: Bearer <CRON_SECRET>` header used by Vercel Schedules, exact retry counts/backoff, and specific Vercel function configuration are implementation choices consistent with the approved decisions.
6. **Deactivated operators:** deactivation blocks authentication and new actions and preserves confirmed records. Trips owned by a deactivated operator are not bookable; search omits them and booking creation rechecks operator status. Direct trip detail may remain readable for existing references.
7. Station `code` is immutable from creation as a conservative reference-data rule; D-12 only requires it to freeze once the station is referenced by a trip.
