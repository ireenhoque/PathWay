# Testing specification — Bus Ticket Booking Application

Status: **Stage 4 documentation only; Stage 5A final-review corrections applied.** This specification uses `AGENTS.md`, `docs/requirements.md`, `docs/domain-and-rules.md`, `docs/decision-log.md`, `docs/architecture.md`, and `docs/api.yaml` as its source of truth. It is aligned with approved decisions **D-01 through D-17**. It defines what must be tested and the expected outcomes. It does **not** add product features, endpoints, data fields, application code, dependencies, package scripts, or test tooling.

## 1. Assumptions and testing boundaries

- The repository currently has no package manifests or scripts. No lint, typecheck, or test command can be run from this repository yet; verification commands must be executed only after implementation adds real scripts.
- Test runner, assertion library, browser automation tool, fixture mechanism, and exact file layout are implementation choices. The required scenarios and outcomes are not.
- Business-critical logic must have automated tests. UI-only tests do not substitute for seat allocation, pricing, payment, expiry, email-trigger, authorization, or ownership coverage.
- Tests must use an isolated MongoDB database. Production secrets and real Resend credentials are never used in tests.
- The backend is authoritative. Tests must verify that manipulated client input cannot change booking status, payment truth, ownership, price, currency, seat state, hold deadline, or role.
- Out-of-scope behavior is not tested as active functionality: no cancellation, refund, waitlist, overbooking, guest checkout, third-party passenger assignment, seat classes, real payment gateway, webhook, payout, manual email resend, SMS, or push notification.

## 2. Test levels

| Level | Scope | Primary goal |
| --- | --- | --- |
| Unit | Pure domain rules, validators, transition tables, formatters, error mapping | Fast verification of business invariants without HTTP or database |
| API integration | Express routes, middleware, services, MongoDB test database | Verify real request/response behavior, persistence, transactions, and RBAC |
| Frontend workflow | Components/pages and, when tooling exists, browser-level end-to-end flows | Verify presentation, forms, navigation, states, and API usage |
| Deployment verification | Vercel preview/production smoke checks | Verify configuration, same-origin API, cron, email, and environment secrets |

## 3. Test environment and fixtures

### 3.1 Environment requirements

- Isolated test database with a replica set or equivalent transaction support, consistent with the MongoDB Atlas design.
- Environment-derived configuration for session signing, cron secret, and Resend/email settings; no secrets committed to source.
- A stub/fake Resend adapter so email side effects can be counted and inspected without network delivery.
- An injectable or fakeable server clock so the 10-minute deadline boundary can be tested deterministically.
- Ability to invoke the expiry endpoint with and without the cron secret.
- Deterministic fixture reset between tests or test suites.

### 3.2 Core fixtures

| Fixture | Purpose |
| --- | --- |
| Passenger A / Passenger B | Ownership and concurrent seat tests |
| Operator A / Operator B | Ownership, bus assignment, and cross-operator rejection |
| Admin | Management and platform-wide read tests |
| Inactive passenger | Deactivation/login/session-invalidation tests |
| Inactive operator | Deactivated-operator bookability tests |
| Active stations/routes | Search, trip creation, and booking tests |
| Inactive station/route | Future-use-only flag tests |
| Bus with ≤100 seats, Bus with 100 seats, Bus with >100 seats | Capacity boundary tests |
| Scheduled future trip | Normal booking flow |
| Departed/completed trips | Status and non-bookable tests |
| Pending, confirmed, expired, completed bookings | Lifecycle and state presentation tests |

## 4. Unit testing

### 4.1 Booking lifecycle rules

| Scenario | Expected outcome |
| --- | --- |
| Create booking on a valid trip with one available seat | New booking is `pending_payment`, payment `unpaid`, seat becomes `held`, deadline is server creation time + 10 minutes |
| Confirm strictly before deadline | Booking `confirmed`, payment `paid`, seat `ticketed`, exactly one ticket produced |
| Confirm exactly at deadline or after | Booking `expired`, no ticket, no payment `paid`, no new booking |
| Confirm an already confirmed booking | Existing booking returned unchanged; no second ticket and no second email trigger |
| Confirm expired or completed booking | `INVALID_TRANSITION` or equivalent terminal-state rejection |
| Confirmed booking whose trip completion is derived by lazy read or cron | Booking becomes `completed`; `completedAt` is server-set; ticket unchanged; terminal |
| Transition `confirmed → pending_payment`, `expired → confirmed`, or any change after `completed` | Rejected by the transition rule |
| Query or format `cancelled`/`refunded` states | Rejected; those states do not exist in the model |

