# User Flow Design — Cinema Ticket Booking System

Deliverable for [UX-04 — User Flow Design](https://github.com/hungnguyendz9913/CinemaBookingSystem/issues/10).

## 1. Sources, scope, and conventions

**Sources:** [Software Requirements](requirement.md), [Use Case Analysis](use-cases.md),
[Business Process Analysis](business-processes.md), [Sitemap](sitemap.md),
[Screen Specification](screen-specification.md), and [UI State Analysis](ui-states.md).
[Actor Analysis](actor-analysis.md), [Business Rules](business-rules.md),
[Domain Model](domain-model.md), and [State Analysis](state-models.md) remain authoritative
for permissions, business rules, domain vocabulary, and entity transitions.

This document defines how users navigate across the 37 screens (`SCR-*`) and recover
from alternative, boundary, and error conditions. All navigation groupings and flow
arrangements are **Proposed UX** decisions; upstream rules marked `[Required]` or
`[Proposed]` and state names marked `Proposed here` retain their original status.
No upstream document is modified by this deliverable.

- Every flow node references an established `SCR-*` identifier from
  [Sitemap](sitemap.md#4-route-and-access-matrix) and [Screen Specification](screen-specification.md).
- UI feedback and recovery states reference the composable families in
  [UI State Analysis](ui-states.md) (`COMMON`, `AUTH`, `SEAT`, `CHECKOUT`, `PAYMENT`,
  `BOOKING`, `ADMISSION`, `OPERATIONS`, `REPORT`).
- Email verification, invitations and booking lookup follow BR-98–BR-103.
  Admin configuration follows BR-105–BR-108. Account recovery and credential
  changes follow BR-109–BR-111.

### 1.1 Issue dependencies and their application

| Dependency specified in issue #10 | Source sections | Application in this document |
| --- | --- | --- |
| #4 - SA-01: Use Case Analysis | [Mandatory workflows](use-cases.md#5-five-mandatory-business-workflows), [Supporting use cases](use-cases.md#6-supporting-use-case-specifications) | Section 2 maps `UC-01`–`UC-05` end to end; Sections 4–14 expand `UC-06`–`UC-23` into screen-level flows |
| #6 - SA-03: Business Process Analysis | [Process inventory](business-processes.md#2-process-inventory-and-responsibilities), [BP-01 through BP-08](business-processes.md#3-bp-01--system-configuration), [Exception review](business-processes.md#111-cross-process-exception-review) | Server-authoritative checkpoints, payment/compensation separation, and concurrency/time-cutoff outcomes govern flow branches |
| #7 - UX-01: Information Architecture and Sitemap | [Navigation rules](sitemap.md#2-sections-and-navigation-rules), [Route matrix](sitemap.md#4-route-and-access-matrix), [Deep links and recovery](sitemap.md#5-navigation-deep-links-and-recovery) | Enforces role shells, route prerequisites, Back behavior before/after locking, and `SCR-SYS-01` recovery |
| #8 - UX-02: Screen Inventory and Specification | [Screen specifications](screen-specification.md#4-public-screens), [Section 11](screen-specification.md#11-relationships-with-the-other-ux-artifacts) | Uses all 37 `SCR-*` identifiers and verifies screen-to-screen transitions |
| #9 - UX-03: UI State Analysis | [State families](ui-states.md#4-common-shared-states), [Per-screen matrix](ui-states.md#14-per-screen-state-applicability), [Pending cross-check](ui-states.md#15-coverage-and-relationships-with-user-flows) | Maps alternative/error paths to exact UI states and addresses all six pending cross-check scenarios in Section 15 |

## 2. Five mandatory composite business workflows

Requirements section 4 mandates five end-to-end workflows (`UC-01`–`UC-05`) for E2E
testing (`QA-04`) and demonstration. Each composite workflow spans one or more granular
user flows (`UF-*`) defined in Sections 3–14.

| Workflow | Goal | Participating flows | Screen-to-screen sequence |
| --- | --- | --- | --- |
| `UC-01` | Set up the system | `UF-02`, `UF-08`, `UF-09` | `SCR-AUTH-01` → `SCR-ADM-01/02` → `SCR-ADM-03/04/05` → `SCR-ADM-06/07/08` → `SCR-ADM-09/10/11/12` → `SCR-OPS-01/02/03` |
| `UC-02` | Register and access Customer account | `UF-01`, `UF-02` | `SCR-AUTH-02` → verification email → `SCR-AUTH-03` → `SCR-AUTH-01` → `SCR-ACC-02` |
| `UC-03` | Book tickets as Customer | `UF-03`, `UF-04`, `UF-06` | `SCR-PUB-01/02` → `SCR-BKG-01` → `SCR-BKG-02` → `SCR-BKG-03` (prefilled review) → `SCR-BKG-04` → `SCR-BKG-05` → `SCR-BKG-07` / `SCR-ACC-02` |
| `UC-04` | Book tickets as Guest | `UF-03`, `UF-05`, `UF-06`, `UF-07` | `SCR-PUB-01/02` → `SCR-BKG-01` → `SCR-BKG-02` → `SCR-BKG-03` (contact entry) → `SCR-BKG-04` → `SCR-BKG-05` → `SCR-BKG-06` → `SCR-BKG-07` |
| `UC-05` | Operate a showtime | `UF-09`, `UF-04`/`UF-05`, `UF-06`, `UF-10` | Manager: `SCR-OPS-01` → `SCR-OPS-02` → `SCR-OPS-03` (`draft` → `on_sale`) → Guest/Customer: `SCR-BKG-01..05` → Staff/Manager: `SCR-OPS-04` (check-in) → Manager: `SCR-OPS-03` (`started` → `completed`) |

```mermaid
flowchart LR
    M1["Manager: SCR-OPS-01/02 Create Showtime (draft)"] --> M2["Manager: SCR-OPS-03 Open Sales (on_sale)"]
    M2 --> B1["Guest/Customer: SCR-PUB-01/02 -> SCR-BKG-01..05 Book & Pay"]
    B1 --> S1["Staff/Manager: SCR-OPS-04 Audience List & QR Check-in"]
    S1 --> M3["Manager: SCR-OPS-03 Start Screening (started)"]
    M3 --> M4["Manager: SCR-OPS-03 Complete Screening (completed)"]
```

## 3. User flow catalog

| Flow ID | Name | Primary actor(s) | Use cases / processes | Entry → Primary exit |
| --- | --- | --- | --- | --- |
| `UF-01` | Registration & email verification | Guest | `UC-02`, `UC-07`; `BP-02` | `SCR-AUTH-02` → `SCR-AUTH-03` → `SCR-AUTH-01` |
| `UF-02` | Sign-in, session lifecycle & Customer account | Guest signing in; Customer, Staff, Manager, Admin | `UC-02`, `UC-08`, `UC-09`; `BP-02` | `SCR-AUTH-01` → role home / `SCR-ACC-01`, `SCR-ACC-02` |
| `UF-03` | Movie & showtime discovery | Public (all roles) | `UC-06`; `BP-03`, `BP-04` | `SCR-PUB-01` → `SCR-PUB-02` → `SCR-BKG-01` (G/C only) |
| `UF-04` | Customer booking | Customer | `UC-03`, `UC-10`, `UC-11`; `BP-03` | `SCR-BKG-01` → `SCR-BKG-02` → `SCR-BKG-03` → `SCR-BKG-04` |
| `UF-05` | Guest booking | Guest | `UC-04`, `UC-10`, `UC-11`; `BP-04` | `SCR-BKG-01` → `SCR-BKG-02` → `SCR-BKG-03` → `SCR-BKG-04` |
| `UF-06` | Simulated payment, confirmation & e-ticket delivery | Guest, Customer | `UC-12`, `UC-13`; `BP-06` | `SCR-BKG-04` ↔ `SCR-BKG-05` → `SCR-BKG-07` |
| `UF-07` | Booking lookup & whole-booking cancellation | Guest, Customer | `UC-14`, `UC-15`; `BP-07` | `SCR-BKG-06` / `SCR-ACC-02` → `SCR-BKG-07` ↔ `SCR-BKG-08` |
| `UF-08` | Admin configuration & system-wide operations | Admin | `UC-01`, `UC-16`–`UC-21`, `UC-23`; `BP-01` | `SCR-ADM-01..14`, `SCR-OPS-01/02/03/05/06/07` |
| `UF-09` | Manager cinema-cluster operations | Manager | `UC-05`, `UC-19`, `UC-20` (view), `UC-23`; `BP-05` | `SCR-OPS-01` → `SCR-OPS-02/03`, `SCR-OPS-05/06`, `SCR-OPS-07` |
| `UF-10` | Staff & Manager ticket check-in | Staff, Manager | `UC-22`; `BP-08` | `SCR-OPS-01` / `SCR-OPS-03` → `SCR-OPS-04` |
| `UF-11` | Shared access, not-found & route-error recovery | Any caller | `SEC-03`, `SEC-05`, `SEC-08` | Protected/invalid route → `SCR-SYS-01` → safe target |

## 4. `UF-01` — Registration and email verification

**Primary actor:** Guest. **Related:** `UC-02`, `UC-07`, `BP-02`, `FR-10`.

1. Guest navigates from header or `SCR-AUTH-01` to `SCR-AUTH-02` (`/register`).
2. Guest submits full name and email (`COMMON-07`).
3. Core validates fields and returns generic check-email guidance (`AUTH-02`). Resend follows BR-98.
4. Guest opens the 24-hour link to `SCR-AUTH-03` and sets the password. The proof is kept out of analytics and cleared from the address.
5. Core consumes the proof and activates the account (`AUTH-04`).
6. Guest navigates to `SCR-AUTH-01` (`/sign-in`) to authenticate.

```mermaid
flowchart TD
    S(["Guest: Header or SCR-AUTH-01"]) --> R["SCR-AUTH-02: Registration Form"]
    R --> V{"Core: Fields valid?"}
    V -->|No| E1["AUTH-01 / COMMON-06: Show adjacent errors, preserve safe input"]
    E1 --> R
    V -->|Rate limited| RL["COMMON-11: Temporary limit feedback"]
    V -->|Yes| P["AUTH-02: Show verification-pending guidance"]
    P --> M{"Email delivered?"}
    M -->|No| MF["Allow replacement subject to BR-98"]
    M -->|Yes| L["SCR-AUTH-03: Set password and redeem proof (AUTH-03)"]
    L --> PV{"Core: Proof valid?"}
    PV -->|No| PF["AUTH-05: Safe invalid-proof feedback -> SCR-AUTH-01 / SCR-PUB-01"]
    PV -->|Yes| OK["AUTH-04: Account verified -> SCR-AUTH-01"]
```

## 5. `UF-02` — Sign-in, session lifecycle, sign-out, and Customer account

**Primary actors:** Guest signing in; Customer, Staff, Manager, Admin. **Related:** `UC-08`, `UC-09`, `FR-10`, `SEC-01`, `SEC-02`.

From `SCR-AUTH-01`, the user can request a reset and gets generic check-email
guidance (`AUTH-11`). With a valid proof they set a new password and sign in
again. The deployment operator initiates Admin recovery. A signed-in local
account holder can change their password from the shell. A Customer with a
local password can start an email change in `SCR-ACC-01` and confirm both
mailboxes (`AUTH-12`). Successful credential changes end existing sessions.

1. Unauthenticated user opens `SCR-AUTH-01` (`/sign-in`) directly or after being redirected from a protected route (`AUTH-07`).
2. User submits credentials (`COMMON-07`). Core validates credentials, email verification status, and account eligibility.
3. On success, Core establishes the in-memory access token (15 min) and restricted `HttpOnly`/`Secure`/`SameSite=Strict` refresh cookie.
4. Client redirects to the authorized return destination (if permitted for that role) or the role's default landing screen:
   - **Customer:** `SCR-PUB-01` or `SCR-ACC-02` (`/account/bookings`)
   - **Staff / Manager:** `SCR-OPS-01` (`/operations/showtimes`)
   - **Admin:** `SCR-ADM-01` (`/admin/cinemas`) or `SCR-OPS-01`
5. Authenticated **Customer** can navigate to `SCR-ACC-01` (`/account/profile`) to view/update permitted fields (`COMMON-06/08/09`), or `SCR-ACC-02` (`/account/bookings`) to filter/page owned bookings (`COMMON-04` if empty) and open `SCR-BKG-07`.
6. Any authenticated user can trigger **Sign-out** from the shell header/sidebar: Core revokes the refresh session, client clears in-memory tokens and private cache (`AUTH-08`), and returns to `SCR-PUB-01` or `SCR-AUTH-01`.

```mermaid
flowchart TD
    A["SCR-AUTH-01: Sign-in Form"] --> C{"Core: Valid & verified?"}
    C -->|No| D["AUTH-06 / COMMON-11: Safe error, no role selector"]
    D --> A
    C -->|Yes| R{"Assigned role?"}
    R -->|Customer| C1["Return URL or SCR-PUB-01 / SCR-ACC-02"]
    R -->|Staff or Manager| O1["Return URL or SCR-OPS-01"]
    R -->|Admin| A1["Return URL or SCR-ADM-01"]
    C1 --> PR["SCR-ACC-01: Profile"]
    C1 --> BH["SCR-ACC-02: Own Booking History"]
    BH -->|Select booking| BD["SCR-BKG-07: Booking & Tickets"]
    BH -->|No bookings| EMP["COMMON-04: Empty state -> SCR-PUB-01"]
    C1 -->|Session refresh reuse / 403 Origin / Logout| REV["AUTH-08 / AUTH-10: Clear private cache -> SCR-AUTH-01"]
```

**Alternative & error paths:**
- Already-authenticated user visiting `/sign-in` or `/register` is redirected to an authorized destination for their current role rather than silently switching roles.
- Access-token expiration triggers silent refresh (`AUTH-07`); refresh reuse returns `401` and revokes the token family (`AUTH-08`); invalid Origin on `/auth/refresh` or `/auth/logout` returns `403` (`AUTH-10`).
- Customer attempting to access another user's profile/booking receives `404` (`COMMON-12`).

## 6. `UF-03` — Movie and showtime discovery

**Primary actors:** Guest, Customer (public read access for all roles). **Related:** `UC-06`, `FR-01`, `FR-02`.

1. Visitor lands on `SCR-PUB-01` (`/`). System loads published movies/showtimes (`COMMON-02` → `COMMON-01`).
2. Visitor types in search input to receive autocomplete suggestions or applies combined filters (cinema, date, 2D/3D/IMAX format, time slot) stored in URL search parameters.
3. Visitor selects a movie card or suggestion → `SCR-PUB-02` (`/movies/:movieId`), preserving discovery filters/position for Back navigation.
4. Visitor inspects movie details and filters showtimes on `SCR-PUB-02`.
5. Guest or Customer selects an eligible (`on_sale`, strictly before scheduled start) showtime → `SCR-BKG-01` (`/showtimes/:showtimeId/seats`).

```mermaid
flowchart TD
    PUB["SCR-PUB-01: Discovery (/)"] -->|Search autocomplete / Filters| PUB
    PUB -->|No matches| EMP["COMMON-04: Empty results -> Clear filters"]
    PUB -->|Load error| ERR["COMMON-05: Safe retry"]
    PUB -->|Select movie| DET["SCR-PUB-02: Movie Details (/movies/:movieId)"]
    DET -->|Select showtime| G{"Role & showtime eligible?"}
    G -->|Showtime past cutoff / not on_sale| BLK["CHECKOUT-07: Showtime unavailable"]
    G -->|Staff / Manager / Admin signed in| OPSNOTE["No checkout entry; must sign out for Guest booking"]
    G -->|Guest or Customer & eligible| SEAT["SCR-BKG-01: Seat Map"]
```

**Role boundary note (`sitemap.md §2`):** Authenticated Staff, Manager, and Admin users may browse `SCR-PUB-01` and `SCR-PUB-02`, but operational roles do not inherit Customer checkout permissions. No booking CTA grants them operational checkout; they must sign out to use the unauthenticated Guest booking path.

## 7. `UF-04` and `UF-05` — Customer and Guest booking (Seats, Concessions & Review)

**Primary actors:** `UF-04` Customer (authenticated); `UF-05` Guest (unauthenticated). **Related:** `UC-03`, `UC-04`, `UC-10`, `UC-11`, `FR-03`–`FR-06`, `BR-01`–`BR-27`, `BR-73`–`BR-74`, `BR-81`–`BR-88`.

1. User enters `SCR-BKG-01` (`/showtimes/:showtimeId/seats`). Core returns the visual seat map and synchronized availability (`SEAT-01`, `SEAT-05`, `SEAT-06`).
2. User selects Regular, VIP, or complete Couple units (`SEAT-02` local selection — distinct from accepted hold) and submits reservation (`SEAT-03`).
3. Core validates showtime eligibility (`G-02`), seat availability, single-showtime rule, complete Couple pairing, and isolated-seat rules (`G-04`, `BR-14`–`BR-17`, `BR-85`–`BR-88`) inside a serialized transaction, creating a `pending` booking and an `active` reservation with server expiry (`creation + 10 min` under `[Proposed] BR-08`).
4. Client navigates to `SCR-BKG-02` (`/checkout/:bookingId/concessions`) with authoritative hold deadline. User selects optional combo quantities or continues with none (`CHECKOUT-03` if catalog empty).
5. User continues to `SCR-BKG-03` (`/checkout/:bookingId/review`):
   - **`UF-04` (Customer):** Account contact information is prefilled for review (`BR-27`, `BR-74`).
   - **`UF-05` (Guest):** User enters required contact information without registration or authentication (`BR-26`, `BR-73`).
6. Core validates contact data (`CHECKOUT-02`), resolves exactly one price table (`CHECKOUT-04` if missing/ambiguous) and checks active status for the selected combos (`CHECKOUT-10`, `BR-108`). If a combo was archived, return to `SCR-BKG-02` to remove or replace it and then review the recalculated total. On successful validation, Core calculates VND subtotals/total (`BR-23`), locks booking contents and price snapshot (`BR-84`, `CHECKOUT-05`), and advances to `SCR-BKG-04`.

```mermaid
flowchart TD
    S["SCR-BKG-01: Seat Map (/showtimes/:showtimeId/seats)"] -->|"Select seats & request hold (SEAT-02 -> SEAT-03)"| V{"Core: G-02, availability & isolated-seat valid?"}
    V -->|"Isolated seat / half Couple"| E1["SEAT-07: Explain rule, adjust selection"]
    E1 --> S
    V -->|"Competing user won"| E2["SEAT-08: Refresh map, reselect"]
    E2 --> S
    V -->|"Sync / network error"| E3["SEAT-09: Stale banner, revalidate before hold"]
    E3 --> S
    V -->|Accepted| H["SEAT-04: Accepted Hold + Server Expiry"]
    H --> C["SCR-BKG-02: Optional Concessions"]
    C -->|"Select or skip"| REV["SCR-BKG-03: Review & Contact"]
    REV -->|"Edit seats before lock"| S
    REV -->|"Check deadline & G-02"| EXP{"Hold expired or showtime cutoff?"}
    EXP -->|Yes| EX["CHECKOUT-06 / CHECKOUT-07: Disable continue -> New selection SCR-BKG-01"]
    EXP -->|No| PR{"Contact, pricing and combos valid?"}
    PR -->|"Missing/invalid contact"| E4["CHECKOUT-02: Adjacent field errors"]
    E4 --> REV
    PR -->|"Missing or conflicting price table"| E5["CHECKOUT-04: Block payment, show error"]
    PR -->|"Selected combo archived before lock"| EC["CHECKOUT-10: Return to concessions"]
    EC --> C
    PR -->|Yes| LK["CHECKOUT-05: Lock contents & price snapshot -> SCR-BKG-04"]
```

**Alternative & exception paths:**
- **Seat revision before payment:** Returning to `SCR-BKG-01` before payment initiation allows modifying selection (`SR-04`); if replacement fails or is uncertain (`CHECKOUT-08`), client reads current reservation ownership rather than assuming old seats remain held.
- **After lock (`CHECKOUT-05`):** Navigating Back to `SCR-BKG-02` or `SCR-BKG-01` shows read-only locked state; page refresh or payment retry never extends the original 10-minute deadline (`BR-10`).
- **Deep link without valid context (`CHECKOUT-09`):** Direct URL entry or reload without valid session/Guest booking authorization redirects to `SCR-BKG-06` (lookup), `SCR-AUTH-01`, or `SCR-PUB-02` without creating a hold or disclosing private data.

## 8. `UF-06` — Simulated payment, confirmation, and QR e-ticket delivery

**Primary actors:** Guest, Customer. **Related:** `UC-12`, `UC-13`, `BP-06`, `FR-07`, `FR-08`, `BR-28`–`BR-35`, `BR-63`–`BR-66`, `BR-77`–`BR-80`.

1. On `SCR-BKG-04` (`/checkout/:bookingId/payment`), user sees the locked VND total, simulation notice, and remaining hold time (`PAYMENT-01`).
2. User initiates one identified payment attempt (`PAYMENT-02`); duplicate clicks are blocked client-side and deduplicated server-side.
3. Core coordinates with Payment Service and transitions user to `SCR-BKG-05` (`/checkout/:bookingId/result`) to display the **authoritative** Core/Payment status (a browser redirect alone never confirms a booking).
4. **Happy path (`PAYMENT-07`):** Payment succeeds, all serialized guards (`G-06`) pass at commit → Core confirms booking (`BK-02`), consumes hold (`SR-02`), marks seats `booked` (`SS-03`), issues QR tickets once (`TK-01`), and queues Notification Service email delivery (`BOOKING-04`). User proceeds to `SCR-BKG-07`.

```mermaid
flowchart TD
    P1["SCR-BKG-04: Ready (PAYMENT-01)"] -->|"Initiate attempt"| P2["PAYMENT-02: Pending -> SCR-BKG-05"]
    P2 -->|"Timeout / lost response"| UNK["PAYMENT-03: Unknown -> Poll/recheck outcome"]
    UNK --> P2
    P2 -->|"Definitive failure"| FAIL{"Booking still pending & hold/showtime valid?"}
    FAIL -->|Yes| RET["PAYMENT-04: Retry allowed -> SCR-BKG-04 (same lock & deadline)"]
    FAIL -->|No| INEL["PAYMENT-05 / BOOKING-10: Expired -> New selection SCR-BKG-01"]
    P2 -->|"Payment succeeded (PAYMENT-06)"| CORE{"Core commit guards G-06 pass?"}
    CORE -->|Yes| OK["PAYMENT-07 / BOOKING-04: Confirmed + QR Tickets -> SCR-BKG-07"]
    OK -->|"Email delivery fails"| EM["BOOKING-05: Booking & tickets preserved; delivery status separate"]
    CORE -->|"Expired / cutoff / wrong amount / already confirmed"| UNU["PAYMENT-08: Reverse unused payment once (PC-03)"]
    UNU -->|"Pending & eligible (e.g. wrong amount)"| RET
    UNU -->|"Already confirmed by another payment"| OK
    UNU -->|"Expired or showtime cutoff"| INEL
```

## 9. `UF-07` — Booking lookup and whole-booking cancellation

**Primary actors:** Guest, Customer. **Related:** `UC-14`, `UC-15`, `BP-07`, `FR-06`, `FR-09`, `BR-30`, `BR-36`–`BR-42`, `BR-67`, `BR-70`, `BR-91`.

1. **Lookup entry:**
   - **Customer:** Selects an owned booking from `SCR-ACC-02` (`/account/bookings`) or uses booking-code lookup.
   - **Guest:** Opens `SCR-BKG-06` (`/booking-lookup`) and submits the booking code (`BOOKING-01`; kept out of URLs).
2. Customer ownership opens authorized `SCR-BKG-07` directly. Code lookup returns only the limited summary. Viewing QR or cancellation from `SCR-BKG-06` requires OTP sent to the booking's recorded email. Successful verification grants access to `SCR-BKG-07` for 10 minutes (`BR-102`–`BR-103`).
3. If eligible (`G-07`: `confirmed`, `on_sale`, strictly before scheduled start, zero checked-in tickets), user clicks **Hủy đặt vé** → opens modal `SCR-BKG-08` (`BOOKING-06`) showing affected seats/combos, ticket invalidation, and full simulated refund terms.
4. User confirms cancellation → Core serializes against check-in (`BR-80`), cancels the entire booking (`BK-04`), invalidates all tickets (`TK-03`), releases booked seats (`SS-05`), and requests one full simulated refund from Payment Service (`PC-02`).
5. `SCR-BKG-07` updates to `BOOKING-08` (`cancelled`) with separate refund status (`PAYMENT-09` pending/required, `PAYMENT-10` completed, or `PAYMENT-11` unverified/timeout).

```mermaid
flowchart TD
    L["SCR-BKG-06: Code Lookup"] -->|Valid code| SUM["Limited booking summary"]
    SUM -->|Request QR or cancellation| OTP["Verify email OTP"]
    OTP --> AUTH{"Core: Authorized?"}
    H["SCR-ACC-02: Customer History"] -->|Select owned booking| AUTH
    AUTH -->|No / invalid / other user| DEN["BOOKING-02 / COMMON-12: Safe unavailable feedback (no PII leak)"]
    AUTH -->|Rate limited| RL["COMMON-11: Temporary limit"]
    AUTH -->|Yes| DET["SCR-BKG-07: Booking & QR Details"]
    DET -->|"Click Cancel (if G-07 eligible)"| MOD["SCR-BKG-08: Confirmation Modal (BOOKING-06)"]
    MOD -->|Cancel dialog| DET
    MOD -->|Confirm cancellation| SER{"Core: Serialized G-07 passes?"}
    SER -->|"Check-in won race / cutoff / already cancelled"| NO["BOOKING-09: Cancellation denied -> Refresh SCR-BKG-07"]
    SER -->|Timeout| UNK["BOOKING-07 / COMMON-13: Re-read booking state"]
    SER -->|Yes| CAN["BOOKING-08: Cancelled + Tickets Invalidated + Seats Released"]
    CAN --> REF{"Payment refund verified?"}
    REF -->|Yes| R1["PAYMENT-10: Refund completed"]
    REF -->|"Pending / Timeout"| R2["PAYMENT-09 / PAYMENT-11: Refund outstanding (not claimed complete)"]
```

## 10. `UF-08` — Admin configuration and system-wide operations

**Primary actor:** Admin. **Related:** `UC-01`, `UC-16`–`UC-21`, `UC-23`, `BP-01`, `FR-11`–`FR-16`, `FR-18`.

1. Admin signs in (`SCR-AUTH-01`) and navigates via the Admin sidebar across configuration modules (`OPERATIONS-01..04`):
   - **Venues & Seat Maps (`FR-11`):** `SCR-ADM-01` (cluster list) → `SCR-ADM-02` (cluster editor) → `SCR-ADM-03` (room list) → `SCR-ADM-04` (room editor) → `SCR-ADM-05` (visual seat-map editor with aisles/segments and complete Couple pairing).
   - **Genres & Movies (`FR-12`):** `SCR-ADM-06` (genre list & entry form) and `SCR-ADM-07` → `SCR-ADM-08` (movie list & editor).
   - **Pricing & Combos (`FR-13`):** `SCR-ADM-09` → `SCR-ADM-10` (price tables, displaying missing/ambiguous matching conflicts under `OPERATIONS-03`) and `SCR-ADM-11` → `SCR-ADM-12` (concession combos).

   Admin can archive or restore saved clusters, rooms, movies and combos. A live
   showtime conflict blocks cluster, room or movie archive (`OPERATIONS-03`,
   `BR-106`). Saving a revised seat map affects only new showtimes (`BR-107`).
   - **Users & Roles (`FR-16`):** `SCR-ADM-13` → `SCR-ADM-14`. Admin invites new Staff/Manager with one Cinema Cluster. The invitee activates at `SCR-AUTH-03` and sets a password. Updating an existing role or cluster ends current sessions (`OPERATIONS-07`, BR-100–BR-101).
2. **System-wide Operational Screens.** Admin opens `SCR-OPS-05/06` for booking details and can confirm a whole-booking cancellation with a reason when eligible. The detail shows booking and refund outcomes separately. Admin can manage showtimes in `SCR-OPS-01/02/03` and read system-wide `SCR-OPS-07` reports by local showtime date. Ticket check-in remains a Staff/Manager action.

```mermaid
flowchart TD
    ADM["Admin Sidebar"] --> CL["SCR-ADM-01/02: Clusters"]
    CL --> RM["SCR-ADM-03/04: Rooms"]
    RM --> SM["SCR-ADM-05: Seat-Map Editor"]
    ADM --> GN["SCR-ADM-06: Genre Entry & List"]
    ADM --> MV["SCR-ADM-07/08: Movies"]
    ADM --> PR["SCR-ADM-09/10: Price Tables"]
    ADM --> CB["SCR-ADM-11/12: Concession Combos"]
    ADM --> US["SCR-ADM-13/14: Users & Role/Cluster"]
    ADM --> OPS["SCR-OPS-01/02/03: All-Cluster Showtimes"]
    ADM --> BKS["SCR-OPS-05/06: System Bookings"]
    BKS -->|Eligible booking and reason supplied| CANCEL["SCR-OPS-06: Confirm whole cancellation and show refund status"]
    ADM --> RPT["SCR-OPS-07: System Reports"]
    SM -->|Validation / incomplete Couple| INV["OPERATIONS-02: Adjacent errors, keep unsaved edits"]
    PR -->|Ambiguous criteria| CONF["OPERATIONS-03: Conflict warning"]
```

## 11. `UF-09` — Manager cinema-cluster operations

**Primary actor:** Manager (assigned to one cinema cluster). **Related:** `UC-05`, `UC-19`, `UC-20` (read-only), `UC-23`, `BP-05`, `FR-14`, `FR-15`, `FR-18`.

1. Manager opens `SCR-OPS-01` (`/operations/showtimes`) scoped to their assigned cluster.
2. Manager creates or edits a showtime in `SCR-OPS-02`, selecting an active movie and active room in their assigned active cluster (`BR-58`, `BR-106`). Core rejects archived configuration, cross-cluster rooms, overlapping room schedules (`BR-57`), or movie/room/start-time edits when active reservations/confirmed bookings exist (`BR-59`, `OPERATIONS-03`). Archived configuration also blocks opening sales from an existing draft.
3. Manager opens `SCR-OPS-03` (`/operations/showtimes/:showtimeId`) to execute confirmed lifecycle transitions (`OPERATIONS-05`): `draft` → `on_sale` → `started` (expires pending bookings & releases holds) → `completed` (cannot reopen under `BR-60`).
4. Manager inspects cluster bookings in read-only mode (`SCR-OPS-05` → `SCR-OPS-06`) and cluster reports in `SCR-OPS-07` (`REPORT-01..04`).
5. Manager may also enter `SCR-OPS-04` for audience lists and check-in (`UF-10`).

```mermaid
flowchart TD
    O1["SCR-OPS-01: Scoped Showtime List"] -->|"Create / Edit"| O2["SCR-OPS-02: Showtime Editor"]
    O2 -->|"Overlap BR-57 / Active bookings BR-59 / Wrong cluster"| OERR["OPERATIONS-02 / OPERATIONS-03"]
    O2 -->|Save| O3["SCR-OPS-03: Showtime Detail (draft)"]
    O3 -->|"Confirm Open Sales"| OS["on_sale (SH-02)"]
    OS -->|"Confirm Start"| ST["started (SH-03): Expire pending holds"]
    ST -->|"Confirm Complete"| CP["completed (SH-04): Read-only history"]
    O1 -->|"Sidebar: Bookings"| O5["SCR-OPS-05 -> SCR-OPS-06 (Manager read-only)"]
    O1 -->|"Sidebar: Reports"| O7["SCR-OPS-07: Cluster Reports (REPORT-01..04)"]
    O1 -->|"Cross-cluster ID in URL"| NF["COMMON-12: 404 Not Found"]
```

## 12. `UF-10` — Staff and Manager ticket check-in

**Primary actors:** Staff, Manager (assigned cluster only; Admin excluded). **Related:** `UC-22`, `BP-08`, `FR-17`, `BR-43`–`BR-50`, `BR-68`.

1. Staff or Manager selects an assigned-cluster showtime in `SCR-OPS-01` (or `SCR-OPS-03`, where Staff sees only a limited summary) and opens `SCR-OPS-04` (`/operations/showtimes/:showtimeId/check-in`).
2. Screen loads the paginated audience list (`OPERATIONS-01`) and readies QR input (`ADMISSION-01`). Viewing the audience list remains available outside the admission time window.
3. Operator scans or submits a complete ticket QR identifier (`ADMISSION-02` if incomplete → `ADMISSION-03` verifying).
4. Core validates cluster scope, selected showtime, confirmed non-cancelled booking, unused ticket, and `on_sale` + strictly before scheduled start (`G-08`) in a serialized update.
5. **Success (`ADMISSION-04`):** Ticket transitions `valid` → `checked_in` (`TK-02`), records timestamp and operator, updates the audience row, and prepares for the next scan (no check-in undo).

```mermaid
flowchart TD
    E["SCR-OPS-01 / SCR-OPS-03"] -->|"Open Check-in (S/M only)"| A1["SCR-OPS-04: Audience List & Scanner (ADMISSION-01)"]
    A1 -->|"Incomplete QR"| A2["ADMISSION-02: Prompt complete QR"]
    A1 -->|"Submit QR (ADMISSION-03)"| G{"Core: Serialized G-08 & scope pass?"}
    G -->|Yes| OK["ADMISSION-04: Admitted once -> Update list & ready next scan"]
    G -->|"Already checked in"| DUP["ADMISSION-07: Duplicate scan rejected"]
    G -->|"Malformed / unknown QR"| INV["ADMISSION-05: Invalid QR"]
    G -->|"Wrong showtime or cluster"| WRG["ADMISSION-06: Wrong context / scope"]
    G -->|"Cancelled / unconfirmed"| CAN["ADMISSION-08: Ineligible ticket"]
    G -->|"At/after start or started/completed"| CUT["ADMISSION-09: Check-in closed"]
    G -->|"Cancellation won race"| RAC["ADMISSION-11: Render cancelled outcome"]
    G -->|"Timeout / lost response"| UNK["ADMISSION-10: Re-read ticket/audience before rescan"]
    G -->|"Rate limited"| RL["COMMON-11: Temporary limit"]
```

## 13. `UF-11` — Shared access, not-found, and route-error recovery

**Primary actor:** Any caller. **Related:** `SCR-SYS-01`, `SEC-03`, `SEC-05`, `SEC-08`.

1. When a route fails due to missing authentication (`401`), disallowed role (`403`), missing/inaccessible private or cross-cluster resource (`404` per `SEC-03`/`BR-92`), or an unexpected route/service error, the router/error boundary renders `SCR-SYS-01` (or redirects unauthenticated protected requests to `SCR-AUTH-01` with a safe return path).
2. `SCR-SYS-01` displays distinct, safe feedback without stack traces or private resource disclosure (`404` for inaccessible resources looks identical to nonexistent resources).
3. Recovery actions route safely to `SCR-AUTH-01`, authorized role home, Back, or safe read retry, avoiding infinite refresh/redirect loops on `403`.

## 14. Cross-check against Screen Specification and UI States

This section addresses the pending cross-check items recorded in [Screen Specification section 11](screen-specification.md#11-relationships-with-the-other-ux-artifacts) and [UI State Analysis section 15](ui-states.md#15-coverage-and-relationships-with-user-flows) without altering those upstream files.

| Cross-check scenario | Flow coverage in this document | Screen & state alignment | Finding / status |
| --- | --- | --- | --- |
| Guest authorization restoration on reload or lost proof | `UF-05`, `UF-07`, `UF-11` | `SCR-BKG-02..05` (`CHECKOUT-09`) → `SCR-BKG-06` (`BOOKING-01`) → `SCR-BKG-07` | Consistent with `sitemap.md §5.4`; opaque booking IDs in URL never grant access alone; exact proof transport remains an open security contract |
| Direct payment deep links without prerequisites | `UF-04`, `UF-05`, `UF-11` | Direct `/checkout/:bookingId/payment` without `G-01`–`G-05` → `CHECKOUT-09` → `SCR-BKG-06` / `SCR-AUTH-01` / `SCR-PUB-02` | Consistent; creates no hold or payment side effect |
| Expired hold with unresolved payment | `UF-06` (`SCR-BKG-05`) | `CHECKOUT-06` + `PAYMENT-03` → recheck outcome first; if payment later succeeded, `PAYMENT-08` reverses unused payment without confirming booking | Consistent with `BP-06` and `state-models.md §9` |
| Valid new attempt after unusable successful payment | `UF-06` (`SCR-BKG-05` → `SCR-BKG-04`) | `PAYMENT-08` → `PAYMENT-01` only when Core verifies `pending`, valid hold, and eligible showtime; locked contents and original deadline preserved | Consistent with `screen-specification.md` `SCR-BKG-05` and `ui-states.md §8` |
| Outstanding compensation (refund / reversal) | `UF-06`, `UF-07` | `PAYMENT-08/09/10/11` displayed independently of `BOOKING-08/10`; timeout preserves the pending outcome | System Architecture §5.4 defines retry and operator reconciliation. |
| Check-in recovery after lost response | `UF-10` (`SCR-OPS-04`) | `ADMISSION-10` → re-read ticket/audience status before rescanning; avoids duplicate scan error or missed admission | Consistent with `BR-48` and `ui-states.md §10` |

**Cross-check conclusion:** All 37 `SCR-*` screen transitions and `ui-states.md §15` recovery scenarios align cleanly with `UF-01`–`UF-11`. Cross-check status in `screen-specification.md` and `ui-states.md` has been marked completed upon owner review (2026-12-04).

## 15. In-scope extension flow deltas (`EXT-01`–`EXT-04`)

These deltas extend `UF-02`, `UF-03`, `UF-04`/`UF-05`, and `UF-06` without altering the baseline `UF-01`–`UF-11` identifiers:

| Extension | Affected Baseline Flow | Flow Delta |
| --- | --- | --- |
| `EXT-01` | `UF-04`, `UF-05` (`SCR-BKG-01`) | Replaces pure polling with WebSocket seat-state subscription (`EXT-SEAT-01`) + automatic REST polling fallback (`EXT-SEAT-02`); transactional holds remain enforced by Core |
| `EXT-02` | `UF-06` (`SCR-BKG-04` → `SCR-BKG-05`) | Configured VNPAY Sandbox checkout goes through Core and Payment. The return opens the Core result screen and waits for verified IPN. Reconcile an unknown attempt before switching modes or retrying. |
| `EXT-03` | `UF-03` (`SCR-PUB-01/02`) | Core sends approved discovery intent and public matches to Gemini 3.1 Flash-Lite. Show catalog links from Core or return to the regular filters. |
| `EXT-04` | `UF-02` (`SCR-AUTH-01/02`, `SCR-ACC-01`) | Google sign-in resolves `sub`. A same-email collision uses local sign-in. In the authenticated profile, Customer re-enters their password, consents to Google and returns to the same profile after linking (`BR-104`). |
