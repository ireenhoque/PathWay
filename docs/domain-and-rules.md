# Domain model and business rules — Bus Ticket Booking Application

Status: **Stage 5A final-review corrections.** Builds on `docs/requirements.md` and the approved decisions D-01 through D-17 in `docs/decision-log.md`. This is a conceptual domain model only: no application code, database schemas, endpoints, or architecture decisions are defined here. All product questions are answered; the remaining technical clarifications are recorded in §10.

## 1. Entities and relationships

| Entity | What it represents | Key relationships |
| --- | --- | --- |
| Passenger | A user account with the Passenger role | Owns zero or more Bookings; is the individual named on each owned Ticket |
| Operator | A user/account with the Operator role | Owns zero or more Buses and operates zero or more Trips; deactivated operators' trips are not bookable |
| Admin | A user account with the Admin role | Manages Operators, users, Buses, Stations, and Routes; has platform-wide visibility, not booking ownership |
| Bus | A vehicle with at most 100 simple numbered seats and no seat classes | Created by Admin and assigned to one Operator; may be assigned to many Trips over time |
| Station | A named boarding/drop-off point | Appears in an ordered position on a Route; identifying data freezes once referenced by a Trip |
| Route | A reusable ordered sequence of Stations | Contains ordered Stations; may be realized by many Trips; identifying data freezes once referenced by a Trip |
| Trip | A concrete scheduled journey: a Route on a date/time using a Bus, run by an Operator | Belongs to one Operator, one Route, and one Bus; has many Seats, Bookings, and Tickets |
| Seat | A numbered place on a Trip, derived from the assigned Bus | Belongs to one Trip; may be claimed by at most one active hold or Ticket |
| Ticket | One individual passenger's right to occupy one Seat on one Trip | Belongs to exactly one Booking; names the authenticated Passenger; claims exactly one Seat |
| Booking | A purchase record for one Seat on one Trip; it yields one Ticket when confirmed | Belongs to one Passenger account and one Trip; claims one Seat; has one status and one payment truth |
| Payment | The trusted confirmation outcome for a Booking | Belongs to one Booking; frontend-supplied status is never authoritative |

Relationship shorthand:

```text
Admin    ─ creates >─ Bus ─ assigned to >─ Operator
Operator ─< Bus
Operator ─< Trip
Admin    ─ manages >─ Operator / Passenger / Station / Route
Route    ─< Station (ordered)
Route    ─< Trip
Bus      ─< Trip
Trip     ─< Seat
Trip     ─< Booking
Passenger ─< Booking
Booking  ── 0..1 Ticket (issued on confirmation)
Ticket   ─ belongs to >─ Passenger (authenticated account holder)
Ticket   ─ claims >─ Seat
Booking  ── 1 Payment
```

**Ownership rule:** a Passenger may read only Bookings/Tickets they own; an Operator may act only on Trips and read only Bookings for their own Trips; an Admin may view all and perform explicit management actions. Each Ticket belongs to the authenticated account holder only. Guest checkout and naming another passenger are not supported.

**Bookability rule:** a Trip accepts a new Booking only when it is `scheduled`, has a future departure, and its Operator is active. A deactivated Operator's Trips are not bookable, but existing confirmed Bookings/Tickets are preserved. Route/Station `active` flags control whether they can be selected for new Routes/Trips; they do not invalidate existing Trips or Tickets.

## 2. Bus vs Route vs scheduled Trip

- **Bus** is an asset: a vehicle with a fixed set of simple numbered seats, **at most 100**, with **no seat classes**. It is created by Admin and assigned to an Operator. It exists independently of any journey and does not itself sell tickets.
- **Route** is a reusable template: an ordered list of Stations (for example `A → B → C`). It is not bookable and has no seat inventory of its own. Once a Route is referenced by a Trip, its identifying data (`name`, ordered `stationIds`) is frozen. Setting a Route inactive prevents it from being used for new Trips but does not change or invalidate Trips already created from it.
- **Station** identifying data (`code`, `name`, `city`) is frozen once the Station is referenced by a Trip. Setting a Station inactive prevents it from being used in new Routes/Trips but does not change or invalidate existing Trip endpoints, Bookings, or Tickets.
- **Trip** is the sellable instance: a specific departure of a Route at a date/time, assigned to one Bus and run by one Operator. **Seat availability, price, and booking status live on the Trip**, not on the Bus or Route.
- A Trip's Bus and Route are fixed at creation. Reassignment after Tickets are issued is prohibited by D-13. As a conservative MVP restriction, no reassignment is exposed by the API at all; a corrected journey is represented by creating a new Trip, not by mutating an existing one.
- Trip status is derived from server time (`scheduled` → `departed` → `completed`) and is never supplied by a client. Only `scheduled` future Trips with active Operators are bookable.

