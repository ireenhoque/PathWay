# Decision log — Stage 2.5 MVP resolution, Stage 3A/3C closure

Status: **All MVP decisions D-01 through D-18 are APPROVED.** D-18 adds Google OAuth and does not change D-01 through D-17. No application code was implemented during planning. `docs/architecture.md` and `docs/api.yaml` were aligned in Stage 3A. Stage 3C completed the final consistency review, and Stage 5A resolved the 15 findings in `docs/final-review.md` without changing any approved decision. Sources reviewed: `AGENTS.md` and all planning documents.

Confirmed MVP scope remains: bus search, booking, user accounts, simulated payments, Resend email confirmation, Vercel deployment with MongoDB Atlas, modern responsive UI, ≤100 seats per bus, no seat classes, no separate per-person ticket limit, and **no cancellation, refunds, waitlists, guest checkout, or real payment gateway integration**.

## 1. Conflicts found in earlier documents

All conflicts below were resolved in Stage 3A and rechecked in Stage 3C.

| Location | Conflict with approved MVP | Resolution | Further approval? |
| --- | --- | --- | --- |
| `docs/architecture.md` §1 Backend layers, §5 “Cancellation and trip cancellation”, §7; API table entries `POST /trips/{tripId}/cancel` and `POST /bookings/{reference}/cancel` | Cancellation was out of scope. | Removed in Stage 3A. | No. |
| `docs/api.yaml` paths `/trips/{tripId}/cancel`, `/bookings/{reference}/cancel`; `TripStatus`/`BookingStatus` included `cancelled`; `Booking.cancelledAt`; `InvalidTransition` example said booking “cannot be cancelled” | Same cancellation conflict, plus stale error wording. | Removed/reworded in Stage 3A. | No. |
| `docs/api.yaml` `CreateBookingRequest` had no field for the individual passenger on a ticket | D-06 approved: ticket passenger is the authenticated account holder. | Stage 3A derives passenger from session and omits third-party passenger input. | No. |
| `docs/architecture.md` §4 said a passenger creates a booking “for themselves” | D-06 required explicit authenticated-account wording. | Stage 3A/3C use “authenticated account holder only.” | No. |
| `docs/domain-and-rules.md` said a Booking contains “one or more Tickets”; `docs/api.yaml` allowed a seat array | D-05 approved: one booking = one ticket = one seat. | Stage 3A/3C use singular seat/ticket fields and rules. | No. |
| `docs/domain-and-rules.md` used seat state `ticketed`; `docs/api.yaml` used `booked` | Terminology drift after ticket entity was added. | Stage 3A aligned API to `ticketed`. | No. |
| `docs/api.yaml` used generic ISO currency and integer minor units | D-11 approved: BDT only, whole-taka integer amounts. | Stage 3A replaced fields with whole-taka BDT fields. | No. |
| `docs/architecture.md` said production deployment topology was undecided and used a local `localhost:4000` API | D-16 approved: Next.js and Express via Vercel with MongoDB Atlas. | Stage 3A aligned deployment section and API server list. | No. |
| `docs/architecture.md` §7 mentioned refund representation, cancellation cutoff, and partial cancellation | Refunds/cancellation are out of scope. | Removed in Stage 3A. | No. |
| `docs/api.yaml` had no bus-management endpoints; `docs/architecture.md` §7 asked how buses are created | D-14 approved: admin creates buses and assigns them to operators. | Stage 3A added admin bus creation and role-scoped bus listing. | No. |
| Requirements/domain docs still listed resolved decisions as open | Stage 3C final review. | Updated in `docs/requirements.md` and `docs/domain-and-rules.md`. | No. |

## 2. Decision register — approved decisions

### D-01 — Admin and operator provisioning — **APPROVED**

- **Approved decision:** one-time, environment-driven admin bootstrap; admin manages operator provisioning.
- **Why it matters:** self-registration creates only passengers, but someone must create the first admin and operators must exist before they can publish trips.
- **Security / booking-integrity risks addressed:** no public admin signup; no hard-coded credentials; bootstrap must be idempotent; roles must never come from client input.
- **Remaining detail:** implementation mechanism is an implementation detail under `AGENTS.md` (secrets from environment); bootstrap variables are required only while no admin account exists.

