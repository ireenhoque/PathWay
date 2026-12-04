# Final Design Review — Bus Ticket Booking Application

Status: **Stage 5A final-review findings resolved.** This document records the Stage 5 findings and their Stage 5A resolutions. It does not change approved decisions D-01 through D-17, add MVP features, or include application code.

Sources reviewed:

- `AGENTS.md`
- `docs/requirements.md`
- `docs/domain-and-rules.md`
- `docs/decision-log.md`
- `docs/architecture.md`
- `docs/api.yaml`
- `docs/ui-spec.md`
- `docs/testing.md`

## 1. Review summary

Stage 5 found **15 issues** across the planning documentation set:

| Severity | Count | Stage 5A status |
| --- | ---: | --- |
| High | 4 | All resolved |
| Medium | 3 | All resolved |
| Low | 8 | All resolved |

The corrections preserve D-01 through D-17 and the approved MVP scope. They strengthen API-to-UI mapping, transaction correctness, RBAC visibility, serverless email behavior, booking completion, near-departure hold behavior, and test coverage.

A decision-changing alternative was avoided. In particular, the departure-before-deadline finding was resolved by preserving D-02: a pending booking cannot be confirmed after departure, but the seat is still released only at `holdExpiresAt`.

Validation changed as expected because two minimal admin read operations were added to `docs/api.yaml`:

| Check | Baseline | After Stage 5A |
| --- | --- | --- |
| Stage 3C consistency check | `ok: true` | `ok: true` |
| Stage 4 consistency check | `ok: true` | `ok: true` |
| OpenAPI validation | Valid 3.0.3 | Valid 3.0.3 |
| Paths | 21 | 22 |
| Operations | 24 | 26 |
| Schemas | 32 | 32 |
| Refs | 142 | 150 |
| Bad refs | 0 | 0 |
| Duplicate operation IDs | 0 | 0 |

No lint, typecheck, or test commands were run because the repository has no package scripts or manifests. That remains an implementation-time quality gate under `AGENTS.md`, not a documentation blocker.

## 2. Issues found by severity and resolution status

### 2.1 High severity

| ID | Finding and original references | Status | Resolution and affected documents |
| --- | --- | --- | --- |
| H-1 | Admin/operator trip visibility was required but not exposed by the API. References: `docs/requirements.md` §2/FR-8/§5; `docs/domain-and-rules.md` §1/§5; `docs/architecture.md` §1/§3/§4; `docs/api.yaml` `GET /trips`; `docs/ui-spec.md` §3.3/§6.1/§6.2/§7.1/§7.6; `docs/testing.md` §12. | **Resolved** | Existing `GET /trips` now supports role-scoped listing: anonymous/passenger calls keep bookable-only public search with required filters; Operators omit filters to list own trips; Admins omit filters to list all trips. No new product capability was added. Updated `docs/api.yaml`, `docs/architecture.md`, `docs/requirements.md`, `docs/domain-and-rules.md`, `docs/ui-spec.md`, and `docs/testing.md`. |
| H-2 | No admin read endpoints for users or operators, but management UI required IDs. References: `docs/ui-spec.md` §3.4/§7.2/§7.5; `docs/api.yaml` `/admin/operators` and `/admin/users/{userId}`; `docs/architecture.md` §1. | **Resolved** | Added minimal admin-only `GET /admin/operators` and `GET /admin/users` returning existing `Operator`/`User` schemas with `401`/`403` responses. Updated `docs/api.yaml`, `docs/architecture.md`, `docs/requirements.md`, `docs/ui-spec.md`, and `docs/testing.md`. `docs/decision-log.md` records the Stage 5A alignment without changing D-01/D-09. |
| H-3 | Operator/user `active` toggles could desynchronize. References: `docs/architecture.md` §2/§4; `docs/api.yaml` `PATCH /admin/operators/{operatorId}`, `PATCH /admin/users/{userId}`, and active request schemas; `docs/requirements.md` FR-7; `docs/domain-and-rules.md` §8; `docs/decision-log.md` D-15. | **Resolved** | Both PATCH operations now state that changing `active` atomically updates the linked user/operator flag and invalidates active sessions. Request schema descriptions, architecture boundaries, domain edge cases, UI deactivation copy, and tests were aligned. Updated `docs/api.yaml`, `docs/architecture.md`, `docs/requirements.md`, `docs/domain-and-rules.md`, `docs/ui-spec.md`, `docs/testing.md`, and `docs/decision-log.md`. |
| H-4 | Idempotency check was specified outside the booking transaction. References: `docs/architecture.md` §5; `docs/api.yaml` `POST /bookings` and `IdempotencyKey`; `docs/requirements.md` FR-4; `docs/domain-and-rules.md` §4; `docs/testing.md` §8. | **Resolved** | Booking creation now places idempotency lookup/creation, seat claim, and booking insert in one transaction, with the unique index described as a backstop that resolves to the original booking or `IDEMPOTENCY_CONFLICT`. Updated `docs/architecture.md`, `docs/api.yaml`, `docs/requirements.md`, `docs/domain-and-rules.md`, and `docs/testing.md`. |

