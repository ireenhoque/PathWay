# UI/UX specification — Bus Ticket Booking Application

Status: **Stage 4 documentation only; Stage 5A final-review corrections applied.** This specification uses `AGENTS.md`, `docs/requirements.md`, `docs/domain-and-rules.md`, `docs/decision-log.md`, `docs/architecture.md`, and `docs/api.yaml` as its source of truth. It is aligned with approved decisions **D-01 through D-17**. It defines presentation, navigation, layout, interaction, and accessibility guidance only. It does **not** add product features, endpoints, data fields, business logic, application code, dependencies, or package scripts.

## 1. Assumptions and scope boundaries

- The intended stack remains Next.js App Router + TypeScript + Tailwind CSS for UI, Express.js for API, and MongoDB for persistence. This document does not select libraries or choose a component package.
- The browser is a presentation layer. Booking, seat allocation, pricing, payment truth, authorization, email triggering, expiry, and ownership are decided only by the backend described in `docs/architecture.md` and `docs/api.yaml`.
- A booking hold is server-set for 10 minutes. Any countdown is informational and cannot extend or override the API `holdExpiresAt` value.
- Route/station active flags are future-use controls. Inactive stations/routes cannot be selected for new routes/trips but do not change existing trips, bookings, or tickets.
- The typed API client forwards the session cookie and sends the CSRF token returned by authentication responses on state-changing requests; components never handle secrets or permission decisions.
- All UI actions map to an existing API operation. No screen offers cancellation, refund, waitlist, overbooking, guest checkout, third-party passenger naming, multi-seat booking, seat classes, real payment gateway input, admin trip create/edit, or operator bus CRUD.
- Client-side validation improves feedback only. Server-side validation and authorization remain authoritative.
- URL paths, icon set, exact palette values, font family, and microcopy are implementation details unless already fixed by the approved docs. Logical page names below describe information architecture, not new routes.

## 2. Design direction

### 2.1 Principles

- **Modern, clean, professional:** restrained color, generous spacing, clear cards/tables, and no decorative clutter.
- **Mobile-first:** every flow is usable on a small viewport first, then enhanced for tablet and desktop.
- **Clear hierarchy:** one primary action per page; secondary actions are visibly subordinate.
- **Task-focused:** passengers search, select one seat, confirm simulated payment, and view their ticket; operators manage only their own trips; admins manage users and reference data.
- **Backend truth:** the UI never implies that a client-side check changed availability, payment, ownership, or status.
- **Predictable feedback:** every mutation shows a loading state and a terminal success or error state.

### 2.2 Semantic design tokens

Exact values are implementation details, but the UI should define consistent theme tokens rather than one-off styles.

| Token group | Required roles |
| --- | --- |
| Color | page background, surface, border, text primary, text secondary, primary action, primary hover, focus ring, success, warning, danger, info |
| Typography | body, small/muted, label, section title, page title, numeric/table text |
| Spacing | 4px base scale: 4, 8, 12, 16, 24, 32, 48 px; consistent gutters and vertical rhythm |
| Shape | small/medium/large radii; 1px borders; subtle elevation for cards and sticky headers |
| State | hover, focus-visible, active, disabled, loading, error, success |
| Status color | paired with text labels so status is never communicated by color alone |

Suggested visual mapping:

- Primary action: brand blue/indigo or equivalent professional accent.
- Success: green for confirmed booking/payment and successful management actions.
- Warning: amber for pending payment, hold deadlines, and frozen-reference explanations.
- Danger: red for validation errors, `SEAT_UNAVAILABLE`, `HOLD_EXPIRED`, and deactivation notices.
- Info/neutral: route, seat, and reference-data information.

### 2.3 Typography and content hierarchy

- Use one readable sans-serif family across the app.
- Page title: one `H1` per page; sections use `H2`/`H3` in order.
- Keep labels above inputs; helper text below inputs; field errors directly beneath the field plus a summary at the top of long forms.
- Format money as `BDT <whole number>` with no decimals, poisha, conversion, or currency selector.
- Format dates/times from API `date-time` values in a consistent locale; search date input uses `YYYY-MM-DD`.

## 3. Information architecture and navigation

