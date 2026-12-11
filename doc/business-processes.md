# Business Process Analysis — Cinema Ticket Booking System

Deliverable for [SA-03 — Business Process Analysis](https://github.com/hungnguyendz9913/CinemaBookingSystem/issues/6).

## 1. Sources, scope, and conventions

**Upstream sources:** [Software Requirements](requirement.md),
[Actor Analysis](actor-analysis.md), [Business Rules](business-rules.md), and
[Domain Model](domain-model.md).
**Cross-review references:** [Use Case Analysis](use-cases.md) and
[State Analysis](state-models.md).

This document describes activities, handoffs, decisions, and exception outcomes
across the business process. Use cases define actor goals; state models define
the permitted entity transitions. These sources remain authoritative for their
respective scope. No upstream document is modified by this analysis.

- `BP-01` through `BP-05` correspond to the five mandatory workflows identified
  as `UC-01` through `UC-05` in Requirements section 4. `BP-06` through `BP-08`
  expand shared payment/ticket, cancellation, and check-in processes.
- Diagram rectangles are activities, diamonds are decisions, and rounded nodes
  are entry/exit outcomes. Each activity identifies its responsible actor or
  service. A subprocess reference means the detailed behavior is specified in
  that process; it is not a new API or screen requirement.
- **Approved business policies and extension scope:** Policies marked
  `[Approved]` in Business Rules (10-minute hold, booking states,
  cancellation/refund policy, time cutoffs, concurrency rules, and 1 Ticket
  per Couple pair) form the active baseline; state labels marked `Proposed here`
  in State Analysis remain modeling proposals pending implementation sign-off.
- Core, Payment, and Notification Services are internal system components.
  Mailpit supports the demonstration email environment. Under the team's
  extension opt-in decision (`EXT-01`–`EXT-05`), WebSocket seat sync
  (`EXT-01`), Real Payment Gateway (`EXT-02`), LLM-based Virtual Assistant
  (`EXT-03`), and Google Identity Provider (`EXT-04`) are in project scope
  behind `Core` and `Payment` boundaries. The verification-email sender remains
  an architectural choice.
- Server time governs expiry and eligibility. User-facing text is Vietnamese;
  displayed time uses `Asia/Ho_Chi_Minh` and money uses VND.
- An end outcome can mean rejection or an unresolved service operation. It does
  not necessarily mean the business goal succeeded. A browser redirect, timeout,
  or email failure cannot independently decide booking or payment state.

## 2. Process inventory and responsibilities

| Process | Business goal | Initiator / participants | Inputs | Successful output |
| --- | --- | --- | --- | --- |
| BP-01 | Set up the system | Admin; Core | Provisioned Admin, cinema/movie/pricing data | Configured cluster, room/seats, genres/movies, prices/combos, scheduled showtime |
| BP-02 | Register and access an account | Guest becoming Customer; Core and verification email infrastructure | Registration details, email proof, credentials | Verified Customer, session, access to own booking history |
| BP-03 | Book as Customer | Customer; Core, Payment, Notification | Verified session, showtime, selected seats/combos, reviewed contact information | Owned confirmed booking and QR e-tickets by email |
| BP-04 | Book as Guest | Guest; Core, Payment, Notification | Showtime, selected seats/combos, entered contact information | Confirmed booking without an account association, emailed QR tickets, authorized code lookup |
| BP-05 | Operate a showtime | Manager; Guest/Customer and Staff/Manager; Core and booking services | Configured movie/room, scoped operational accounts | Completed showtime with booking and check-in records |
| BP-06 | Pay, confirm, and issue tickets | Guest/Customer initiates; Core, Payment, Notification | Locked pending booking, identified payment attempt, verified result | One confirming payment, booked seats, issued/delivered QR tickets |
| BP-07 | Cancel an eligible booking | Guest/Customer; Core and Payment | Authorized booking, cancellation confirmation | Cancelled booking, invalid tickets, released seats, full simulated refund |
| BP-08 | View audience and check in | Staff/Manager; Core | Scoped showtime and QR ticket | Authorized audience list and one attributable successful Check-in |
| BP-09 | Query virtual assistant (`EXT-03`) | All roles; Core and external LLM service | Natural-language movie/showtime question | Sanitized guidance grounded in public catalog/showtime data without PII or secrets |

Public discovery is available to all roles. Customer inherits Guest capabilities;
Manager inherits Staff capabilities within the assigned cluster. Admin configures
the system and manages showtimes system-wide but is not granted dedicated
audience-list or check-in permission. Staff cannot manage showtimes. Manager can
view operational bookings, not modify/cancel them under a general management
permission. Customer/Guest cancellation is a separate authorized path.

**Controls at every protected step:** Core validates role, ownership or booking
code, and cinema scope on the server. It derives resource scope rather than
trusting client IDs. Another user's private resource returns 404; individual
cross-cluster resources follow Actor Analysis and proposed BR-92. Lists and
aggregates are scoped, and personal data is protected/masked. Invalid data and
rate-limited requests cannot cause unauthorized state changes. Service events
must pass SEC-07 authentication and replay controls; valid repeated events still
require business idempotency.

## 3. BP-01 — System configuration

**Trigger:** Admin begins initial system setup.
**Preconditions:** A provisioned Admin can authenticate; Core is available.
Initial Admin provisioning is not specified by the setup workflow.
**References:** UC-01, UC-08, UC-16–UC-19; FR-10–FR-14;
BR-18, BR-51–BR-59.

| Step | Responsibility | Activity and handoff |
| --- | --- | --- |
| 1 | Admin → Core | Sign in; Core verifies credentials and Admin authorization. |
| 2 | Admin → Core | Create a cinema cluster; Core validates and saves it. |
| 3 | Admin → Core | Create a room in that cluster and configure its seat map with Regular, VIP, and complete Couple units. |
| 4 | Admin → Core | Enter genres and movies; Core validates and saves the catalog. |
| 5 | Admin → Core | Configure ticket price tables and concession combos. |
| 6 | Admin → Core | Schedule a movie in a configured room with start time and format; Core checks room association and overlap policy. |
| 7 | Core → Admin | Return the saved showtime and configuration; sales opening occurs later in BP-05. |

```mermaid
flowchart TD
    S(["Admin begins setup"]) --> A["Admin: submit sign-in"]
    A --> D{"Core: authorized Admin?"}
    D -->|No| X(["Reject protected setup"])
    D -->|Yes| C["Admin and Core: enter, validate and save cluster, room and seats"]
    C --> M["Admin and Core: enter, validate and save genres and movies"]
    M --> P["Admin and Core: enter, validate and save prices and combos"]
    P --> T["Admin: propose movie, room and schedule"]
    T --> V{"Core: inputs, associations and schedule valid?"}
    V -->|No| R["Core: reject affected save; Admin corrects data"]
    R --> C
    V -->|Yes| E(["Core: saved configuration and draft showtime"])
```

**Decisions and exceptions:** Authorization failure stops protected work.
Each save at steps 2–6 is validated independently; the diagram's validation
decision summarizes those checks and does not defer them until the final step.
The correction loop returns to the affected configuration item without requiring
recreation of saved items. Overlapping schedules are rejected under proposed
BR-57. Invalid input does not roll back earlier valid saves. Destructive changes
to referenced movies/rooms/layouts require a policy not provided upstream.

**Outcome and state handoff:** Core stores the setup and creates a `draft`
Showtime (SH-01) with per-showtime availability (SS-01), following the proposed
model. Setup does not automatically open sales or create customer bookings.

## 4. BP-02 — Account registration and verification

**Trigger:** An unauthenticated user chooses to register.
**Preconditions:** User can receive verification email.
**References:** UC-02, UC-07–UC-09; FR-10; SEC-01–SEC-02, SEC-06.

| Step | Responsibility | Activity and handoff |
| --- | --- | --- |
| 1 | Guest → Core | Submit required registration information. |
| 2 | Core | Validate input and prevent duplicate account creation; record an unverified registration. |
| 3 | System → Guest | Send verification instructions via email infrastructure; the responsible sending service is not fixed here. |
| 4 | Guest → Core | Submit/follow the email proof; Core verifies it and marks the account verified. |
| 5 | Guest → Core | Sign in with the verified account; Core establishes the Customer role and secure session. |
| 6 | Customer → Core | Open personal booking history; Core returns only owned records, possibly an empty list. |

```mermaid
flowchart TD
    S(["Guest starts registration"]) --> A["Guest: submit registration details"]
    A --> B{"Core: valid details and no duplicate account?"}
    B -->|No| R["Core: reject registration; Guest corrects input"]
    R --> A
    B -->|Yes| C["Core: record unverified registration"]
    C --> M{"System: verification email delivered?"}
    M -->|No| F(["Unverified; delivery recovery policy unresolved"])
    M -->|Yes| U["Guest: submit verification proof"]
    U --> V{"Core: proof valid?"}
    V -->|No| I(["Reject verification; account remains unverified"])
    V -->|Yes| W["Core: mark email verified"]
    W --> L["User: submit sign-in credentials"]
    L --> Q{"Core: authentication permitted?"}
    Q -->|No| N(["No authenticated session"])
    Q -->|Yes| H(["Customer: access own booking history"])
```

**Decisions and exceptions:** Invalid registration/proof cannot create a verified
account. Duplicate submissions cannot create duplicate accounts. Delivery failure
leaves registration incomplete. Verification expiry, resend, repeated-link
behavior, and email-change policy require confirmation; no OTP or reset workflow
is invented. Failed login creates no session; empty history is a successful result.

**Outcome and state handoff:** A verified Customer and authenticated session
exist. Under `EXT-04`, Guest may alternatively authenticate via Google OAuth
(`Core` validates `state`/`nonce` and Google's verified email claim, creating
or linking a Customer account per approved linking policy) before receiving the
same `UC-08` session tokens. UC-08 governs 15-minute in-memory access tokens,
refresh rotation/reuse detection, logout, and revocation; SA-02 does not define
an account state machine, so no invented account transition IDs are used here.

## 5. BP-03 — Customer booking

**Trigger:** Customer wants tickets for a movie/showtime.
**Preconditions:** Authenticated, email-verified Customer; an eligible showtime
and configured prices exist.
**References:** UC-03, UC-06, UC-10–UC-13; FR-01–FR-05, FR-07–FR-08,
FR-10; BR-01–BR-17, BR-21–BR-27, BR-73–BR-74, BR-81–BR-88.

| Step | Responsibility | Activity and handoff |
| --- | --- | --- |
| 1 | Customer → Core | Browse/search with autocomplete; combine cinema, date, 2D/3D/IMAX, and time-slot filters; choose a showtime. |
| 2 | Core → Customer | Display its visual seat map and continuously synchronized availability. |
| 3 | Customer → Core | Request Regular/VIP/Couple units. Core validates showtime eligibility, availability, same-showtime selection, complete Couple units, and isolated-seat policy. |
| 4 | Core | Accept a controlled hold and establish the pending booking associated with this Customer; return server expiry. |
| 5 | Customer → Core | Select optional combos/quantities and review prefilled available account/contact information. |
| 6 | Core → Customer | Validate information; calculate ticket/concession subtotals and total from configured pricing; display the booking summary and remaining hold time. |
| 7 | Customer → Core | Confirm information. Core revalidates eligibility and locks contents/prices before the first payment attempt. |
| 8 | Customer and services | Run BP-06 for simulated payment, confirmation, QR issuance, and delivery. |
| 9 | Core → Customer | Show the authoritative booking result; confirmed bookings are accessible through owned history/details. |

```mermaid
flowchart TD
    S(["Authenticated Customer begins booking"]) --> D["Customer: discover and choose showtime"]
    D --> M["Core: synchronized seat map"]
    M --> C["Customer: select seats"]
    C --> V{"Core: eligible showtime and valid available selection?"}
    V -->|No| R["Core: reject selection; show current availability"]
    R --> D
    V -->|Yes| H["Core: hold seats and associate pending booking with Customer"]
    H --> B["Customer: optional combos and review prefilled details"]
    B --> P{"Core: information and pricing valid?"}
    P -->|No| F["Core: block payment; correct information or pricing"]
    F --> B
    P -->|Yes| U["Customer: confirm booking summary"]
    U --> G{"Core: hold and showtime still eligible?"}
    G -->|No| X(["Expire pending booking; release owned holds"])
    G -->|Yes| L["Core: lock booking contents and price snapshot"]
    L --> PAY["Customer and services: BP-06"]
    PAY --> E(["Core: return authoritative result and owned booking access"])
```

**Decisions and exceptions:** No matches leaves discovery editable. Competing
seat holds or isolated-seat violations require a valid new selection. No matching
price table or unresolved multiple matches blocks payment. Corrections before
locking must revalidate affected seats/prices; the hold continues to run during
correction and pricing configuration work. Payment retries cannot change the
locked contents or extend expiry. Loss of authentication requires reauthentication
without extending the hold. Expiry releases only this reservation's held seats.

**Outcome and state handoff:** Hold creation uses SR-01/SS-02 and booking creation
BK-01. BP-06 determines confirmation or failure/expiry. Only confirmed bookings
produce tickets; email delay/failure does not undo confirmation. A new attempt
after booking expiry creates a new booking, not an `expired` → `pending` transition.

## 6. BP-04 — Guest booking and lookup

**Trigger:** An unauthenticated user wants tickets without creating an account.
**Preconditions:** An eligible showtime and configured prices exist.
**References:** UC-04, UC-06, UC-10–UC-14; FR-01–FR-09;
BR-25–BR-26, BR-30, BR-34, BR-67, BR-73, BR-91.

| Step | Responsibility | Activity and handoff |
| --- | --- | --- |
| 1 | Guest → Core | Find and select a showtime using the discovery capabilities in BP-03 step 1. |
| 2 | Guest → Core | Select seats from synchronized availability; Core applies the same reservation/selection checks as BP-03 and returns the hold expiry. |
| 3 | Guest → Core | Select optional combos and enter required contact/booking information without signing in. |
| 4 | Core → Guest | Validate contact data, resolve configured pricing, and present the full booking summary; Guest reviews and confirms it. |
| 5 | Core | Recheck hold/showtime eligibility and lock booking contents and price snapshot. |
| 6 | Guest and services | Run BP-06 without requiring an account; receive QR tickets and the booking reference. |
| 7 | Guest → Core | Submit the booking code; Core validates code access and returns authorized booking/ticket information with required PII masking. |

```mermaid
flowchart TD
    S(["Guest begins without an account"]) --> A["Guest: discover showtime and select seats"]
    A --> V{"Core: eligible showtime and valid available selection?"}
    V -->|No| R["Core: reject; return current availability"]
    R --> A
    V -->|Yes| H["Core: hold seats; pending booking has no account association"]
    H --> C["Guest: optional combos and required contact details"]
    C --> D{"Core: contact, pricing, hold and showtime valid?"}
    D -->|No| B(["Block payment; correct data or start a new booking after expiry"])
    D -->|Yes| U["Guest: review and confirm summary"]
    U --> G{"Core: hold and showtime still eligible?"}
    G -->|No| B
    G -->|Yes| L["Core: lock contents before payment"]
    L --> P["Guest and services: BP-06"]
    P --> Q{"Core: booking confirmed?"}
    Q -->|No| F(["No valid tickets; follow BP-06 failure outcome"])
    Q -->|Yes| K["Guest: submit booking code"]
    K --> O{"Core: code access authorized?"}
    O -->|No| X(["Reject lookup without disclosing private information"])
    O -->|Yes| E(["Core: return authorized booking details with protected PII"])
```

The final eligibility decision is a fresh check after summary review, even if
the earlier contact/pricing/eligibility decision passed.

**Decisions and exceptions:** Seat conflicts, pricing errors, expiry, and payment
failures follow the same rules as Customer checkout. Invalid contact data blocks
payment; registration is never a prerequisite. Invalid/unauthorized booking-code
lookup reveals no private information and does not undo the booking. Repeated
guessing is rate limited. Additional code-verification details remain a security
design decision, not an assumed OTP requirement. A confirmed booking remains
available for authorized lookup even when its email delivery needs retry.

**Outcome and state handoff:** Booking has no User Account association. SR-01,
SS-02, and BK-01 precede BP-06. Code lookup reads the actual state; it cannot
reactivate a cancelled/expired booking or restore ticket validity.

## 7. BP-05 — Showtime operation

**Trigger:** Manager schedules and operates a screening in the assigned cluster.
**Preconditions:** Movie, room, seat map, and pricing are configured; Manager and
participating Staff are authenticated and assigned to the cluster.
**References:** UC-05, UC-19, UC-22; FR-14, FR-17, participating FR-03–FR-08;
BR-43–BR-60, BR-72, BR-80.

| Step | Responsibility | Activity and handoff |
| --- | --- | --- |
| 1 | Manager → Core | Propose movie, room, schedule, and format; Core validates cluster scope and room conflicts and creates `draft`. |
| 2 | Manager → Core | Request sales opening; Core validates authorization and transition to `on_sale`. |
| 3 | Guest/Customer and services | Book through BP-04/BP-03 while showtime and hold time guards permit. |
| 4 | Staff/Manager → Core | View the scoped audience list and check in eligible ticket holders through BP-08. |
| 5 | Manager → Core | Request start; Core transitions `on_sale` → `started`, blocks booking/check-in, and expires pending bookings/releases their holds. |
| 6 | Manager → Core | Request end; Core transitions `started` → `completed`. |
| 7 | Core | Retain authorized booking/check-in information for operational viewing and reporting. |

```mermaid
flowchart TD
    S(["Manager begins assigned-cluster operation"]) --> A["Manager: propose movie, room and schedule"]
    A --> V{"Core: scope, data and room schedule valid?"}
    V -->|No| R(["Reject affected command without unauthorized change"])
    V -->|Yes| D["Core: create draft showtime"]
    D --> O["Manager and Core: open sales as on_sale"]
    O --> B["Guest or Customer and services: BP-04 or BP-03"]
    B --> I["Staff or Manager and Core: BP-08"]
    I --> T["Manager and Core: start as started"]
    T --> X["Core: expire pending bookings and release their holds"]
    X --> E["Manager and Core: end as completed"]
    E --> F(["Core: retain operational history; no reopening"])
```

**Decisions and exceptions:** The diagram shows the mandatory demonstration
sequence, not a requirement that every showtime sell a ticket or perform a
check-in before starting. Reservation and check-in activities may repeat for
different patrons; each applies its own guards. Every lifecycle command checks
role/scope and valid current state. Staff cannot create/start/end showtimes;
Admin can manage them system-wide through UC-19 but does not inherit check-in.
Active reservations/confirmed bookings prevent movie/room/start-time changes
under proposed BR-59. Invalid transitions leave the showtime unchanged.

**Independent time cutoff:** At scheduled start, new reservations, payment
initiation/confirmation, cancellation, and check-in are denied even if status
remains `on_sale`. Pending bookings expire; late unused successful payments are
reversed via BP-06. The timestamp alone does not automatically set `started`.
The upstream rules do not establish an early-start prohibition or all command
timing guards. Dedicated audience-list viewing is not restricted to the check-in
window. Completed showtimes cannot reopen under the proposed policy.

**Outcome and state handoff:** SH-01–SH-04 express the lifecycle. BP-03/BP-04 and
BP-08 supply booking and check-in transitions; start/cutoff expiry uses BK-03,
SR-03, and SS-04. Showtime completion does not expire confirmed bookings, reset
checked-in tickets, or free this show's booked seats for another showtime.

## 8. BP-06 — Payment, booking confirmation, and ticket issuance

**Trigger:** Guest/Customer confirms the booking summary and initiates payment.
**Preconditions:** A pending booking has reviewed required information, locked
contents/prices, a valid hold, and an eligible showtime. These are checked again
at the relevant state changes, not assumed from the earlier page.
**References:** UC-12–UC-13; FR-07–FR-08; BR-28–BR-35, BR-56,
BR-63–BR-66, BR-72, BR-77–BR-80, BR-84; ARC-04, SEC-07.

| Step | Responsibility | Activity and handoff |
| --- | --- | --- |
| 1 | Guest/Customer → Core | Request payment (simulated or `EXT-02` real gateway). Core rechecks hold/showtime eligibility and uses the locked booking amount. |
| 2 | Core → Payment | Initiate/reuse the uniquely identified attempt associated with this booking and amount; repeated requests for that attempt must not charge twice. |
| 3 | Payment → Core | Process the simulated attempt or adapt the `EXT-02` gateway request, verify any external IPN/callback signature, and deliver an authoritative authenticated result; an HTTP timeout or browser redirect alone is not a confirmed/failed payment. |
| 4 | Core | Authenticate/validate the event and association, distinguish a previously processed payment from a new result, and preserve previously established effects on repeats. |
| 5 | Core | For a new successful result, serialize confirmation against expiry/showtime changes; check exact booking/amount, valid owned hold, eligible showtime, pending booking, and absence of another confirming payment at commit. |
| 6 | Core | If all checks pass, confirm once, consume the hold, mark its seats booked, and issue the booking's QR tickets once. |
| 7 | Core → Notification | Request delivery of those existing QR tickets to the reviewed contact email. |
| 8 | Notification → recipient | Send via email infrastructure; report delivery outcome independently of booking confirmation. |

```mermaid
flowchart TD
    S(["User initiates payment for locked eligible booking"]) --> P["Payment: process identified simulated attempt"]
    P --> K{"Authoritative outcome known?"}
    K -->|No| U(["Unresolved attempt; verify outcome without duplicate charge"])
    K -->|Yes| A{"Core: event authenticated and association valid?"}
    A -->|No| J(["Reject event; preserve legitimate booking and payment"])
    A -->|Yes| D{"Core: payment result already processed?"}
    D -->|Yes| N(["Preserve recorded result and outstanding compensation; no duplicate effects"])
    D -->|No| F{"Payment outcome succeeded?"}
    F -->|No| R(["No confirmation; retry only while original hold and showtime eligible"])
    F -->|Yes| V{"Core: all confirmation guards hold at serialized commit?"}
    V -->|No| C["Core: preserve confirmed or eligible pending booking; expire ineligible pending booking"]
    C --> REV["Payment: reverse this unused successful payment once"]
    REV --> Q(["Record verified reversal or outstanding obligation"])
    V -->|Yes| B["Core: confirm, consume hold, book seats and issue QR tickets once"]
    B --> E["Notification: deliver existing tickets by email"]
    E --> M{"Email delivery succeeded?"}
    M -->|Yes| END(["Confirmed booking and delivered QR tickets"])
    M -->|No| RET(["Keep confirmation and tickets; retry delivery without reissuance"])
```

**Decisions and exceptions:**

| Decision / event | Responsible component and required outcome |
| --- | --- |
| Payment definitively fails | Core keeps a still-eligible booking pending and issues no tickets. A new attempt uses the same locked contents/prices and original hold deadline; if eligibility ends, expire the booking/release the hold. |
| Payment outcome unknown | Do not infer success/failure from timeout or browser navigation. Verify using the identified attempt; reconciliation protocol remains open. Expiry can occur independently while the outcome is unresolved. |
| Invalid signature, replay proof, or booking association | Reject the event; do not confirm the requested booking or alter another booking's legitimate payment. A same-amount payment for another booking is insufficient. |
| Repeat of confirming payment A | Preserve A and its original confirmation/tickets, including after scheduled start. If later cancellation established a refund, preserve that compensation record as well; a repeat does not create a new reversal. |
| Additional successful payment B | Evaluate B independently; reverse B once and preserve A, the booking, and tickets. |
| Expiry/start wins against new payment success | Expire the pending booking, release still-owned held seats, issue no tickets, and reverse the unused successful payment once. |
| Confirmation wins while all guards hold | Commit confirmation; later stale expiry must not release booked seats. A later lifecycle/time change cannot retrospectively reverse the confirming payment. |
| Wrong amount for the correct booking | Reject confirmation and reverse that unused success. Booking remains pending if still eligible; otherwise expire it. |
| Other new confirmation guard fails | Do not confirm or issue tickets; reverse the unused successful payment under BR-78. A still-eligible pending booking is not automatically expired solely because one payment was unusable. |
| Refund/reversal fails or times out | Retain the outstanding obligation and do not report completion; service recovery and interim behavior need an approved design. |
| Email fails or delivery request repeats | Preserve confirmed booking and ticket identities; retry delivery without issuing duplicates. Each Couple Seat Selection issues 1 Ticket (1 QR code) for the complete pair. |

**Outcome and state handoff:** Payment attempt uses PA-01–PA-03. Successful
confirmation uses BK-02/SR-02/SS-03/TK-01; ineligibility uses BK-03/SR-03/SS-04.
Unused success invokes PC-03 and verified compensation completion invokes PC-04.
Payment success and booking confirmation are distinct; refund/reversal does not
rewrite a payment's historical success. Core serialization does not create a
transaction across Payment/Notification databases. Durable recovery and delivery
mechanisms are not prescribed by this analysis.

## 9. BP-07 — Booking lookup, cancellation, and refund

**Trigger:** Guest/Customer wants to cancel an existing booking.
**Preconditions:** Valid booking-code authorization, or authenticated Customer
ownership through account access. Under the proposed policy, booking is confirmed,
showtime is `on_sale`, server time is strictly before scheduled start, and none
of its tickets has been checked in.
**References:** UC-14–UC-15; FR-09; BR-30, BR-36–BR-42,
BR-67, BR-70, BR-91; Business Rules section 9.2.

| Step | Responsibility | Activity and handoff |
| --- | --- | --- |
| 1 | Guest/Customer → Core | Provide a booking code or select an owned booking from Customer history. |
| 2 | Core → user | Authorize lookup and show protected booking details with cancellation eligibility. |
| 3 | User → Core | Request cancellation, review terms/full-booking scope, and explicitly confirm. |
| 4 | Core | Recheck authorization and eligibility while serializing against check-in and other cancellation requests. |
| 5 | Core | Cancel the whole booking including concessions, invalidate all its tickets, release booked seats, and establish the refund obligation for the confirming payment. |
| 6 | Core → Payment | Request one full simulated refund for that payment. |
| 7 | Payment → Core → user | Verify refund completion and report it; otherwise preserve the unresolved obligation without claiming success. |

```mermaid
flowchart TD
    S(["User requests booking lookup"]) --> A{"Core: code access or account ownership authorized?"}
    A -->|No| R(["Reject without disclosing private booking data"])
    A -->|Yes| B["Core: show authorized details and terms"]
    B --> C{"User confirms full-booking cancellation?"}
    C -->|No| N(["No cancellation change"])
    C -->|Yes| D{"Core: cancellation guards pass at serialized update?"}
    D -->|No| X(["Reject ineligible or duplicate cancellation; no new refund"])
    D -->|Yes| E["Core: cancel booking, invalidate tickets, release seats"]
    E --> P["Payment: refund confirming payment once"]
    P --> Q{"Refund completion verified?"}
    Q -->|Yes| F(["Cancelled booking with full simulated refund"])
    Q -->|No| U(["Outstanding refund obligation; recovery design unresolved"])
```

**Decisions and exceptions:** Lookup must not leak another customer's private
data; code access is validated separately from account ownership. Partial
cancellation is outside the proposed policy. Cancellation at/after scheduled
start, after `started`, or after any check-in is denied. If check-in wins a race,
cancellation fails; if cancellation wins, check-in fails. Duplicate cancellation
cannot create a second refund. A repeat may report the original result and its
outstanding refund status without establishing another cancellation or obligation.
Manager's scoped viewing permission is not a cancellation override; exact Admin
booking mutation commands remain unspecified upstream.

**Outcome and state handoff:** BK-04, TK-03, and SS-05 record business cancellation;
PC-02 establishes refund obligation and PC-04 records verified completion.
The consumed reservation is not reactivated. `cancelled` alone does not prove
refund completion. This successful process does not settle the unresolved
cross-service partial-failure/ordering contract.

## 10. BP-08 — Audience lists and ticket check-in

**Trigger:** Staff/Manager opens a showtime audience list or scans a ticket.
**Preconditions:** Authenticated Staff/Manager assigned to the showtime's cluster.
For check-in, the proposed policy additionally requires `on_sale` and server time
strictly before scheduled start.
**References:** UC-22; FR-17; BR-43–BR-50, BR-68–BR-71, BR-92.

| Step | Responsibility | Activity and handoff |
| --- | --- | --- |
| 1 | Staff/Manager → Core | Select the showtime. Core checks role and derived cinema scope and returns its scoped, paginated audience list. |
| 2 | Staff/Manager → Core | Scan/submit the ticket QR identifier against the selected showtime. |
| 3 | Core | Verify QR identity, matching showtime/cluster, confirmed non-cancelled booking, unused ticket, and check-in time/status eligibility. |
| 4 | Core | Serialize with competing check-ins/cancellation and recheck guards; record one Check-in with server timestamp and responsible account. |
| 5 | Core → Staff/Manager | Return admission success and update audience-list check-in information. |

```mermaid
flowchart TD
    S(["Staff or Manager selects showtime"]) --> A{"Core: role and cinema scope allowed?"}
    A -->|No| X(["Deny operational access"])
    A -->|Yes| L["Core: return scoped audience list"]
    L --> D{"Actor requests check-in?"}
    D -->|No| END(["Audience viewing only; no ticket change"])
    D -->|Yes| Q["Staff or Manager: submit QR for selected showtime"]
    Q --> V{"Core: ticket, booking, scope and time guards pass?"}
    V -->|No| R(["Reject admission; no successful Check-in record"])
    V -->|Yes| C{"Core: guards still pass against concurrent operations?"}
    C -->|No| R
    C -->|Yes| W["Core: record one Check-in with timestamp and actor"]
    W --> F(["Core: display admission success and updated audience list"])
```

**Decisions and exceptions:** Unknown/malformed QR, wrong showtime, cancelled or
used ticket, wrong cluster, and invalid time/status are rejected without a new
successful Check-in record. Concurrent scans cannot admit the same ticket twice.
Sensitive scan endpoints are rate limited. Admin is not granted check-in or
dedicated audience-list access by default. Audience-list viewing may succeed
outside the admission window; that window guards check-in, not list access.

**Outcome and state handoff:** TK-02 changes a valid ticket to `checked_in` and
creates its single successful Check-in. Booking remains confirmed; the seat
remains booked. Tickets still labelled `valid` after scheduled start are denied
admission by the guard, without inventing a persisted `expired` ticket state.

### Extension process summary (`BP-09` and `EXT-01`–`EXT-04`)

- **WebSocket seat sync (`EXT-01`):** `Core` pushes per-showtime seat availability updates over WebSocket (with REST polling fallback) during `BP-03`/`BP-04`, while transactional holds remain serialized in `Core DB`.
- **`BP-09` — Virtual assistant (`EXT-03`):** User submits a discovery question → `Core` validates & rate-limits input → grounds context using public catalog/showtime DTOs only → calls external LLM API with server-only credentials → returns sanitized text response without exposing PII, private bookings, or prompt/system secrets.

## 11. Cross-review against use cases and state models

The following review compares the process steps and diagrams above with the
existing SA-01 and SA-02 specifications. State identifiers refer to transition
table rows in State Analysis; they do not introduce another numbering scheme.

| Process | Use case coverage checked | State alignment checked | Review result / boundary |
| --- | --- | --- | --- |
| BP-01 | UC-01, UC-08, UC-16–UC-19 | SH-01, SS-01 | Setup ends with scheduling, not automatic sales; valid prior saves survive a later rejected step. |
| BP-02 | UC-02, UC-07–UC-09 | No account state machine specified | Registration → verification → sign-in → own history is preserved, including empty history. |
| BP-03 | UC-03, UC-06, UC-10–UC-13 | SR-01, SS-02, BK-01, then BP-06 | Customer ownership/prefill preserved; corrections and retries cannot extend holds or mutate a payment-locked booking. |
| BP-04 | UC-04, UC-06, UC-10–UC-14 | Same reservation/booking transitions as BP-03; lookup is read-only | No account association or authentication requirement is added to Guest checkout; protected code lookup follows ticket delivery in the mandatory success flow. |
| BP-05 | UC-05, UC-19, UC-22; UC-03/04 participation | SH-01–SH-04; BK-03, SR-03, SS-04 on cutoff | Lifecycle and server-time guards agree; Staff/Manager duty boundaries and Admin check-in exclusion are preserved. |
| BP-06 | UC-12–UC-13 | PA-01–PA-03, BK-02/03, SR-02/03, SS-03/04, TK-01, PC-03/04 | Payment result, booking state, compensation, and email delivery remain distinct; repeated confirming callback cannot reverse payment A. |
| BP-07 | UC-14–UC-15 | BK-04, TK-03, SS-05, PC-02/04 | Full-booking policy and check-in exclusion preserved; cancelled booking is distinct from completed refund. |
| BP-08 | UC-22 | TK-02 | Single successful Check-in; no booking transition or seat release; audience-list access has no invented admission-time restriction. |

### 11.1 Cross-process exception review

| Review scenario | Expected process behavior | Source |
| --- | --- | --- |
| Seat selection leaves a new isolated unit or selects half a Couple pair | BP-03/BP-04 reject the selection before accepting the hold; return current availability | BR-07/17/86/87; G-04 |
| Reservation reaches exactly its expiry timestamp | BP-03/BP-04/BP-06 cannot use it for payment/confirmation; expire pending booking and release only its still-held seats | BR-12/63; G-03, SR-03/BK-03 |
| Scheduled start is reached but status remains on_sale | BP-03/BP-04/BP-06 stop booking/payment; BP-07 stops cancellation; BP-08 stops check-in; BP-05 does not infer an automatic lifecycle transition | BR-56/72, Business Rules section 9.2; G-02/G-07/G-08 |
| Show status becomes started before its scheduled time | Booking/payment/cancellation/check-in are denied despite the future scheduled time | Business Rules section 9.2; SH-03 |
| Competing reservations, confirmations, cancellations, or scans | Only valid serialized winner commits; losing operations cannot duplicate occupancy, tickets, refunds, or admission | BR-42/48/61/80; State Analysis section 9 |
| Late unused payment succeeds or additional payment succeeds | BP-06 requests one reversal per unused payment; no new tickets or changes to the original confirmed booking | BR-78/79; PC-03/04 |
| Wrong-booking payment has the correct amount | BP-06 rejects its use; does not alter its legitimate booking/payment | BR-32; UC-12 |
| Repeated confirming callback arrives after showtime start or cancellation | Preserve original confirmation and any later legitimate cancellation/refund result; no new reversal from callback repetition | BR-79; UC-12, State Analysis section 6.2 |
| Notification service fails | BP-06 retains booking/tickets and retries delivery using existing identities | BR-66; UC-13 |
| Refund/reversal service outcome is unknown | BP-06/BP-07 preserve outstanding compensation and do not claim success; recovery policy remains open | State Analysis section 6.2 and section 11 |

These reviews establish document consistency, not executed application-test
results. QA-04 still requires executable E2E coverage of the five mandatory
workflows and the demo sequence from Requirements section 4.

## 12. Traceability and scope boundaries

| Required business workflow | Process coverage | Requirement coverage in this process analysis |
| --- | --- | --- |
| UC-01 — System setup | BP-01 | FR-10–FR-14 |
| UC-02 — Account registration | BP-02 | FR-10 |
| UC-03 — Customer booking | BP-03 and BP-06 | FR-01–FR-05, FR-07–FR-08, FR-10 |
| UC-04 — Guest booking | BP-04 and BP-06 | FR-01–FR-09 |
| UC-05 — Showtime operation | BP-05 with BP-03/BP-04 and BP-08 | FR-03–FR-08, FR-14, FR-17 |
| Additional cancellation workflow | BP-07 | FR-09 |

This deliverable focuses on the end-to-end processes requested by SA-03. Other
required actor goals remain covered by SA-01: account profile/history management
(UC-09), operational booking viewing/Admin management (UC-20), user/role management
(UC-21), and reports (UC-23). They remain in project scope. This document does
not invent Admin mutation commands or metric formulas that the sources leave
undefined. FR-15/16/18 coverage is not claimed through the five mandatory flows.

## 13. Unresolved policies and consistency findings

No change to the upstream permissions, booking states, or showtime transitions
was needed. The existing documents leave the following process details unresolved;
they are carried forward explicitly rather than silently finalized here.

| Topic | Upstream reference | Consequence for process design |
| --- | --- | --- |
| Approved business policies | Business Rules classification and final decision table | Timing (10-min hold), isolated-seat, cancellation/refund, showtime lifecycle, concurrency, and `404` scope policies are approved team baseline. |
| Payment/refund/reversal recovery | UC-12/15 and Use Case Analysis section 8; State Analysis sections 6/11 | Define durable service recovery, reconciliation, retries, compensation persistence, and truthful interim user feedback; diagrams do not imply distributed atomicity. |
| Hold revision before payment | State Analysis SR-04 and section 11 | Update-versus-replacement and preservation of old selection on failure remain open; refreshing/retrying never extends expiry. |
| Verification, provisioning & Google OAuth | Actor Analysis account notes; Use Case Analysis section 8 | Confirm Admin/Staff/Manager provisioning, verification expiry/resend/repeated-proof policies, and Google OAuth (`EXT-04`) same-email account-linking policy. |
| Booking-code protection | SEC-03/08, BR-30/37/67/91 | Specify the code-access verification details while preserving ownership and masked private information. |
| Couple ticket count | Domain Model (`1 : 0..1`) and Business Rules (`BR-29`) | Confirmed as **1 Ticket (1 QR code) per Couple Seat Selection pair** across booking, delivery, cancellation, and check-in. |
| Configuration changes/removal and genre scope | UC-16–UC-18 and Use Case Analysis section 8 | Confirm destructive-operation rules for referenced data and the intended extent of genre management; do not infer unrestricted CRUD from setup steps. |
| Lifecycle command timing | State Analysis section 8/11 | Confirm stricter open/start/end command guards if needed; scheduled-time cutoff is independent of manual lifecycle progression. |
| Administrative mutations, reports & extension providers | UC-20/UC-23/UC-24; State Analysis section 11 | Define approved Admin booking commands and report formulas separately; confirm exact `EXT-02` payment gateway and `EXT-03` LLM provider configuration. |

The five mandatory success processes, their responsible participants, and their
decision/exception paths are documented and cross-reviewed. Open policy details
retain their upstream status and do not remove the corresponding capability
from project scope.