### 4.2 Seat availability and capacity

| Scenario | Expected outcome |
| --- | --- |
| Seat `available`, `held`, `ticketed` classification | Only `available` counts as bookable availability |
| One seat claimed by two requests | Exactly one claim succeeds; the other yields `SEAT_UNAVAILABLE` |
| Bus with 100 seats | Valid maximum |
| Bus with 101 seats | Invalid; rejected before trip creation |
| Duplicate seat labels or empty labels | Invalid; rejected before trip creation |
| Trip with all seats held/ticketed | No available seats; no waitlist or overbooking fallback |
| Same passenger, same trip, distinct seats | Allowed as separate bookings |
| Same passenger, same trip, same seat | Rejected because the seat already has a claim |

### 4.3 Bookability, ownership, and freeze rules

| Scenario | Expected outcome |
| --- | --- |
| Trip `scheduled`, future departure, active operator | Bookable |
| Trip departed/completed or past departure | Not bookable |
| Trip owned by deactivated operator | Not bookable; classified as `TRIP_NOT_BOOKABLE` |
| Route/station inactive on an existing trip | Does not invalidate or block that existing trip |
| Route/station identifying data referenced by a trip | Identifying fields frozen; only `active` toggle allowed |
| Station `code` update attempt | Rejected; code is immutable from creation |
| Passenger reading another passenger's booking | Denied |
| Operator acting on another operator's trip/booking | Denied |
| Admin creating/editing a trip | Denied by role policy |
| Operator confirming a payment | Denied by role policy |

### 4.4 Pricing, currency, and input validation

- Positive whole-taka integer prices accepted; zero, negative, fractional, non-numeric, or decimal values rejected.
- `totalAmountTaka` equals `pricePerSeatTaka` because a booking has exactly one seat.
- Currency is always server-owned `BDT`; no client currency input exists.
- Request schemas reject unknown fields such as `role`, `status`, `paymentStatus`, `paid`, `currency`, `amountTaka`, `passengerName`, `seatNumbers`, `busId` on trip update, and `routeId` on trip update.
- Register requests cannot create operator/admin roles.
- Payment confirm accepts no request body fields.

### 4.5 Email trigger policy

- Email is requested only after the first successful `pending_payment → confirmed` transition.
- The email request is initiated after commit and before the confirmation response is returned; no work essential to delivery is left for post-response execution.
- The recipient is the authenticated passenger's session email; client-supplied recipient/email fields are not accepted.
- Duplicate confirmation does not request another email.
- Provider failure is logged safely and does not mutate booking/payment truth.
- Retry policy is bounded; logs contain no API key, password, session token, or unnecessary personal data.

## 5. API integration testing

All integration tests use the real Express route surface defined in `docs/api.yaml` and the same error envelope: `{ "error": { "code", "message", "details?" } }`.

### 5.1 Authentication

| Scenario | Expected outcome |
| --- | --- |
| Register passenger | `201`; role is `passenger`; session cookie set; no password/hash in response |
| Register with `role: admin` or `role: operator` | Unknown/restricted field rejected or ignored; created role remains `passenger` |
| Duplicate email | `409` |
| Login valid credentials | `200`; session cookie and CSRF token returned |
| Login invalid credentials | `401`; generic safe message |
| `GET /auth/me` with valid session | Returns current user |
| `GET /auth/me` without session | `401` |
| Logout then reuse session | Session invalid; protected request returns `401` |
| Deactivated user login or action | Blocked with `401`/`403`; confirmed records remain intact |
| State-changing request without CSRF token | Rejected |

### 5.2 Stations, routes, and buses

