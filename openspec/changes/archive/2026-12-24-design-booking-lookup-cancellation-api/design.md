## Context

`T-044-01` covers `SCR-BKG-06/07/08` and `UC-14/15`. API Design §§6.1/7.2 already define `BKG-04` and `S2S-03/04/05/06`. `BKG-04` uses Customer ownership or a matching checkout grant and returns a ticket summary. The archived #43 ticket capability persists QR tokens and provides reusable presentation for `SCR-BKG-07`. Database Design §2.5 describes `booking_lookup_challenges` and cancellation state. Core owns both. Notification already names the `booking_lookup_otp` template and its renderer and payload contract remain to be specified in #44.

## Goals / Non-Goals

**Goals**

Publish a versioned contract for the public operations and the internal OTP envelope before the five implementation changes. Give Web, Core, Notification and Payment a shared definition of permissions, state transitions, retries and client-visible errors.

**Non-Goals**

Runtime implementation, migration files, generated service OpenAPI and UI are downstream work. Admin-specific authorization and reason entry, QR check-in UI and partial cancellation remain outside `T-044-01`. This design records the shared lock and cancellation rules for those future consumers.

## Decisions

### Approved operation map

Paths are relative to `/api/v1`. The IDs, request fields and responses below follow the approved API Design supplement.

| Operation | Success contract | Validation and response decisions |
| --- | --- | --- |
| `BKG-09 POST /booking-lookup` | Request `{ bookingCode }`. `200` with movie title, cinema name, scheduled start and booking status. | Validate a trimmed string against the persisted code format and length. `404` for an unknown code. No booking ID, contact, line items or QR in the public result. |
| `BKG-10 POST /booking-lookup/challenges` | Request `{ bookingCode }`. `202` with opaque `challengeId`, OTP expiry and resend time once Core has queued an OTP email intent. | Deliver only to the stored booking email. No supplied recipient and no full email in the response. `404` for unknown resources. `429` with `Retry-After` for resend or send limits. |
| `BKG-11 POST /booking-lookup/challenges/verify` | Request `{ challengeId, otp }`. `200` with `{ bookingId, bookingAccessToken, expiresAt }`. | OTP is exactly six digits represented as a string. Use one safe error for invalid, expired, used or replaced proof. Return `429` with `Retry-After` at the attempt limit. |
| `BKG-12 GET /bookings/{bookingId}/detail` | `200` with booking reference/status, showtime format and stored duration, retained seat types and line prices, concessions, masked recipient name/email, ticket detail, cancellation eligibility and refund status. | Check Customer ownership, current booking OTP proof or a live checkout grant matching the confirmed Guest booking. Return `qrPayload` only for `valid` tickets on confirmed bookings. |
| `BKG-13 POST /bookings/{bookingId}/cancel` | `Idempotency-Key` and whole-booking confirmation. `200` with booking status `cancelled` and current refund status. | Core rechecks permissions and G-07. Return a stable `409` for policy or state conflicts, and a separate idempotency conflict for a changed request under an existing binding. The same authorized intent returns the current outcome without a second obligation. |

Use the existing error envelope, strict request schemas, `422 VALIDATION_ERROR` for invalid input where applicable, and `404` for missing or outside-scope booking resources. Use existing authentication errors for invalid account credentials and wrong roles as applicable. Confirm final error codes in the reviewable contract. Mark booking/auth responses `Cache-Control: no-store` and keep codes, proof, grants and QR values out of URLs and logs (API Design §§2.1 and 6.1, SEC-03/08).

### Booking-scoped authorization and OTP

- Keep code lookup separate from `BKG-04`. Account ownership and an explicit code-path `X-Booking-Access` are distinct authorization paths. No valid credential means no authorized response. An invalid proof must not fall through to a different path implicitly. Document how the SPA selects the account or code path when a signed-in Customer uses the lookup form.
- FR-06 supports accountless checkout, FR-08 requires QR delivery by email, and FR-09 with SEC-03/08 protects sensitive lookup data. BR-102 applies OTP to the code path and `SCR-BKG-07` accepts an authorized checkout. Allow the matching live checkout grant to read detail and valid QR for the confirmed Guest booking with no grant extension. On expiry or missing access, use code lookup and OTP. Guest cancellation always requires OTP. The team approved this access rule for the supplement.
- Use Database Design §2.5 and Architecture §6.3 for challenge binding, single-use redemption, a server-keyed OTP digest, an independent 10-minute grant and in-memory SPA storage. Core owns the five-failure rolling 10-minute budget across replacements, 60-second resend cooldown, five sends per rolling hour and IP limits under BR-103. Use Core DB time at expiry equality. Serialize issuance and redemption by booking.
- Define the typed `booking_lookup_otp` data for `S2S-06`. Persist the challenge and encrypted email intent together. Use a distinct delivery ID per accepted issuance, reuse it on transport retries and set `sendBefore` to OTP expiry. A transport acknowledgement means the job was queued. Superseded proof stays unusable even when an older email arrives later.
- Reuse ticket IDs and QR values issued by #43. A Couple selection produces one ticket with both seat labels under DEC-07. Keep `BKG-04` ticket summary and payment behavior compatible, and keep contact fields on the new detail projection within its mask policy.