### D-02 — Seat hold duration and deadline boundary — **APPROVED**

- **Approved decision:** 10-minute seat hold; expiration occurs **at or after** the deadline.
- **Why it matters:** holds block inventory; the boundary decides a payment/expiry race.
- **Security / booking-integrity risks addressed:** client cannot extend deadline; trusted payment accepted only before `holdExpiresAt`; at/after deadline seats release.
- **Remaining detail:** none requiring product approval.

### D-03 — Late payment after hold expiration — **APPROVED**

- **Approved decision:** reject payment confirmation after hold expiration; no automatic new booking.
- **Why it matters:** a late payment must not create a ticket for a released seat.
- **Security / booking-integrity risks addressed:** re-check status/deadline inside confirmation; no silent retry or duplicate ticket; no refund workflow introduced.
- **Remaining detail:** none requiring product approval.

### D-04 — Payment verification and trust boundary — **APPROVED**

- **Approved decision:** server-controlled simulated payment confirmation; no real payment gateway.
- **Why it matters:** frontend payment status is never trusted.
- **Security / booking-integrity risks addressed:** request carries no status/amount/paid flag; server checks ownership, `pending_payment`, and hold before transitioning to `confirmed`/`paid`/`ticketed`; idempotent conditional transitions required.
- **Remaining detail:** none requiring product approval.

### D-05 — One ticket per booking — **APPROVED**

- **Approved decision:** one booking = one ticket = one seat.
- **Why it matters:** keeps hold, pricing, email, and transaction logic simple and reliable.
- **Security / booking-integrity risks addressed:** avoids all-or-nothing multi-seat holds and partial-failure states.
- **Remaining detail:** resolved in Stage 3A/3C; multi-seat arrays are absent from the aligned docs.

### D-06 — Ticket passenger ownership — **APPROVED**

- **Approved decision:** tickets belong to the authenticated account holder only; no guest checkout.
- **Why it matters:** ownership checks and email recipient are unambiguous.
- **Security / booking-integrity risks addressed:** no free-form third-party passenger data; no booking for another person; passenger identity comes from the session.
- **Remaining detail:** none requiring product approval.

### D-07 — Multiple tickets on the same trip — **APPROVED**

- **Approved decision:** multiple tickets for the same passenger on the same trip are allowed, subject to available seats.
- **Why it matters:** confirms the meaning of “no separate per-person ticket limit.”
- **Security / booking-integrity risks addressed:** each ticket still claims a distinct seat; atomic hold prevents double booking.
- **Remaining detail:** none requiring product approval.

### D-08 — Email delivery — **APPROVED**

- **Approved decision:** use **Resend** for transactional email. Send after successful booking confirmation, with bounded retries and failure logging.
- **Why it matters:** email is the passenger's proof of booking/payment; provider credentials are secrets.
- **Security / booking-integrity risks addressed:** Resend API key must come from environment; retries bounded; failures logged safely; email failure does not block confirmed booking; no manual resend feature added.
- **Remaining detail:** exact template wording is an implementation detail.

### D-09 — Trip and user/reference-data management — **APPROVED**

- **Approved decision:** operators manage their own trips; admins manage users and reference data.
- **Why it matters:** trip ownership and role boundaries stay clear.
- **Security / booking-integrity risks addressed:** admins do not create/edit trips; operator ownership checks remain authoritative.
- **Remaining detail:** none requiring product approval.

### D-10 — Pricing model — **APPROVED**

- **Approved decision:** fixed price per seat per trip.
- **Why it matters:** totals and price snapshots are deterministic.
- **Security / booking-integrity risks addressed:** no client-supplied price; no segment pricing, coupons, or discounts.
- **Remaining detail:** none requiring product approval.

### D-11 — Currency and amount units — **APPROVED**

- **Approved decision:** BDT only, using whole-taka integer amounts.
- **Why it matters:** avoids poisha/minor-unit confusion and currency mixing.
- **Security / booking-integrity risks addressed:** no conversion, no client-supplied currency, no fractional rounding.
- **Remaining detail:** resolved in Stage 3A/3C; generic currency/minor-unit assumptions were removed.

### D-12 — Route/station freeze — **APPROVED**