| Scenario | Expected outcome |
| --- | --- |
| Anonymous `GET /stations`, `GET /routes` | Public read allowed |
| `GET /stations` default versus `activeOnly=false` | Default returns active stations only; `activeOnly=false` includes inactive stations for admin management |
| Admin creates station | `201`; code/name/city stored |
| Operator creates station | `403` |
| Admin updates unreferenced station name/city/active | `200` |
| Admin updates referenced station identifying fields | `409 REFERENCE_IN_USE`; only `active` remains changeable |
| Admin sets station/route `active=false` | Existing trips/tickets remain valid; future selection excludes it |
| Admin creates route with ≥2 distinct stations | `201`; ordered `stationIds` preserved |
| Route with <2 or duplicate station IDs | `400` |
| Admin updates referenced route name/order | `409 REFERENCE_IN_USE`; only `active` change allowed |
| Admin creates bus with unique ≤100 seat labels and valid operator | `201` |
| Bus with >100 seats, duplicate seats, or unknown operator | `400`/`404` |
| Operator reads `GET /buses` | Only buses assigned to that operator |
| Admin reads `GET /buses` | All buses |
| Operator attempts bus create/edit | No allowed endpoint; `403` where attempted |
| Admin `GET /admin/users` | `200`; lists users for promotion and active-state management |
| Operator/passenger `GET /admin/users` | `403` |
| Admin `GET /admin/operators` | `200`; lists operator profiles for selection and management |
| Operator/passenger `GET /admin/operators` | `403` |

### 5.3 Trips

| Scenario | Expected outcome |
| --- | --- |
| Operator creates trip with own bus and active route | `201`; bus/route fixed; status server-derived |
| Operator uses another operator's bus | `400`/`403`/`404` rejection |
| Admin attempts trip create/update | `403` |
| Create trip with client `status` or `currency` | Rejected; server owns both |
| Public `GET /trips` with origin/destination/date | Only scheduled future trips with active operators returned |
| Public `GET /trips` without origin/destination | `400`; public search filters remain required |
| Public `GET /trips` after operator deactivation | That operator's trips omitted |
| Operator `GET /trips` without origin/destination | `200`; only that operator's trips, including departed/completed trips |
| Admin `GET /trips` without origin/destination | `200`; all trips, including trips of inactive operators |
| Client-supplied owner/role filter on `GET /trips` | Rejected or ignored; caller scope comes from the session |
| Direct `GET /trips/{tripId}` for inactive-operator trip | May be readable, but booking remains blocked |
| Trip detail before/after hold deadline | Lazy expiry applied before seat states returned |
| Operator updates departure/arrival/price | `200` when owned and valid |
| Operator update includes `busId` or `routeId` | Rejected; no reassignment surface |
| Trip status supplied by client | Rejected |

### 5.4 Booking creation

| Scenario | Expected outcome |
| --- | --- |
| Passenger creates booking with one available seat | `201`; exact one seat held; deadline server-set |
| Missing/invalid `Idempotency-Key` | `400` |
| Same passenger retries same key/request | Original booking returned unchanged |
| Concurrent retries with the same key/request | Exactly one booking; all callers receive the original booking; no double hold |
| Same key reused for different request | `409 IDEMPOTENCY_CONFLICT` |
| Passenger submits `seatNumbers` array | Rejected; one `seatNumber` required |
| Passenger submits passenger name/amount/currency/status | Rejected |
| Deactivated operator's trip | `409 TRIP_NOT_BOOKABLE` |
| Departed/completed/past trip | `409 TRIP_NOT_BOOKABLE` |
| Inactive route/station on existing trip | Booking allowed under normal trip rules |
| Seat already held/ticketed | `409 SEAT_UNAVAILABLE` |
| Invalid seat label | `400`/`404` |
| Anonymous or operator booking attempt | `401`/`403` |

### 5.5 Payment confirmation and ticket issue