Navigation is derived from the authenticated user returned by `GET /auth/me`. Hiding a control is not authorization; the API still enforces every rule.

### 3.1 Public navigation

Available to anonymous visitors and authenticated users:

- **Search trips** — public trip search; the primary landing experience.
- **Stations** — public station list.
- **Routes** — public route list with ordered stations.
- **Log in** / **Register** — shown when signed out.

When signed in, the header also shows a role-aware dashboard link and **Log out**. Self-registration never shows role selection.

### 3.2 Passenger navigation

- **My bookings** — role-scoped booking list.
- **Booking detail / payment** — opened from a booking row; includes ticket display after confirmation.
- No navigation entry exists for trip management, bus management, user management, or another passenger's bookings.

### 3.3 Operator navigation

- **My trips** — operator-owned trips from role-scoped `GET /trips`, create trip action, trip detail/edit.
- **My buses** — read-only list of buses assigned to the operator.
- **Trip bookings** — bookings for trips owned by the operator, read only.

Operators see no bus-create/edit action, no user/reference-data management, and no payment confirmation action.

### 3.4 Admin navigation

- **Overview** — read-only platform views for trips, bookings, and buses.
- **Users** — list users; activate/deactivate; promote an existing user to operator.
- **Operators** — update company name or active state.
- **Stations** — create/update stations.
- **Routes** — create/update routes.
- **Buses** — create buses and assign operators; list all buses.

Admins see no trip create/edit screen, no payment confirmation control, and no cancellation/refund/waitlist control.

### 3.5 Shell and page layout

- **Header:** product name/logo, primary public links, role-aware dashboard link, authentication action/user menu.
- **Sidebar (authenticated roles):** role-specific navigation groups; collapses on small screens into a menu/drawer.
- **Breadcrumbs:** shown on detail and edit pages, e.g. `My bookings > BK-xxxx`.
- **Content container:** centered max-width layout; single column on mobile, optional two-column detail layout on larger screens.
- **Page header:** title, one-line context, and primary action aligned right on desktop / stacked on mobile.
- **Footer:** minimal; no marketing or unrelated features.

## 4. Public pages and workflows

### 4.1 Trip search (landing page)

**Purpose:** find bookable scheduled trips by origin, destination, and optional date.

**Layout**

- Search card at top: origin select, destination select, date input, primary **Search trips** button.
- Results region below: cards on mobile/tablet; denser rows or cards on desktop.
- Each result shows origin → destination, departure/arrival times, bus label, `BDT` price per seat, `availableSeats`, and status badge.

**Behavior**

- Map inputs to `GET /trips` query parameters: `originStationId`, `destinationStationId`, optional `date`.
- Search returns only scheduled future trips with active operators. Inactive route/station flags on an existing trip do not hide it. This public behavior is unchanged by the role-scoped listing mode used by Operators and Admins when filters are omitted.
- Selecting a result opens trip detail.
- A deactivated operator's trip is not present in search results.

**States**

- Loading: skeleton result cards while the request is in flight.
- Empty: “No trips match these filters” with an action to adjust filters.
- Error: show a safe message; keep the form values so the user can retry.

### 4.2 Trip detail

**Purpose:** review a trip and select one available seat.

**Layout**

- Journey summary card: route endpoints, departure/arrival, bus label, price, status.
- Seat picker: simple numbered seat labels from the trip's bus. No physical seat map, classes, tiers, or decks.
- Sticky action area on mobile; normal action row on larger screens.

**Seat states**

| API `state` | UI label | Interaction |
| --- | --- | --- |
| `available` | Available | Selectable; one choice only |
| `held` | Held | Not selectable |
| `ticketed` | Ticketed | Not selectable |

**Behavior**

- Require authentication before booking. If signed out, show **Log in to book**; do not start a booking.
- Show exactly one selected seat and the fixed `BDT` total.
- Booking submission calls `POST /bookings` with `tripId` and one `seatNumber`, plus the required idempotency key handled by the typed API client.
- Do not show passenger-name, amount, currency, status, or payment-status inputs.
- If the trip is readable but not bookable for a client-visible reason (`status` is not `scheduled` or departure has passed), suppress the booking action and explain that the trip is not currently bookable. A deactivated-operator trip is not distinguishable from `TripDetail` data; handle it reactively on `TRIP_NOT_BOOKABLE` with the backend recheck authoritative.
- Trip `departed`/`completed` statuses are server-derived and read only.

