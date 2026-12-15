# UI State Analysis — Cinema Ticket Booking System

Deliverable for [UX-03 — UI State Analysis](https://github.com/hungnguyendz9913/CinemaBookingSystem/issues/9).

## 1. Sources, scope, and notation

**Sources:** [Software Requirements](requirement.md),
[State Analysis](state-models.md), [Business Processes](business-processes.md),
and [Screen Specification](screen-specification.md).
The requirements establish FR-03 through FR-10, FR-14 through FR-18,
SEC-01 through SEC-08, and UI-02/UI-04.

**Related analyses:** [Business Rules](business-rules.md) and
[Use Case Analysis](use-cases.md) define the policies and scenarios.
Screen identifiers follow Screen Specification; navigation follows
[Sitemap](sitemap.md), and presentation follows [Design System](design-system.md).

**UI state** means observable presentation and available actions. It does not add
database statuses or transitions. States can coexist: a confirmed booking may
have an email-delivery problem; a cancelled booking may still have an outstanding
refund. A form may retain loaded data while submitting or showing a field error.
The tables specify composable state families, not one global application enum.

All UI behavior proposed here is **Proposed UX**. A source rule marked Proposed
remains **Proposed upstream**. State names introduced by State Analysis retain
that document's **Proposed here** status. The 10-minute hold (BR-08) and
cancellation conditions (BR-38) are **Approved upstream**. Screen Specification
section 10 records the remaining source limitations.

### 1.1 Issue dependencies and their application

| Dependency specified in issue #9 | Source sections | Application in this document |
| --- | --- | --- |
| #5 - SA-02: State Analysis | [Shared guards](state-models.md#2-shared-guards-and-invariants), [Reservation lifecycle](state-models.md#3-seat-reservation-lifecycle), [Booking lifecycle](state-models.md#5-booking-lifecycle), [Payment lifecycle](state-models.md#6-payment-lifecycle), [Ticket lifecycle](state-models.md#7-ticket-lifecycle), [Concurrency scenarios](state-models.md#9-boundary-and-concurrency-scenarios) | Section 2 preserves the modeled state dimensions; sections 6-11 translate guards and transitions into visible feedback and permitted actions; section 13 checks boundary outcomes |
| #6 - SA-03: Business Process Analysis | [Process inventory](business-processes.md#2-process-inventory-and-responsibilities), [Cross-process exception review](business-processes.md#111-cross-process-exception-review), [Consistency findings](business-processes.md#13-unresolved-policies-and-consistency-findings) | The process-to-state matrix below ties each process to its screens, normal outcomes, and exceptional recovery paths |
| #8 - UX-02: Screen Inventory and Specification, preliminary version | [Screen specifications](screen-specification.md#4-public-screens), [Requirement coverage](screen-specification.md#9-requirement-and-use-case-coverage) | Screen IDs, responsibilities, actions, and scope are preserved; section 14 gives the state families and recovery destinations for all 37 screens |

### 1.2 Business-process traceability

| Source process | Related screens | State families and process outcomes |
| --- | --- | --- |
| [BP-01 - System configuration](business-processes.md#3-bp-01--system-configuration) | SCR-ADM-01 through SCR-ADM-12; SCR-OPS-01 through SCR-OPS-03 | COMMON and OPERATIONS: initial configuration, validation, saved changes, schedule/pricing conflicts |
| [BP-02 - Account registration and verification](business-processes.md#4-bp-02--account-registration-and-verification) | SCR-AUTH-01 through SCR-AUTH-03 | AUTH: accepted registration, unverified account, proof validation, verification result and permitted sign-in |
| [BP-03 - Customer booking](business-processes.md#5-bp-03--customer-booking) | SCR-PUB-01/02; SCR-BKG-01 through SCR-BKG-05; SCR-BKG-07 | SEAT, CHECKOUT, PAYMENT and BOOKING: owned hold, prefilled contact review, price lock, confirmation or recoverable exception |
| [BP-04 - Guest booking and lookup](business-processes.md#6-bp-04--guest-booking-and-lookup) | SCR-BKG-01 through SCR-BKG-07 | The same booking states, with Guest contact entry and validated booking-code authorization instead of required account access |
| [BP-05 - Showtime operation](business-processes.md#7-bp-05--showtime-operation) | SCR-OPS-01 through SCR-OPS-04 | OPERATIONS and ADMISSION: permitted lifecycle actions, time cutoffs, selected-showtime admission and denied transitions |
| [BP-06 - Payment, booking confirmation, and ticket issuance](business-processes.md#8-bp-06--payment-booking-confirmation-and-ticket-issuance) | SCR-BKG-04/05/07 | PAYMENT and BOOKING: unknown versus definitive attempt outcomes, verified booking confirmation, issued tickets, delivery failures and unused-success reversal |
| [BP-07 - Booking lookup, cancellation, and refund](business-processes.md#9-bp-07--booking-lookup-cancellation-and-refund) | SCR-BKG-06 through SCR-BKG-08 | BOOKING and PAYMENT: authorized lookup, eligible whole-booking cancellation, ticket invalidation and independent refund outcome |
| [BP-08 - Audience lists and ticket check-in](business-processes.md#10-bp-08--audience-lists-and-ticket-check-in) | SCR-OPS-01/03/04 | ADMISSION: valid first admission, duplicate/invalid scan, wrong context, cutoff, uncertain result and cancellation race |

## 2. Authoritative business dimensions

| Dimension / source | Values in the current source model | UI interpretation and limits |
| --- | --- | --- |
| Showtime Seat; BR-04, State Analysis section 4 | `available`, `held`, `booked` (Approved upstream) | Seat type, local selection, and hold ownership are separate display dimensions |
| Seat Reservation; State Analysis section 3 | `active`, `consumed`, `expired`, `released` (Proposed here conceptual names) | A local selection is not an active hold; released/replacement handling remains an unresolved source policy |
| Booking; BR-31, State Analysis section 5 | `pending`, `confirmed`, `expired`, `cancelled` (Approved upstream) | Booking statuses do not include `paid`, `failed`, `checked_in`, or `refunded` |
| Payment attempt; State Analysis section 6.1 | `pending`, `succeeded`, `failed` (Proposed here) | Timeout is unknown outcome, not authoritative failure; success alone does not confirm booking |
| Compensation; State Analysis section 6.2 | `none`, `required`, `completed` (Proposed here) | Refund/reversal is distinct from payment-attempt success; timeout cannot mark it completed |
| Ticket; State Analysis section 7 | `valid`, `checked_in`, `cancelled` (Proposed here) | Invalid QR is an input error; showtime cutoff changes admission eligibility without adding a Ticket status |
| Showtime; BR-54/55, State Analysis section 8 | `on_sale`, `started`, `completed` Required; `draft` → `on_sale` → `started` → `completed` Approved upstream | Scheduled start is a separate time guard, not an automatic status transition |

Core supplies authorized booking, hold, ticket, and admission results; Payment
is authoritative for its attempt/compensation results through the service contract.
Notification/email delivery is separate from ticket validity. The browser must
not infer a business commit from a click, local countdown, URL, HTTP timeout, or
stale cached value.

## 3. Shared feedback and interaction rules

- The interface displays Vietnamese UI messages with a clear outcome and next action. The English
  descriptions below specify meaning, not final localized copy. Messages must not
  leak private records, credentials, stack traces, or database/service internals.
- The interface differentiates initial load, background refresh, empty data, failed retrieval,
  invalid input, submitted action, success, and unknown outcome. A failed query is
  never replaced with a misleading empty list.
- Blocking errors remain beside the affected task; a transient toast is insufficient.
  Field errors are associated with controls, and focus moves to the error summary or first invalid
  field after submission. Safe inputs are preserved, and invalid data is never silently saved.
- Busy regions are marked and important outcomes are announced, using polite status updates for
  loading or success and appropriate assertive feedback for urgent errors. Countdown seconds and routine
  seat polls are not repeatedly announced, and states do not rely on color alone.
- Modal confirmation focuses its title or safe action, traps focus while open, and
  restores focus on close. Confirmation dialogs state the exact resource and consequences, and dialog dismissal
  does not submit a mutation. Logical focus is preserved after route transitions.
- Readable data is retained during refresh where appropriate, with stale data labelled and
  actions requiring freshness disabled until revalidated. Private data is cleared on logout or
  account/scope change, and one user's cached record is never displayed to another user.
- Repeated submit, scan, or payment activation is prevented while a request is in flight.
  This UI guard supplements server idempotency and concurrency control; it does
  not replace them. After unknown mutation outcomes, the current state is read before any retry.
- Loading and error feedback describe the interface state. The business model
  determines eligibility and authoritative outcomes independently of that feedback.

## 4. COMMON: shared states

These states apply according to the per-screen matrix in section 14. An initial
load is relevant to read screens; an empty state to a successful empty query;
validation/submission/saved states to screens with a mutation form.

| ID / state | Trigger / condition | Visible feedback | Allowed actions / recovery |
| --- | --- | --- | --- |
| COMMON-01 Ready/default | Authorized data is loaded or a local form is ready | Task heading, current data, clear primary action | Read/navigate; mutate only if role and current guards allow |
| COMMON-02 Initial loading | Route/read prerequisites are pending | Labelled skeleton/progress; reserve image/table space | Safe Back/navigation; dependent actions disabled until data arrives |
| COMMON-03 Refreshing | Existing authorized data is being refreshed | Keep data with subtle progress/freshness cue | Read data; defer conflicting actions until required revalidation |
| COMMON-04 Empty/no matches | Successful query returns no records | Distinguish first-use empty data from active-filter no matches | Clear filters, change page/filter, or use a permitted create/discovery action |
| COMMON-05 Read failure/offline | Read fails or connectivity is lost | Persistent safe error; previously loaded data labelled stale | Retry safe reads or navigate; no fabricated empty/success result |
| COMMON-06 Invalid form | Client/server validation rejects fields | Adjacent errors and summary; preserve safe values | Correct fields and resubmit; stored state remains unchanged |
| COMMON-07 Submitting | A validated mutation request is in progress | Busy action and specific progress label | Block duplicates; no automatic repeat after navigation/timeout |
| COMMON-08 Saved/success | Server confirms the intended mutation | Specific saved outcome and refreshed authoritative data | Continue/back; clear dirty state only after confirmed success |
| COMMON-09 Confirmation/unsaved edits | Destructive/lifecycle action or leaving dirty form | Resource/consequences or unsaved-edit warning | Explicit confirm/discard or safe cancel; a hold timer continues normally |
| COMMON-10 Stale/conflict | Resource changed, guard failed, or competing update won | Explain permitted conflict without exposing another user's data | Refetch; review latest state; resubmit only an eligible updated action |
| COMMON-11 Rate limited | Server rejects excessive sensitive requests, commonly 429 | Explain temporary limit and server-provided retry guidance when available | Disable immediate repeated submission; wait per response then retry; retain safe input |
| COMMON-12 Missing/inaccessible | Resource is absent or caller cannot access it under SEC-03 | Same safe not-found presentation; no ownership/cinema disclosure | Return to authorized list/home; do not probe related private records |
| COMMON-13 Unknown mutation outcome | Submission times out or response is lost without a verified result | State that completion is not yet known; retain stable attempt context | Re-read/reconcile before any repeat; no success or definitive-failure claim |

Validation, authentication, authorization, resource-access, conflict, and
service-failure outcomes have distinct feedback. In particular, a failed read
does not imply an empty result, and a lost response to a submitted action does
not prove that the action failed. This analysis describes those visible outcomes
without defining endpoint contracts or transport-level error handling.

## 5. AUTH: registration, verification, and access states

| ID / state | Trigger / authoritative condition | Feedback | Actions / recovery / source |
| --- | --- | --- | --- |
| AUTH-01 Registration rejected | Invalid registration fields | Safe field errors. Existing email gets the same general response as a new submission. | Correct input or wait on rate limiting. SCR-AUTH-02, BR-98 |
| AUTH-02 Verification pending | Generic accepted submission or pending invitation | Check-email guidance and 24-hour link validity. | Customer may resend under BR-98. Admin can resend a pending invitation under BR-100. |
| AUTH-03 Verifying | Link proof and new password submitted | Progress without claiming the account is verified. | Await the result of the single activation request. SCR-AUTH-03 |
| AUTH-04 Verified | Core consumes proof and sets verified password credential | Email verified or invitation accepted. | Sign in separately through SCR-AUTH-01. |
| AUTH-05 Verification rejected | Missing, unusable, expired, replaced or already-used proof | Safe message that the link is unusable. | Customer may request a replacement. Invitee contacts Admin. BR-98/100 |
| AUTH-06 Sign-in denied | Invalid credentials, unverified Customer, or ineligible account | Safe authentication error; appropriate verification guidance without unnecessary disclosure | Correct credentials or complete approved verification; never choose a more privileged role; [UC-08](use-cases.md#uc-08--sign-in-maintain-a-session-and-sign-out) |
| AUTH-07 Session recovery | Protected access requires the session to be checked | Brief session-check progress; private actions blocked | Resume the permitted view if the session remains valid; otherwise SCR-AUTH-01 with an authorized return destination; UC-08, SEC-01/02 |
| AUTH-08 Session ended/revoked | Logout, token reuse, lock, changed credentials, role/cluster changes or failed renewal | Session ended. Clear private data. | Reauthenticate if eligible. BR-101, SEC-02 |
| AUTH-09 Forbidden | Authenticated role lacks permission or scope | Access-denied view with permitted navigation | SCR-SYS-01; no automatic privilege escalation; private resource may instead require COMMON-12; SEC-03 |
| AUTH-10 Session operation rejected | A session operation is rejected under the security controls in UC-08 | Safe session-operation failure; no unverified success message | Offer permitted sign-in or public navigation; protected actions remain unavailable until access is verified; SEC-05 |
| AUTH-11 Password recovery | Reset request accepted or reset link submitted | Generic check-email guidance or safe invalid-link feedback | Submit a new password with an eligible proof, then sign in. Request a fresh link when expired; BR-110. |
| AUTH-12 Credential change | Current-password check, email confirmation pending, or successful update | Form feedback, pending mailbox confirmation, or session ended | Confirm both mailboxes for email change. After success clear private state and sign in again; BR-109, BR-111. |

Session recovery terminates after a definitive authentication or security rejection. Access-token expiry does not extend a
seat hold, transfer a Guest booking, or grant missing resource permissions.
Verification, profile edits and role/scope invalidation follow BR-98–BR-101.

## 6. SEAT: seat availability and selection states

Primary screen: SCR-BKG-01. Seat type (Regular/VIP/Couple) and availability must be
independently labelled. A Couple pair is one selectable unit. Holding or booking
the pair makes both physical seats unavailable together (BR-07/87).

| ID / state | Trigger / authoritative condition | Feedback | Actions / recovery / source |
| --- | --- | --- | --- |
| SEAT-01 Available | Latest state permits selection, showing is eligible | Seat/type label, available marker | Select unit locally; reserve only through Core; BR-01/02/05 |
| SEAT-02 Locally selected | User selects a candidate before accepted reservation | Selection marker explicitly distinct from an accepted hold | Change selection or request hold; no guaranteed-seat wording; Design System 8.1 |
| SEAT-03 Reservation pending | Hold request in flight | Progress on selected units; block checkout continuation | Await Core; do not submit competing duplicate holds; BR-03/61 |
| SEAT-04 Held by this attempt | Core accepted ownership and current hold remains valid | Accepted-hold marker, server deadline, summary | Continue or request allowed pre-payment selection revision; revalidate ownership; G-03 |
| SEAT-05 Held by another attempt | Server reports held without this attempt's ownership | Unavailable/held label and non-color marker | Cannot select; continue synchronization; no other customer's identity; BR-05/85 |
| SEAT-06 Booked | Server reports booked | Unavailable/booked marker | Cannot select; refresh/choose other units; BR-04/05 |
| SEAT-07 Invalid selection | Mixed showing, incomplete Couple unit, new isolated unit, or other selection guard fails | Identify the user's affected selection and explain the safe rule | Adjust selection; server evaluates final units/segments before acceptance; G-04, BR-06/07/14-17/85-88 |
| SEAT-08 Availability conflict | Another reservation/confirmation wins before this request commits | Remove false hold confirmation, announce changed availability | Refetch seats and select alternatives; never silently replace chosen seats; BR-05/61/80 |
| SEAT-09 Synchronization uncertain | Availability read fails or data is stale | Stale/offline banner; availability unverified until refreshed | Reconnect/reload and revalidate before a hold or continuation; BR-02 |
| SEAT-10 No eligible selection | No available units, no valid map, or showing not eligible | Distinguish sold-out/unavailable from missing-map error | Other showtime -> SCR-PUB-02/01, or safe read retry; no checkout bypass; G-02 |

An already isolated unit may be selected if the selection creates no new
isolated available unit. Validation compares the seating state before
and after the final selection; aisles, gaps, and row boundaries separate segments
(BR-14 through BR-17, BR-85 through BR-88). Single-seat bookings and pre-existing
isolated seats are not broadly prohibited. Local hints are provisional; Core makes the
acceptance decision.

## 7. CHECKOUT: hold, contact, pricing, and editability states

| ID / state | Trigger / authoritative condition | Feedback | Actions / recovery / source |
| --- | --- | --- | --- |
| CHECKOUT-01 Editable active attempt | Authorized valid hold; payment not yet initiated; showing eligible | Editable selection/contact/combos and authoritative summary | Navigate eligible earlier/later steps; no implied renewal; G-02/03/05 |
| CHECKOUT-02 Contact incomplete | Required Guest contact missing/invalid or Customer review incomplete | Adjacent errors and review prompt | Correct/review on SCR-BKG-03; payment disabled; BR-73/74 |
| CHECKOUT-03 Concessions empty | Successful catalog read has no available combos | Explain optional concessions are unavailable | Continue with no combos; distinguish from failed catalog read; BR-21 |
| CHECKOUT-04 Pricing unresolved | No match, ambiguous unresolved match, or invalid price data | Pricing problem; no guessed zero/first/lowest price or payable total | Stay on review; recheck after correction or select another showing; BR-81/82/83 |
| CHECKOUT-05 Locked contents | Core locks showtime/seats/combos/quantities/snapshot before first attempt | Read-only final contents and clear lock explanation | Check/pay/retry only within guards; Back cannot edit locked contents; BR-84 |
| CHECKOUT-06 Hold expired | Server deadline reached or hold lost eligibility | Expiry message, payment/continue disabled | Check any existing payment outcome, then start a new selection if desired; never revive this booking or extend hold; BR-08-12/63 |
| CHECKOUT-07 Showtime cutoff | Server reaches scheduled start or lifecycle no longer accepts booking | Showing no longer bookable; dependent actions disabled | Check outstanding result; choose another showing; stale `on_sale` does not override time; G-02, BR-56/72 |
| CHECKOUT-08 Revision rejected/uncertain | Pre-payment replacement selection fails or result is unknown | Do not claim either old or new seats are safely held | Read current reservation ownership before continuing; retention policy remains open; State Analysis SR-04 |
| CHECKOUT-09 Context unavailable | Direct link/reload lacks valid attempt authorization or prerequisites | Safe lookup/sign-in/start-over guidance without private data | Restore via approved proof/session; else SCR-BKG-06 or discovery; opaque IDs alone grant nothing |
| CHECKOUT-10 Combo unavailable before lock | Core rejects a selected combo that was archived before the first booking lock | Identify the unavailable combo and block payment | Remove or replace on SCR-BKG-02, then confirm the recalculated total in SCR-BKG-03; BR-108 |

The interface displays the server deadline; a countdown is advisory and is reconciled
after tab suspension/reload. The hold expires 10 minutes after successful creation
(BR-08). Refreshing or retrying payment does not extend it (BR-10). The hold is
valid only while server time is strictly before the deadline (BR-12). Browser
closure is not assumed to release a hold. Expiry processing must not free another
attempt's seats or a confirmed booking's seats; the UI reflects the current owner.

## 8. PAYMENT: attempts, uncertainty, and compensation

Primary screens: SCR-BKG-04/05; authorized status also appears in SCR-BKG-07,
SCR-BKG-08, and SCR-OPS-06 where allowed. All amount and attempt associations
are server-owned, and internal service credentials or provider payloads are never displayed.

| ID / state | Trigger / authoritative condition | Feedback | Actions / recovery / source |
| --- | --- | --- | --- |
| PAYMENT-01 Ready | G-01 through G-05 satisfied for locked booking | Exact VND total, simulation label, one primary payment action | Start one identified attempt; no real card fields; BR-28/84 |
| PAYMENT-02 Pending | Payment attempt has no authoritative terminal result | Processing/unresolved status, existing attempt retained | Check current outcome; prevent parallel duplicate payment; State Analysis PA-01 |
| PAYMENT-03 Unknown after transport failure | Timeout/lost response does not establish success/failure | Outcome not yet known; do not display definitive failure | Read/reconcile existing attempt and booking; do not blindly create a new charge; BR-35/65/77 |
| PAYMENT-04 Definitive failure, still eligible | Payment records failure; hold/showtime remain valid | Payment failed, seats still held only if revalidated; same expiry | New identified attempt allowed; original attempt remains failed, contents locked; PA-03, BR-64/84 |
| PAYMENT-05 Failure with no eligibility | Failure is authoritative but hold/showtime guard fails | Cannot retry this attempt/booking; expiry/cutoff context | New selection/showtime; do not restart failed payment with an expired hold; G-02/03 |
| PAYMENT-06 Success awaiting Core decision | Payment succeeds but Core confirmation not yet verified | Payment recorded; booking outcome being checked, no premature QR/success | Read Core result; no repeat payment; PA-02, G-06 |
| PAYMENT-07 Booking confirmed | Core verifies exact booking/amount, valid hold/showing, and unique confirming payment | Confirmed booking, reference, issued-ticket link | SCR-BKG-07; stop payment/expiry prompts for this confirmed booking; BK-02 |
| PAYMENT-08 Unused success / reversal outstanding | Core verifies that a successful attempt cannot confirm the booking, or a different payment already confirmed it | Separate booking outcome and outstanding reversal; no unsupported ticket | If Core verifies that the booking remains pending and eligible for a new identified attempt, return to SCR-BKG-04 with locked contents and the original deadline; otherwise show the authoritative booking result. Reversal status remains independent; BR-32/78/79/80, PC-03; State Analysis section 9 |
| PAYMENT-09 Cancellation refund outstanding | Valid cancellation creates obligation for confirming payment | Booking cancelled; full simulated refund required, not yet verified | Check status; no additional cancellation/refund action that duplicates obligation; BR-40/42, PC-02 |
| PAYMENT-10 Compensation completed | Payment verifies unique refund/reversal completion | State verified return and its reason separately from booking/ticket state | View the authorized booking result; after reversal of an unusable success, return to payment only if Core verifies a pending, eligible booking. Compensation completion alone does not authorize another attempt; PC-04, State Analysis section 9 |
| PAYMENT-11 Compensation request failed/unknown | Return request fails/times out without completion proof | Outstanding refund/reversal, completion unverified | Check current status. Automatic retries and operator reconciliation follow System Architecture §5.4. |
| PAYMENT-12 Conflicting or mismatched evidence | Wrong booking/amount or conflicting terminal notifications | Safe unresolved/verification feedback; no false confirmation | Server verifies legitimate association; preserve established booking and tickets; BR-32/77-80 |

**Recovery after an unusable successful payment:** Under
[State Analysis section 9](state-models.md#9-boundary-and-concurrency-scenarios)
and [BP-06](business-processes.md#8-bp-06--payment-booking-confirmation-and-ticket-issuance),
a payment for the wrong amount is rejected for confirmation and reversed, while
the booking may remain `pending` for a valid attempt until eligibility ends.
The result screen therefore offers a return to payment when Core verifies that
the new attempt is permitted under G-01, G-02, G-03, and G-05. The action creates a new
identified attempt for the same locked booking; it neither changes the historical
success of the unusable payment nor extends the original reservation deadline.

The recovery action is unavailable while the previous result is unknown or
confirmation is still being verified. It is also unavailable once the booking
is confirmed, expired, or cancelled. An additional success after another payment
has confirmed the booking preserves that confirmation and only requires reversal
of the unused payment.

The diagram describes **presentation transitions** for payment and booking
recovery, not additional persisted statuses. Refund/reversal progress is the
separate dimension represented by PAYMENT-08 through PAYMENT-11 and PC-02 through
PC-04. Returning to `Ready` does not clear an outstanding reversal or claim that
it is complete; completion of compensation does not itself make a booking eligible.

```mermaid
stateDiagram-v2
    [*] --> Ready
    Ready --> Processing: Start identified attempt
    Processing --> Unknown: Result not verifiable
    Unknown --> Processing: Authoritative attempt still pending
    Processing --> Failed: Verified failure
    Unknown --> Failed: Verified failure
    Processing --> AwaitingBooking: Verified payment success
    Unknown --> AwaitingBooking: Verified payment success
    AwaitingBooking --> Confirmed: Core confirms booking
    AwaitingBooking --> UnusedSuccess: Core rejects use of successful payment
    Failed --> Ready: Fresh eligibility permits new attempt
    Failed --> Ineligible: Hold or showtime invalid
    UnusedSuccess --> Ready: Core permits new attempt for pending eligible booking
    UnusedSuccess --> Confirmed: Another payment already confirmed booking
    UnusedSuccess --> Ineligible: Booking no longer eligible
    Confirmed --> [*]
    Ineligible --> [*]
```

## 9. BOOKING: lookup, tickets, cancellation, and email

| ID / state | Trigger / authoritative condition | Feedback | Actions / recovery / source |
| --- | --- | --- | --- |
| BOOKING-01 Lookup idle/submitting | Booking code being entered or checked | Labelled input and protected progress. A valid code opens the limited summary. | Request an email OTP for QR/cancellation. Keep credentials out of URL/telemetry. BR-102 |
| BOOKING-12 Booking OTP required | Summary is valid and caller requests QR or cancellation | Explain that the six-digit code goes to the booking email. | Enter code or resend after cooldown. An invalid or expired code shows safe feedback and the approved attempt limits. BR-103 |
| BOOKING-13 Booking authorization expired | Code-path authorization reaches 10 minutes or is lost | Remove QR and disable cancellation. | Return to SCR-BKG-06 and verify again. The booking remains unchanged. BR-103 |
| BOOKING-02 Lookup unavailable | Invalid/missing/inaccessible booking or rejected proof | Same safe unavailable result without owner/record disclosure | Correct code or use owned history; no probing hints; SEC-03/08, BR-67/70/91 |
| BOOKING-03 Pending | Core reports booking `pending` | Preparation/payment status and current eligibility | Continue only if guards hold; otherwise check result; no issued-ticket claim; BK-01 |
| BOOKING-04 Confirmed with valid tickets | Core confirms and returns authorized issued tickets | Booking reference, QR/seat identities, validity and delivery information | View tickets; cancellation only if G-07 holds; no duplicate issuance; BK-02, TK-01 |
| BOOKING-05 Email delivery problem | Booking/tickets exist but delivery fails or is unverified | Booking remains confirmed; distinguish delivery from ticket validity | View issued tickets; check exposed status; resend availability remains policy-dependent; BR-66 |
| BOOKING-06 Cancellation confirmation | Authorized caller requests eligible whole cancellation | All affected seats/combos, ticket invalidation and full refund consequence. SCR-OPS-06 also requires an Admin reason. | Confirm or dismiss. Core rechecks G-07 and the role on submit. BR-38–42/93 |
| BOOKING-07 Cancellation pending/unknown | Cancellation submitted; result not verified | Processing or unknown outcome; no false cancellation/refund success | Re-read booking/tickets; suppress duplicate action; COMMON-13 |
| BOOKING-08 Cancelled | Core verifies cancellation | Cancelled booking, unusable tickets, separate refund status | Read status; no restore/partial reuse/check-in; BK-04, TK-03 |
| BOOKING-09 Cancellation denied | Not confirmed, time cutoff, wrong status, prior check-in, or authorization fails | Permitted reason; no private details if unauthorized | Refresh detail; keep authoritative booking status; no override button; G-07 |
| BOOKING-10 Expired | Core reports pending booking lost hold/eligibility | Expired booking; no valid tickets issued for this attempt | New selection; inspect any payment/reversal separately; BK-03 |
| BOOKING-11 Ticket already used | Ticket is checked in | Clearly identify used/admitted ticket; booking need not change status | View information; no cancellation if any ticket checked in under policy; TK-02, G-07 |

Confirmed booking, consumed reservation, booked seats, and issued tickets must
remain consistent after a late expiry read or repeated payment event. Cancellation
releases booked seats and invalidates tickets; it does not reactivate a consumed
reservation. Refunded money does not revalidate a cancelled ticket. Confirmed bookings
preserve price snapshots rather than recomputing an old booking from current catalog prices.

## 10. ADMISSION: audience and check-in states

Primary screen: SCR-OPS-04. Only Staff/Manager in the assigned cluster may check
in; Admin is not implicitly allowed. The selected showtime is part of the request.

| ID / state | Trigger / authoritative condition | Feedback | Actions / recovery / source |
| --- | --- | --- | --- |
| ADMISSION-01 Ready | Audience context loaded; authorized scanner/input ready | Show selected movie/room/time prominently; next-scan prompt | Capture/submit one QR identity; G-01/G-08 |
| ADMISSION-02 QR input incomplete | No complete ticket QR identifier has been obtained | Ticket has not yet been submitted for validation; no admission result is shown | Obtain the ticket QR and try the scan again; this does not add a manual admission bypass or prescribe scanning hardware; UC-22 |
| ADMISSION-03 Verifying | Check-in request in flight | Busy scan result; prevent next duplicate submission | Await response; keep identity/context for reconciliation |
| ADMISSION-04 Admitted | Core commits the unique successful check-in | Distinct success, seat/ticket, time and permitted operator information; update audience row | Explicit next scan; never offer undo; TK-02, BR-46/48 |
| ADMISSION-05 Invalid QR | Malformed/unknown QR or no valid ticket association | Invalid/not-admitted result with no private lookup data | Scan correct ticket; no successful record; State Analysis section 7 |
| ADMISSION-06 Wrong showing/scope | Ticket fails selected-showtime or cluster/role guard | Safe wrong-context/access result; no unauthorized alternate details | Verify permitted showing or route holder appropriately; no override; BR-43-45/49 |
| ADMISSION-07 Duplicate scan | Ticket was already checked in | Already admitted, not a second success; show prior permitted result if supplied | Continue to next ticket; no second Check-in record; BR-48 |
| ADMISSION-08 Cancelled/ineligible ticket | Booking cancelled/not confirmed or ticket invalidated | Not admitted; safe eligibility reason | Inspect only permitted context; never reactivate ticket; BR-41/47 |
| ADMISSION-09 Showtime cutoff | Server time at/after scheduled start or lifecycle ineligible | Check-in closed even if stored status is stale `on_sale` | Stop scans for admission; choose eligible assigned showing if appropriate; G-08 |
| ADMISSION-10 Unknown outcome | Response lost after check-in submission | Outcome unknown, not failure/success | Read ticket/audience status before resubmission; recover existing admission without duplicating it; BR-48/80 |
| ADMISSION-11 Concurrent cancellation | Cancellation/check-in race resolves in Core | Render only the committed winner | If cancellation won, deny admission; if check-in won, show admission and deny cancellation; State Analysis section 9 |

Check-in feedback does not rely on a green/red flash alone; labelled result text
remains visible until the next scan action. Incomplete QR input is distinct from a
rejected ticket and does not create a Ticket status. Audience refresh preserves the
selected showtime and focus.

## 11. OPERATIONS: configuration and lifecycle states

| ID / state | Trigger / authoritative condition | Feedback | Actions / recovery / source |
| --- | --- | --- | --- |
| OPERATIONS-01 List ready/empty | Authorized filtered page loaded | Appropriate scope heading, filters, records or empty-state guidance | Read/page; permitted create/edit only; no scope expansion through filters |
| OPERATIONS-02 Editor invalid | Invalid fields, parent relation, role/cluster combination, or seat layout | Specific adjacent errors and retained edits | Correct and save; M may select only its own rooms; [UC-16](use-cases.md#uc-16--manage-cinema-clusters-rooms-and-seat-maps)-21, BR-58 |
| OPERATIONS-03 Configuration conflict | Overlapping showtime, protected live-show changes, unresolved pricing, a showtime blocking archive, or archived configuration blocking scheduling or sales opening | Explain rejected change and current authoritative data | Refetch and choose a permitted update. For a blocked archive, keep the resource active; BR-57/59/81-84/106 |
| OPERATIONS-04 Unsaved/saving/saved | Dirty editor, pending save, verified saved result | Unsaved warning, busy action, then server-confirmed result | Cancel safely, wait, or return to list; unknown save uses COMMON-13 |
| OPERATIONS-05 Lifecycle action available | Authorized M/A, server permits next transition | Current status and explicit open-sales/start/complete action | Confirm exact showing/consequence; submit once; SH-02/03/04 |
| OPERATIONS-06 Lifecycle action rejected | Stale lifecycle, time/dependency guard, unauthorized caller | Safe conflict/denial; current status after refetch | Refresh and review; no backwards transition or reopening completed show; BR-55-60 |
| OPERATIONS-07 Role/scope updated | Core accepts user role/cluster change | Confirm the assigned role/cluster and explain that existing sessions end. | Reissue a pending invitation for the current assignment when needed. BR-101 |

Staff's showtime views use list/detail loading and access states without offering
lifecycle/editor states. Manager booking views are read-only. Changes to movie,
room, layout, price, or combo configuration cannot silently alter historical
booking snapshots. No generic Delete action is implied by an editor state.

## 12. REPORT: report calculation and presentation states

| ID / state | Trigger / condition | Feedback | Actions / recovery / source |
| --- | --- | --- | --- |
| REPORT-01 Loading/recalculating | Valid authorized filters submitted | Busy chart/table region; retain old result only with its old filter labels | Wait/cancel navigation; do not present old metrics as the new filter result |
| REPORT-02 Ready | Server returns authorized metrics | Gross and net VND, completed and pending refunds, net tickets, and physical-seat occupancy with the local showtime period | Change permitted filters. Present chart and table equivalents. BR-89–90/94–97 |
| REPORT-03 Empty/zero | No qualifying showtime, zero capacity or no bookings | Explain empty results. Occupancy is unavailable at zero capacity and is 0% with positive capacity and zero booked seats. | Change filters. BR-97 |
| REPORT-04 Invalid/filter failure | Invalid period, denied scope, or retrieval failure | Field errors, safe denial, or retryable load error as appropriate | Correct filters or retry read; never substitute zero for service failure; [UC-23](use-cases.md#uc-23--view-revenue-ticket-sales-and-occupancy-reports) |

## 13. Boundary and concurrency acceptance scenarios

The following scenarios define the expected interface outcomes at business-rule
boundaries and under concurrent operations. Each outcome preserves the guards
and transitions of its referenced source model.

| Scenario / source | Expected observable result |
| --- | --- |
| Exactly at hold expiry; BR-12, G-03 | Continue/confirm cannot succeed on that hold; CHECKOUT-06, even if local timer lags |
| Refresh/payment retry before deadline; BR-10 | Original server deadline remains; no new 10-minute countdown |
| Two users reserve the same unit; BR-05/61 | Only accepted owner gets SEAT-04; loser gets conflict/refreshed map |
| Final selection creates a new isolated unit; BR-14-17/85-88 | Rejection explains rule; no false accepted-hold state; pre-existing isolated unit is not automatically prohibited |
| Old release arrives after a new hold; BR-09 | Current new ownership remains; UI cannot mark those seats available from stale old-hold data |
| Payment succeeds after expiry/start cutoff; BR-78/80 | No new booking confirmation/tickets; display expiry plus outstanding/verified reversal independently |
| Wrong amount succeeds for the correct booking while still eligible; BR-32/78, State Analysis section 9 | Reject confirmation and show the separate reversal status; if Core verifies a pending booking eligible for a new attempt, offer return to SCR-BKG-04 without changing locked contents or the original deadline |
| Payment belongs to another booking; BR-32 | Reject using it for this booking; preserve both bookings' legitimate payment associations and expose only the authorized result |
| Duplicate callback or second successful payment; BR-35/77/79 | Existing confirmation/tickets not duplicated; unused success gets its own reversal outcome |
| Confirmed booking followed by stale timer expiry; BK-02, SR-02 | Keep confirmed booking/booked seats; stop expired-hold messaging after authoritative confirmation |
| Cancellation races with check-in; G-07/G-08, BR-80 | Only committed winner succeeds; loser sees refreshed, consistent eligibility outcome |
| Two cancellation submissions; BR-42 | One cancellation/refund obligation; no doubled refund message |
| Two QR scans; BR-48 | One admission; subsequent scan is duplicate, never a second success |
| Start time reached while status stays on_sale; Business Rules 9.2 | Block reservation/payment/cancellation/check-in that require pre-start time; lifecycle status changes only through its defined transition |
| Showtime becomes started before scheduled time; SH-03 | Status guard blocks booking/payment/cancellation/check-in despite future scheduled time |
| Notification fails after ticket issuance; BR-66 | Confirmed booking and existing tickets remain; email problem is independent |
| Refund request times out; State Analysis 6.2 | Cancellation may be confirmed while refund remains required/unverified, not completed |
| Customer changes ID / M changes cluster filter; SEC-03 | No other user's private data or other cluster's results; safe denial/not-found as required |
| Logout or account switch during private view; SEC-02/08 | Private data cleared; new caller cannot reuse old cached view/proof |
| Deep link to payment without prerequisites; G-01-05 | No payment side effect; return to an authorized recoverable step |

## 14. Per-screen state applicability

Every listed screen also supports COMMON-01/02/05/12 where applicable, with
AUTH-07/08/09 on protected requests. Empty states apply to loaded collections,
not a nonexistent required record. Form screens include COMMON-06/07/08/09/13.
Rate-limited operations include COMMON-11. The table specifies the screen's
primary specialization and meaningful recovery destination.

| Screen ID | Additional states / important condition | Main recovery destination |
| --- | --- | --- |
| SCR-PUB-01 | COMMON empty, refreshing, search/filter validation | Clear filters or retry discovery |
| SCR-PUB-02 | COMMON missing movie/no-showtimes; CHECKOUT-07 | SCR-PUB-01 or another eligible showing |
| SCR-AUTH-01 | AUTH-06/07/09/10/11; COMMON validation/rate limit | Correct credentials, request/redeem a reset proof, SCR-AUTH-02, authorized home |
| SCR-AUTH-02 | AUTH-01/02; COMMON form/rate limit | Correct registration or follow verification instructions |
| SCR-AUTH-03 | AUTH-03/04/05 | SCR-AUTH-01 after verified result or safe guidance |
| SCR-ACC-01 | COMMON form/conflict; AUTH-08/12 | Correct permitted fields, confirm email change, or sign in again |
| SCR-ACC-02 | COMMON empty/filter/read; BOOKING status labels | SCR-PUB-01 or SCR-BKG-07 |
| SCR-BKG-01 | SEAT-01 through SEAT-10; CHECKOUT-01/06/07/08/09 | Revalidate/reselect or SCR-PUB-02 |
| SCR-BKG-02 | CHECKOUT-01/03/04/05/06/07/08/09/10; COMMON form | SCR-BKG-01/03 or authoritative result |
| SCR-BKG-03 | CHECKOUT-01/02/04/05/06/07/09/10; COMMON form | Correct review, SCR-BKG-02, or result/reselection |
| SCR-BKG-04 | PAYMENT-01 through PAYMENT-06/12; CHECKOUT locked/expiry | SCR-BKG-05 for the result; a new identified attempt requires Core-verified eligibility after definitive failure or verified unusable success |
| SCR-BKG-05 | PAYMENT-02 through PAYMENT-12; BOOKING-03/04/05/08/10; CHECKOUT-06/07/09 | Check outcome; SCR-BKG-04 for a Core-authorized new attempt; SCR-BKG-07 for booking details; SCR-BKG-01 for new seat selection or SCR-PUB-01 for another showtime when ineligible |
| SCR-BKG-06 | BOOKING-01/02/12; COMMON validation/rate limit | Correct the booking code, verify the email OTP to open SCR-BKG-07, or resend after cooldown. Signed-in Customers can use SCR-ACC-02. |
| SCR-BKG-07 | BOOKING-03 through BOOKING-11; BOOKING-13; PAYMENT compensation | Review details, open SCR-BKG-08 if eligible, or return to the originating list. If code-based authorization expires or is lost, hide the QR code, disable cancellation and return to SCR-BKG-06 for verification. |
| SCR-BKG-08 | BOOKING-06/07/08/09/13; PAYMENT-09/10/11 | Return to SCR-BKG-07 after rechecking the result. If code-based authorization expires or is lost, disable cancellation and verify again at SCR-BKG-06. Recheck any pending cancellation before retrying. |
| SCR-OPS-01 | OPERATIONS-01; COMMON filter/empty/access | Correct filters or authorized operational home |
| SCR-OPS-02 | OPERATIONS-02/03/04; COMMON form | Correct schedule or SCR-OPS-01/03 |
| SCR-OPS-03 | OPERATIONS-05/06; Staff read-only; showtime eligibility follows BR-56/72 | Refetch detail or SCR-OPS-01 |
| SCR-OPS-04 | ADMISSION-01 through ADMISSION-11; OPERATIONS-01 audience list; COMMON list feedback | Verify selected showtime/ticket; SCR-OPS-01/03 |
| SCR-OPS-05 | OPERATIONS-01; BOOKING statuses; M read-only | Filters/retry or SCR-OPS-06 |
| SCR-OPS-06 | BOOKING/PAYMENT outcomes; BOOKING-06–09 for the Admin-only cancellation with reason | Refresh authorized details after conflict or unknown result. Manager can view details only. |
| SCR-OPS-07 | REPORT-01 through REPORT-04 | Correct authorized filters or retry read |
| SCR-ADM-01 | OPERATIONS-01; COMMON empty/filter | SCR-ADM-02 if configuration is empty |
| SCR-ADM-02 | OPERATIONS-02/03/04 | Correct fields or SCR-ADM-01 |
| SCR-ADM-03 | OPERATIONS-01; COMMON invalid parent/empty | SCR-ADM-01 or SCR-ADM-04 |
| SCR-ADM-04 | OPERATIONS-02/03/04 | Correct room/parent or SCR-ADM-03 |
| SCR-ADM-05 | OPERATIONS-02/03/04; invalid pairing/layout | Correct map or SCR-ADM-03 |
| SCR-ADM-06 | OPERATIONS-01/02/04; COMMON entry form | Correct genre entry or retry list |
| SCR-ADM-07 | OPERATIONS-01; COMMON empty/filter | Clear filters or SCR-ADM-08 |
| SCR-ADM-08 | OPERATIONS-02/03/04 | Correct metadata or SCR-ADM-07 |
| SCR-ADM-09 | OPERATIONS-01/03; unresolved price configuration | Review configuration or SCR-ADM-10 |
| SCR-ADM-10 | OPERATIONS-02/03/04; pricing conflicts follow BR-81/82/83 | Correct approved pricing criteria or SCR-ADM-09 |
| SCR-ADM-11 | OPERATIONS-01; COMMON empty/filter | Clear filters or SCR-ADM-12 |
| SCR-ADM-12 | OPERATIONS-02/03/04 | Correct combo data or SCR-ADM-11 |
| SCR-ADM-13 | OPERATIONS-01; COMMON filter/access | Correct filters or SCR-ADM-14 |
| SCR-ADM-14 | OPERATIONS-02/04/07; AUTH session consequences | Correct role/cluster or SCR-ADM-13 |
| SCR-SYS-01 | COMMON-05/12; AUTH-07/08/09/10 | Safe Back, permitted home, sign-in, or safe read retry |

## 15. Coverage and relationships with user flows

| Issue #9 requirement | Defined coverage |
| --- | --- |
| Default/loading/empty/error/success/confirmation | COMMON family and per-screen matrix |
| Form validation | COMMON-06, AUTH forms, CHECKOUT-02/04, OPERATIONS-02/03, REPORT-04 |
| Unauthorized/forbidden | AUTH-07 through AUTH-10, COMMON-12, protected-screen rules |
| Seat availability | SEAT family, local-selection versus accepted-hold distinction |
| Reservation expiry | CHECKOUT-06/07; exact time-boundary and refresh scenarios |
| Payment success/failure | PAYMENT family with pending/unknown/confirmation distinction |
| Booking/cancellation | BOOKING family, independent compensation, concurrency scenarios |
| Invalid/duplicate check-in | ADMISSION family with authoritative once-only admission |
| Feedback/recovery for important screens | All 37 screens mapped in section 14 |
| Refinement during User Flow analysis | Completed cross-check against [doc/user-flows.md](user-flows.md#14-cross-check-against-screen-specification-and-ui-states) (issue #10) |

**User Flow cross-check status: Completed (2026-12-04).** This revision has been
compared with the `doc/user-flows.md` deliverable of issue #10 in
[User Flow Design section 14](user-flows.md#14-cross-check-against-screen-specification-and-ui-states),
and all six recovery scenarios below align without requiring state-model changes.

The completed comparison covered user actions and authorized recovery destinations,
including Guest authorization restoration, direct payment links, expired holds
with unresolved payments, a valid new attempt after an unusable successful payment,
outstanding compensation, and check-in recovery after a lost response. The screen
IDs and recovery destinations in section 14 form the shared reference for those
paths. Any additional paths identified during that comparison remain subject to
the existing upstream guards and transitions.

The [source limitations](screen-specification.md#10-upstream-limitations-affecting-screens)
record unspecified administrative commands, report formulas, and recovery
policies without selecting new solutions. They are not runtime UI states. Consequently, the OPERATIONS and REPORT families contain only observable
interface conditions. Issue #11 relates these conditions to requirement coverage;
issue #13 represents them in normal and exceptional-state wireframes.

## 16. Extension UI states (`EXT-01`–`EXT-04`)

| State ID | Affected Screen / Surface | Trigger | UI Behavior & Recovery |
| --- | --- | --- | --- |
| `EXT-SEAT-01` | `SCR-BKG-01` | WebSocket seat-sync channel connected | Subtle live-sync cue; incoming seat state updates patch display without resetting user's valid local selection or timer |
| `EXT-SEAT-02` | `SCR-BKG-01` | WebSocket disconnected or unstable | Non-blocking reconnect cue; automatically falls back to bounded REST polling (`AD-05`) until WS recovers |
| `EXT-PAY-01` | `SCR-BKG-04` | Configured VNPAY Sandbox selected | Show the locked total, hold deadline and sandbox redirect. Card inputs remain on the provider page. |
| `EXT-PAY-02` | `SCR-BKG-05` | Browser returned with the attempt outcome still unknown | Show `Đang xác minh thanh toán`. Refresh Core status. Enable another attempt only once Core confirms retry eligibility. |
| `EXT-AUTH-01` | `/auth/google/callback`, `SCR-AUTH-01`/`02` | Google OAuth processing or user cancels consent (`EXT-04`) | Shows loading state during callback validation; cancelled/failed consent returns safely to `SCR-AUTH-01` with clear Vietnamese error feedback |
| `EXT-AUTH-02` | `/auth/google/callback`, `SCR-AUTH-01`, `SCR-ACC-01` | Ineligible sign-in or link conflict | Offer generic local sign-in or retry guidance. A failed link leaves the signed-in profile intact. |
| `EXT-AUTH-03` | `SCR-ACC-01` | Verified Customer chooses to link Google | Prompt for password reauthentication, show consent progress and then confirmed linked status or a safe error. Booking history stays attached to the existing account. |
| `EXT-AI-01` | Storefront Assistant Drawer (`EXT-03`) | Drawer opened or request pending | Show Vietnamese suggestion prompts and loading feedback. Preserve keyboard navigation and Esc close. |
| `EXT-AI-02` | Storefront Assistant Drawer (`EXT-03`) | Rate limit, timeout, invalid output or unsupported intent | Offer normal movie/showtime filters and a safe retry-later message where appropriate. Core checkout remains usable. |