| Scenario | Expected outcome |
| --- | --- |
| Owner confirms valid pending booking before deadline | `200`; payment `paid`; one ticket issued; email requested once |
| Confirm request includes body fields | Rejected; no request body is accepted |
| Confirm request supplies `paid`, `amountTaka`, `currency`, or `status` | Rejected/ignored; server truth unchanged |
| Confirm another passenger's booking | `403`/`404` |
| Confirm expired booking | `409 HOLD_EXPIRED`; no ticket, no new booking |
| Confirm pending booking after departure but before `holdExpiresAt` | `409 INVALID_TRANSITION`; no ticket; seat remains held until the server deadline |
| Confirm already confirmed booking | `200` existing booking; no duplicate ticket/email |
| Confirm completed/invalid state | `409 INVALID_TRANSITION` |
| Operator or admin confirms | `403` |
| Booking total after later trip price edit | Original snapshot unchanged |

### 5.6 Role-scoped reads

| Scenario | Expected outcome |
| --- | --- |
| Passenger `GET /trips` with required filters | Public bookable search only |
| Operator `GET /trips` without filters | Only own trips; no other operator's trips |
| Admin `GET /trips` without filters | All trips |
| Passenger `GET /bookings` | Only own bookings |
| Operator `GET /bookings` | Only bookings for own trips |
| Admin `GET /bookings` | All bookings |
| Passenger `GET /bookings/{reference}` for another owner | `403`/`404` |
| Operator reads booking for another operator's trip | `403`/`404` |
| Filter by `status` and `tripId` | Results respect role scope and valid enum values |
| Invalid status filter | `400` |

## 6. Authentication, authorization, and role-based access testing

### 6.1 Role matrix

| Endpoint category | Anonymous | Passenger | Operator | Admin | Cron secret only |
| --- | --- | --- | --- | --- | --- |
| Register/login | Allowed | Allowed | Allowed | Allowed | n/a |
| Stations/routes/trip search/detail reads | Allowed | Allowed | Allowed | Allowed | n/a |
| Role-scoped trip list without filters | Denied | Denied | Own only | All | n/a |
| Booking create/confirm | Denied | Own only | Denied | Denied | n/a |
| Booking list/detail | Denied | Own only | Own trips only | All | n/a |
| Trip create/update | Denied | Denied | Own only | Denied | n/a |
| Bus list | Denied | Denied | Own only | All | n/a |
| Bus create | Denied | Denied | Denied | Allowed | n/a |
| User/operator/station/route management | Denied | Denied | Denied | Allowed | n/a |
| User/operator list reads | Denied | Denied | Denied | Allowed | n/a |
| Expiry/completion derivation sweep | Denied | Denied | Denied | Denied | Allowed |

### 6.2 Required authorization assertions

- Authentication and role/ownership checks occur server-side before service logic.
- Client-supplied owner IDs, roles, and status fields cannot broaden access.
- Hiding UI controls is never the only protection.
- Deactivation invalidates active sessions and blocks new actions.
- Changing `active` on a user or linked operator profile updates both flags atomically and invalidates the linked user's sessions.
- Confirmed bookings/tickets remain readable to admin after passenger/operator deactivation and are not altered.
- Trips owned by a deactivated operator are not bookable and return `TRIP_NOT_BOOKABLE` when a booking is attempted.
- Cron endpoint returns `401` without the shared secret and performs cleanup only with it.

## 7. Booking and seat availability testing

### 7.1 Critical scenarios

| ID | Scenario | Expected outcome |
| --- | --- | --- |
| BK-01 | Book one available seat | Booking `pending_payment`, payment `unpaid`, seat `held`, one ticket only after confirmation |
| BK-02 | Verify 100-seat limit | 100-seat bus valid; 101st seat rejected before trip creation |
| BK-03 | Fill every seat | Further booking rejected; no waitlist/overbooking |
| BK-04 | Same passenger books two distinct seats on same trip | Two separate bookings/tickets allowed after confirmation |
| BK-05 | Same passenger attempts same seat twice | Second attempt `SEAT_UNAVAILABLE` |
| BK-06 | Trip price edited after booking | Booking keeps original `pricePerSeatTaka` and `totalAmountTaka` |
| BK-07 | Booking reference uniqueness | Each booking has a unique human-readable reference; collision is a system error, not a duplicate record |
| BK-08 | Client sends price/currency/status | Rejected or ignored; server-owned values unchanged |
| BK-09 | Inactive route/station on existing trip | Booking succeeds under normal bookability rules |
| BK-10 | Deactivated operator's trip | Search omits it; direct booking attempt returns `TRIP_NOT_BOOKABLE` |