**States**

- Loading: seat list skeleton.
- Empty/full: “No seats are currently available” with no waitlist or alternative booking action.
- Success: navigate to the new pending booking detail screen.
- `SEAT_UNAVAILABLE`: keep the user on trip detail, refresh seat states, clear the stale selection, and ask for another seat.

### 4.3 Public stations and routes

- **Stations:** list `code`, `name`, `city`, and `active` via `GET /stations`; public browsing uses the default `activeOnly=true`, while admin management passes `activeOnly=false` to load inactive rows for toggling. Explain that inactive stations cannot be selected for new routes/trips but existing trips remain valid.
- **Routes:** list route name and ordered station sequence from `stationIds`. Explain that inactive routes cannot be used for new trips but existing trips/tickets remain valid.
- These pages are read only for passengers and anonymous visitors.

### 4.4 Registration and login

- Register fields: email, password (minimum 8 characters), display name, optional phone.
- Login fields: email and password, plus a "Continue with Google" action that starts the Better Auth `POST /api/v1/auth/sign-in/social` flow through the same-origin rewrite (D-18).
- No role field, no admin/operator signup, no password reset, and no MFA in this MVP. Google sign-in uses server-only credentials and never supplies role, active state, or operator linkage.
- Successful authentication stores the session cookie through the API and reveals the role-aware dashboard link.
- Failed authentication shows a generic safe error and does not disclose whether an email exists.

## 5. Passenger dashboard and booking workflow

### 5.1 My bookings

**Layout:** filter bar plus a responsive table/card list.

- Filters: status, trip ID. These map to `GET /bookings` query parameters.
- Row/card fields: booking reference, trip summary, seat number, booking status, payment status, total amount, and a **View** action.
- Status badges use both text and color.

**Status presentation**

| Booking status | Label | Available UI action |
| --- | --- | --- |
| `pending_payment` | Pending payment | View and confirm simulated payment |
| `confirmed` | Confirmed | View ticket |
| `expired` | Expired | View read-only details; no retry or new-booking shortcut |
| `completed` | Completed | View read-only details/ticket; server-derived after trip completion |

**States**

- Empty: “You have no bookings yet” with a link to search trips.
- Loading: skeleton rows.
- Error: safe retry message; filters preserved.

### 5.2 Booking detail and simulated payment

**Purpose:** show one booking and, only when appropriate, confirm simulated payment.

**Layout**

- Reference and journey summary card.
- Seat, price snapshot, total, payment status, and booking status.
- Server-set hold deadline panel for `pending_payment`.
- Ticket panel when `ticket` is present.

**Behavior**

- The countdown, if shown, is informational only and is derived from `holdExpiresAt`. It cannot extend or override the deadline.
- **Confirm simulated payment** appears only for an owned `pending_payment` booking. The request body is empty; no amount, currency, or paid flag is collected.
- On success, show a confirmed state, the single issued ticket, and a clear confirmation message.
- On repeat confirmation of an already confirmed booking, show the existing confirmed state; do not imply a second ticket or extra email was created.
- On `HOLD_EXPIRED`, show an expired terminal state. Do not offer automatic rebooking, retry, refund, or cancellation.
- On `INVALID_TRANSITION`, refresh the booking and show the current server-owned state. For a departed trip with a pending hold, explain that payment is no longer accepted while the server deadline still controls seat release.
- Ticket details are read only: passenger identity comes from the session; no passenger-name edit.

### 5.3 Passenger non-goals

No ability to view another passenger's booking, book for someone else, select multiple seats, change payment truth, cancel, refund, join a waitlist, or edit a ticket.

## 6. Operator dashboard and trip management

### 6.1 My trips

- List trips owned by the authenticated operator by calling role-scoped `GET /trips` without origin/destination filters; show route endpoints, departure/arrival, price, status, and available seats.
- Primary action: **Create trip**.
- Each row opens trip detail/edit.
- Operators cannot create buses; if no assigned bus exists, show an empty state explaining that an admin must create and assign a bus before a trip can be published.

### 6.2 Create trip

**Form fields**