## 3. Seat availability, capacity, and tickets

- A Bus may define at most **100** seats. Seat labels are simple identifiers; there are no classes, tiers, decks, or class-based pricing.
- A Trip exposes one Seat per valid Bus seat. Available seat state is derived from the assigned Bus.
- Seat state is one of:
  - **available** — not claimed;
  - **held** — temporarily claimed by an unpaid Booking;
  - **ticketed** — claimed by a confirmed Booking with a Ticket issued.
- Passenger-visible availability counts only seats in the **available** state. Held and ticketed seats are both unavailable to other passengers.
- A Seat may have at most one active claim at a time. Two passengers attempting to claim the same Seat must not both succeed; exactly one claim wins and the other receives a clear "no longer available" outcome.
- When a Trip is full, it is simply unavailable. There is **no waitlist** and **no overbooking**.
- There is **no separate per-person ticket limit**. Capacity is constrained only by unique Seat claims per Trip. A Passenger may hold multiple Tickets on the same Trip, but each Ticket must claim a distinct Seat through a separate Booking.
- The Trip carries the current fixed whole-taka BDT price per seat; a Booking records the price that applied when it was created, so later price edits do not change past Bookings.
- Held and ticketed claims are authoritative on the backend. A client's displayed availability is informational only.

## 4. Temporary holds and expiration

- Creating a Booking moves exactly one Seat from **available** to **held** and starts a **10-minute** hold window measured by server time.
- While held, that Seat cannot be claimed by another Booking.
- The hold ends in one of two ways:
  1. trusted server-controlled confirmation arrives **strictly before** the deadline → Seat becomes **ticketed**, Booking becomes **confirmed**, one Ticket is issued, and payment becomes `paid`;
  2. server time reaches or passes the deadline without trusted confirmation → Seat returns to **available**, Booking becomes **expired**.
- Expiration is determined by the backend. The UI may show a countdown, but cannot extend or override the deadline.
- A trusted confirmation recorded at or after expiration is rejected; it does not revive the Booking, issue a Ticket, mark payment `paid`, or create a new Booking.
- Retrying or duplicating a Booking request with the same idempotency key must not create a second Booking or double-hold a Seat, including under concurrent retries. The idempotency record is created atomically with the Seat claim and Booking insert; a passenger retry sees the original Booking.
- Lazy expiration and scheduled Vercel Cron cleanup use the same idempotent conditional rule: release only when the Booking is still `pending_payment` and the deadline has been reached. The same lazy/read and scheduled pass also idempotently derives `confirmed → completed` when server-side Trip completion has passed, setting `completedAt`.
- Expiration is not a cancellation feature; it is automatic release of a Seat that was never paid for.

## 5. Booking/ticket lifecycle and valid transitions

Booking statuses: `pending_payment`, `confirmed`, `expired`, `completed`. Payment statuses: `unpaid`, `paid`.

| From | Event / condition | To | Seat / ticket effect |
| --- | --- | --- | --- |
| — | Booking created with one valid Seat on a bookable Trip | `pending_payment` | Seat: available → held; payment `unpaid`; hold deadline set to creation + 10 minutes |
| `pending_payment` | trusted server-controlled confirmation strictly before deadline | `confirmed` | Seat: held → ticketed; exactly one Ticket issued; payment unpaid → paid |
| `pending_payment` | server time at or after hold deadline | `expired` | Seat: held → available; no Ticket issued |
| `confirmed` | Trip completion derived by lazy read or Vercel Cron after arrival passes | `completed` | Ticket remains valid; `completedAt` is server-set; terminal |
| `expired`, `completed` | — | terminal | no further transitions |