## 8. Concurrent booking and hold-expiration testing

### 8.1 Critical scenarios

| ID | Scenario | Expected outcome |
| --- | --- | --- |
| HOLD-01 | Two passengers claim the same seat concurrently | Exactly one `201`; the other `409 SEAT_UNAVAILABLE`; one seat claim only |
| HOLD-02 | Two concurrent identical retry requests with same idempotency key | One booking; both callers see the same original booking; one seat claim only |
| HOLD-03 | Same key used for different payloads | `409 IDEMPOTENCY_CONFLICT`; no second booking |
| HOLD-04 | Confirm before 10-minute deadline | Confirmed, paid, ticketed; seat no longer available |
| HOLD-05 | Confirm exactly at deadline | Hold expired first; `HOLD_EXPIRED`; no ticket |
| HOLD-06 | Confirm after deadline | `HOLD_EXPIRED`; no revival and no automatic new booking |
| HOLD-07 | Client sends extended `holdExpiresAt` | Rejected; server deadline unchanged |
| HOLD-08 | Lazy expiry on trip detail/read | Stale hold released; booking marked `expired`; seat becomes `available` |
| HOLD-09 | Cron sweeps stale holds | Only `pending_payment` bookings at/after deadline expire and release seats |
| HOLD-10 | Cron run twice | Idempotent; second run does not double-release or double-expire |
| HOLD-11 | Confirmation/expiry race before deadline | Confirmation commits; expiry cannot overwrite ticketed seat |
| HOLD-12 | Confirmation/expiry race at deadline | Expiry commits; confirmation rejected |
| HOLD-13 | Pending booking past departure before `holdExpiresAt` | Not confirmable (`INVALID_TRANSITION`); seat remains held until the server deadline, then lazy/cron expiry releases it |
| HOLD-14 | Transient write conflict during booking | Bounded retry; final state has no double hold |
| HOLD-15 | Confirmed booking after trip completion is derived | Booking becomes `completed`; `completedAt` set; ticket unchanged; second derivation is idempotent |

## 9. Simulated payment testing

| Scenario | Expected outcome |
| --- | --- |
| Standard confirmation | Server sets payment `paid`, booking `confirmed`, and issues one immutable ticket |
| Frontend sends `paid: true` | Rejected; no request body accepted |
| Frontend sends amount/currency | Rejected; server uses booking snapshot and `BDT` |
| No gateway/webhook exists | No external payment integration is invoked |
| Duplicate confirmation | Idempotent; unchanged booking, one ticket, one email trigger |
| Late confirmation | Rejected with `HOLD_EXPIRED` |
| Non-owner confirmation | `403`/`404` |
| Payment status enum | Only `unpaid` and `paid`; no `refunded` or other values |
| Booking status enum | `pending_payment`, `confirmed`, `expired`, `completed` only |

## 10. Email delivery failure testing

| Scenario | Expected outcome |
| --- | --- |
| Confirmation succeeds and Resend stub succeeds | Exactly one confirmation email requested with server-side booking data |
| Email request recipient and timing | Recipient is the session passenger's email; request is initiated after commit and before the confirmation response is returned |
| Resend transient failure | Bounded retry occurs; booking remains `confirmed` and paid |
| All retries fail | Failure logged safely; API still returns successful confirmed booking |
| Duplicate confirmation after failure | No second email trigger and no second ticket |
| Log inspection | No API key, password, session token, or unnecessary passenger PII |
| Deactivated passenger after confirmation | Confirmed record preserved; no ticket cancellation or rewrite |
| Manual resend attempt | No endpoint/UI exists; request is rejected |
| Other notification channels | No SMS or push notification side effects exist |

## 11. Frontend workflow testing

Scenarios in §11 must be covered at component or browser level; browser E2E is used when the chosen tooling exists.

### 11.1 End-to-end passenger flow