- Route: select from available routes; inactive routes should not be selectable for new trips.
- Bus: select only from the operator's read-only assigned bus list.
- Departure and arrival: date/time inputs.
- Price per seat: positive whole-taka integer.

**Explicitly absent fields:** currency, trip status, seat classes, multiple seats, passenger data, payment controls.

**Behavior**

- Bus and route are fixed at creation. No reassignment control exists.
- Backend validates operator ownership, route/bus validity, active operator profile, time order, and price. The UI presents the returned errors.
- Success opens the new trip detail or returns to the role-scoped trip list backed by `GET /trips`.

### 6.3 Trip detail and limited edit

- Read-only journey summary and current seat states.
- Edit form contains only departure, arrival, and `pricePerSeatTaka`.
- Bus, route, currency, status, seat states, and owner are read only or absent.
- If the API rejects an update, show the normalized error; the UI never decides whether the update was accepted.

### 6.4 My buses

- Read-only list of buses assigned to the operator: registration number, label, seat count, and seat labels.
- No create, edit, delete, or reassignment controls.

### 6.5 Trip bookings

- Role-scoped, read-only list of bookings for trips owned by the operator.
- Supports status and trip filters.
- No payment confirm, status edit, cancellation, or ticket mutation controls.

## 7. Admin dashboard and management workflows

### 7.1 Overview

Read-only cards/tables for trips, bookings, and buses. Admin loads all trips through role-scoped `GET /trips` without filters, all bookings through `GET /bookings`, and all buses through `GET /buses`; Admin has platform-wide visibility but does not create/edit trips or confirm payments.

### 7.2 Users and operators

- **Users:** list email, role, display name, active state via `GET /admin/users`. Single-field activation/deactivation action maps to `PATCH /admin/users/{userId}`.
- **Operators:** list operator profiles via `GET /admin/operators`; promote an existing user to operator with `userId` and `companyName`; update company name or active state via `PATCH /admin/operators/{operatorId}`.
- No public admin signup, no client-supplied role in registration, and no role-selector on user creation.
- Deactivation shows a clear consequence message: new actions are blocked, active sessions are invalidated, confirmed records are preserved, and an operator's trips become non-bookable. Changing `active` on either screen atomically updates the linked user/operator account.

### 7.3 Stations

- Create: code, name, city.
- Update: name, city, active. Code is never editable.
- Once a station is referenced by a trip, identifying fields become read only with an explanation; only `active` remains toggleable. `REFERENCE_IN_USE` is shown as a field-level/contextual error.
- Admin station lists pass `activeOnly=false` so inactive stations can be reactivated; inactive stations are excluded from future route/trip selection but do not invalidate existing trips or tickets.

### 7.4 Routes

- Create: name plus an ordered list of at least two distinct stations.
- Update: name, ordered station IDs, active only when allowed by the freeze rule.
- Once referenced by a trip, name and station order are read only; only `active` remains toggleable.
- Inactive routes are excluded from new trip creation but do not invalidate existing trips/tickets.

### 7.5 Buses

- Create: admin-selected operator from `GET /admin/operators`, registration number, label, and unique seat labels.
- Enforce at most 100 seats in the form, but rely on the backend for authoritative validation.
- No seat classes, tiers, decks, or class-based labels.
- No bus edit/delete/reassignment UI exists; operators have no bus CRUD.

### 7.6 Platform read views

- Admin may read all trips via role-scoped `GET /trips` without filters and all bookings via `GET /bookings`.
- No trip create/edit button, no payment-confirm button, no cancellation/refund/waitlist controls, and no manual email resend.

## 8. Reusable components

Components are presentational/form-only. They must not decide booking, seat, pricing, payment, email, or authorization outcomes.