Invalid transitions include: `confirmed → pending_payment`, `expired → confirmed`, any change after `completed`, any confirmation at/after the hold deadline, and any confirmation based on frontend state.

There is **no** `cancelled` status, no `refunded` status, and no cancellation transition.

Authorization on transitions:

- Only the trusted server-side simulated payment flow may move `pending_payment → confirmed` and `unpaid → paid`.
- A Passenger may read only their own Bookings/Tickets and confirm only their own `pending_payment` Bookings.
- An Operator may view Bookings only for Trips they own; a deactivated Operator cannot manage Trips, and their Trips do not accept new Bookings.
- An Admin may view all Bookings/Tickets and manage users, Operators, Stations, Routes, and Buses; Admin does not confirm payments or create/edit Trips.
- No role may cancel a Booking or Trip in the MVP.

## 6. Payment and email rules

- MVP includes payments, but they are simulated; no real money moves and no real payment gateway is integrated.
- Payment truth is `unpaid` or `paid` only. `refunded` is not modeled because refunds are out of scope.
- No frontend value may set payment status. Only the trusted server-side flow can record `paid`.
- Amounts are positive whole-taka BDT integers. The Trip carries the fixed price per seat; the Booking snapshots it as `pricePerSeatTaka` and `totalAmountTaka` (equal for one seat).
- A Booking is `confirmed` only when its payment is trusted, its Seat claim is valid, and its hold has not expired.
- The confirmation email is requested through **Resend** only after the Booking first becomes `confirmed`, and must reflect server-side state only. The request is initiated after the state commit and before the confirmation response is returned, so serverless execution does not depend on post-response work. Retries are bounded, failures are logged safely, and email delivery failure does not alter booking or payment truth.
- No manual resend feature, SMS, or push notification is included.

## 7. Cancellation, refunds, and waitlists (out of scope)

- Passenger cancellation of a Booking or Ticket is not supported.
- Operator cancellation of a Trip is not supported.
- Admin cancellation of a Booking or Trip is not supported.
- Refund records, refund status, and refund workflows are not part of the MVP.
- Waitlists and overbooking fallbacks are not part of the MVP. A full Trip is unavailable.
- Automatic hold expiration is retained; it is separate from cancellation and applies only to unpaid Booking times.

## 8. Important edge cases

- **Concurrent seat claim:** two passengers select the same Seat at the same time; only one claim succeeds, the other gets a clear unavailable result.
- **Duplicate submission:** a retried or double-clicked Booking request with the same idempotency key does not create duplicate Bookings or double-hold a Seat.
- **Capacity boundary:** a Bus configuration with more than 100 seats or with seat classes is invalid and must be rejected before Trips can be created.
- **Full trip:** no Ticket can be issued once all Seats are held or ticketed; no waitlist is offered.
- **Individual passenger on ticket:** each Ticket names the authenticated account holder; no guest checkout and no third-party passenger name is accepted.
- **Multiple tickets:** there is no blanket per-person ticket limit, but one Seat cannot carry more than one Ticket. Multiple Tickets for the same Passenger on the same Trip are allowed through separate Bookings claiming distinct Seats.
- **Expiry/confirmation race:** confirmation is accepted only when server time is strictly before the 10-minute deadline; at or after the deadline the hold expires.
- **Late payment:** trusted confirmation arriving after expiration is rejected; no Ticket is issued and no new Booking is created automatically.
- **Departure while pending:** a `pending_payment` Booking is not confirmable once the Trip has departed; confirmation is rejected with `INVALID_TRANSITION`. The hold is not released early: under D-02 the Seat remains held until `holdExpiresAt`, when lazy/cron expiry releases it and marks the Booking `expired`.
- **Price change after booking:** the Booking keeps its original whole-taka BDT price snapshot.
- **Email failure:** Resend failure is logged safely and retried within a bounded policy; the confirmed Booking remains valid.
- **Bus reassignment:** reassignment after Tickets are issued is prohibited. The MVP API exposes no reassignment at all; a corrected journey is created as a new Trip.
- **Route/station edit after scheduling:** identifying data is frozen once referenced by a Trip. Inactive flags prevent future use in new Routes/Trips but do not invalidate existing Trips, Bookings, or Tickets.
- **Deactivated passenger:** cannot authenticate or perform new actions; confirmed Booking/Ticket records are preserved for admin visibility.
- **Deactivated operator:** cannot authenticate or manage Trips; their Trips are not bookable and must be rejected with `TRIP_NOT_BOOKABLE`; confirmed Booking/Ticket records are preserved.
- **Linked account state:** changing `active` for a user or its linked Operator profile updates both flags atomically and invalidates active sessions.
- **Invalid Trip configuration:** duplicate or impossible seat numbers, missing Bus, missing Route, a Bus whose owning Operator is inactive, or a Bus belonging to another Operator are invalid and must be rejected before Bookings can be made.
- **Booking reference collision:** references must be unique; a collision is a system error, not a user-visible duplicate.
- **Client manipulation:** no frontend value may set Booking status, payment status, ownership, price, Seat state, Ticket assignment, currency, or hold deadline.