1. Anonymous visitor opens trip search, selects origin/destination/date, and sees only bookable trips.
2. Visitor opens trip detail and sees simple numbered seat states.
3. If signed out, booking action prompts login/register; no guest checkout path exists, and successful auth returns to the originating trip detail.
4. Authenticated passenger selects exactly one available seat.
5. Submission sends only `tripId` and `seatNumber` with an idempotency key; no passenger name, price, currency, status, or paid flag.
6. Confirmation shows pending booking with server deadline.
7. Passenger confirms simulated payment with an empty request body.
8. Confirmed screen shows exactly one ticket and the correct `BDT` total.
9. My bookings list shows the confirmed booking; no cancel/refund action appears.
10. If the hold expired, the UI shows a terminal expired state with no retry/new-booking shortcut.

### 11.2 Role-specific UI workflow assertions

| Role | Must pass | Must be absent/denied |
| --- | --- | --- |
| Passenger | Search, book, confirm own payment, view own bookings/ticket | Other users' bookings, trip management, admin management |
| Operator | Create/update own trip, list own trips via role-scoped trip read, read own buses, read bookings for own trips | Bus CRUD, user/reference management, payment confirmation, other operators' data |
| Admin | List users/operators; manage users/operators/stations/routes/buses; read all trips/bookings/buses | Trip create/edit, payment confirmation, cancellation/refund/waitlist controls |

### 11.3 UI behavior assertions

- Loading skeletons appear for reads; submitting controls disable during mutation.
- Empty states exist for no trips, no seats, no bookings, no assigned buses, and no reference data.
- Success states appear after registration/login, booking creation, payment confirmation, and management actions.
- Error messages map to API error codes and remain safe/actionable.
- `SEAT_UNAVAILABLE` clears stale seat selection and refreshes availability.
- Client-visible non-bookable trips hide the booking action proactively; a deactivated-operator trip hides it reactively after `TRIP_NOT_BOOKABLE` with the backend recheck authoritative.
- `REFERENCE_IN_USE` disables frozen identifying fields and permits only the allowed `active` toggle.
- Forms enforce visible validation but rely on the backend for authoritative decisions.
- Seat picker and role navigation are keyboard accessible; status badges include text, not color alone.
- Mobile, tablet, and desktop smoke checks cover search, trip detail, seat selection, booking detail, and each role dashboard.

## 12. Deployment verification

Perform after implementation and only with the real package scripts that exist at that time.

| Check | Expected outcome |
| --- | --- |
| Required environment variables | Missing `MONGODB_URI`, `SESSION_SECRET`, `RESEND_API_KEY`, `EMAIL_FROM`, or `CRON_SECRET` fails fast; bootstrap values fail fast only when no admin exists |
| Secret handling | No secret, password, token, or API key appears in client bundle, source, or logs |
| API base | Production uses same-origin `/api/v1`; local development uses documented rewrite/local Express base |
| MongoDB Atlas | Connection succeeds with replica-set/transaction support |
| Public smoke | Register/login, station/route reads, trip search, and trip detail respond successfully |
| Passenger smoke | Book, confirm simulated payment, view one ticket, and list own booking |
| Operator smoke | Read assigned buses, list own trips via role-scoped trip read, create/update own trip, view own trip bookings |
| Admin smoke | List users/operators, promote operator, manage station/route/bus, deactivate/activate user with linked state update, read all trips/bookings |
| Email smoke | Resend sandbox/stub confirms one email after successful confirmation, initiated before the confirmation response |
| Cron smoke | `POST /internal/cron/expire-holds` rejects missing/invalid secret and succeeds with valid secret |
| Cron configuration | Vercel cron configuration exists and invokes the endpoint with the configured secret |
| Expiry smoke | A stale hold is released through lazy read and/or cron without duplicate effects |
| Completion smoke | A confirmed booking on a completed trip derives to `completed` through lazy read and/or cron without duplicate derivation |
| Build verification | Lint, strict typecheck, and test commands pass when defined in package scripts; currently no such scripts exist |

## 13. Critical scenario index