- **Approved decision:** freeze route/station identifying data once referenced by a trip.
- **Why it matters:** passengers hold tickets for a specific journey.
- **Security / booking-integrity risks addressed:** no silent change to sold origin/destination; create a new route instead of editing a used one.
- **Remaining detail:** Stage 3C clarified that `active` flags are future-use controls only: inactive stations/routes cannot be used in new routes/trips, but existing trips and tickets remain valid.

### D-13 — Bus reassignment — **APPROVED**

- **Approved decision:** bus reassignment is prohibited after tickets have been issued.
- **Why it matters:** bus defines seat numbers and capacity; reassignment could invalidate tickets.
- **Security / booking-integrity risks addressed:** no invalid seat labels, capacity mismatch, or double ticketing from reused seats.
- **Remaining detail:** Stage 3C documents the conservative MVP restriction that no bus/route reassignment is exposed by the API at all; this is stricter than, and does not change, the approved rule.

### D-14 — Bus creation — **APPROVED**

- **Approved decision:** admin creates buses and assigns them to operators.
- **Why it matters:** operators need valid buses before publishing trips.
- **Security / booking-integrity risks addressed:** validate ≤100 seats, unique seat labels, and correct operator assignment server-side.
- **Remaining detail:** no operator-facing bus CRUD in MVP.

### D-15 — Deactivated accounts — **APPROVED**

- **Approved decision:** deactivated accounts cannot perform new actions; existing confirmed booking records are preserved.
- **Why it matters:** deactivation must not erase proof of purchase.
- **Security / booking-integrity risks addressed:** block new actions and stale sessions; preserve confirmed bookings; do not cancel or alter tickets.
- **Remaining detail:** Stage 3C clarified that trips owned by a deactivated operator are not bookable; booking creation returns `TRIP_NOT_BOOKABLE`.

### D-16 — Vercel deployment — **APPROVED**

- **Approved decision:** deploy Next.js and the Express API through Vercel, using MongoDB Atlas.
- **Why it matters:** matches the confirmed simple Vercel deployment target.
- **Security / booking-integrity risks addressed:** secrets stay in Vercel environment variables; MongoDB Atlas provides replica-set semantics for transactions; connection reuse and function timeouts are implementation concerns.
- **Remaining detail:** resolved in Stage 3A/3C; the separate-process/localhost-only assumption is limited to local development.

### D-17 — Expiry cleanup — **APPROVED**

- **Approved decision:** use lazy expiration and scheduled Vercel Cron cleanup.
- **Why it matters:** serverless has no persistent sweeper; held seats must still be released.
- **Security / booking-integrity risks addressed:** both paths must use the same idempotent conditional check; release only if booking is still `pending_payment` and deadline reached.
- **Remaining detail:** none requiring product approval.

### D-18 — Google OAuth — **APPROVED**

- **Approved decision:** Google OAuth is an approved sign-in method through Better Auth's built-in Google provider on the Express backend. Email/password authentication remains supported.
- **Why it matters:** the project environment carries Google OAuth credentials and the project handover requires Google OAuth to remain supported. The earlier documentation exclusion of social login is resolved by this decision.
- **Security / booking-integrity risks addressed:** credentials remain server-only (`GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`); no client-supplied role, active state, or operator linkage is accepted; Google sign-in uses the single Better Auth `user` identity and creates a passenger identity only; RBAC, CSRF, origin validation, sessions, and account lifecycle behavior are unchanged.
- **Remaining detail:** implementation detail only. `BETTER_AUTH_URL` is the public frontend origin, so the callback URL is `<frontend-origin>/api/v1/auth/callback/google` and is forwarded to Express through the existing Next.js rewrite; the backend origin remains separate as `API_BACKEND_ORIGIN`. Local, production, and Preview redirect URI requirements are documented in `docs/authentication.md` and `docs/deployment.md`. No production domain is invented here.

## 3. Previous questions — answered

