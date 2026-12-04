# Requirements — Bus Ticket Booking Application

Status: **Stage 5A final-review alignment.** This document defines product scope and approved MVP rules only. It does not define application code, endpoints, data models, project structure, or other architecture decisions. All decisions D-01 through D-17 in `docs/decision-log.md` are approved and authoritative; no product question remains open.

The repo was empty at planning start; `docs/` was created during Stage 1. Earlier wording that conflicted with the approved decisions has been removed or revised.

## 1. Problem statement and target users

### Problem
Booking a bus seat manually is error-prone: availability is unclear, seats can be double-booked, and there is no single place for passengers to find trips, book tickets, pay, and receive confirmation. A portfolio project needs a realistic end-to-end flow that demonstrates these problems being solved without real-world payment or infrastructure complexity.

### Target users
- **Passenger** — finds a bookable trip, sees price and available seats, books one ticket, pays through the simulated flow, views their own bookings/tickets, and receives an email confirmation.
- **Operator** — publishes and maintains their own trips and seat inventory, and views bookings for trips they own. Trips owned by a deactivated operator are not bookable.
- **Admin** — manages operators, users, buses, and reference data, oversees platform-wide bookings/trips, and deactivates accounts when needed. Admin does not create or edit trips.

## 2. Roles and responsibilities

| Role | Responsibilities | Boundaries |
| --- | --- | --- |
| Passenger | Register/login, search trips, book one ticket/seat, confirm simulated payment, view **own** bookings/tickets | Cannot view or modify other passengers' bookings, book for another person, manage trips, or change payment status |
| Operator | Create/update own trips, list own trips across all server-derived statuses, view buses assigned to them, view bookings for **own** trips | Cannot access another operator's trips or bookings, create buses, manage users/reference data, confirm payments, or alter payment truth |
| Admin | Manage operator accounts, users, stations, routes, and buses; list users and operator profiles for management; view all bookings/trips/buses across all server-derived statuses; deactivate accounts | Uses explicit admin actions; does not create/edit trips, confirm payments, or rely on frontend state to change records |

**Ownership rule:** every booking read is checked against the requesting user's role and ownership. Ownership means: the passenger account owns the booking, the operator owns the trip, and the admin has platform-wide visibility. Each ticket belongs to the authenticated account holder only; guest checkout and naming another passenger are not supported.

**Bookability rule:** only scheduled trips with a future departure and an active operator accept new bookings. A deactivated operator's existing trips must not accept new bookings; confirmed records remain preserved. Route/station active flags (`active`) affect only future reference-data selection, not the validity of already-created trips or tickets.

Cancellation, refunds, waitlists, overbooking, guest checkout, and real payment gateway integration are **not** MVP capabilities.

## 3. Functional requirements