| Component | Purpose |
| --- | --- |
| `AppShell` | Header, role navigation, breadcrumb slot, main content, footer |
| `PageHeader` | Title, context, primary/secondary actions |
| `Button` | Primary, secondary, ghost, and destructive-styled variants; loading/disabled states |
| `FormField` | Label, helper text, error text, required indication |
| `TextInput` / `Select` / `DateTimeInput` / `NumberInput` | Consistent form controls |
| `FilterBar` | Status/trip/date filters; preserves values across requests |
| `Card` | Summary and detail grouping |
| `DataTable` | Responsive table/card presentation with accessible headers |
| `StatusBadge` | Text + color status for trip, booking, payment, seat, and active states |
| `TripCard` | Search result summary |
| `SeatPicker` | Single-select numbered seat list/grid with state labels |
| `BookingSummary` | Reference, journey, seat, price snapshot, and status |
| `TicketPanel` | Read-only ticket details after confirmation |
| `HoldNotice` | Server deadline and informational countdown presentation |
| `EmptyState` | Context-specific empty message and permitted next action |
| `ErrorState` | Safe error summary with retry/next step |
| `LoadingState` | Skeletons and inline mutation progress |
| `InlineAlert` | Contextual validation, conflict, and freeze-rule explanations |

## 9. Responsive behavior

### 9.1 Mobile

- Single-column layout; navigation collapses into a menu/drawer.
- Search fields stack vertically; primary action full width.
- Results, bookings, and management lists render as cards rather than wide tables.
- Seat picker uses a wrapped grid with touch-friendly targets and visible state labels.
- Booking/payment primary action may be sticky at the bottom, with safe-area spacing.
- Long identifiers and references wrap rather than overflow.

### 9.2 Tablet

- Two-column search form where space permits.
- Detail pages use a summary column plus a secondary details column.
- Tables may remain card-based or use horizontal scrolling with clear headers.

### 9.3 Desktop

- Persistent role sidebar plus centered content container.
- Search results and management lists may use table-like density.
- Detail pages may show journey summary and seat/ticket panels side by side.
- Keep maximum line length and container width readable; do not stretch forms across the full viewport.

## 10. Loading, empty, success, and error states

### 10.1 Loading

- Show skeletons for list/detail reads.
- During mutation, disable the submitting control, show a progress label, and prevent duplicate submissions. Booking retries still use the same idempotency key through the typed client.
- Do not render stale seat availability as authoritative after a conflict; refresh from the server.

### 10.2 Empty

- No trips: adjust search filters.
- No seats: trip is full; no waitlist is offered.
- No bookings: search trips.
- No buses assigned: admin must create/assign a bus.
- No stations/routes/buses: admin can create them.
- Empty states do not invent alternate booking paths.

### 10.3 Success

- Registration/login: redirect to the role-appropriate dashboard or previously requested protected page. Login reached from **Log in to book** returns to the originating trip detail so the booking flow can resume.
- Booking created: pending payment screen with server deadline.
- Payment confirmed: confirmed booking with one ticket and one post-confirmation email requested by the backend before it returns the confirmed response; delivery failure does not change the confirmed screen and no manual resend is offered.
- Admin/operator create/update: refreshed list/detail and a concise success message.

### 10.4 Error mapping

Use the API error envelope (`error.code`, `error.message`) and show safe, actionable copy.

| Error code | UI response |
| --- | --- |
| `VALIDATION_ERROR` | Field-level errors plus summary; keep entered values |
| `UNAUTHENTICATED` / session invalid | Return to login; preserve intended destination where safe |
| `FORBIDDEN` | Explain lack of permission; do not reveal another user's data |
| `NOT_FOUND` | Generic not-found/visibility message; no ownership hints |
| `SEAT_UNAVAILABLE` | Clear selected seat, refresh seat states, ask for another seat |
| `TRIP_NOT_BOOKABLE` | Explain that the trip is not scheduled, has departed, or its operator is inactive; remove booking action for that trip |
| `HOLD_EXPIRED` | Show expired terminal state; no retry, new booking, or refund path |
| `INVALID_TRANSITION` | Refresh and display current server-owned status; for a departed trip with a pending hold, explain that payment is no longer accepted while the server deadline still controls seat release |
| `REFERENCE_IN_USE` | Explain that identifying data is frozen; offer only permitted `active` change |
| `IDEMPOTENCY_CONFLICT` | Refresh and show the existing booking rather than creating another |
| `CONFLICT` | Generic state-conflict message with retry only when safe |

Never display secrets, password hashes, API keys, session tokens, or another passenger's personal data.

## 11. Form validation and accessibility requirements

### 11.1 Validation rules