### 2.2 Medium severity

| ID | Finding and original references | Status | Resolution and affected documents |
| --- | --- | --- | --- |
| M-1 | Email side effect was ordered after the HTTP response, contradicting §5 and Vercel serverless constraints. References: `docs/architecture.md` §1/§5; `docs/api.yaml` payment confirm description; `docs/requirements.md` FR-11; `docs/decision-log.md` D-08. | **Resolved** | Request flow and payment confirmation now state that the Resend request is initiated after commit and before the confirmation response is returned; bounded failure logging does not block the response or change truth. Updated `docs/architecture.md`, `docs/api.yaml`, `docs/requirements.md`, `docs/domain-and-rules.md`, `docs/ui-spec.md`, `docs/testing.md`, and `docs/decision-log.md`. |
| M-2 | `confirmed → completed` had no documented trigger. References: `docs/domain-and-rules.md` §5; `docs/api.yaml` `BookingStatus`/`completedAt`; `docs/architecture.md` §2/§5/cron endpoint; `docs/testing.md` §3.2/§4.1/§9/§14. | **Resolved** | The same lazy-read/Vercel Cron pass now idempotently derives `confirmed → completed` from server-side trip completion and sets `completedAt`. Added lifecycle and deployment tests. Updated `docs/domain-and-rules.md`, `docs/api.yaml`, `docs/architecture.md`, `docs/requirements.md`, `docs/ui-spec.md`, `docs/testing.md`, and `docs/decision-log.md`. |
| M-3 | Departure-before-deadline hold rule conflicted with the 10-minute deadline rule. References: `docs/domain-and-rules.md` §8/§4; `docs/architecture.md` §5; `docs/api.yaml` cron description; `docs/decision-log.md` D-02. | **Resolved without changing D-02** | A pending booking is no longer confirmable once departure has passed, but the hold is not released early; D-02 continues to control release at `holdExpiresAt`. Added near-departure API, UI, and test mappings. Updated `docs/domain-and-rules.md`, `docs/architecture.md`, `docs/api.yaml`, `docs/requirements.md`, `docs/ui-spec.md`, `docs/testing.md`, and `docs/decision-log.md`. |

### 2.3 Low severity

| ID | Finding and original references | Status | Resolution and affected documents |
| --- | --- | --- | --- |
| L-1 | `GET /stations` `activeOnly` was not mapped in UI/tests. References: `docs/ui-spec.md` §4.3/§7.3; `docs/api.yaml` `GET /stations`; `docs/testing.md` §5.2. | **Resolved** | API parameter description now states that `false` includes inactive stations; UI maps public default `true` and admin `activeOnly=false`; test coverage added. Updated `docs/api.yaml`, `docs/ui-spec.md`, and `docs/testing.md`. |
| L-2 | UI claimed proactive suppression for deactivated-operator bookability. References: `docs/ui-spec.md` §4.2/§10.4; `docs/api.yaml` `TripDetail`. | **Resolved** | Proactive suppression is limited to client-visible `status`/departure cases. Deactivated-operator trips are handled reactively on `TRIP_NOT_BOOKABLE`, with backend recheck authoritative. Updated `docs/ui-spec.md` and `docs/testing.md`. |
| L-3 | Login from “Log in to book” lost trip context. References: `docs/ui-spec.md` §10.3/§4.2/§10.4. | **Resolved** | Auth reached from “Log in to book” now returns to the originating trip detail as a safe intended destination. Updated `docs/ui-spec.md` and `docs/testing.md`. |
| L-4 | Frontend workflow coverage level was ambiguous. References: `docs/testing.md` §1/§2/§11.1. | **Resolved** | §11 now states that scenarios must be covered at component or browser level, with browser E2E used when tooling exists. Updated `docs/testing.md`. |
| L-5 | No explicit email-recipient/session assertion. References: `docs/testing.md` §10/§14; `docs/domain-and-rules.md` §6; `docs/decision-log.md` D-06. | **Resolved** | Email tests now assert that the recipient is the authenticated passenger's session email and that client-supplied recipient/email fields are not accepted. Updated `docs/testing.md`. |
| L-6 | Deployment verification did not confirm scheduled Vercel Cron configuration. References: `docs/testing.md` §12; `docs/architecture.md` §1; `docs/decision-log.md` D-17. | **Resolved** | Deployment checks now verify that Vercel cron configuration exists and invokes the secret-protected endpoint, in addition to endpoint protection and effect. Updated `docs/testing.md`. |
| L-7 | Bootstrap variables were described as permanently required. References: `docs/architecture.md` §1; `docs/testing.md` §12; `docs/decision-log.md` D-01. | **Resolved** | Bootstrap variables are now required only when no admin exists and may be absent/ignored afterward. Updated `docs/requirements.md`, `docs/architecture.md`, `docs/testing.md`, and `docs/decision-log.md`. |
| L-8 | `pricePerSeatTaka` snapshot wording was ambiguous. References: `docs/api.yaml` `Booking.pricePerSeatTaka` and `UpdateTripRequest`; `docs/domain-and-rules.md` §3. | **Resolved** | Schema description now states that the value is a snapshot of the trip price at booking creation and immutable thereafter; test decision mapping was aligned. Updated `docs/api.yaml` and `docs/testing.md`. |