- **FR-1 Authentication and roles** — Users can register and log in with email/password or Google OAuth (D-18). Both methods create or use a single Better Auth identity; self-registration and Google sign-in create a Passenger only. The initial Admin is created once from environment-driven bootstrap settings, which are required only until an Admin exists; Admin then promotes existing users to Operator. Roles are server-owned and never accepted from client input, including OAuth profile data.
- **FR-2 Bus/trip search** — Passengers can search bookable scheduled trips by origin, destination, and date, and view trip details including departure/arrival times, whole-taka BDT price, and available seats. Public search behavior is unchanged; Operators list only their own trips and Admins list all trips by server-side role scope.
- **FR-3 Seat reservation and capacity** — A booking selects exactly one available seat for one trip. The backend is authoritative for availability; concurrent attempts must not double-book a seat. A bus has at most **100** seats and no seat classes. A passenger may hold multiple tickets on the same trip only as separate bookings claiming distinct seats; there is no separate per-person ticket limit.
- **FR-4 Booking and tickets** — One booking claims exactly one seat and produces exactly one ticket when confirmed. Unpaid bookings hold that seat for exactly **10 minutes** from server-side creation. At or after the deadline the hold expires and the seat is released; a pending hold is not released early merely because departure passed, but it is no longer confirmable. Confirmed bookings become `completed` when trip completion is derived by the backend. Late simulated payment is rejected with no automatic new booking. Retried booking requests with the same idempotency key return the original booking, including under concurrent retries.
- **FR-5 Payments** — MVP includes simulated payments only. A frontend-supplied "paid" value is never accepted; the server-controlled confirmation flow is the only source of payment truth. Payment statuses are `unpaid` and `paid` only; no real gateway, webhook, refund, or payout exists.
- **FR-6 Booking visibility** — Passengers can view their own bookings/tickets. Operators can view their own trips and bookings for their own trips. Admins can view all trips and bookings. There is no cancellation flow.
- **FR-7 Authorization enforcement** — All protected operations enforce role, ownership, and account-active checks on the server. Client-side hiding of controls is not sufficient. Deactivated accounts cannot perform new actions; their active sessions are invalidated. Changing `active` on a user or its linked operator profile updates both flags atomically.
- **FR-8 Admin management** — Admins list and manage operator accounts, users, stations, routes, and buses; Admin creates buses and assigns them to operators. Operators maintain trip schedules and inventory for their own trips only. Bus and route are fixed at trip creation; as a conservative MVP restriction, the API exposes no reassignment endpoint, and reassignment after tickets are issued is prohibited.
- **FR-9 Input validation** — All backend inputs (body, parameters, query, headers) are validated before use. Invalid input produces clear, safe errors.
- **FR-10 Booking reference** — Each booking has a unique, human-readable reference that passengers can use to identify it.
- **FR-11 Email integration** — The system sends one confirmation email through **Resend** after successful booking confirmation, with bounded retries and safe failure logging. The backend initiates the email request after commit and before the confirmation response is returned so Vercel serverless execution does not depend on post-response work. Email failure does not change booking or payment truth. No other notification channel is included.

## 4. Non-functional requirements

- **NFR-1 Security** — No secrets in source code; configuration comes from the environment. Authentication, authorization, and booking ownership are enforced server-side. Frontend payment status is never trusted.
- **NFR-2 Data integrity** — Seat reservations must be concurrency-safe. A seat cannot be sold twice. Bus capacity never exceeds 100 seats. No waitlist or overbooking mechanism exists. Expired holds release seats reliably through the same idempotent rule used by lazy cleanup and Vercel Cron.
- **NFR-3 Reliability** — Abandoned or expired holds release seats. Booking references are unique. Confirmed bookings remain as records of issued tickets even if a passenger/operator account is later deactivated.
- **NFR-4 Usability** — Modern, responsive UI with understandable empty states, errors, and confirmation of a completed booking/payment.
- **NFR-5 Quality** — Strict TypeScript. Tests are required for business-critical logic: seat allocation/concurrency, 100-seat capacity, 10-minute hold/deadline boundary, late-payment rejection, BDT whole-taka totals, ticket issuance, email-trigger behavior, RBAC/ownership, deactivated-operator bookability, and inactive reference-data behavior.
- **NFR-6 Scope discipline** — Keep the project simple-to-medium in complexity. No unrequested features, unrelated refactors, or unnecessary dependencies.
- **NFR-7 Deployment** — Deploy Next.js and the Express API through Vercel with MongoDB Atlas. Secrets are stored only in Vercel/environment configuration; a committed `.env.example` contains placeholders only.

## 5. MVP features (in scope)

- User accounts: passenger self-registration and Google OAuth sign-in; one-time env-driven admin bootstrap; admin-provisioned operator accounts.
- Bus/trip search by origin, destination, and date; trip detail view with price and available seats.
- Seat selection with server-authoritative availability, concurrent-booking protection, and a 100-seat maximum per bus.
- One booking = one ticket = one seat, with a server-owned 10-minute hold and automatic expiry.
- Multiple tickets for the same passenger on the same trip, each as a separate booking with a distinct seat.
- Simulated payment with trusted, server-controlled status transitions only (`unpaid` → `paid`).
- Resend confirmation email after successful booking confirmation, with bounded retries and failure logging.
- Passenger self-service: view own bookings/tickets.
- Operator self-service: create/update own trips, read assigned buses, view bookings for own trips.
- Admin: manage operators, users, stations, routes, and buses; view all bookings/trips; deactivate accounts.
- Backend validation, ownership/authorization enforcement, and tests for core booking rules.

## 6. Out of scope for MVP