## 9. Confirmed assumptions/decisions

- MVP scope is bus search, booking, user accounts, simulated payments, Resend email confirmation, and Vercel deployment with MongoDB Atlas.
- Cancellation, refunds, waitlists, overbooking, guest checkout, and real payment gateway integration are out of scope.
- One Booking = one Ticket = one Seat; Tickets belong to the authenticated account holder only.
- Multiple Tickets on the same Trip are allowed through separate Bookings with distinct Seats; there is no per-person cap.
- Each Bus has at most 100 seats and no seat classes.
- Amounts are BDT only, as positive whole-taka integers.
- Holds last 10 minutes and expire at or after the server deadline; late payment is rejected.
- Payment truth is server-controlled and simulated; frontend values are never trusted.
- Admins create buses and assign operators; operators manage only their own trips.
- Route/station identifying data is frozen once referenced by a Trip; active flags are future-use controls only.
- Bus reassignment is prohibited after Tickets are issued, and the MVP applies a conservative no-reassignment API restriction.
- Deactivated accounts cannot perform new actions; confirmed records are preserved, and deactivated operators' trips are not bookable.
- Lazy expiration and Vercel Cron release stale holds.
- Backend is the source of truth; the UI is a presentation layer only.

## 10. Decision alignment and technical clarifications

No product decision remains open. The following clarifications resolve the final technical inconsistencies identified in Stage 3C and Stage 5A; they do not change approved decisions D-01 through D-17:

1. **Bus/route reassignment (D-13):** the approved rule prohibits reassignment after Tickets are issued. The documented MVP restriction is more conservative: no reassignment is exposed by the API at any time. This is a restriction, not a new product capability.
2. **Deactivated operators (D-15):** deactivated accounts cannot perform new actions and confirmed records are preserved. The operational interpretation is that Trips owned by a deactivated Operator are not bookable; booking creation returns `TRIP_NOT_BOOKABLE`.
3. **Route/Station active flags (D-12):** identifying data freezes once referenced by a Trip. The `active` flag is not identifying data: inactive Stations/Routes cannot be selected for new Routes/Trips, but existing Trips and already-issued Tickets remain valid and are not cancelled or rewritten.
4. **Search visibility:** public trip search returns only bookable scheduled future Trips with active Operators. Direct Trip detail may remain readable for existing references, but booking creation rechecks active Operator status and rejects otherwise.
5. **Resend, cron path, and libraries:** exact template wording, retry counts/backoff, cron endpoint path/header, and library choices remain implementation details under `AGENTS.md`.
6. **Role-scoped visibility:** public search remains bookable-only; Operators and Admins list trips by server-side role scope. This exposes visibility already assigned by D-09 without changing public behavior.
7. **Hold near departure (D-02):** a pending Booking cannot be confirmed after departure, but D-02 still controls release at `holdExpiresAt`; there is no earlier release rule.
8. **Booking completion:** `confirmed → completed` is derived idempotently by the same lazy-read/scheduled pass from server-side Trip status; no client input or new status is introduced.