### Cancellation transaction and refund

- Use the existing Architecture §6.3 `POST /bookings/{bookingId}/cancel` contract and Database Design §5.2 lock order `showtimes → bookings → showtime_seats → tickets`. Recheck confirmed booking, `on_sale`, database time strictly before start and zero checked-in tickets under those locks. Keep the shared cancellation domain boundary available to the authorized Admin flow under BR-93.
- Commit whole-booking cancellation, ticket invalidation, seat release, cancellation audit metadata and one refund obligation in Core. Preserve the retained price and concession snapshot for detail display. Publish seat availability after commit. Scope replay to the authorized actor and booking and bind the operation to the confirming payment.
- Use `payment_compensation.required` with `kind: refund`, `reason: user_cancellation` and the verified full amount of the confirming payment. Reuse `S2S-03/04` and `payment_compensation_result` over `S2S-05`. Core exposes `refundStatus` as `none`, `required` or `completed`. An uncertain or retryable Payment outcome preserves `required`. Verified completion updates refund status independently from the already cancelled booking (BR-40/42, DEC-10, PC-02/04).

## Risks / Trade-offs

- An expired or cross-booking credential can leave stale detail in the browser. Define safe 404 recovery and clear private ticket state when authorization is lost rather than using an older snapshot for QR display.
- An OTP email can arrive out of order. The current challenge and grant lifecycle in Core remains authoritative.
- A retry can race check-in or a second cancellation. Publish the lock order, time boundary and replay outcomes as contract examples so the later changes use the same expectations.
- Contract verification in this change covers the endpoint matrix, payload examples, permissions and state transitions. Runtime unit tests (QA-01), API integration with isolated databases (QA-02), components (QA-03) and Compose E2E belong to the five implementation changes. Carry forward expired/replaced proof, wrong-booking grants, repeated cancel, cancellation versus check-in, and pending versus completed refund scenarios.

## Migration Plan

Apply the reviewed documentation supplement to `doc/api-design.md` and map it to the OpenSpec delta before feature work. Runtime migrations and OpenAPI generation follow in the changes that implement the approved operations.

| Downstream task | Verification to carry forward |
| --- | --- |
| T-044-02 | Unit and isolated API integration tests for summary allowlist, wrong-booking grant, used/expired proof, resend/attempt budgets across replacement and OTP delivery on Compose with Mailpit. |
| T-044-03 | Unit and isolated Core integration tests for G-07, cancellation audit and rollback, replay, cancellation versus check-in, and one durable refund obligation. |
| T-044-04 | Isolated Core and Payment integration tests for the same operation ID across retries, late/mismatched evidence, outstanding refund and verified completion. |
| T-044-05 | Component and browser tests for code lookup, authorized ticket detail, lost proof and QR suppression at supported viewports. |
| T-044-06 | Component and browser tests for whole-booking confirmation, duplicate submissions, conflict recovery, and required versus completed refund. |

## Approval and handoff

The team approved API Design §§6.6 and 11.9 and the Guest QR access rule, as confirmed by the user in the change discussion. Use the API Design supplement as the contract for the downstream changes.

The user approved the follow-up UI audit. `BKG-12` derives the showtime duration from the stored interval, includes the retained seat type with each price, and returns only masked recipient fields. Under BR-40, the UI displays the locked `totalVnd` for a whole-booking refund because Core verifies that this equals the confirming payment. The refund badge follows `refundStatus`.

| Issue task | Downstream change | Contract boundary |
| --- | --- | --- |
| T-044-02 | `add-booking-lookup-authorization` | `BKG-09/10/11`, authorized `BKG-12` and the OTP template on `S2S-06`. |
| T-044-03 | `add-whole-booking-cancellation` | `BKG-13`, ticket invalidation, seat release and atomic refund obligation. |
| T-044-04 | `add-booking-refund-coordination` | Refund execution and verified completion through `S2S-03/04/05`. |
| T-044-05 | `add-booking-lookup-and-detail-ui` | `SCR-BKG-06/07` via `BKG-09..12`, reusing #43 ticket presentation. |
| T-044-06 | `add-booking-cancellation-ui` | `SCR-BKG-08` via `BKG-13` and refund state from `BKG-12`. |

### Frontend acceptance from the screen audit

- `T-044-05` / `SCR-BKG-06` covers code entry, safe not-found feedback, the limited successful summary, email OTP entry, resend cooldown, expiry, and recovery after lost booking proof. The code path opens detail only after verification.
- `T-044-05` / `SCR-BKG-07` renders the booked format and duration, retained seat and concession prices, masked recipient, and actual API booking and ticket identifiers, including their existing long formats. The refresh action rereads `BKG-12` with current authority. A valid Couple ticket displays one QR for both seats. Cancelled tickets retain their readable ID and omit the QR.
- `T-044-06` / `SCR-BKG-08` opens as a dialog from eligible detail with owner or current OTP authorization. It shows the complete booking, affected seats and combos, ticket invalidation and the full simulated refund amount before explicit confirmation. A Guest using checkout authority must verify OTP before confirming. After cancellation, refresh `SCR-BKG-07` and distinguish `required` from verified `completed` independently of booking cancellation.
