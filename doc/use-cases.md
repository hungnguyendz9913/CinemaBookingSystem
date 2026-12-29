# Use Case Analysis — Cinema Ticket Booking System

Deliverable for [SA-01 — Use Case Analysis](https://github.com/hungnguyendz9913/CinemaBookingSystem/issues/4).

## 1. Sources, scope, and conventions

This analysis derives from [Software Requirements](requirement.md),
[Actor Analysis](actor-analysis.md), and [Business Rules](business-rules.md).
[Domain Model](domain-model.md) supplies the related business terminology.
The requirements and upstream analyses remain the source of truth.

- `UC-01` through `UC-05` retain the identifiers and meanings of the five
  mandatory business workflows in Requirements section 4. They are composite
  use cases, expanded through the supporting use cases `UC-06` through `UC-23`.
- A primary actor initiates a goal. A secondary actor participates in that goal
  without initiating it. Other human participants in composite workflows are
  listed explicitly. Internal services are collaborators, not external actors.
- All five roles are primary actors for their permitted goals. Core, Payment,
  and Notification Services belong inside the system boundary; Mailpit is
  supporting email infrastructure. Under the team's extension opt-in decision
  (`EXT-01`–`EXT-05`), Google Identity Provider (`EXT-04`), Real Payment Gateway
  (`EXT-02`), and LLM-based Assistant Service (`EXT-03`) act as external
  secondary system actors, while WebSocket seat sync (`EXT-01`) and `k6`
  load testing (`EXT-05`) are in project scope.
- Every scenario below is subject to the common controls in section 3.
  Numbered steps describe the main success scenario; alternatives identify
  their triggering condition and outcome.
- **Approved baseline policies:** Business policies marked **[Approved]** in
  Business Rules (10-minute hold, isolated-seat rules, pre-payment price lock,
  cancellation/refund policy, showtime lifecycle, concurrency rules, `404` scope,
  and 1 Ticket per Couple pair) form the active team baseline.
- Detailed screens, routes, API schemas, and database design belong to
  downstream design work and are not prescribed here.

## 2. Use case catalog and actors

| ID | Goal | Primary actor(s) | Other human participants / internal collaborators | Requirements |
| --- | --- | --- | --- | --- |
| UC-01 | Set up the system | Admin | Core Service | FR-10–FR-14 |
| UC-02 | Register and access a Customer account | Guest, becoming Customer | Core; verification email infrastructure | FR-10 |
| UC-03 | Book tickets as a Customer | Customer | Core, Payment, Notification | FR-01–FR-05, FR-07–FR-08, FR-10 |
| UC-04 | Book tickets as a Guest | Guest | Core, Payment, Notification | FR-01–FR-09 |
| UC-05 | Operate a showtime | Manager | Guest/Customer book; Staff/Manager check in; Core, Payment, Notification | FR-03–FR-08, FR-14, FR-17 |
| UC-06 | Discover movies and showtimes | Guest, Customer; public access for all roles | Core | FR-01–FR-02 |
| UC-07 | Register and verify email | Guest | Core; verification email infrastructure | FR-10 |
| UC-08 | Sign in, maintain a session, and sign out | Guest signing in; authenticated Customer, Staff, Manager, Admin | Core; external Google Identity Provider (`EXT-04`) | FR-10, EXT-04 |
| UC-09 | Manage own profile and view booking history | Customer | Core | FR-10 |
| UC-10 | Select and reserve seats | Guest, Customer | Core (WebSocket + REST sync under `EXT-01`) | FR-03–FR-04, EXT-01 |
| UC-11 | Select concessions and review booking information | Guest, Customer | Core | FR-05–FR-06, FR-10, FR-13 |
| UC-12 | Pay and confirm a booking | Guest, Customer | Core, Payment Service (simulated + `EXT-02` real payment gateway) | FR-07, EXT-02 |
| UC-13 | Receive QR e-tickets | Guest, Customer as recipients | Core, Notification Service; email infrastructure | FR-08 |
| UC-14 | Look up a booking | Guest, Customer | Core | FR-06, FR-09–FR-10 |
| UC-15 | Cancel an eligible booking | Guest, Customer | Core, simulated Payment Service | FR-09 |
| UC-16 | Manage cinema clusters, rooms, and seat maps | Admin | Core | FR-11 |
| UC-17 | Enter genres and manage movies | Admin | Core | FR-12 |
| UC-18 | Configure prices and concession combos | Admin | Core | FR-13 |
| UC-19 | Manage showtimes and their lifecycle | Admin, Manager within assigned cluster | Core | FR-14 |
| UC-20 | View and administer bookings | Admin; Manager for viewing only | Core; Payment for full cancellation refund | FR-15 |
| UC-21 | Manage users and assigned roles | Admin | Core | FR-16 |
| UC-22 | View audience lists and check in tickets | Staff, Manager within assigned cluster | Core | FR-17 |
| UC-23 | View revenue, ticket sales, and occupancy reports | Admin, Manager within assigned cluster | Core | FR-18 |
| UC-24 | Query LLM virtual assistant (`EXT-03`) | All roles (public discovery Q&A) | Core; external LLM-based service | EXT-03 |

Customer inherits Guest capabilities; Manager inherits Staff capabilities.
No further role inheritance is assumed. An account holder can use Guest
checkout while unauthenticated. Admin's system-wide administrative scope
does not grant ticket check-in or dedicated audience-list permissions.

## 3. Common preconditions and guarantees

1. Protected operations require a valid authenticated session and the role
   specified in the catalog. Guest checkout and public discovery require no
   account. Customer account access follows email verification.
2. The server enforces role permissions, ownership, booking-code validation,
   and cinema scope. Manager and Staff are each assigned to one cinema cluster.
   The server derives resource scope rather than trusting client identifiers.
3. Missing/expired authentication fails with 401; a disallowed role fails with
   403. Another user's private resource returns 404. An individual resource
   outside cinema scope returns 404 under Actor Analysis and proposed BR-92.
   Lists and aggregates are filtered to the caller's permitted scope.
4. Booking-code access is a separate authorization path from account ownership.
   Invalid or unauthorized lookup reveals no private information. Responses
   mask personal information as required by SEC-08 and BR-91.
5. Inputs are validated on the server. Sensitive routes are rate limited;
   rejected requests must not produce an unauthorized state change.
   Lists are paginated with `pageSize ≤ 100`.
6. The server determines business time. Display uses Vietnamese text,
   `Asia/Ho_Chi_Minh`, and VND. Under proposed BR-56, `on_sale` alone does
   not permit booking at or after the scheduled start time.
7. Prices and payment associations are verified on the server. Service calls
   respect database ownership (ARC-04) and server-to-server authentication
   (SEC-07). Forged, expired, or replayed payment events cannot authorize a
   booking. Valid duplicate delivery is handled idempotently under BR-35/79.
8. A service failure is reported without exposing secrets or internal errors.
   An unknown payment outcome is not presented as a successful booking;
   subsequent verified processing follows UC-12. Notification failure follows
   UC-13 and does not undo a confirmed booking.

These controls apply to both main and alternative scenarios. They supplement
the explicit success and failure postconditions below.

## 4. Use case diagrams

These Mermaid diagrams use ovals for use cases and a box for the whole-system
boundary. Solid lines show actor associations, including inherited access
where drawn. Dotted arrows labelled `include` denote required sub-behavior;
they do not specify execution order. The composite workflows are expanded
in section 5. Internal services are omitted; external extension actors
(`Google Identity Provider`, `Real Payment Gateway`, `LLM Service`) collaborate
behind Core/Payment boundaries in the corresponding supporting use cases.

### 4.1 Discovery, accounts, and booking

```mermaid
flowchart LR
    G["Guest"]
    C["Customer"]
    U["Customer / Staff / Manager / Admin"]
    P["All roles: public access"]
    subgraph System["Cinema Ticket Booking System"]
        D(["UC-06 Discover movies and showtimes"])
        VA(["UC-24 LLM virtual assistant"])
        R(["UC-07 Register and verify email"])
        A(["UC-08 Sign in / session / sign out"])
        H(["UC-09 Own profile and history"])
        CB(["UC-03 Customer booking"])
        GB(["UC-04 Guest booking"])
        S(["UC-10 Select and reserve seats"])
        B(["UC-11 Concessions and booking review"])
        Pay(["UC-12 Pay and confirm"])
        T(["UC-13 Receive QR e-tickets"])
        L(["UC-14 Booking lookup"])
        X(["UC-15 Cancel booking"])
        Pay -. include .-> T
        CB -. include .-> D
        CB -. include .-> S
        CB -. include .-> B
        CB -. include .-> Pay
        GB -. include .-> D
        GB -. include .-> S
        GB -. include .-> B
        GB -. include .-> Pay
        GB -. include .-> L
    end
    P --- D
    P --- VA
    G --- R
    G --- A
    U --- A
    C --- H
    C --- CB
    G --- GB
    G --- L
    C --- L
    G --- X
    C --- X
    G --- T
    C --- T
```

UC-13 is initiated by successful confirmation inside UC-12; its email delivery
can complete later. A failed attempt at UC-12 never issues tickets. UC-14 is
included in the complete mandatory Guest workflow as specified by Requirements
section 4; lookup is also available independently after booking.

### 4.2 Administration and cinema operations

```mermaid
flowchart LR
    A["Admin"]
    M["Manager: assigned cinema cluster"]
    S["Staff: assigned cinema cluster"]
    subgraph System["Cinema Ticket Booking System"]
        C(["UC-16 Cinema clusters, rooms, seat maps"])
        F(["UC-17 Genres and movies"])
        P(["UC-18 Prices and concession combos"])
        T(["UC-19 Showtimes and lifecycle"])
        B(["UC-20 Booking viewing / administration"])
        U(["UC-21 Users and assigned roles"])
        I(["UC-22 Audience lists and check-in"])
        R(["UC-23 Reports"])
    end
    A --- C
    A --- F
    A --- P
    A --- T
    A --- B
    A --- U
    A --- R
    M --- T
    M --- B
    M --- I
    M --- R
    S --- I
```

Manager's UC-20 association permits viewing only. UC-01 composes UC-08 and
UC-16–UC-19. UC-02 composes UC-07–UC-09. UC-05 coordinates UC-19, a
Guest/Customer booking, and UC-22; it does not give Manager booking rights.

## 5. Five mandatory business workflows

### UC-01 — Set up the system

**Primary actor:** Admin. **Secondary actors:** None.
**Internal collaborator:** Core Service.
**References:** FR-10–FR-14; BR-18, BR-51–BR-60.

**Preconditions:** An Admin account has been provisioned; the system is available.
The deployment operator bootstraps the first Admin under `BR-100` before setup.

**Main success scenario:**

1. Admin signs in through UC-08.
2. Admin creates a cinema cluster through UC-16.
3. Admin creates its screening room and visual seat map through UC-16.
4. Admin enters genres and movies through UC-17.
5. Admin configures price tables and concession combos through UC-18.
6. Admin schedules a movie in the room through UC-19.

**Success postconditions:** The configured cluster, room, seats, movies, pricing,
and scheduled showtime are available for the next operational steps. Scheduling
alone does not imply that sales have opened.

**Alternatives and exceptions:** Invalid setup data at steps 2–6 is rejected by
the relevant supporting use case and corrected before continuing. A scheduling
conflict at step 6 leaves the conflicting change unapplied. Failed login stops
the workflow. Previously saved valid configuration remains; a single transaction
across all setup steps is not assumed.

### UC-02 — Register and access a Customer account

**Primary actor:** Guest, becoming Customer. **Secondary actors:** None.
**Internal collaborators:** Core and verification email infrastructure.
**References:** FR-10; SEC-01–SEC-02.

**Preconditions:** The user is unauthenticated and can receive verification email.

**Main success scenario:**

1. Guest submits registration details through UC-07.
2. Guest verifies the email address through UC-07.
3. The verified user signs in as Customer through UC-08.
4. Customer opens their booking history through UC-09.

**Success postconditions:** A verified Customer account and authenticated session
exist; the user sees only their own history, which may be empty.

**Alternatives and exceptions:** Invalid registration or verification prevents
completion at steps 1–2. Verification delivery failure leaves registration
incomplete. Failed sign-in does not establish a session. Empty history at step 4
is a successful result. For a registered account's password recovery, see UC-08.

### UC-03 — Book tickets as a Customer

**Primary actor:** Customer. **Secondary actors:** None.
**Internal collaborators:** Core, simulated Payment, and Notification Services.
**References:** FR-01–FR-05, FR-07–FR-08, FR-10; BR-25, BR-27–BR-29, BR-74.

**Preconditions:** Customer is signed in with verified email; an eligible showtime
and configured prices exist.

**Main success scenario:**

1. Customer finds a movie/showtime using search, autocomplete, and filters (UC-06).
2. Customer selects a showtime and reserves seats (UC-10).
3. Customer selects optional concessions and reviews prefilled contact and booking
   information, including the total (UC-11).
4. Customer confirms the information and pays through the simulated service (UC-12).
5. The system confirms the booking and sends QR e-tickets by email (UC-13).

**Success postconditions:** The booking belongs to the Customer; seats are booked,
payment is associated with the confirmed booking, and QR e-tickets are delivered.
The booking appears in the Customer's history.

**Alternatives and exceptions:** Unavailable seats require reselection. No matching
price or conflicting pricing prevents payment. Failed payment may be retried only
while the hold and showtime remain eligible. Expiration/start-time races, duplicate
payments, and email failures follow UC-10–UC-13; none may issue duplicate tickets.
Lost authentication requires reauthentication without extending the hold.

### UC-04 — Book tickets as a Guest

**Primary actor:** Guest. **Secondary actors:** None.
**Internal collaborators:** Core, simulated Payment, and Notification Services.
**References:** FR-01–FR-09; BR-25–BR-26, BR-28–BR-30, BR-73.

**Preconditions:** Guest is unauthenticated; an eligible showtime and prices exist.

**Main success scenario:**

1. Guest discovers and chooses a showtime (UC-06).
2. Guest selects and reserves seats (UC-10).
3. Guest selects optional concessions, enters required contact information, and
   reviews the booking and total (UC-11).
4. Guest pays without registering or signing in (UC-12).
5. The system confirms the booking and emails QR e-tickets (UC-13).
6. Guest uses the booking code to look up the booking (UC-14).

**Success postconditions:** A confirmed booking without a User Account association
exists; Guest receives the tickets and can retrieve authorized booking information
using its code.

**Alternatives and exceptions:** Invalid/missing contact data prevents payment.
Seat, pricing, payment, and delivery failures follow UC-10–UC-13. Invalid or
unauthorized code lookup at step 6 reveals no private information and does not
undo a successful booking. Registration is never required to recover this flow.

### UC-05 — Operate a showtime

**Primary actor:** Manager. **Other human participants:** Guest/Customer and Staff
(Manager may perform Staff duties). **External secondary actors:** None.
**Internal collaborators:** Core, Payment, and Notification Services.
**References:** FR-03–FR-08, FR-14, FR-17; BR-43–BR-60, BR-72, BR-80.

**Preconditions:** Manager and participating Staff are authenticated and assigned
to the relevant cluster. Movie, screening room, seat map, and pricing exist.

**Main success scenario:**

1. Manager creates a showtime and assigns a room in their cluster (UC-19).
2. Manager opens sales, setting the showtime to `on_sale` (UC-19).
3. Guests/Customers book and receive tickets (UC-04/UC-03).
4. Staff or Manager views the audience list and checks in valid ticket holders (UC-22).
5. Manager starts the showtime, setting it to `started` (UC-19).
6. Manager ends the showtime, setting it to `completed` (UC-19).

**Success postconditions:** The showtime is completed; confirmed bookings and
check-in records are retained for authorized operational viewing and reporting.

**Alternatives and exceptions:** Cross-cluster access is rejected. Room conflicts
or illegal lifecycle transitions leave the showtime unchanged. Invalid, cancelled,
or used tickets fail check-in. Under proposed time-boundary rules, reaching the
scheduled start stops reservations, confirmation, cancellation, and check-in even
if status still reads `on_sale`; pending bookings expire and unused successful
payments are reversed through UC-12. A completed showtime cannot be reopened.

## 6. Supporting use case specifications

### UC-06 — Discover movies and showtimes

**Primary actors:** Guest, Customer; public access also available to other roles.
**Secondary actors:** None. **Collaborator:** Core.
**References:** FR-01–FR-02.
**Preconditions:** None beyond access to the public application.

**Main success scenario:**

1. User browses movies and opens movie details and showtimes.
2. User enters search text; the system returns movie/showtime autocomplete suggestions.
3. User selects a suggestion or submits the search.
4. User combines cinema, date, format (2D/3D/IMAX), and time-slot filters.
5. The system returns matching paginated results; user selects a showtime to book.

**Success postconditions:** Matching public information is shown; no seats are held.
**Alternatives and exceptions:** No matches produces an empty result with editable
filters. Invalid filter values are rejected. Unavailable results or a showtime that
has ceased to be eligible cannot bypass validation in UC-10.

### UC-07 — Register and verify email

**Primary actor:** Guest. **Secondary actors:** None.
**Collaborators:** Core and verification email infrastructure; the sending service
is an architectural decision, as stated in Actor Analysis.
**References:** FR-10; SEC-04, SEC-06, SEC-08.
**Preconditions:** User is unauthenticated.

**Main success scenario:**

1. Guest provides the required registration details and submits the form.
2. The server validates the details and records an unverified registration.
3. The system sends email verification instructions.
4. Guest opens the single-use 24-hour link and sets the password. Core redeems the proof and stores the password hash in one transaction.
5. The account is marked email-verified and becomes eligible for Customer sign-in.

**Success postconditions:** A verified Customer account exists; authentication is
performed separately through UC-08.
**Alternatives and exceptions:** Invalid data or an existing email prevents creation
of a duplicate account. Invalid verification proof does not verify the account.
Email failure leaves it unverified. Resend follows BR-98, replaces the old link,
and gives generic feedback. Reused or expired links do not verify the account.

### UC-08 — Sign in, maintain a session, and sign out

**Primary actors:** Guest signing in; authenticated Customer, Staff, Manager, Admin.
**Secondary actors:** Google Identity Provider (`EXT-04`, for Google sign-in). **Collaborator:** Core.
**References:** FR-10, EXT-04; SEC-01–SEC-03, SEC-05–SEC-06.
**Preconditions:** A verified account with password credentials exists, or the user initiates Customer Google OAuth (`EXT-04`). Staff/Manager and initial Admin complete activation under BR-100.

**Main success scenario:**

1. User signs in with a password or completes Google OIDC. Core validates the browser flow and token, then resolves Google `sub`. It signs in a linked active Customer or creates an eligible new Customer under BR-104. An existing email alone does not establish a session or link.
2. The system issues a 15-minute access token kept only in memory and a refresh
   token stored as a hash server-side and delivered via the restricted secure cookie.
3. Protected requests validate the token against current session version, role and scope. When refresh is needed, Core validates and rotates the token. Role or cluster changes invalidate old access tokens and all refresh families under BR-101.
4. User signs out; the server revokes the session and the client clears its access token.

**Success postconditions:** Access is available only within the authenticated role;
after logout, the refresh session cannot be reused.
**Alternatives and exceptions:** Invalid credentials/unverified Customer do not
establish a session. Tampered/expired access tokens fail with 401. Refresh-token
reuse returns 401 and revokes the token family. Invalid Origin on refresh/logout
is rejected with 403; excessive attempts return 429. Account locking revokes
refresh sessions under SEC-02. Changing or resetting credentials ends all
sessions under BR-109–BR-111.

**Password change and recovery (BR-109–BR-110).** An authenticated local
account holder supplies their current and new passwords. From sign-in, a user
can request a reset and sees generic check-email guidance. Eligible Customer,
Staff and Manager accounts receive a 30-minute one-time link at their current
verified address. The deployment operator starts an Admin reset through Core.
The holder submits the valid proof and their new password, then signs in
again. Google-only Customers use Google account recovery.

**Explicit Google linking (BR-104).** A Customer signs in with their existing
password, selects `Liên kết Google` in SCR-ACC-01 and reconfirms the password.
Core binds the consent flow to that session, checks the Google subject and
matching verified email, and saves the link without changing booking ownership.
If the subject is already linked, the session expired, or Core rejects role
or email, the stored account is unchanged.

### UC-09 — Manage own profile and view booking history

**Primary actor:** Customer. **Secondary actors:** None. **Collaborator:** Core.
**References:** FR-10; BR-27, BR-74, BR-109–BR-111; SEC-03, SEC-08.
**Preconditions:** Customer is authenticated.

**Main success scenario:**

1. Customer opens their profile and views their account information.
2. Customer edits their full name and optional phone; Core validates and saves them.
3. Customer opens their paginated booking history.
4. Customer selects an owned booking to view details through UC-14.

**Success postconditions:** Valid profile changes are saved; only owned history
and details are returned.
**Alternatives and exceptions:** Customer may only view the profile without editing.
Invalid edits leave stored data unchanged. Empty history is valid. Attempts to
access another account's private records return 404.

**Email change (BR-111).** A Customer with a local password requests a new
address after password confirmation. They sign in as the same Customer to
confirm both mailbox links in either order. Core updates the verified address
only after both valid confirmations and rechecks uniqueness. If a proof expires
or the address is taken, the current email remains available for sign-in. A
successful change sends notices and ends all sessions. Bookings retain their
recorded contact and any Google association retains its provider subject.

### UC-10 — Select and reserve seats

**Primary actors:** Guest, Customer. **Secondary actors:** None. **Collaborator:** Core.
**References:** FR-03–FR-04; BR-01–BR-17, BR-56, BR-61–BR-63, BR-85–BR-88.
**Preconditions:** A showtime with a seat map has been selected and is eligible
for reservations. Under proposed BR-56 it is `on_sale` and before scheduled start.

**Main success scenario:**

1. The system displays the visual seat map with Regular, VIP, and Couple units.
2. Seat availability stays synchronized continuously while the user selects seats.
3. User requests a selection for this showtime; Couple units include both physical seats.
4. The server validates availability and the isolated-seat rule using the requested
   final selection, seating segments, and current holds/bookings.
5. The server accepts the reservation without allowing competing holds or bookings
   of the same seats and returns the authoritative expiry time.

**Success postconditions:** Selected seats are held for the booking and unavailable
to competing users. Under proposed BR-08/12, expiry is 10 minutes after creation
and the hold is valid only while server time is strictly earlier than expiry.
**Alternatives and exceptions:** A competing request wins or a seat becomes
unavailable: reject the affected reservation and return current availability for
reselection. A partial Couple selection or a selection that violates BR-86 is
rejected. BR-86 allows an unavoidable isolated unit at a physical segment edge
for a contiguous group. Existing isolated units may be filled or preserved under
BR-16. Expiry releases only seats still held by that
reservation; confirmed bookings are unaffected. Refresh/payment retry never extends
the hold. Expired holds require a new valid selection; rate limits prevent abuse.
Continuous synchronization is mandatory and uses WebSocket real-time updates
(`EXT-01`) with REST polling fallback; neither transport grants a hold on its own.

### UC-11 — Select concessions and review booking information

**Primary actors:** Guest, Customer. **Secondary actors:** None. **Collaborator:** Core.
**References:** FR-05–FR-06, FR-10, FR-13; BR-18–BR-27, BR-73–BR-74, BR-81–BR-84, BR-108.
**Preconditions:** Seats are reserved for an eligible showtime; payment has not
yet been initiated for this booking.

**Main success scenario:**

1. User selects active concession combos and quantities, or chooses no concessions.
2. Guest enters required contact/booking information; for Customer, the system
   prefills available account information for review.
3. The server validates quantities/contact data and selects the applicable price
   table; it calculates ticket and concession subtotals and the booking total in VND.
4. The system displays the showtime, seats, concessions, contact information,
   total, and remaining reservation time; user confirms the information.
5. Before the first payment attempt, the server rechecks the selected combos
   and locks the booking contents and price snapshot under BR-84 and BR-108,
   then continues to UC-12.

**Success postconditions:** Reviewed contact information and a server-calculated
locked booking are ready for payment; Customer bookings are associated with the
authenticated Customer and Guest bookings have no account association.
**Alternatives and exceptions:** Invalid data is corrected before payment. Under
BR-81–BR-83, missing pricing or unresolved multiple matching tables blocks
payment. User may revise choices before locking, subject to UC-10 and repricing.
If a combo was archived before the lock, the user removes or replaces it and
reviews the recalculated total before proceeding.
After payment initiation, content edits are rejected; retries retain the same
snapshot. Expiry or showtime ineligibility blocks checkout without extending the hold.

### UC-12 — Pay and confirm a booking

**Primary actors:** Guest, Customer. **Secondary external actors:** Real Payment Gateway (`EXT-02`, when external gateway mode is selected).
**Collaborators:** Core and Payment Service (simulated + `EXT-02` gateway adapter).
**References:** FR-07, EXT-02; BR-28, BR-31–BR-35, BR-56, BR-63–BR-65, BR-72,
BR-77–BR-80, BR-84; ARC-04; SEC-07.
**Preconditions:** A pending booking has valid reviewed information and locked
contents/prices, an active reservation, and an eligible showtime.

**Main success scenario:**

1. User initiates simulated payment or selects VNPAY Sandbox when enabled and eligible for the locked total.
2. The system creates/reuses the identified payment attempt associated with this
   booking; Payment Service processes the simulated attempt or adapts the
   VNPAY request and verifies its signed IPN before relaying confirmable gateway success.
3. Core receives an authenticated success notification and verifies the payment
   identifier, booking association, and amount against the locked snapshot.
4. Core serializes confirmation against expiry and showtime changes; at commit
   time it verifies that the hold still owns the selected seats, has not expired,
   the showtime is eligible, and no payment has already confirmed the booking.
5. Core confirms the booking, makes the seats booked, and triggers UC-13 once.

**Success postconditions:** Exactly one successful payment confirms this booking;
the selected seats are booked and ticket issuance is triggered.
**Alternatives and exceptions:**

- Payment fails: no confirmation or tickets; retry is allowed only while the
  original reservation and showtime remain eligible, with unchanged contents/prices.
  A VNPAY return without IPN leaves the attempt pending. Reconcile unknown
  outcomes before starting another attempt or switching mode.
- Hold expires or scheduled start/status cutoff is reached: expire the pending
  booking and release its held seats; a late successful payment is reversed once.
- Payment amount is wrong: do not confirm; reverse the unused successful payment
  once under BR-78. A payment belonging to another booking cannot confirm this
  booking or alter its legitimate booking.
- A valid callback is repeated for the confirming payment: preserve its existing
  result, including when the repeat arrives after showtime start. Do not reverse
  the confirming payment or issue more tickets.
- A different payment succeeds after another payment confirmed this booking:
  reverse the additional payment once and preserve the confirmed booking/tickets.
- Unverified event or unknown service outcome: do not infer confirmation from a
  browser redirect. Report the unresolved attempt; process verified results using
  the same identifiers and rules without duplicate effects. Retry and operator
  reconciliation follow System Architecture §5.4.

Reversals occur through Payment Service (including via `EXT-02` gateway
refund/reversal adapter when applicable), never by writing its database from
Core. All state, locking, idempotency, and reversal policies above reflect the
**Approved** team baseline in Business Rules.

### UC-13 — Receive QR e-tickets

**Primary actors:** Guest, Customer as recipients. **Secondary external actors:** None.
**Trigger:** Successful booking confirmation in UC-12.
**Collaborators:** Core, Notification Service, and email infrastructure (Mailpit in demo).
**References:** FR-08; BR-29, BR-46, BR-66.
**Preconditions:** Booking is confirmed with valid contact email.

**Main success scenario:**

1. The system issues the booking's electronic tickets with QR identifiers.
2. The system requests email delivery through Notification Service.
3. The recipient receives the QR e-tickets and booking reference by email.

**Success postconditions:** Issued tickets belong to the confirmed booking and
the recipient receives them.
**Alternatives and exceptions:** Email delivery failure preserves the booking and
issued tickets; delivery can be retried without reissuing tickets under BR-66.
Unconfirmed/expired bookings cannot obtain tickets. Under the confirmed Domain
Model relationship (`Seat Selection — Ticket = 1 : 0..1`), each Couple Seat
Selection issues one Ticket (one QR identifier) for the complete pair.

### UC-14 — Look up a booking

**Primary actors:** Guest, Customer. **Collaborators:** Core and Notification.
**References:** FR-06, FR-09–FR-10, BR-30/34/67/70/91, BR-102–BR-103.

1. Caller submits the booking code in the lookup form. Core validates it and returns the limited booking summary.
2. For QR viewing or cancellation, the caller requests an OTP. Notification sends it only to the booking's recorded email.
3. Core checks the booking-scoped OTP, expiry and attempt limits. A valid code is consumed and Core grants 10 minutes of access for this booking. The detail shows permitted masked contact information and currently valid QR tickets.
4. An authenticated Customer accessing an owned booking through history uses ownership and can view authorized details directly.

**Exceptions.** Invalid or unauthorized lookup returns a safe result without private information. Proof expiry, retry limits, resend and replacement follow BR-103. A cancelled or expired booking retains its true status and exposes no usable QR. The scoped authorization creates no account session.

### UC-15 — Cancel an eligible booking

**Primary actors:** Guest, Customer. **Secondary actors:** None.
**Collaborators:** Core and simulated Payment Service.
**References:** FR-09; BR-36–BR-42, BR-70; Business Rules section 9.2.
**Preconditions:** For the code path, the booking-scoped authorization from UC-14 is current. The Customer history path uses authenticated ownership.
Under BR-38, booking is confirmed, showtime is `on_sale`, server time is
before scheduled start, and none of its tickets has been checked in.

**Main success scenario:**

1. User opens the authorized booking through UC-14 and requests cancellation.
2. The system presents cancellation terms and the full-booking scope; user confirms.
3. The server rechecks authorization and eligibility, serializing cancellation
   against check-in so both conflicting operations cannot succeed.
4. The system cancels the entire booking including concessions, invalidates its
   tickets, and releases the booked seats.
5. The system performs a full simulated refund of the confirming payment through
   Payment Service without duplicating the refund.

**Success postconditions:** Booking is cancelled, tickets cannot be used, seats
are released, and one full refund obligation exists for the confirming payment.
Payment completion is reported separately after verification.
**Alternatives and exceptions:** User declines confirmation: no change. Ineligible,
checked-in, unauthorized, or already-cancelled booking: no new cancellation/refund.
If check-in wins the race, cancellation fails; if cancellation wins, check-in fails.
The policy covers the entire booking. On a refund failure or timeout, show an
outstanding refund and follow the recovery contract in System Architecture §5.4.

### UC-16 — Manage cinema clusters, rooms, and seat maps

**Primary actor:** Admin. **Secondary actors:** None. **Collaborator:** Core.
**References:** FR-11; BR-01, BR-106–BR-107; Domain Model entity relationships and constraints.
**Preconditions:** Admin is authenticated.

**Main success scenario:**

1. Admin views configured cinema clusters and creates or edits a cluster.
2. Admin creates or edits a screening room belonging to that cluster.
3. Admin configures the room's visual seat map with Regular, VIP, and Couple seats.
4. The server validates associations and seat configuration, saves the configuration,
   and displays the resulting room layout. Publishing a revision gives new
   showtimes the new layout while existing showtimes keep theirs.

**Success postconditions:** Valid cluster/room/seat-map configuration is stored
and available for scheduling; physical seats are distinct from availability per showtime.
**Alternatives and exceptions:** Invalid associations or incomplete Couple units
are rejected. Manager can assign an eligible room to a showtime within scope.
Room and layout configuration is Admin-only. Admin can archive or restore rooms
and clusters under BR-106. A blocked archive keeps the resource active and
shows the conflict. Room updates preserve their parent cluster under BR-107.

### UC-17 — Enter genres and manage movies

**Primary actor:** Admin. **Secondary actors:** None. **Collaborator:** Core.
**References:** FR-12; BR-105–BR-107; Requirements UC-01; Actor Analysis, System administration.
**Preconditions:** Admin is authenticated.

**Main success scenario:**

1. Admin views the genre list and adds or renames the genres needed for setup.
2. Admin creates or edits a movie and its relevant genre information.
3. The server validates the data and saves it.
4. Admin reviews the saved movie, now available for showtime scheduling.

**Success postconditions:** Valid movie/genre information is stored.
**Alternatives and exceptions:** Invalid data is rejected without applying the
change. Content is escaped when displayed. Genre actions are limited to listing,
entry, and renaming (no archive/delete); movie edits can change genre assignments.
Admin can archive or restore a movie subject to BR-106. Duration edits preserve
existing scheduled intervals (BR-107).

### UC-18 — Configure prices and concession combos

**Primary actor:** Admin. **Secondary actors:** None. **Collaborator:** Core.
**References:** FR-13; BR-18–BR-24, BR-81–BR-84, BR-106, BR-108.
**Preconditions:** Admin is authenticated.

**Main success scenario:**

1. Admin views pricing configuration and creates or edits ticket price tables
   with applicable criteria.
2. Admin creates or edits concession combos and their configured prices.
3. The server validates and saves the configuration.
4. The system uses the configured data to calculate subsequent eligible bookings.

**Success postconditions:** Pricing and active combos are available to checkout.
Existing locked and confirmed bookings retain their snapshots under BR-24/84.
**Alternatives and exceptions:** Invalid price/configuration is rejected. Missing
or ambiguous applicable pricing blocks checkout under BR-82/83. Exact pricing
criteria and priority require confirmation. Admin can archive or restore a combo.
For a previously selected combo that was archived before the lock, Core returns
the customer to review to remove or replace it and confirm the recalculated total
before payment. Already locked selections continue under BR-84 and BR-108.

### UC-19 — Manage showtimes and their lifecycle

**Primary actors:** Admin, Manager. **Secondary actors:** None. **Collaborator:** Core.
**References:** FR-14; BR-51–BR-60, BR-69, BR-72, BR-80, BR-92, BR-106–BR-107.
**Preconditions:** Actor is authenticated. Manager's target cluster/room is within
their assigned scope. Scheduling and opening sales require an active movie, room
and parent cluster. Completed showtime and booking history remains accessible
within the existing scope.

**Main success scenario:**

1. Actor creates a showtime, selects a movie, assigns a screening room, and enters
   scheduled start time and format.
2. The server validates scope and scheduling conflicts, then saves the showtime
   in proposed `draft` state. Actor may edit it while permitted.
3. Actor opens sales, transitioning to `on_sale`.
4. Actor starts the screening, transitioning to `started`.
5. Actor ends the screening, transitioning to `completed`.

**Success postconditions:** The showtime follows the lifecycle; booking and
check-in eligibility reflect status and server-time boundaries.
**Alternatives and exceptions:** Room overlaps are rejected under BR-57. A Manager
cannot assign another cluster's room. Under BR-59, active reservations or confirmed
bookings prevent movie/room/start-time changes. Illegal transitions or reopening a
completed showtime are rejected. Starting expires pending bookings and releases
their holds; successful unused payments follow UC-12. Booking and check-in stop
at scheduled start even if Manager has not yet changed the status. A draft
referencing archived configuration stays in `draft` until the actor restores
the resource if authorized or selects an eligible replacement under the existing
showtime-edit rules.

### UC-20 — View and administer bookings

**Primary actors:** Admin and Manager. **Collaborators:** Core and Payment.
**References:** FR-15, BR-38–BR-42, BR-75–BR-76, BR-93.
**Preconditions:** Actor is authenticated. Manager is assigned to the booking's cluster for viewing.

1. Actor opens the paginated booking list. Core limits Manager results to the assigned cluster and allows Admin system-wide scope.
2. Actor opens a booking. Core rechecks scope and returns authorized details. Admin receives the current cancellation eligibility.
3. For an eligible booking, Admin opens the whole-booking cancellation dialog, supplies a reason, and confirms. Core rechecks the Admin role and G-07 under the same locks as self-service cancellation and check-in.
4. Core cancels the booking, invalidates tickets, releases the seats, and records the Admin, reason, time and one full refund obligation in one transaction.
5. Payment processes the refund of the confirming payment. The detail screen shows the cancelled booking immediately and shows refund completion only after verification.

**Alternatives and exceptions.** Manager and Staff cannot use the Admin command. An out-of-scope Manager detail request returns `404`. A missing reason is rejected. If the scheduled start is reached, the showtime is no longer `on_sale`, the booking is no longer confirmed, or a ticket was checked in, Core rejects the cancellation. Retrying after a cancellation returns the current state or a conflict and creates no new refund. Admin may refresh the detail to check the result.

### UC-21 — Manage users and assigned roles

**Primary actor:** Admin. **Secondary actors:** None. **Collaborator:** Core.
**References:** FR-16, SEC-02–SEC-03, BR-100–BR-101, BR-106, Actor Analysis.
**Preconditions:** Admin is authenticated.

**Main success scenario:**

1. Admin opens the user list and selects an account for an allowed management action.
2. Admin reviews/updates permitted user information and assigns a specified role
   (Customer, Staff, Manager, or Admin).
3. For Staff/Manager, Admin supplies the required single cinema-cluster assignment.
   New assignments require an active cluster (`BR-106`).
4. Core validates the role and scope combination and saves the change. On a role or cluster change it invalidates old access tokens and every refresh family in the same transaction.
5. For a new Staff/Manager, Admin provides name, email, role and cluster. Core creates the pending account and invitation. The recipient opens the 24-hour link and sets their own password before sign-in.

**Success postconditions:** User data and role/cinema scope remain consistent;
account locking or password change revokes refresh sessions under SEC-02.
**Alternatives and exceptions:** Invalid role or missing Staff/Manager cluster is
rejected. Non-Admin calls are denied. A dynamic permission editor is not required.
Duplicate email or an invalid role/scope combination leaves the account unchanged. Invitation expiry, resend and invalidation follow BR-100–BR-101. The domain model uses one assigned role per account.

### UC-22 — View audience lists and check in tickets

**Primary actors:** Staff, Manager. **Secondary actors:** None. **Collaborator:** Core.
**References:** FR-17; BR-43–BR-50, BR-68–BR-71, BR-92; Business Rules section 9.2.
**Preconditions:** Actor is authenticated and assigned to the showtime's cluster.
For check-in under proposed BR-49, showtime is `on_sale` and before scheduled start.

**Main success scenario:**

1. Actor selects a showtime and views its authorized, paginated audience list.
2. Actor scans/submits a ticket's QR identifier for that showtime.
3. The server verifies cinema scope, ticket/showtime association, confirmed and
   non-cancelled booking, unused ticket, and permitted time/status.
4. The server records one successful check-in with timestamp and responsible
   Staff/Manager account, serializing against cancellation and other check-ins.
5. The system displays success and updates the audience list.

**Success postconditions:** A valid ticket is checked in exactly once with an
attributable record; authorized audience data is shown.
**Alternatives and exceptions:** Actor may view the audience list without checking
in a ticket. Invalid/cancelled/wrong-showtime/used QR, an expired time window, or
concurrent losing check-in is rejected without a new check-in record. Cross-cluster
access is denied; excessive scans are rate limited. Admin is not granted this
permission by default. Audience-list viewing itself is not subject to the check-in
time window unless a later policy explicitly adds that restriction.

### UC-23 — View revenue, ticket sales, and occupancy reports

**Primary actors:** Admin and Manager. **Collaborator:** Core.
**References:** FR-18, BR-89–BR-90, BR-94–BR-97.
**Preconditions:** Actor is authenticated.

1. Actor selects movie, cinema and local showtime date filters. Core validates the dates and limits Manager source rows to the assigned cluster before aggregation.
2. Core calculates gross VND revenue, completed and outstanding cancellation refunds, net VND revenue, net tickets sold, and physical-seat occupancy using BR-94–BR-97.
3. The report shows the filter period and metric definitions with chart and table equivalents. A later verified refund changes the same showtime cohort's results on refresh.

**Alternatives and exceptions.** Invalid ranges produce field errors. A Manager's explicitly requested cinema outside the assigned cluster is out of scope. With no qualifying showtimes, display an empty result and unavailable occupancy. With nonzero capacity and no paid seats, occupancy is `0%`.

### UC-24 — Query LLM virtual assistant (`EXT-03`)

**Primary actors:** All roles (public catalog and showtime discovery assistance).
**Secondary external actor:** LLM-based service (`EXT-03`). **Collaborator:** Core.
**References:** EXT-03; FR-01–FR-02; SEC-04, SEC-06, SEC-08, SEC-09.
**Preconditions:** Assistant service is configured in `Core` with server-only API credentials.

**Main success scenario:**

1. User submits a natural-language question about movies, showtimes, cinema locations,
   or booking guidance.
2. Core maps the request to approved discovery intent and validates filters against published data. It calls Gemini `gemini-3.1-flash-lite` with that intent and public DTOs only.
3. Core validates the response type and relevant movie/showtime IDs and builds guidance from local templates and published records.

**Success postconditions:** User receives grounded cinema/showtime guidance without
exposing unauthorized data or client-side LLM credentials.
**Alternatives and exceptions:** Rate-limited bursts return 429; LLM provider
timeouts, unsupported queries or invalid model output offer normal discovery filters. Core forwards neither raw questions nor private records and exposes no model tools.

## 7. Requirement and acceptance traceability

| Requirement | Use cases providing coverage | Observable coverage |
| --- | --- | --- |
| FR-01 | UC-06; UC-03/04 | Movies, details, showtimes, search, autocomplete |
| FR-02 | UC-06; UC-03/04 | Cinema/date/2D/3D/IMAX/time-slot filters |
| FR-03 | UC-10; UC-03/04/05 | Visual seat map; Regular, VIP, Couple |
| FR-04 | UC-10; UC-12 | Continuous availability, controlled holds, abuse prevention, expiry/races |
| FR-05 | UC-10–UC-12; UC-03/04 | Showtime, seats, optional concessions, information review |
| FR-06 | UC-11, UC-14; UC-04 | No-account checkout, contact entry, code lookup |
| FR-07 | UC-12; UC-03/04 | Simulated payment, confirmation, failures and duplicate handling |
| FR-08 | UC-13; UC-03/04 | QR e-tickets by email; delivery retry preserves tickets |
| FR-09 | UC-14–UC-15 | Authorized lookup, protected data, policy-based cancellation |
| FR-10 | UC-07–UC-09, UC-11, UC-14; UC-02/03 | Registration, verification, sessions, logout, profile, history, prefill |
| FR-11 | UC-16; UC-01 | Admin cluster, room, and seat-map configuration |
| FR-12 | UC-17; UC-01 | Admin genre entry and movie management |
| FR-13 | UC-18, UC-11; UC-01 | Admin pricing/combos and configured-price checkout |
| FR-14 | UC-19; UC-01/05 | Scope, room assignment, opening sales, start, completion |
| FR-15 | UC-20 | Admin system-wide viewing and eligible full cancellation with audit; Manager scoped viewing only |
| FR-16 | UC-21 | Admin user/role management, Staff/Manager cluster assignment |
| FR-17 | UC-22; UC-05 | Scoped audience lists, validated single check-in |
| FR-18 | UC-23 | Scoped reporting by movie, cinema and local showtime date using BR-94–BR-97 |
| EXT-01–EXT-05 | UC-08, UC-10, UC-12, UC-24 | WebSocket seat sync, real payment gateway, LLM virtual assistant, Google OAuth, `k6` load testing |

| Mandatory workflow from Requirements section 4 | Expansion here | E2E/demo completion evidence |
| --- | --- | --- |
| UC-01 — System setup | UC-08, UC-16–UC-19 | Admin signs in and configures cluster → room/seats → genres/movies → prices/combos → schedule |
| UC-02 — Account registration | UC-07–UC-09 | Register → verify email → sign in → own history |
| UC-03 — Customer booking | UC-06, UC-10–UC-13 | Discover → seats → concessions → review prefill → payment → emailed QR tickets |
| UC-04 — Guest booking | UC-06, UC-10–UC-14 | Discover → seats → concessions → enter contact → payment → emailed QR tickets → code lookup |
| UC-05 — Showtime operation | UC-19, UC-03/04, UC-22 | Manager creates/assigns room → opens sales → audience books → Staff checks in → starts → completes |

Main and alternative scenarios are specified for every catalog entry. The five
mandatory workflows remain the E2E and demo obligations from QA-04; this document
does not claim that executable tests or the application have been implemented.

## 8. Upstream gaps and decisions requiring confirmation

No upstream document is changed by this analysis. The following limitations are
reported so downstream specifications do not silently invent policies.

| Topic | Upstream evidence | Treatment in this analysis |
| --- | --- | --- |
| Approved business policies | Business Rules classification and final decision table | Business policies (10-min hold, isolated-seat rules, pre-payment lock, cancellation/refund, showtime lifecycle, concurrency, `404` scope) are confirmed baseline. |
| Refund/reversal failure recovery | BR-40, BR-78–BR-80 and System Architecture §5.4 | DEC-10 defines retry and operator reconciliation. Timeout leaves an outstanding obligation until verified completion. |
| Account recovery and credential changes | FR-10, SEC-02, BR-109–BR-111 | Resolved by DEC-09. UC-08 covers password change/reset and UC-09 covers email change. |
| Configuration changes and removal | FR-11–FR-13 and Actor Analysis leave removal behavior open | Resolved by DEC-06 and BR-106–BR-108. Archive/restore preserves historical references; publishing layouts affects new showtimes. |
| Genre scope wording | FR-12 says manage genres and movies; Actor Analysis explicitly calls for genre entry | The upstream wording difference is recorded here. DEC-01 and BR-105 define the project scope as listing, entry, and renaming (no archive/delete) plus movie-side genre assignment. |
| Couple ticket cardinality | Domain Model relationship table (`Seat Selection — Ticket = 1 : 0..1`) and Business Rules (`BR-29`) | Confirmed as **1 Ticket (1 QR code) per Couple Seat Selection pair**; UC-10 treats the Couple pair as a complete unit and UC-13 issues 1 Ticket per selected unit. |
| Extension integration readiness | System Architecture §6.6 | VNPAY Sandbox, Gemini 3.1 Flash-Lite and Google linking are chosen. Establish demo credentials and run provider acceptance checks. |

These open details do not remove any FR from scope. They distinguish documented
required capabilities from policies the upstream documents have not finalized.
