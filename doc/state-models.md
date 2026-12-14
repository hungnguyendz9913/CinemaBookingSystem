# State Analysis — Cinema Ticket Booking System

Deliverable for [SA-02 — State Analysis](https://github.com/hungnguyendz9913/CinemaBookingSystem/issues/5).

## 1. Sources and modeling conventions

**Sources:** [Software Requirements](requirement.md),
[Business Rules](business-rules.md), [Domain Model](domain-model.md),
and [Actor Analysis](actor-analysis.md).
**Related scenarios:** [Use Case Analysis](use-cases.md), especially UC-10–UC-15,
UC-19, and UC-22.

This document models Seat Reservation, Showtime Seat, Booking, Payment, Ticket,
and Showtime. Physical Seat configuration is distinct from availability for a
particular showtime. It defines business states and guards, without prescribing
database enums, endpoints, locks, background jobs, or a distributed transaction.

- **Required** means a capability explicitly required upstream, such as simulated
  payment, QR tickets, cancellation under a policy, and showtime operations.
- **Approved upstream** means a policy labelled `[Approved]` in Business Rules
  (including the 10-minute hold, isolated-seat rules, cancellation/refund policy,
  showtime lifecycle, concurrency rules, and 1-ticket-per-Couple-unit cardinality).
- **Proposed here** marks state names or modeling details introduced to express
  the upstream behavior where no complete vocabulary is specified. These need
  team confirmation and do not become lecturer requirements.
- A transition is permitted only if its trigger, authorization, and guards all
  hold. Any unlisted transition is disallowed in this model. An idempotent repeat
  returns the existing result without repeating its effects; it is not a reverse
  transition. Rejected requests preserve existing valid state unless independent
  expiry processing is due.
- Mermaid `[*]` denotes creation or the end of a modeled lifecycle, not deletion
  of historical records. Separate objects may have different lifecycle lengths.
- At a time boundary, server time is authoritative. Availability and eligibility
  must be checked at the state change, even if a stored status or displayed page
  has not yet caught up with elapsed time.

## 2. Shared guards and invariants

| Guard | Definition | Source / status |
| --- | --- | --- |
| G-01 — Authorized caller | Correct authenticated role/scope, ownership or operation-specific booking authorization. Code-path QR and cancellation require current booking-scoped proof under BR-102/103. Authenticate service events separately. | SEC-03/07, BR-37/45/52/58/67/69–70/102–103 |
| G-02 — Showtime accepts booking | Status is `on_sale` and server time is strictly before scheduled start | BR-56; Approved upstream |
| G-03 — Reservation valid | Reservation is active, still owns every selected seat, and server time is strictly before its expiry timestamp | BR-05, BR-08–BR-12, BR-32; Approved upstream; `active` is Proposed here |
| G-04 — Selection valid | Seats belong to one showtime, Couple units are complete, and the final selection creates no new isolated selectable units within seating segments | BR-06–BR-07, BR-14–BR-17, BR-85–BR-88; Approved upstream |
| G-05 — Booking ready for payment | Required contact information is entered/reviewed, configured pricing resolves, and contents/prices are locked before the first payment attempt | BR-20–BR-22, BR-73–BR-74 Required; BR-23, BR-81–BR-84 Approved upstream |
| G-06 — Confirmation valid | Booking is `pending`; payment succeeded for this exact locked booking and amount; G-02 and G-03 hold; no other payment has confirmed it | BR-32, BR-80; Approved upstream |
| G-07 — Cancellation eligible | Booking is `confirmed`, showtime is `on_sale`, server time is before scheduled start, and none of its tickets is checked in | BR-38; Approved upstream |
| G-08 — Check-in eligible | Ticket belongs to a confirmed, non-cancelled booking and the selected showtime; unused ticket, authorized Staff/Manager in that cluster, `on_sale`, and before scheduled start | BR-43–BR-45 Required; BR-47–BR-49 Approved upstream |

The following invariants apply throughout the model:

1. Each Showtime Seat is available, held by one active reservation, or booked
   by one confirmed booking. It cannot be held/booked by competing owners.
   Couple seats are held, booked, and released together (BR-05/07/87).
2. A booking refers to one showtime. Every selected/reserved Showtime Seat belongs
   to that showtime and its assigned room (Domain Model section 3).
3. A booking has at most one active reservation and at most one confirming
   payment. Historical reservation/payment attempts are distinct objects
   (Domain Model; BR-32/79).
4. Payment retry and page refresh do not extend a hold. After payment initiation,
   retries use the same locked contents and prices (BR-10/84).
5. Tickets are issued only for confirmed bookings. Email failure changes delivery
   outcome, not booking or ticket validity (BR-29/66).
6. Booking confirmation, expiry, and showtime eligibility changes are serialized
   within Core; cancellation and check-in are also serialized to preserve their
   conflicting guards (BR-80 and Business Rules section 9.2).
7. Each payment identifier is processed idempotently. A repeat of the payment
   that confirmed a booking cannot reverse that payment merely because a later
   callback arrives after expiry/start. Other successful payments are evaluated
   separately (BR-35/78/79).
8. Core, Payment, and Notification communicate through authenticated service
   interfaces. No service writes another service's database (ARC-04, SEC-07).
   Serialization inside Core does not imply an atomic transaction across services.

All invariants derived from approved upstream rules form part of the team baseline.

## 3. Seat Reservation lifecycle

### 3.1 States

Business Rules specify expiry/release/conversion behavior but do not enumerate
reservation status names. All four labels below are **Proposed here**.

| State | Meaning |
| --- | --- |
| `active` | Temporarily owns the selected Showtime Seats while G-03 holds |
| `consumed` | Hold was used by successful booking confirmation; its seats are booked |
| `expired` | Hold ended because its deadline or showtime booking cutoff was reached |
| `released` | Hold was explicitly relinquished by an allowed pre-payment selection change; it no longer owns seats |

`released` names the outcome of relinquishing an existing hold during selection
revision (UC-11 and the requested-final-selection treatment in BR-85). Whether
revision updates a reservation or replaces it is not prescribed upstream.
The replacement interpretation and this status need approval. Browser closure
alone is not assumed to be an explicit release signal; expiry remains authoritative.

### 3.2 Transitions

| ID | From → To | Trigger and guards | Effects / source |
| --- | --- | --- | --- |
| SR-01 | New → `active` | Guest/Customer reserves seats; G-01–G-04 | Hold all accepted units; server sets expiry to creation + 10 minutes under BR-08; BR-03/05/61/62 |
| SR-02 | `active` → `consumed` | Core accepts a payment confirmation; G-06 | Booking becomes confirmed and held seats become booked; BR-32/33/80 |
| SR-03 | `active` → `expired` | Server time reaches expiry, scheduled showtime start, or showtime becomes ineligible under BR-80 | Expire pending booking and release only seats still owned by this hold; BR-09/11/63/72/80 |
| SR-04 | `active` → `released` | Allowed pre-payment selection revision relinquishes this hold; ownership checked | Release only its held seats. Acceptance/rejection of a replacement selection follows G-02–G-04; preservation of the old selection on replacement failure remains open; Proposed here |

```mermaid
stateDiagram-v2
    [*] --> active: Accept valid reservation
    active --> consumed: Confirm booking with valid payment and hold
    active --> expired: Expiry or showtime cutoff
    active --> released: Allowed pre-payment relinquishment
    consumed --> [*]
    expired --> [*]
    released --> [*]
```

**Invalid transitions and no-ops:** Terminal reservations cannot return to `active`
or be consumed again. New selection after expiry creates a new attempt; it never
revives an expired booking. A refresh/retry preserves the existing expiry. Stale
expiry processing cannot release seats now owned by another reservation or seats
already booked. Cancelling a confirmed booking releases its booked seats directly;
it does not change the consumed reservation back into an active/expired hold.

## 4. Showtime Seat lifecycle

These three state names and their policies are **Approved upstream** under BR-04.
Availability belongs to a physical seat for one showtime, not to the seat globally.

| State | Meaning |
| --- | --- |
| `available` | No active hold or confirmed booking occupies this Showtime Seat |
| `held` | An active reservation owns it temporarily |
| `booked` | A confirmed booking owns it |

| ID | From → To | Trigger and guards | Effects / source |
| --- | --- | --- | --- |
| SS-01 | New → `available` | Showtime-seat availability is established from the assigned room layout | Modeling initialization; Proposed here; Domain Model |
| SS-02 | `available` → `held` | Reservation accepted with G-02–G-04 | Associate hold owner; competing reservation loses; BR-05/61/62 |
| SS-03 | `held` → `booked` | Owning booking confirms with G-06 | Replace temporary ownership with confirmed booking ownership; BR-32/33 |
| SS-04 | `held` → `available` | Owning hold expires or is validly released | Clear that hold's ownership; BR-09/72; explicit relinquishment policy as SR-04 |
| SS-05 | `booked` → `available` | Authorized whole-booking cancellation succeeds with G-07 | Release booked seat and invalidate associated tickets; BR-39/41 |

```mermaid
stateDiagram-v2
    [*] --> available: Establish showtime availability
    available --> held: Accept reservation
    held --> booked: Confirm owning booking
    held --> available: Expire or release owning hold
    booked --> available: Cancel owning booking
```

**Invalid transitions and no-ops:** No direct `available` → `booked`, `booked` →
`held`, or transfer of a `held` seat to another owner without validating release
and a new reservation. Check-in does not free a booked seat. Showtime completion
does not make that show's booked seats available to another showtime; each
showtime has separate availability. Releasing one physical half of a Couple unit
is invalid. Continuous synchronization (BR-02), including WebSocket updates (`EXT-01`) and
REST fallback, reports authoritative changes and cannot itself grant a hold.

## 5. Booking lifecycle

The four states and three state-changing edges are **Approved upstream**, exactly
as enumerated by BR-31. This analysis does not add `paid`, `failed`, `checked_in`,
`completed`, or `refunded` booking states.

| State | Meaning |
| --- | --- |
| `pending` | Booking is being prepared/paid and has not been confirmed |
| `confirmed` | Accepted successful payment and all confirmation guards passed |
| `expired` | Pending booking lost its valid hold or showtime eligibility |
| `cancelled` | Previously confirmed booking was cancelled under the policy |

| ID | From → To | Trigger and guards | Effects / source |
| --- | --- | --- | --- |
| BK-01 | New → `pending` | Booking is established with a valid seat selection/reservation | Associate Guest contact path or authenticated Customer ownership. Exact draft-creation point is an implementation decision; Domain Model, BR-25/26/31 |
| BK-02 | `pending` → `confirmed` | Verified successful payment; G-06 checked at serialized commit | Consume reservation, mark seats booked, record confirming payment, issue tickets once; BR-32/33/35/80 |
| BK-03 | `pending` → `expired` | Hold expires or G-02 ceases to hold | Release still-owned held seats; issue no tickets; reverse any unusable successful payment separately; BR-11/63/72/78/80 |
| BK-04 | `confirmed` → `cancelled` | Guest/Customer under G-01 or Admin under BR-93; G-07 rechecked against concurrent check-in | Cancel whole booking, invalidate tickets, release seats, and require one full refund of the confirming payment. For Admin, record the actor, reason and time in the transition transaction. |

```mermaid
stateDiagram-v2
    [*] --> pending: Establish booking
    pending --> confirmed: Accept valid confirming payment
    pending --> expired: Hold expiry or showtime cutoff
    confirmed --> cancelled: Authorized eligible full cancellation
    expired --> [*]
    cancelled --> [*]
```

**Events preserving booking state:**

- Failed payment leaves an eligible booking `pending`; another payment attempt
  is permitted only while G-02/G-03 hold (BR-64). Retry does not unlock contents.
- An incorrect-amount successful payment cannot confirm the booking and must
  be reversed. The booking remains `pending` if still eligible, or becomes
  `expired` if its hold/showtime eligibility has ended (BR-32/78/80).
- An event for another booking cannot confirm or otherwise alter this booking,
  even if the amounts match; it also cannot alter the legitimate booking merely
  because the event was submitted against the wrong one (BR-32).
- Repeated notification for the confirming payment, extra successful payments,
  ticket email failure, check-in, and showtime completion do not create additional
  booking state transitions (BR-66/79). A confirmed booking does not expire when
  its former hold deadline passes.

**Invalid transitions:** `pending` → `cancelled`, `confirmed` → `pending/expired`,
`expired` → `pending/confirmed`, and any transition out of `cancelled`. A new
attempt after expiry uses a new booking. `BR-93` uses the same `BK-04` transition
and eligibility guard for Admin, with an audit reason. A prior ticket check-in
or a request for partial cancellation blocks the transition.

Cancellation's business effects and refund completion are related but are not an
atomic cross-service transaction. A `cancelled` booking alone must not be treated
as proof that money was refunded; recovery/interim-state policy remains open
(section 11). The model specifies the successful final effects without inventing
an upstream booking state for a failed refund.

## 6. Payment lifecycle

Payment belongs to the Payment Service (BR-28, ARC-04), supporting both the
simulated payment mode and the integrated real/sandbox payment gateway adapter
under `EXT-02`.
The Domain Model distinguishes payment status from refund/reversal status.
This analysis therefore uses two separate dimensions. **All payment status names
below are Proposed here**; the behaviors derive from BR-32/35/40/64/78/79.

### 6.1 Payment-attempt outcome

| State | Meaning |
| --- | --- |
| `pending` | Attempt exists but has no authoritative success/failure result |
| `succeeded` | Payment Service has recorded a successful simulated payment |
| `failed` | Payment Service has recorded an authoritative failure |

| ID | From → To | Trigger and guards | Effects |
| --- | --- | --- | --- |
| PA-01 | New → `pending` | G-01–G-03/G-05; initiate payment against the locked booking | Assign stable attempt identifier and booking/amount association |
| PA-02 | `pending` → `succeeded` | Payment records a simulated success, verified VNPAY IPN, or verified late-charge reconciliation evidence | Core evaluates G-06. Reconciliation evidence routes only to compensation and never confirms a booking. |
| PA-03 | `pending` → `failed` | Payment Service records definitive failure | No confirmation/tickets; another attempt may be made while eligible |

```mermaid
stateDiagram-v2
    [*] --> pending: Initiate identified attempt
    pending --> succeeded: Authoritative success
    pending --> failed: Authoritative failure
    succeeded --> [*]
    failed --> [*]
```

An HTTP timeout, browser redirect/return URL, or missing callback/IPN (`EXT-02`)
is not authoritative success or failure; the result remains unresolved until
verified inside Payment Service. A retry of the same identified request cannot
charge again. A new attempt after a definitive failure is a distinct Payment
object for the same locked booking. Provider-specific reconciliation and retry
protocols are not defined upstream and must preserve these invariants.

**Invalid transitions:** `succeeded` → `failed/pending` and `failed` →
`pending/succeeded` for the same attempt in this proposed model. Conflicting
terminal notifications require verification rather than overwriting a known
result. Refund/reversal never rewrites the historical success into a failure.

### 6.2 Refund/reversal outcome

This dimension records compensation for a successful attempt. `refund` means
returning the confirming payment after eligible cancellation (BR-40); `reversal`
means returning an unused successful payment (BR-78). These reasons are distinct.

| State | Meaning |
| --- | --- |
| `none` | No compensation obligation has been established for this attempt |
| `required` | Verified business outcome requires refund/reversal, but completion is not verified |
| `completed` | Payment Service has verified the required compensation succeeded |

| ID | From → To | Trigger and guards | Effects / source |
| --- | --- | --- | --- |
| PC-01 | New → `none` | Payment attempt is established | Initialize separate compensation dimension; Proposed here |
| PC-02 | `none` → `required` | Successful confirming payment's booking is validly cancelled | Record full refund obligation for that payment; BR-40/42 |
| PC-03 | `none` → `required` | Successful attempt cannot confirm because of expiry, showtime cutoff, wrong amount, or a different confirming payment | Record reversal obligation for that unused payment; BR-78/79 |
| PC-04 | `required` → `completed` | Payment Service verifies compensation success for this unique payment | Record completion once; repeat delivery cannot refund/reverse again; BR-42/78/79 |

```mermaid
stateDiagram-v2
    [*] --> none: Establish attempt
    none --> required: Eligible cancellation refund
    none --> required: Unused successful payment reversal
    required --> completed: Verified compensation success
    completed --> [*]
```

A failed/timed-out compensation request stays `required` in this **Proposed here**
model; it is not reported as completed. This expresses the outstanding obligation,
not an approved retry/reconciliation design. The team must decide persistence,
recovery, and user-visible interim behavior before implementation.

**Invalid transitions and no-ops:** A failed/pending attempt cannot receive a
successful-payment refund/reversal. `completed` cannot return to `required/none`.
Repeated callbacks or cancellation requests cannot create duplicate compensation.
A duplicate callback for the original confirming payment does not establish a
reversal obligation; an eligible later cancellation may establish a refund.
An additional successful payment is reversed independently, without touching the
original confirming payment, booking, or tickets.

## 7. Ticket lifecycle

**Proposed here** status names express the validity/check-in behavior in
BR-41/46–BR-50/68. Ticket issuance/email delivery is required under FR-08/BR-29.

| State | Meaning |
| --- | --- |
| `valid` | Issued for a confirmed booking; unused and not cancelled |
| `checked_in` | Successfully admitted once with timestamp and responsible Staff/Manager |
| `cancelled` | Invalidated by whole-booking cancellation |

| ID | From → To | Trigger and guards | Effects / source |
| --- | --- | --- | --- |
| TK-01 | New → `valid` | Booking successfully confirms | Issue unique QR identity once; ticket references the same booking/showtime as its Seat Selection; BR-29/46, Domain Model |
| TK-02 | `valid` → `checked_in` | Staff/Manager scans the QR; G-01/G-08 hold at serialized update | Record one successful Check-in with time and actor; BR-43–BR-50 |
| TK-03 | `valid` → `cancelled` | Owning booking is cancelled with G-07 | Invalidate every ticket of that booking; BR-39/41 |

```mermaid
stateDiagram-v2
    [*] --> valid: Issue after booking confirmation
    valid --> checked_in: Authorized eligible QR check-in
    valid --> cancelled: Cancel owning booking
    checked_in --> [*]
    cancelled --> [*]
```

Ticket existence/validity and email delivery are separate. Mail failure/retry
cannot invalidate an issued ticket or issue a second set (BR-66). Unknown,
wrong-showtime, or malformed QR identifiers are rejected inputs, not ticket states.

**Invalid transitions and no-ops:** `checked_in` → `valid/cancelled` and `cancelled`
→ `valid/checked_in` are disallowed under the approved policy. A second scan
creates no successful Check-in record. Admin is not granted check-in permission.
If scheduled start is reached while a ticket is still `valid`, check-in is denied
by G-08; a new persisted `expired` ticket state is not implied. Likewise, refund
completion does not revalidate a cancelled ticket. Under the confirmed Domain
Model relationship (`Seat Selection — Ticket = 1 : 0..1`), each Couple Seat
Selection issues one Ticket (one QR identifier) for the complete pair.

## 8. Showtime lifecycle

`on_sale`, `started`, and `completed` are required operational statuses under
FR-14/BR-54. The initial `draft` and the exact linear lifecycle, guards, and
restrictions below are **Approved upstream** under BR-55–BR-60.

| State | Meaning |
| --- | --- |
| `draft` | Scheduled/configured but not open for ticket sales |
| `on_sale` | Sales have opened; time guards still control eligibility |
| `started` | Screening has been explicitly started; no booking/check-in |
| `completed` | Screening has ended; cannot reopen for booking/check-in |

| ID | From → To | Trigger and guards | Effects / source |
| --- | --- | --- | --- |
| SH-01 | New → `draft` | Authorized Admin/Manager schedules an active movie in an active room and cluster, within scope and without room overlap | Save schedule and pin the current room layout for per-showtime seats; BR-51–BR-53, BR-55/57/58/106/107 |
| SH-02 | `draft` → `on_sale` | Authorized Admin/Manager opens sales with an active movie, room and cluster | Enable reservations/payment only while G-02 holds; a draft with an archived reference stays in `draft`; BR-54–BR-56, BR-106 |
| SH-03 | `on_sale` → `started` | Authorized Admin/Manager starts screening | Reject new booking/confirmation/check-in; expire pending bookings and release their held seats; BR-54/55/72/80 |
| SH-04 | `started` → `completed` | Authorized Admin/Manager ends screening | Preserve historical booking/ticket/check-in data; prevent reopening; BR-54/55/60 |

```mermaid
stateDiagram-v2
    [*] --> draft: Schedule valid movie and room
    draft --> on_sale: Authorized open sales
    on_sale --> started: Authorized start screening
    started --> completed: Authorized end screening
    completed --> [*]
```

**Time event without a status transition:** Reaching scheduled start closes the
booking/cancellation/check-in eligibility window immediately, even if status
remains `on_sale`. Pending bookings expire under BR-72. No automatic `started`
transition, early-start prohibition, or exact open-sales cutoff is established
upstream; these must not be silently inferred from the diagram. The upstream
rules explicitly deny booking/check-in when `started` before scheduled time.

**Invalid transitions:** `draft` → `started/completed`, `on_sale` → `draft/completed`,
`started` → `draft/on_sale`, and any reopening from `completed`. A duplicate
command cannot repeat booking expiry or other effects. Showtime cancellation is
not an upstream lifecycle state. Editing movie, room, or start time while active
reservations or confirmed bookings exist is rejected under BR-59. Manager cannot
assign a room or manage a showtime outside the assigned cluster.

## 9. Boundary and concurrency scenarios

These scenarios derive from the **Approved upstream** time and concurrency
policies in Business Rules sections 9.1–9.2. Equality is always on the denied side.

| Time/status condition | New hold / payment initiation / confirmation | Cancellation | Check-in |
| --- | --- | --- | --- |
| `on_sale`, strictly before scheduled start | Eligible if other guards hold | Eligible if G-07 holds | Eligible if G-08 holds |
| `on_sale`, exactly at scheduled start | Denied | Denied | Denied |
| `on_sale`, after scheduled start | Denied | Denied | Denied |
| `started`, even before scheduled start | Denied | Denied | Denied |
| `completed` | Denied | Denied | Denied |
| `draft` | Denied | Denied | Denied |

At `serverTime == reservationExpiresAt`, the hold is invalid even if its stored
status has not yet been updated by expiry processing. This deadline can be earlier
than showtime start; both must pass for confirmation.

| Scenario | Serialized decision and resulting effects |
| --- | --- |
| Two users reserve the same seat | One wins; the other receives updated availability. Never create two active owners (BR-61/62). |
| Expiry races with payment success | If G-06 holds at commit, confirmation consumes the hold; later stale expiry cannot free booked seats. If expiry wins or the deadline has passed, booking expires, no ticket is issued, and unused success is reversed (BR-63/77/80). |
| Showtime start races with confirmation | If confirmation commits while G-02 holds, preserve the confirmed booking; otherwise expire pending booking/release holds and reverse unused success (BR-72/80). |
| Payment A confirms, then A's callback repeats after start | Booking stays confirmed; A is not reversed due to the repeat; no second ticket issuance (BR-79). |
| Payment B also succeeds after A confirms | B is reversed once; A and the original booking/tickets are preserved (BR-78/79). |
| Incorrect amount succeeds while hold still valid | Reject confirmation and reverse that payment; booking may stay pending for a valid attempt until its eligibility ends (BR-32/78). |
| Payment is for another booking with the same total | Reject using it here; preserve both bookings' legitimate associations (BR-32). |
| Check-in races with cancellation | If check-in wins, cancellation guard fails because a ticket is checked in. If cancellation wins, all tickets are invalid and check-in fails. Never allow both successful outcomes (section 9.2). |
| Two check-ins for the same ticket | Only one successful Check-in record; losing request creates none (BR-48). |
| Two cancellations for the same booking | Only one cancellation and one full refund obligation; no duplicate refund (BR-42). |
| Stale release follows a new reservation | Release only seats owned by the original hold; do not release the new owner's seats (BR-09). |
| Email delivery fails/repeats | Booking stays confirmed; retain existing QR identities and retry delivery without ticket duplication (BR-66). |
| Refund/reversal request times out | Do not infer completion or rewrite original payment outcome. Outstanding compensation/recovery must be tracked under a team-approved design (section 11). |

## 10. Traceability and review coverage

| Model / topic | Relevant requirements | Business rules | Related use cases |
| --- | --- | --- | --- |
| Seat Reservation and Showtime Seat | FR-03–FR-05 | BR-01–BR-17, BR-56, BR-61–BR-63, BR-72, BR-85–BR-88 | UC-10, UC-11 |
| Booking | FR-05–FR-09 | BR-25–BR-42, BR-63–BR-66, BR-72–BR-74, BR-77–BR-80, BR-84 | UC-03/04, UC-11–UC-15 |
| Payment and compensation | FR-07, FR-09; ARC-04, SEC-07 | BR-28, BR-32/35/40/42, BR-63–BR-65, BR-77–BR-80, BR-84 | UC-12, UC-15 |
| Ticket | FR-08–FR-09, FR-17 | BR-29, BR-39–BR-50, BR-66, BR-68 | UC-13, UC-15, UC-22 |
| Showtime | FR-14 | BR-51–BR-60, BR-72, BR-80 | UC-05, UC-19 |
| Authorization on transitions | FR-09, FR-14–FR-17; SEC-03 | BR-37/43–BR-45, BR-51/52/58, BR-67, BR-69/70, BR-75/76/93 | UC-14/15, UC-19–UC-22 |

The review scenarios in section 9 cover success, expiry equality, scheduled-start
equality, failure, cancellation, competing ownership, and duplicate-event handling.
Every transition table identifies its trigger, guard, and effects; invalid changes
are listed beside each model. These are analysis/review scenarios, not evidence
that application tests have been implemented or run.

## 11. Upstream gaps and proposed decisions

Upstream documents remain unchanged. The following issues need team decisions
before these conceptual models can become implementation contracts.

| Topic | Existing evidence / gap | Treatment here |
| --- | --- | --- |
| Rule approval | Business Rules `[Approved]` policies (10-min hold, isolated-seat rules, cancellation/refund, showtime lifecycle, concurrency, and 404 scope) are confirmed | Treated as active baseline; no longer pending approval. |
| Reservation status vocabulary and selection revision | Domain Model gives reservation status/expiry but no full state enumeration; BR-85 supports a requested final selection | Propose `active/consumed/expired/released`; confirm revision strategy, release semantics, behavior on failed replacement, and expiry handling without refresh-based extension. |
| Payment status vocabulary | Business Rules specifies success/failure/reversal behavior but no complete Payment state machine | Propose attempt `pending/succeeded/failed` separately from compensation `none/required/completed`. Confirm terminal-result conflict handling and provider reconciliation before implementation. |
| Distributed refund/reversal recovery | BR-40 and BR-78–BR-80 require successful effects but do not define partial failures, interim states, or retry protocols | Keep outstanding obligation distinct from verified completion; no automatic rollback across services is assumed. Define durable recovery, retry/idempotency contract, and user-visible pending-refund behavior. |
| Ticket status and ticket count | BR-47–BR-50 give validation/check-in behavior; Domain Model and Business Rules confirm 1 Ticket (1 QR) per Seat Selection (including Couple units) | Propose `valid/checked_in/cancelled`; treat time eligibility as a guard. Couple ticket count is confirmed as 1 Ticket per Couple pair. |
| Showtime command timing | BR-56/72 define eligibility cutoff, but not all lifecycle command timing guards | Scheduled time alone does not automatically set `started`; opening after scheduled start cannot enable booking. Confirm any stricter open/start/end command timing rules. |
| Booking creation and reservation history | Domain Model allows multiple reservation attempts but does not prescribe creation/retention or an empty draft entity | Create pending booking with a valid selection in this model; do not add empty draft/abandoned booking states. Confirm retention and selection-revision behavior separately. |

No contradiction requiring an upstream edit was identified in the stated booking
or showtime transitions. The incomplete vocabularies and unresolved policies above
are reported explicitly rather than silently presented as finalized decisions.