## 3. Recommended corrections — applied

All 15 recommended corrections were applied as decision-neutral documentation or API-contract clarifications:

1. H-1: role-scoped existing `GET /trips` without weakening public search.
2. H-2: added minimal admin user/operator list operations.
3. H-3: documented atomic linked `active` updates and session invalidation.
4. H-4: moved idempotency into the booking transaction.
5. M-1: moved the Resend request before the confirmation response in serverless execution.
6. M-2: documented and tested lazy/cron completion derivation.
7. M-3: preserved D-02 by rejecting post-departure confirmation without early release.
8. L-1: mapped `activeOnly=false` in UI and tests.
9. L-2: made deactivated-operator booking suppression reactive.
10. L-3: preserved trip detail as the return destination for “Log in to book.”
11. L-4: clarified component-versus-E2E coverage.
12. L-5: added the email-recipient/session assertion.
13. L-6: added scheduled Vercel Cron configuration verification.
14. L-7: made bootstrap environment variables conditional on no existing admin.
15. L-8: corrected the price-snapshot description.

No new product functionality, application code, dependency, package file, or script was introduced.

## 4. Cross-document consistency results

| Review area | Result after Stage 5A | Notes |
| --- | --- | --- |
| Conflicting requirements/business rules/technical decisions | Consistent | H-1, H-3, M-3, L-7, and L-8 resolved; D-01–D-17 unchanged. |
| API-to-UI workflows | Consistent | Every described UI workflow now maps to an API operation, including role-scoped trip lists, admin user/operator lists, station inactive reads, and reactive `TRIP_NOT_BOOKABLE` handling. |
| Authentication, authorization, RBAC | Consistent | Role-scoped list visibility, admin list reads, atomic deactivation, ownership checks, CSRF, no client role, no client payment status, and cron-secret protection are aligned. |
| Booking, seat reservation, concurrency, hold expiration | Consistent | Transactional idempotency, conditional seat claim, 100-seat cap, one seat/booking/ticket, distinct seats for same-trip tickets, deadline expiry, and near-departure behavior are aligned. |
| Simulated payment and email confirmation | Consistent | No client status/amount/currency/paid flag; `unpaid`/`paid` only; one ticket on first confirmation; Resend only; pre-response request initiation; bounded retries; failure does not change truth; no manual resend. |
| MongoDB transactions and Vercel serverless compatibility | Consistent | Atlas replica-set transactions, connection reuse, no persistent sweeper, transactional idempotency, pre-response email request, and Vercel Cron verification are aligned. |
| Missing critical test scenarios | Covered | Added/aligned tests for role-scoped trip and admin list reads, atomic deactivation, concurrent idempotency, completion derivation, near-departure holds, email recipient/timing, frontend coverage levels, cron configuration, and conditional bootstrap variables. |
| Accidental out-of-scope features | No issue found | Cancellation, refunds, waitlists, overbooking, guest checkout, third-party passenger names, real payment gateway/webhooks, manual email resend, SMS/push, admin trip CRUD, operator bus CRUD, reassignment, seat classes, and analytics appear only as exclusions, historical notes, or negative tests. |
| Broken references | Passed | `validate.js` reports `badRefs: []`; `check-refs.js` reports `refs=150 bad=0`. |
| Duplicate operation IDs | Passed | 26 operation IDs, `duplicateOperationIds: []`. |
| Enum consistency | Passed | Booking `pending_payment`, `confirmed`, `expired`, `completed`; trip `scheduled`, `departed`, `completed`; seat `available`, `held`, `ticketed`; currency `BDT`. |
| Structural/OpenAPI validation | Passed | OpenAPI 3.0.3 valid; 22 paths, 26 operations, 32 schemas, 150 refs; Stage 3C and Stage 4 checks both `ok: true`. |
| Quality gates | Not runnable yet | No package scripts, lint commands, typecheck commands, or test commands exist in the repository. |

## 5. Implementation readiness assessment

**Ready for implementation as documented.**

All Stage 5 blockers are resolved:

- H-1 and H-2: every documented UI workflow has a backing API operation.
- H-3: deactivation/reactivation now has one linked, session-invalidating invariant.
- H-4: concurrent idempotent booking retries now have documented atomic behavior.
- M-1 through M-3: email sequencing, booking completion, and near-departure holds are consistent with D-02, D-08, D-16, and D-17.
- L-1 through L-8: remaining documentation, UI, test, and wording gaps are closed.

**Remaining blockers:** none at the design-documentation level.

Implementation must still establish real package scripts and run lint, strict typecheck, and automated tests required by `AGENTS.md`. Those are not currently runnable because the repository intentionally contains no application code, package files, or dependencies.