| Form | Required client-side checks | Backend authority reminders |
| --- | --- | --- |
| Register | valid email, password ≥ 8 chars, display name, optional phone | Role cannot be supplied; passenger role is server-owned |
| Login | email and password required | Generic failure message |
| Trip search | origin and destination required; date uses `YYYY-MM-DD` if present | Search results are server-filtered |
| Create booking | exactly one selected seat from available seats | No passenger name, amount, currency, status, or multi-seat array |
| Payment confirm | no fields | No request body; server sets `paid` |
| Create trip | route, own bus, valid times, positive whole-taka integer | No currency/status input; no bus/route reassignment |
| Update trip | at least one of departure/arrival/price | Bus, route, currency, status are not editable |
| Create bus | operator, registration, label, 1–100 unique non-empty seat labels | No classes/tiers/decks; max 100 enforced by backend |
| Create route | name, ≥ 2 distinct ordered stations | Backend validates station existence/activity |
| Update station | non-empty name/city or active toggle; code read only | Frozen fields return `REFERENCE_IN_USE` |
| Update route | name/order only when unfrozen, or active toggle | Frozen fields return `REFERENCE_IN_USE` |
| Promote/update operator | existing user ID, company name, active toggle | Roles never come from client input |
| Deactivate user | explicit boolean active change | Confirmed records preserved; sessions invalidated |

### 11.2 Accessibility

- Target WCAG 2.1 AA for core flows.
- Provide visible focus indicators and full keyboard operation for navigation, forms, filters, and the seat picker.
- Use semantic landmarks (`header`, `nav`, `main`, `footer`) and one `H1` per page.
- Associate every label, helper text, and error with its control; use `aria-invalid` and `aria-describedby` where appropriate.
- Announce mutation results, validation summaries, and conflict messages through a live region.
- Never rely on color alone for status; always include text such as “Held” or “Expired”.
- Provide a skip link and preserve logical tab order after dialogs/menus close.
- Respect reduced-motion preferences for skeleton shimmer and transitions.
- Ensure text/background contrast meets AA and touch targets are comfortably sized on mobile.

## 12. Decision traceability

| Decision | UI reflection |
| --- | --- |
| D-01 | Passenger self-registration only; admin promotes operators; no role selector |
| D-02 | Server deadline shown as informational countdown; expiry never client-driven |
| D-03 | Expired booking is terminal with no retry/automatic new booking |
| D-04 | Simulated payment button only; no amount/currency/paid input or gateway UI |
| D-05 | One seat selected; one ticket panel after confirmation |
| D-06 | Passenger identity from session; no guest checkout or third-party name field |
| D-07 | Multiple bookings are separate flows with distinct seats; no per-person-counter UI |
| D-08 | Confirmation email described as backend post-confirmation side effect; no manual resend |
| D-09 | Operator trip screens; admin reference/user screens; no admin trip edit |
| D-10 | Fixed per-seat price displayed; total equals one seat price |
| D-11 | `BDT` whole-taka display only; no currency input or decimals |
| D-12 | Frozen station/route fields are read only when referenced; active toggles remain |
| D-13 | No bus/route reassignment control anywhere |
| D-14 | Admin bus creation/assignment; operator buses read only |
| D-15 | Deactivation consequences shown; deactivated operator trips not bookable; records preserved |
| D-16 | Same-origin `/api/v1` client assumption; no secret exposure in UI |
| D-17 | Cron expiry is backend-only; UI never triggers cleanup |
| D-18 | Login screen offers Google sign-in; no OAuth secret or role data is handled by the UI |

## 13. Explicit non-goals

No UI for cancellation, refunds, refund statuses, waitlists, overbooking, guest checkout, booking for another passenger, seat classes/tiers/decks, real payment gateway fields, SMS/push notifications, manual email resend, password reset, MFA, live tracking, analytics, audit-log browsing, admin trip create/edit, operator bus CRUD, or bus/route reassignment. Google sign-in is included per D-18.

## 14. Open design details — not product decisions

The following remain implementation choices and do not require approval: exact color/font values, icon set, component primitives, URL paths for pages, breadcrumb wording, animation timing, toast versus inline success messaging, and precise empty/error microcopy. Any future change that would add a capability listed in §13 would be a new product decision and is out of scope for this specification.