- **Cancellation** of bookings or trips by any role.
- **Refunds**, refund statuses, payouts, invoices, or real payment gateway/PCI handling.
- **Waitlists** or any overbooking fallback when a trip is full.
- Real money movement; payments are simulated and server-controlled.
- Guest checkout, booking for another passenger, or free-form third-party passenger names.
- Seat classes, tiers, decks, or physical seat-map layouts.
- Email integrations beyond the required Resend booking confirmation; SMS and push notifications.
- Admin trip create/edit and operator bus CRUD.
- MFA and password reset flows. Google OAuth is included per D-18.
- Live tracking, GPS, route optimization, or external transport APIs.
- Public API, third-party SDKs, or external integrations beyond email.
- Advanced analytics, reporting dashboards, or audit-log UI.
- Unapproved architecture choices, endpoints, or data-model changes.

## 7. Confirmed assumptions/decisions

- MVP scope is bus search, booking, user accounts, simulated payments, email confirmation, and simple Vercel deployment.
- Cancellation, refunds, waitlists, overbooking, guest checkout, and real payment gateway integration are out of scope.
- One booking = one ticket = one seat; tickets belong to the authenticated account holder only.
- There is no separate per-person ticket limit; multiple tickets on one trip require distinct seats.
- Each bus has at most 100 seats and no seat classes.
- Amounts are BDT only, as positive whole-taka integers.
- The seat hold is 10 minutes and expires at or after the server deadline.
- Payment truth is server-controlled and simulated; frontend values are never trusted.
- Route/station identifying data is frozen once referenced by a trip.
- Bus reassignment is prohibited after tickets are issued; the MVP API exposes no reassignment at all.
- Admin creates buses and assigns operators; operators manage only their own trips.
- Deactivated accounts cannot perform new actions; confirmed records are preserved, and deactivated operators' trips are not bookable.
- Lazy expiration and Vercel Cron release stale holds.
- Backend is the source of truth; the UI is a presentation layer only.
- Google OAuth is an approved sign-in method using server-only credentials; it does not grant elevated roles. Better Auth's public base URL is the frontend origin, while the API backend origin remains separate and is used only by the Next.js rewrite.

## 8. Approved decision reference (D-01–D-17)

No product decision remains open. This table records how each approved decision constrains product scope.

| ID | Approved decision | Product effect |
| --- | --- | --- |
| D-01 | One-time env-driven admin bootstrap; admin manages operator provisioning | Passenger self-registration only; no public admin signup |
| D-02 | 10-minute hold; expires at or after deadline | Booking UI and rules use a server-owned deadline |
| D-03 | Reject late payment; no automatic new booking | Expired booking is terminal; no new seat claim is implied |
| D-04 | Server-controlled simulated payment; no real gateway | No client payment status and no external payment integration |
| D-05 | One booking = one ticket = one seat | No multi-seat booking arrays or partial ticket issuance |
| D-06 | Authenticated account holder only; no guest checkout | Ticket passenger and email recipient come from the session |
| D-07 | Multiple tickets on same trip allowed | Separate bookings may claim distinct seats; no per-person cap |
| D-08 | Resend after confirmation; bounded retries/logging | Email is a post-confirmation side effect, not booking truth |
| D-09 | Operators manage own trips; admins manage users/reference data | Clear RBAC boundary; no admin trip create/edit |
| D-10 | Fixed price per seat per trip | Deterministic totals and immutable price snapshot |
| D-11 | BDT only, whole-taka integers | No conversion, poisha fractions, or client currency input |
| D-12 | Freeze used route/station identifying data | Sold journey details cannot silently change |
| D-13 | No bus reassignment after tickets issued | Conservative MVP restriction: no reassignment endpoint at all |
| D-14 | Admin creates buses and assigns operators | Operators need buses before publishing trips; no operator bus CRUD |
| D-15 | Deactivated accounts blocked; records preserved | Deactivated operator trips are not bookable; confirmed records remain |
| D-16 | Next.js + Express on Vercel with MongoDB Atlas | Simple deployment target; secrets stay in environment configuration |
| D-17 | Lazy expiration + Vercel Cron cleanup | Held seats are released reliably without a persistent sweeper |
| D-18 | Google OAuth through Better Auth (email/password retained) | Google sign-in is supported; credentials and callback configuration are server-only |