1. 10-minute hold and at/after deadline rule? **Answered (D-02).**
2. Late/expired payment outcome? **Answered (D-03).**
3. One booking = one ticket = one seat? **Answered (D-05).**
4. Who may be named on a ticket? **Answered (D-06): authenticated account holder only.**
5. Multiple tickets on the same trip? **Answered (D-07): allowed, subject to seat availability.**
6. Email provider and retries? **Answered (D-08): Resend, bounded retries, failure logging.**
7. Admin trip create/edit rights? **Answered (D-09): operators only.**
8. Pricing and currency? **Answered (D-10, D-11): fixed per seat, BDT whole taka.**
9. Freeze used routes/stations? **Answered (D-12); Stage 3C clarified active flags as future-use controls only.**
10. Bus immutability and creation? **Answered (D-13, D-14); Stage 3C documented the conservative no-reassignment API restriction.**
11. Deactivated accounts? **Answered (D-15); Stage 3C clarified that deactivated operators' trips are not bookable.**
12. Vercel/Atlas and expiry cleanup? **Answered (D-16, D-17).**
13. Bootstrap admin? **Answered (D-01): one-time env-driven setup.**

**No user questions remain open in this decision log.**

## 4. Approval summary

| ID | Decision | Status |
| --- | --- | --- |
| D-01 | One-time env-driven admin bootstrap; admin manages operator provisioning | **Approved** |
| D-02 | 10-minute hold; expires at or after deadline | **Approved** |
| D-03 | Reject late payment; no automatic new booking | **Approved** |
| D-04 | Server-controlled simulated payment; no real gateway | **Approved** |
| D-05 | One booking = one ticket = one seat | **Approved** |
| D-06 | Authenticated account holder only; no guest checkout | **Approved** |
| D-07 | Multiple tickets on same trip allowed | **Approved** |
| D-08 | Resend email after booking confirmation; bounded retries/logging | **Approved** |
| D-09 | Operators manage own trips; admins manage users/reference data | **Approved** |
| D-10 | Fixed price per seat per trip | **Approved** |
| D-11 | BDT only, whole-taka integer amounts | **Approved** |
| D-12 | Freeze used route/station data | **Approved** |
| D-13 | No bus reassignment after tickets issued | **Approved** |
| D-14 | Admin creates buses and assigns to operators | **Approved** |
| D-15 | Deactivated accounts blocked; confirmed records preserved | **Approved** |
| D-16 | Next.js + Express on Vercel with MongoDB Atlas | **Approved** |
| D-17 | Lazy expiration + Vercel Cron cleanup | **Approved** |
| D-18 | Google OAuth through Better Auth; email/password remains supported | **Approved** |

## 5. Stage 3A/3C alignment status

Stage 3A aligned `docs/architecture.md` and `docs/api.yaml` with all approved decisions. Stage 3C completed the consistency review across all six planning documents and closed the remaining documentation gaps:

- `docs/requirements.md` now reflects all approved decisions and no longer lists them as open.
- `docs/domain-and-rules.md` now reflects all approved rules and no longer lists resolved items as open.
- No active endpoint, status, field, or workflow for cancellation, refunds, waitlists, guest checkout, or a real payment gateway remains; mentions are limited to out-of-scope statements and historical conflict notes in this log.
- Bus/route reassignment is explicitly documented as a conservative MVP API restriction consistent with D-13.
- Deactivated operators' trips are explicitly not bookable, consistent with D-15.
- Route/station active flags are explicitly future-use controls; existing trips/tickets remain valid, consistent with D-12.
- Public trip search is limited to bookable scheduled future trips with active operators; direct trip detail may remain readable, but booking creation rechecks operator status.

Technical choices that do not require approval: CSRF implementation, password hashing, token signing, validation library, Resend SDK usage, exact email template wording, retry count/backoff, cron endpoint path/header, idempotency-key implementation, and station `code` immutability from creation (stricter than D-12) — all subject to `AGENTS.md`.

Stage 5A resolved all 15 final-review findings across `docs/architecture.md`, `docs/api.yaml`, `docs/domain-and-rules.md`, `docs/ui-spec.md`, and `docs/testing.md`: role-scoped trip and admin list reads, atomic account deactivation, transactional idempotency, serverless email sequencing, completion derivation, near-departure hold behavior, and remaining documentation mappings. No approved decision or MVP scope was changed.

## 6. Reaffirmed out of scope

No cancellation of bookings or trips, no refunds or refund status, no waitlists, no overbooking, no guest checkout, no real payment gateway integration, no seat classes, no SMS/push notifications, and no unapproved MVP features.