| ID | Area | Expected outcome summary |
| --- | --- | --- |
| TC-01 | Registration | Passenger role only; no role input; session/CSRF issued |
| TC-02 | Login/logout/deactivation | Sessions invalidated; inactive users blocked; records preserved |
| TC-03 | RBAC | Ownership and role checks deny cross-role/cross-owner actions |
| TC-04 | Search | Only scheduled future trips with active operators |
| TC-05 | Deactivated operator | Trips omitted from search; booking attempt `TRIP_NOT_BOOKABLE` |
| TC-06 | Book one seat | Pending booking, held seat, server deadline, unpaid payment |
| TC-07 | Concurrent seat claim | One winner; one `SEAT_UNAVAILABLE` loser |
| TC-08 | Idempotency | Same key returns original booking; conflicting key returns error |
| TC-09 | Capacity | Max 100 seats; full trip has no waitlist |
| TC-10 | Whole-taka BDT | Positive integers only; total equals one-seat price |
| TC-11 | Confirm before deadline | Confirmed, paid, one ticket, one email trigger |
| TC-12 | Confirm at/after deadline | `HOLD_EXPIRED`; no ticket and no new booking |
| TC-13 | Duplicate confirmation | Unchanged booking; no duplicate ticket/email |
| TC-14 | Cron/lazy expiry | Idempotent release of stale holds only |
| TC-15 | Price snapshot | Later price edits do not change past bookings |
| TC-16 | Email failure | Booking truth unchanged; bounded retry and safe logs |
| TC-17 | Reference freeze | Frozen station/route fields reject edits; active toggle allowed |
| TC-18 | No reassignment | Trip update cannot change bus or route |
| TC-19 | Admin boundaries | No trip edit/confirmation; operator has no bus CRUD |
| TC-20 | Frontend flow | UI reflects server truth and exposes no out-of-scope action |

## 14. Decision traceability

| Decision | Test reflection |
| --- | --- |
| D-01 | Passenger-only registration; admin bootstrap/promotion; no client role |
| D-02 | 10-minute hold and at/after deadline tests |
| D-03 | Late confirmation rejected with no new booking |
| D-04 | Server-controlled simulated payment; no client status/paid flag |
| D-05 | One booking/ticket/seat; no arrays or partial issuance |
| D-06 | Ticket passenger and email recipient derive from session |
| D-07 | Multiple same-trip tickets allowed only as distinct-seat bookings |
| D-08 | Resend after first confirmation; bounded retries; safe failure logging |
| D-09 | Operator trip ownership; admin reference/user management |
| D-10 | Fixed per-seat price and immutable snapshot of the price at booking creation |
| D-11 | BDT whole-taka integer validation and server-owned currency |
| D-12 | Route/station freeze plus active-flag future-use tests, including `activeOnly=false` reads |
| D-13 | No bus/route reassignment tests or UI fields |
| D-14 | Admin bus creation/assignment, operator selection from admin list read, and ≤100-seat validation |
| D-15 | Deactivation blocks actions; linked user/operator flags update atomically; records preserved; operator trips not bookable |
| D-16 | Vercel same-origin API, Atlas transactions, pre-response email request, and environment verification |
| D-17 | Lazy expiry and cron cleanup idempotency; completion derivation idempotency |

## 15. Exit criteria

Stage 4 documentation is complete when these specs are consistent with the six source docs. Implementation testing is complete only when:

- All critical scenarios above pass in the appropriate automated or deployment checks.
- Seat, hold, payment, pricing, ticket, email-trigger, RBAC, ownership, and deactivation paths have dedicated tests, not UI-only coverage.
- Strict TypeScript, lint, and test commands pass once package scripts exist.
- No active test, endpoint, UI, or fixture supports cancellation, refund, waitlist, overbooking, guest checkout, real payment gateway, manual email resend, or other out-of-scope behavior.
- Deployment smoke checks confirm same-origin API access, environment configuration, cron configuration/protection, completion derivation, and one confirmation email after payment.

## 16. Open testing details — not product decisions

The following remain implementation choices and do not require approval: specific test runner/framework, browser automation tool, fixture factory design, fake-clock mechanism, test database reset strategy, Resend sandbox account/template assertions, retry-count assertions beyond “bounded”, Vercel preview cron invocation method, performance/load thresholds, and exact file/folder names. Any proposed test that would require an out-of-scope feature is not permitted under the approved MVP.
