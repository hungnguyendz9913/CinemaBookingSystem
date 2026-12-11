# System Architecture Design — Cinema Ticket Booking System

## 1. Purpose, sources, and architectural drivers

### 1.1 Sources and decision status

This document defines the proposed implementation architecture for the required
Cinema Ticket Booking System. It is an architecture deliverable, not evidence
that services, deployments, security controls, or performance tests exist.

**Sources:** [Software Requirements](requirement.md),
[Actor Analysis](actor-analysis.md), [Business Rules](business-rules.md), and
[Domain Model](domain-model.md).
**Behavioral cross-review:** [Use Case Analysis](use-cases.md),
[State Analysis](state-models.md), and [Business Process Analysis](business-processes.md).
**UI/UX alignment:** [Information Architecture and Sitemap](sitemap.md).

Requirements are binding. Upstream business policies marked `[Approved]` in
[Business Rules](business-rules.md) (including the 10-minute hold, isolated-seat
rules, pre-payment price lock, cancellation/refund policy, showtime lifecycle,
concurrency controls, and `404` scope) and the confirmed **1 Ticket (1 QR code)
per Couple Seat Selection** cardinality in [Domain Model](domain-model.md) form
the approved team baseline. Decisions labelled **AD** below remain architectural
proposals for team review; they do not approve unresolved policies (such as Admin
booking mutations or report formulas) or change permissions.

### 1.2 Required baseline

- One React SPA using CSR; SSR is confined to sharing pages (ARC-01).
- Exactly three Express services: Core, Payment, Notification, organized with
  MVC responsibilities (ARC-02).
- Service-to-service communication through REST/JSON with OpenAPI, and exclusive
  ownership of each service's database (ARC-03–ARC-05).
- Required technology versions, security controls, testing, and deployment
  obligations remain those in Requirements sections 5–10. In particular, the
  specified React Router 8 version is not silently replaced here.
- Vietnamese UI, English code/API identifiers, VND, and display time zone
  `Asia/Ho_Chi_Minh` (ARC-07).

### 1.3 Proposed architectural decisions summary

| Decision | Proposal | Reason / tradeoff |
| --- | --- | --- |
| AD-01 | Browser calls Core for business operations; Payment and Notification accept service-authenticated operations | Centralizes user authorization; adds an orchestration responsibility to Core |
| AD-02 | Core owns booking, seat allocation, ticket identity, and check-in in one transactional boundary | Enables local serialization of conflicting cinema operations required by BR-80 |
| AD-03 | Separate PostgreSQL databases and least-privilege credentials for all three services | Enforces ARC-04; one PostgreSQL server may host the databases in Compose |
| AD-04 | Persist outbound work with the originating transaction and deliver it through REST using durable outbox/inbox records | Recovers from crashes and lost responses; adds worker and deduplication logic |
| AD-05 | Use bounded periodic REST polling for seat synchronization in the baseline | Meets continuous synchronization without requiring optional WebSocket infrastructure; interval/load must be measured |
| AD-06 | Host SPA and public Core routes under one HTTPS origin where practical; otherwise explicitly configure same-site HTTPS subdomains | Supports the required Strict refresh cookie; adds routing/domain configuration |
| AD-07 | Use a modular organization inside Core and MVC layers in each Express service | Preserves the required three-service boundary while keeping domain logic testable |
| AD-08 | Keep payment-attempt outcome, compensation outcome, and notification delivery separate from Booking state | Preserves SA-02 states and truthful failure reporting |
| AD-09 | If sharing-page SSR is implemented, serve the limited public renderer through Core and compare it with equivalent CSR content | Avoids a fourth Express service; requires public DTO filtering and separate measurements |

### 1.4 Quality attribute scenarios

> *Template outline — to be completed:*
> - Define measurable quality attribute scenarios driving the architecture across performance (`< 200 ms` list APIs, `< 100 ms` seat-status APIs, `≤ 250 KB` gzip initial SPA bundle, Lighthouse `≥ 80`), security (refresh token reuse `→ 401` and family revocation, invalid/stale HMAC or Ed25519 `→ 401`, private/out-of-scope IDOR `→ 404`), and concurrency/reliability (competing seat holds, crash recovery after local commit).

### 1.5 Architectural verification scenarios (+1 view)

> *Template outline — to be completed:*
> - Summarize and reference key high-risk scenarios from [Use Case Analysis](use-cases.md) (`UC-01`–`UC-23`) without duplicating full use-case diagrams or user stories:
>   1. Account registration and email verification (`UC-02`).
>   2. Full booking, seat hold, simulated payment, and QR e-ticket delivery (`UC-03`, `UC-10`–`UC-13`).
>   3. Guest checkout, PII masking, and booking-code lookup/cancellation (`UC-04`, `UC-14`, `UC-15`).
>   4. Session lifecycle and refresh-token rotation/reuse detection (`SEC-01`, `SEC-02`).
>   5. Showtime operation and cancellation vs. QR check-in contention (`UC-05`, `UC-19`, `UC-22`).

## 2. System context and service boundaries

### 2.1 C4 Level 1 — System Context Diagram

> *Template outline — to be completed:*
> - Add a C4 Level 1 System Context diagram treating the Cinema Ticket Booking System as a single system block surrounded by the five user roles (`Guest`, `Customer`, `Staff`, `Manager`, `Admin`), demonstration email infrastructure (`SMTP/Mailpit`), and public sharing clients/crawlers.
> - Explicitly place optional extensions (`EXT-01`–`EXT-05`: WebSocket, real payment gateway, LLM assistant, Google OAuth) outside the mandatory baseline boundary.

### 2.2 C4 Level 2 — Container Diagram

```mermaid
flowchart LR
    U["Guest, Customer, Staff, Manager, Admin"] --> SPA["React SPA: CSR"]
    SPA -->|HTTPS REST JSON| CORE["Core Service: cinema business operations"]
    CORE -->|Authenticated REST JSON| PAY["Payment Service: simulated payments"]
    PAY -->|Authenticated signed result events| CORE
    CORE -->|Authenticated REST JSON| NOTIFY["Notification Service: email delivery"]
    CORE --> CDB[("Core database")]
    PAY --> PDB[("Payment database")]
    NOTIFY --> NDB[("Notification database")]
    NOTIFY -->|SMTP| MAIL["Mailpit: demonstration mailbox"]
    SHARE["Sharing client or crawler"] -.->|Optional public HTML route| CORE
```

Arrows represent logical interfaces, not permission to inspect another service's
database. Reply traffic is implicit. SMTP is an infrastructure interface; it
does not replace REST/JSON communication between application services.

### 2.3 Service responsibilities, exclusions, and core authorization boundaries

| Component | Responsibilities | Exclusions |
| --- | --- | --- |
| SPA | Discovery, account and booking forms, synchronized seat display, role-appropriate operational UI, charts | No direct database access, service secrets, or authoritative seat/payment decisions |
| Core | Accounts/sessions; cinema, movies, pricing, showtimes; holds/bookings; ticket identity; cancellation/check-in; scoped operational views/reports | Cannot directly modify Payment or Notification storage |
| Payment | Simulated payment execution, stable attempt identifiers, authoritative outcomes, refund/reversal operations, result-event delivery | Cannot confirm bookings, issue admission rights, or reserve seats |
| Notification | Validated email jobs, template rendering, QR image rendering from Core-issued ticket data, SMTP submission, delivery-attempt tracking | Cannot mint ticket identities, decide booking confirmation, or change ticket validity |
| Mailpit | Simulated SMTP/mailbox for testing and demo | SMTP acceptance is not proof that a real customer has read an email |

Guest/Customer booking does not inherit operational roles. Manager is limited
to one assigned cinema cluster and can view bookings, not generally mutate them.
Staff/Manager check in tickets; Admin is not granted check-in or dedicated
audience-list permission by default. These restrictions apply inside Core even
if the SPA has hidden routes/buttons.

## 3. Logical view and domain alignment

> *Template outline — reference [Domain Model](domain-model.md) and [State Analysis](state-models.md) without redefining conceptual entities or state machines.*

### 3.1 Domain entity allocation across services

> *Template outline — to be completed:*
> - Map conceptual entities from [Domain Model](domain-model.md) to their owning service domain:
>   - **Core domain:** `CinemaCluster`, `ScreeningRoom`, `SeatMap`, `Seat`, `Movie`, `Genre`, `Showtime`, `ShowtimeSeat`, `PriceTable`, `ConcessionCombo`, `UserAccount`, `Role`, `SeatReservation`, `Booking`, `SeatSelection`, `ConcessionSelection`, `Ticket` (1 Ticket / 1 QR per `SeatSelection`, including Couple pairs), `Check-in`.
>   - **Payment domain:** `Payment` (attempt and compensation ledger).
>   - **Notification domain:** `NotificationJob`, `DeliveryAttempt`.

### 3.2 Canonical state machine alignment

> *Template outline — to be completed:*
> - Align service implementations strictly to the canonical states defined in [State Analysis](state-models.md):
>   - **Showtime:** `draft → on_sale → started → completed` (no `scheduled` or `cancelled` state).
>   - **Booking:** `pending → confirmed / expired`, and `confirmed → cancelled` (no `paid` booking state; payment outcomes remain on `Payment`).
>   - **Seat Reservation:** `active → consumed / expired / released`.
>   - **Showtime Seat:** `available ↔ held → booked` (and `booked → available` on valid cancellation).
>   - **Payment (two independent dimensions):** Attempt `pending → succeeded / failed`; Compensation `none → required → completed` (`refund` vs. `reversal`).
>   - **Ticket:** `valid → checked_in / cancelled` (email failure does not alter ticket validity).

### 3.3 CSR and SSR execution model

> *Template outline — to be completed:*
> - Specify the runtime rendering split under `AD-01` and `AD-09`: interactive application flows run as a client-rendered React SPA (CSR), while any sharing-page SSR is served through a minimal public HTML route on Core (or edge routing without adding a fourth Express service) using escaped public DTOs and no personal/booking data.

## 4. Data ownership and transactional scope

### 4.1 Service database ownership and permitted references

| Owner | Authoritative data | Permitted references / snapshots |
| --- | --- | --- |
| Core database | User accounts, roles/cluster assignments, refresh-token hashes/families, cinema/room/seat configuration, genres/movies, price tables/combos, showtimes and per-showtime seats, reservations, bookings/selections/locked prices, confirming-payment reference, tickets, Check-in, Core delivery work and processed-event records | Payment IDs/outcomes received through verified APIs; copied business payment evidence is not Payment's ledger |
| Payment database | Identified payment attempts, booking reference and requested amount, execution result, refund/reversal reason and outcome, request deduplication, pending result delivery | Core booking reference and request snapshot; no cross-database foreign key or SQL read of Core |
| Notification database | Identified notification jobs, minimal recipient/template/ticket snapshots, attempts and SMTP outcome, request deduplication | Core booking/ticket references and necessary email content; no independent admission authority |

The Domain Model remains conceptual. This ownership table proposes allocation,
not a finalized ERD. Exact tables, constraints, retention, and migrations require
a subsequent database design consistent with it.

### 4.2 Cross-service reference rules and indexing direction

> *Template outline — to be completed:*
> - Document cross-database reference rules (no cross-database foreign keys or SQL queries; only reference IDs and immutable snapshots such as booking price snapshots under `BR-24` and notification email/QR snapshots).
> - Identify core indexing directions required to meet `PERF-01`, `PERF-06`, and `PERF-07` (movie/showtime filtering and sorting, `ShowtimeSeat` by `showtime_id`, `booking_code` lookup, `refresh_tokens` by hash/family, and outbox/inbox deduplication keys). Detailed table schemas, constraints, and migrations belong to the subsequent Database Design deliverable.

### 4.3 Cinema transactions in Core

For a seat allocation or business transition, Core performs authorization and
domain validation inside its own database transaction. Proposed implementation:

1. Acquire a shared application-wide lock ordering for conflicting records:
   showtime first, then relevant bookings/reservations and seats/tickets in a
   deterministic order. All participating operations follow the same protocol.
2. Re-read current ownership, booking/ticket state, locked amount, and scheduled
   start/expiry after acquiring locks. Evaluate authoritative current server time
   at the guarded update; do not rely on a stale transaction-start timestamp.
3. Apply the accepted transition and related seat/ticket effects atomically.
   Database constraints reinforce unique seat ownership, ticket identity,
   confirming-payment association, and one successful Check-in per ticket.
4. Commit outbound notification/refund work in the same local transaction when
   required. Perform network calls after commit; never hold cinema locks while
   waiting for SMTP or another service.

The exact isolation level, lock SQL, schema constraints, and deadlock retry limits
belong to database implementation. A showtime-level lock is a simple proposed
starting point but may serialize too much traffic; refine only while preserving
the guards and measured targets. Local transactions do not provide an atomic
commit across three databases.

Expiry uses both request-time checks and recoverable periodic cleanup. Under
approved BR-08/12, a hold lasts 10 minutes and is invalid at equality with its
expiry. Cleanup lag cannot make it eligible. Starting a showtime or reaching its
scheduled start expires pending bookings; a confirmed booking and consumed hold
must be protected from stale cleanup. Couple units are changed together and
issue one Ticket (one QR identifier) per Couple Seat Selection upon confirmation.

## 5. API communication and recovery contract

### 5.1 Interface catalog

All route names below are responsibilities, not a finalized endpoint catalog.
Generate per-service OpenAPI 3.1 from shared validation schemas as required.

| Interface | Caller → Owner | Contract |
| --- | --- | --- |
| Public discovery | SPA → Core | Paginated/filterable movie/showtime/seat DTOs; autocomplete; no private fields |
| Identity and sessions | SPA → Core | Registration/verification/login; protected profile/history; refresh/logout with Origin checks and required cookie controls |
| Reservations and checkout | SPA → Core | Server validates seat selection and contact information, calculates prices, locks booking before payment |
| Booking result/lookup/cancellation | SPA → Core | Account ownership or separately validated code access; masked PII; state and compensation feedback are distinct |
| Operations | SPA → Core | Role/cinema scope on every list, detail, mutation, and aggregate |
| Payment commands | Core → Payment | Stable operation ID, booking association, locked amount, operation type; authenticated service request |
| Payment result events | Payment → Core | Stable event and payment IDs, outcome/amount/booking association, timestamp and HMAC; authenticated delivery |
| Payment verification | Core → Payment | Read authoritative outcome by stable attempt/operation ID for unresolved delivery; authenticated and bounded |
| Notification requests | Core → Notification | Stable delivery ID, template type, required recipient/content snapshot, existing ticket identities; authenticated and validated |
| Notification result | Core → Notification | Read stored job/submission result; no database inspection or booking mutation |

### 5.2 REST API conventions and OpenAPI 3.1

> *Template outline — to be completed:*
> - Specify REST conventions (`ARC-05`): `/api/v1` versioning, HTTP method and status code standards, pagination (`pageSize ≤ 100`), sort-column allowlists, and standardized JSON error responses without stack traces or SQL details.
> - Specify automated OpenAPI 3.1 generation from shared `zod` 4 schemas (`zod-to-openapi`), public Swagger UI exposure (`swagger-ui-express`), and drift checking (`Redocly CLI` / CI).

### 5.3 Server-to-server security contract (`SEC-07`)

> *Template outline — to be completed:*
> - Define the S2S authentication contract:
>   - `Core → Payment / Notification`: constant-time API key comparison + Ed25519-signed service token (`aud`, `scope`, 60-second expiry).
>   - `Payment → Core` (webhook/result delivery): service authentication + HMAC signature + `timestamp` + `event_id` (reject signatures older than 5 minutes or invalid with `401`), combined with fixed configured callback destinations.

### 5.4 Delivery guarantees — AD-04 proposal

- Each sender records pending outbound work durably in its own database.
  A worker in that existing service retries REST delivery with bounded timeout,
  backoff, and attempt scheduling. No additional Express service or message
  broker is required by the baseline.
- Receivers scope an idempotency key to the authenticated sender and operation,
  record its payload digest/result durably, and apply business effects once.
  A matching repeat returns the stored outcome; reusing a key with different
  contents is rejected. Recording receipt and local state effects must be atomic.
- Core records payment-attempt intent before delivery. Lost initiation responses
  are retried or verified with the same attempt ID, not a new charge request.
- Payment persists execution outcomes with pending result events. A crash after
  success but before acknowledgement cannot lose the obligation to inform Core.
- Confirmation commits ticket identities and notification intent together in
  Core. A crash before Notification accepts the job cannot silently lose delivery.
- Each transport retry uses fresh short-lived credentials/signatures. Repeated
  business event IDs with valid fresh authentication return prior processing
  results without repeating effects. Invalid/stale signed envelopes are rejected;
  deduplication does not bypass signature/timestamp validation.
- Outbox/inbox records and uncertain outcomes survive restart. Failed compensation
  stays outstanding until Payment verifies completion. Operational logs identify
  unresolved work without exposing tokens, secrets, or recipient PII.

This is a proposed recovery design for gaps identified in SA-01–SA-03. It does
not promise exactly-once network delivery. SMTP response loss can cause repeated
email submission even when job/ticket issuance is deduplicated; retain the same
ticket identities and record uncertainty. Retry limits, alerting, retention,
and any operator recovery permissions still require implementation decisions.

## 6. Process view — Main runtime flows and concurrency

### 6.1 Account registration, email verification, and session lifecycle

> *Template outline — to be completed:*
> - Add sequence diagrams for `UC-02` (account registration → Core durable verification job → Notification → Mailpit → email verification) and `SEC-01`/`SEC-02` (sign-in, refresh-token rotation, and family reuse revocation).

Core validates registration and owns verification proofs and verified status.
Under this proposal it sends a durable verification-email request to Notification;
the sending-service assignment was left open by Actor Analysis. Proof expiry,
resend, and repeated-link policies remain business/security decisions.

Verified Customers and provisioned operational users sign in through Core.
Access tokens are valid for 15 minutes and remain only in browser memory.
Refresh tokens are random values stored hashed in Core, rotated on use, and
carried in cookies with `HttpOnly`, `Secure`, `SameSite=Strict`, and restricted
Path. Reuse revokes the token family. Logout, password changes, and locking
revoke refresh sessions under SEC-02. Role/cinema authorization is checked from
trusted server-side state so stale UI or claims cannot grant new permissions.

AD-06 requires a deployment supporting these cookie semantics. Prefer same-origin
API routing; if separate subdomains are used, verify the full cookie, CORS, and
Origin behavior in the real browser deployment. Do not silently weaken Strict
to make unrelated frontend/API hosting domains work.

### 6.2 Reservation, payment, and ticket delivery

```mermaid
sequenceDiagram
    actor User as Guest or Customer
    participant SPA as React SPA
    participant Core as Core Service
    participant CDB as Core database
    participant Pay as Payment Service
    participant Notify as Notification Service
    participant Mail as Mailpit
    User->>SPA: Select showtime, seats and optional combos
    SPA->>Core: Request reservation and reviewed checkout
    Core->>CDB: Validate and commit hold, pending booking and locked price
    Core-->>SPA: Booking reference and authoritative expiry
    SPA->>Core: Initiate simulated payment
    Core->>CDB: Recheck eligibility and persist identified payment work
    Core->>Pay: Deliver identified attempt through REST
    Pay->>Pay: Persist outcome and result delivery work
    Pay->>Core: Authenticated signed payment result
    Core->>CDB: Deduplicate and serialize confirmation guards
    alt New success and all confirmation guards hold
        Core->>CDB: Confirm, consume hold, book seats, issue tickets and delivery work
        Core->>Notify: Deliver identified request with existing ticket data
        Notify->>Mail: Submit QR ticket email
        Notify-->>Core: Stored submission outcome when queried
    else Successful payment cannot confirm
        Core->>CDB: Preserve established booking or expire ineligible pending booking
        Core->>Pay: Durable identified reversal of unused success
    else Definitive payment failure
        Core->>CDB: No confirmation; expire only when eligibility ends
    end
    SPA->>Core: Read authoritative booking result
    Core-->>SPA: Booking, ticket and compensation information allowed to caller
```

The diagram groups activity for readability; reservation and final checkout
locking are separate guarded steps (UC-10/11). Pricing and information are locked
before first payment initiation. Unknown outcomes and duplicate callbacks follow
section 5, not the new-result branches above.

At commit, Core verifies the exact payment/booking association, locked amount,
unexpired owned hold, `on_sale` status, current time before scheduled start,
and absence of another confirming payment (BR-32/56/80). A browser return URL
cannot establish success. A valid repeat of confirming payment A preserves its
result even after start; a different successful payment B is reversed separately.
A wrong-booking payment cannot alter either booking's legitimate association.

Seat polling updates displayed availability, while reservation acceptance remains
transactional. Expired holds require a new valid booking attempt. Customer
bookings use authenticated ownership/prefill; Guest bookings have no account
association and retain code-based protected lookup. Email failure preserves
confirmed bookings and ticket identities.

### 6.3 Lookup, cancellation, compensation, and check-in

> *Template outline — to be completed:*
> - Add sequence diagrams for Guest booking-code lookup (`UC-14` with masked PII), eligible booking cancellation and simulated refund (`UC-15`/`BP-07`), and Staff/Manager QR check-in (`UC-22`/`BP-08`).

- Core validates Guest/Customer cancellation authorization, presents the terms,
  and serializes the confirmed-booking cancellation against check-in. Approved
  eligibility requires `on_sale`, strictly before scheduled start, and no checked-in
  ticket. The whole booking, including concessions, is cancelled.
- A successful local cancellation invalidates tickets, releases booked seats,
  and records one full-refund obligation with outbound Payment work in Core.
  Payment executes the refund idempotently; Core learns completion through
  authenticated result delivery/verification. A cancelled Booking is distinct
  from a completed refund. User feedback reflects the verified outcome.
- Unused successful payments are reversed through the same compensation
  interface, with a different reason and operation identity. Failed/unknown
  compensation does not recreate a booking or restore cancelled tickets.
- Staff/Manager check-in checks cluster, QR identity, showtime, confirmed booking,
  unused ticket, and time/status. One atomic Core update records the successful
  Check-in and responsible account (1 QR check-in admits the complete pair for a
  Couple Seat Selection). Cancellation and check-in cannot both win.
- Audience-list viewing is scoped independently of admission's time window.
  Check-in does not release a booked seat or change Booking to a new state.

### 6.4 Seat synchronization and isolated-seat / couple-seat concurrency

> *Template outline — to be completed:*
> - Document how bounded periodic REST polling via TanStack Query (`AD-05`) avoids overlapping requests without replacing Core transactional guards.
> - Document atomic couple-unit hold/release semantics (`BR-07`, `BR-87`) and segment-based isolated-seat validation (`BR-13`–`BR-17`, `BR-85`–`BR-88`) shared via pure domain functions.

## 7. Development view — Internal backend and frontend architecture

### 7.1 Monorepo structure and package dependencies

> *Template outline — to be completed:*
> - Define the repository layout (`apps/web`, `services/core` / coverage mapping to `services/api`, `services/payment`, `services/notification`, `packages/shared`) and dependency rules (shared `zod` 4 schemas, OpenAPI helpers, and pure FE/BE domain utilities such as isolated-seat validation, pricing, and `Intl` formatting).

### 7.2 Backend service modules and C4 Level 3 MVC component diagrams

> *Template outline — to be completed:*
> - Add C4 Level 3 Component diagrams illustrating MVC layering in each service: `routes → middlewares (requestId, auth, authorize, scopeToCinema, zod validate, rateLimit) → controllers → services (domain logic) → repositories (Knex) → PostgreSQL` + `DTOs/mappers` + `outbox/delivery worker`.

Each service separates HTTP controllers, domain/service logic, persistence models
or repositories, and response DTOs/views. Express controllers validate requests
and delegate business operations; domain functions implement rules; Knex-based
persistence implements transactions; DTOs/templates define permitted output.

Core modules: identity, cinema configuration, catalog, pricing, showtimes,
reservations, bookings, tickets/check-in, reporting, and integration delivery.
Payment modules: attempts, simulation, compensation, and result delivery.
Notification modules: job intake, templates/QR rendering, SMTP, and attempts.
These are proposed boundaries, not claims about existing directories.

### 7.3 Frontend architecture — routes, components, Flux, and state placement

> *Template outline — to be completed:*
> - **Route tree:** React Router 8 Data Router nested route tree (`Public`, `Customer Account`, `Checkout`, `Ops`, `Admin`) aligned with `SCR-*` identifiers in [Information Architecture and Sitemap](sitemap.md), noting `loader`, `action`, and `lazy()` bundle splitting (`≤ 250 KB` gzip).
> - **Component diagram:** Layout shells, `SeatMap`, `DataTable`, forms (`react-hook-form` + `zod`), shadcn/ui primitives, and Recharts.
> - **Booking Flux data flow:** `Action → dispatch → bookingReducer → BookingContext → View`, synchronized with server-side checkout locking.

| Frontend state | Proposed home | Examples |
| --- | --- | --- |
| Server-owned resources | TanStack Query | Movies, seat availability, booking results, reports; invalidate/refetch after mutations |
| Shareable navigation choices | URL/search parameters | Cinema/date/format/time filters, pagination |
| Cross-component booking draft | Context + useReducer | Selected showtime/seats/combos before server lock; server remains authoritative |
| Form and transient UI state | Form library / local state | Input validation, open dialog, active tab |
| Access token | Memory-only session state | Never persist in local storage or URL |

Use React Router Data Router with loaders/actions/nested routes and coordinate
loader data with the query cache. Components do not duplicate business authority.
Route guards support usability; server authorization remains mandatory.
Use route lazy loading, modular shadcn/ui components, responsive layouts at
360/768/1280 px, accessible form/error feedback, and shared `Intl` formatters.

## 8. Security and trust boundaries

### 8.1 Trust boundary diagram

> *Template outline — to be completed:*
> - Add a trust-boundary diagram separating Browser (untrusted) ↔ Edge/SPA ↔ Core Service (public & user-authenticated boundary) ↔ Payment/Notification Services (internal service-authenticated boundary) ↔ PostgreSQL databases & Mailpit (isolated data boundary).

### 8.2 Security control allocation (`SEC-01`–`SEC-09`)

| Requirement | Architectural responsibility |
| --- | --- |
| SEC-01 | Core signs/validates JWTs, expiry/issuer/audience and algorithm allowlist; key from env at least 32 bytes; SPA keeps access token in memory |
| SEC-02 | Core owns hashed refresh tokens, restricted secure cookies, rotation, family reuse detection and required revocation |
| SEC-03 | Core applies `authorize`, `scopeToCinema`, owned-resource/code checks, scoped reports; 404 for another user's private resource; approved BR-92 for individual cross-cluster resources |
| SEC-04 | Each service validates inputs; repositories use parameter binding and sort allowlists; React, email and sharing templates escape untrusted data |
| SEC-05 | Public APIs use Authorization headers for access tokens; Core checks Origin on refresh/logout and configures explicit credentialed CORS origins |
| SEC-06 | All HTTP services limit request size/rates and use DB statement/network timeouts; Core additionally limits login, lookup, holds, check-in and any forgot-password endpoint; pageSize at most 100 |
| SEC-07 | Service requests use API keys with constant-time comparison and Ed25519 service tokens with audience/scope and 60-second lifetime; webhook-style result delivery additionally uses HMAC, timestamp and event ID; stale signatures over five minutes are rejected |
| SEC-08 | DTO allowlists and masked lookup PII; no stack/DB errors; Helmet headers, HTTPS, no-store on personal data; minimize notification snapshots |
| SEC-09 | Validate env configuration, keep separate secrets per environment/service, commit only examples, redact secrets in logs, run required dependency audit in CI |

API keys, HMAC secrets, and service-token signing material are server-only. Normal
end-user JWTs cannot call private payment/notification commands. An exposed result
callback still requires service authentication and does not trust browser-supplied
amounts or status. Payment/Notification do not accept arbitrary user-provided
URLs for callback delivery; destinations are configured.

Credential distribution/rotation, exact JWT algorithm selection, code-lookup
verification, and account provisioning need detailed security contracts. The
required mechanisms above cannot be removed by those decisions.

### 8.3 Token lifecycle and CSRF/CORS controls (`SEC-01`, `SEC-02`, `SEC-05`)

> *Template outline — to be completed:*
> - Add a token-lifecycle diagram detailing in-memory 15-minute access tokens, hashed refresh tokens in `HttpOnly`/`Secure`/`SameSite=Strict` restricted-path cookies, rotation with family reuse revocation, revocation triggers (logout, password change, account lock), and `Origin`/CORS validation.

### 8.4 Authorization matrix, `scopeToCinema`, and STRIDE threat model (`SEC-03`, `SEC-04`, `SEC-06`–`SEC-09`)

> *Template outline — to be completed:*
> - Include a `Role × Resource × Action` authorization matrix and explain server-side `authorize` + `scopeToCinema` + HTTP `404` IDOR enforcement (`BR-70`, `BR-92`).
> - Include a STRIDE threat model table mapped directly to `SEC-01`–`SEC-09` (covering SQLi/XSS/SSR-email escaping, rate limits, body limits, PII masking on guest lookup, and log secret redaction).

## 9. Deployment, operations, and cross-cutting concerns

### 9.1 Local environment (Docker Compose)

> *Template outline — to be completed:*
> - Add a local Docker Compose topology diagram showing containers (`web`, `core`, `payment`, `notification`, `postgres`, `mailpit`), internal networks, exposed ports, persistent volumes, `healthcheck` + `depends_on` startup ordering, and automatic migration/seed execution.

Proposed Compose topology includes the SPA build/server, Core, Payment,
Notification, PostgreSQL with three isolated databases/roles, and Mailpit.
Migrations and seed work use the owning service's credentials and run in a
controlled order before readiness. `docker compose up` must initialize and run
the demo without undocumented manual database edits (OPS-04).

Database and SMTP connections remain inside the application network. Only the
necessary frontend/public Core/API-doc routes and local demonstration mailbox
are exposed; private service commands still enforce authentication. Provide health
checks, startup env validation, persistent data volumes, and separate test DBs.
Seed fictional data and demo accounts for all five roles, never production secrets.

### 9.2 Cloud topology and `SameSite=Strict` compatibility

```mermaid
flowchart TD
    B["Browser"] -->|HTTPS| EDGE["Configured frontend hosting and API routing"]
    EDGE --> SPA["Built CSR SPA"]
    EDGE --> CORE["Public Core routes and authenticated result callback"]
    CORE --> PAY["Service-authenticated Payment deployment"]
    PAY --> CORE
    CORE --> NOTIFY["Service-authenticated Notification deployment"]
    CORE --> CDB[("Core PostgreSQL database")]
    PAY --> PDB[("Payment PostgreSQL database")]
    NOTIFY --> NDB[("Notification PostgreSQL database")]
    NOTIFY --> MAIL["Configured demonstration SMTP mailbox"]
    CORE --> DOCS["Public Swagger UI with safe API specification"]
```

Requirements name Vercel for SPA and Render or DigitalOcean for services/data.
Final provider/account/domain configuration is not selected by this document.
The edge is a hosting/routing capability, not a fourth Express business service.
Verify same-origin routing or same-site domains against AD-06 and actual cookies;
do not claim deployment compatibility from the diagram alone.

Cloud acceptance requires public HTTPS SPA and Swagger URLs, working three-service
communication, database initialization, and demo email evidence. Configure
service URLs, DB credentials, SMTP, permitted origins, token settings and secrets
through validated env variables. Only public configuration belongs in `VITE_*`.

### 9.3 Environment variable matrix and CI/CD pipeline

> *Template outline — to be completed:*
> - Add an environment-variable matrix per service (`Web`, `Core`, `Payment`, `Notification`) and environment (`local`, `test`, `prod`), ensuring separate secrets per environment, `.env.example` only in Git, and public-only `VITE_*` variables.
> - Add a GitHub Actions CI/CD pipeline diagram (`lint → unit → API integration → component → coverage ≥ 60% → OpenAPI drift check → npm audit → Docker Compose + Playwright E2E → deploy`).

### 9.4 Observability, CI, and cross-cutting concerns

> *Template outline — to be completed:*
> - Document cross-cutting middleware & startup mechanisms: fail-fast env schema validation (`OPS-01`), per-service `/health` endpoints, `pino` log redaction rules, and centralized error handling without stack traces.

- Pino/pino-http structured logs carry a request ID through service calls and
  durable work. Payment/event/job IDs support reconciliation without logging
  tokens, API keys, passwords, or unnecessary contact data.
- Record health, request latency/errors, database failures, seat conflicts,
  outstanding delivery/compensation work, and SMTP attempts. Monitoring thresholds
  and recovery roles remain implementation decisions.
- GitHub Actions runs required unit, integration, component, E2E, security/audit,
  and coverage checks on every PR. Build/OpenAPI validation must detect drift.
- Each service/module gets its required README; root README covers setup, env,
  demo accounts and URLs. Deployment and recovery commands require separate
  runnable implementation documentation once code exists.

## 10. Performance, CSR/SSR evaluation, and testing strategy

### 10.1 Performance targets and strategies

Required targets remain: list APIs below 200 ms and seat-status APIs below 100 ms
with sample data; initial SPA bundle at most 250 KB gzip; homepage desktop
Lighthouse Performance at least 80. Index filter/sort/join paths, paginate lists,
avoid N+1 queries, use Knex pooling, HTTP compression, lazy routes and posters,
and query caching (PERF-01–PERF-08).

AD-05 polling must use bounded intervals, avoid overlapping requests, and recover
from stale results; final cadence follows measurement. Synchronization cannot
replace transactional reservation checks. WebSocket remains EXT-01, not a new
mandatory service/dependency. Load testing with autocannon remains optional.

### 10.2 CSR and SSR evaluation plan

CSR remains the main application rendering model. For the required CSR/SSR
comparison, use equivalent public sharing content and record the environment,
dataset, cold/warm conditions, repeated runs, response timing, browser paint
metrics, transferred JavaScript, and Lighthouse results. AD-09 proposes a small
Core HTML renderer using escaped public DTOs for that comparison/sharing case;
service-to-service traffic remains REST/JSON. No authenticated personal/booking
data is embedded in share HTML or public caches. Do not replace the main SPA
with Next.js or React Router framework mode.

No measurements have been collected; these are acceptance targets and a proposed
measurement plan, not performance claims.

### 10.3 Architecture-level testing strategy (`QA-01`–`QA-07`)

> *Template outline — to be completed:*
> - Map the Test Pyramid to mandatory requirements:
>   - **Unit (Vitest):** pure functions (`bookingReducer`, isolated-seat rules, pricing, HMAC/Ed25519 verification, `zod` schemas) with at least 8 cases per module.
>   - **API integration (Vitest + Supertest):** dedicated test PostgreSQL database, success and error cases (`400/401/403/404/409/422`) per principal endpoint, and controlled peer-service stubs/mocks.
>   - **Component (React Testing Library):** at least 2 components (`Form` validation/server errors, `SeatMap`, `DataTable`).
>   - **End-to-end (Playwright):** all five mandatory workflows (`UC-01`–`UC-05`) executed against Docker Compose.
>   - **Security & coverage:** all `SEC-01`–`SEC-09` test cases, `npm audit`, and minimum 60% coverage across backend services.

## 11. Architecture Decision Records (ADRs)

> *Template outline — to be completed:*
> - Expand each architectural decision into a concise ADR (*Context → Decision → Alternatives Considered → Consequences / Trade-offs*):
>   - `AD-01`: Browser calls Core only; Payment and Notification accept authenticated S2S calls only.
>   - `AD-02`: Core owns booking, seat allocation, ticket identity, and check-in in one local transactional boundary.
>   - `AD-03`: Separate PostgreSQL databases and least-privilege credentials for all three services.
>   - `AD-04`: Synchronous REST + durable internal outbox/inbox (no message broker, no 2PC).
>   - `AD-05`: Bounded periodic REST polling for baseline seat synchronization (WebSocket deferred to `EXT-01`).
>   - `AD-06`: Same-origin routing or same-site HTTPS subdomains for `SameSite=Strict` refresh cookies.
>   - `AD-07`: Domain-modular organization inside Core and MVC layering across all three Express services.
>   - `AD-08`: Separate payment-attempt outcome, compensation outcome, and notification delivery from Booking state.
>   - `AD-09`: CSR for the main SPA; SSR restricted to public sharing pages via Core/edge.
>   - `AD-10` *(implementation decision)*: Monorepo layout and `packages/shared` for shared `zod` 4 schemas and pure FE/BE domain rules.

## 12. Verification, traceability, unresolved findings, and appendix

### 12.1 Verification and requirements traceability

| Required area | Design coverage | Planned verification |
| --- | --- | --- |
| FR-01–FR-02 | Core discovery, autocomplete and filtering; SPA URL/query state | Filter/search integration and public discovery UI checks |
| FR-03–FR-04 | Per-showtime seat ownership, guarded transactions, synchronization | Competing holds, Couple/isolated-seat rules, expiry equality, polling updates |
| FR-05–FR-06 | Core checkout/locked pricing; Customer ownership/prefill versus Guest contact/code path | Both mandatory booking journeys; no-account checkout and protected lookup |
| FR-07–FR-08 | Payment authority, serialized Core confirmation, durable ticket delivery | Failed/unknown/duplicate/late payments; crash/retry after commits; delivery failure without reissuance |
| FR-09 | Scoped lookup, serialized cancellation/check-in, separate compensation | Unauthorized lookup, whole cancellation, races, refund timeout and recovery |
| FR-10 | Core account and secure session lifecycle | Register/verify/login/history; refresh reuse, logout and required revocation |
| FR-11–FR-13 | Core configuration/catalog/pricing modules | Admin setup flow, invalid configuration/pricing, non-Admin denial |
| FR-14 | Core showtime lifecycle and server-time guards | Room conflict, scope, lifecycle, cutoff even while on_sale |
| FR-15–FR-16 | Scoped operational viewing and Admin management/identity modules | Manager read-only booking access and user-role/cluster validation; Admin mutation details still open |
| FR-17 | Core ticket/check-in authority | Wrong/used/cancelled QR, cross-cluster access, concurrent scans, Admin denial by default |
| FR-18 | Core scoped report aggregation | Manager source-data scope across filters; approved metric formulas still needed |
| ARC-01–ARC-07 | Sections 1–10 | Three-service boundary, OpenAPI/DB isolation, CSR comparison, env and locale review |
| SEC-01–SEC-09 | Section 8 | Required positive/negative security cases from Requirements section 6 |
| QA-01–QA-07 | Section 9.4 and Section 10.3 | Required per-module/endpoint/component tests, five E2E flows, coverage and CI evidence |
| PERF-01–PERF-08 | Section 10.1 | EXPLAIN ANALYZE, API timings, bundle report, Lighthouse |
| UI-01–UI-06 | Section 7.3 | Responsive, accessible Vietnamese UI and feedback checks |
| OPS-01–OPS-07 | Section 9 | Env/health/log checks, Compose startup/seed, cloud URLs and READMEs |

Follow the required QA minima: at least eight cases per module, success/error
coverage for principal APIs, at least two tested components, and all five E2E
workflows on Compose. The `services/api` coverage wording requires clarification
for three services; retain the minimum 60% obligation and do not bypass it through
directory naming. CI audit must meet the required `npm audit` obligation or an
explicitly approved equivalent.

Cross-review preserves UC-01–UC-05 and BP-01–BP-08. Cinema state changes remain
the SA-02 transitions: confirmation consumes the hold/books seats/issues tickets;
expiry affects pending bookings; cancellation invalidates tickets/releases seats;
check-in does not change booking/seat ownership. Proposed internal outbox/inbox
delivery statuses are infrastructure records, not new Booking states.

### 12.2 Unresolved decisions and consistency findings

**Confirmed baseline (resolved in Phase 0):**

- **Approved business rules (`business-rules.md`):** Hold duration (10 minutes), equality expiry cutoff, segment-based isolated-seat validation, pre-payment booking/price locking, full-booking cancellation and full simulated refund policy, showtime lifecycle (`draft → on_sale → started → completed`), check-in concurrency guards, and HTTP `404` out-of-scope response (`BR-92`) are confirmed team baseline.
- **Couple ticket cardinality (`domain-model.md`, `ui-traceability.md DEC-07`):** Confirmed as **1 Ticket (1 QR identifier) per Couple Seat Selection** (`Seat Selection — Ticket = 1 : 0..1`).

**Remaining unresolved items:**

| Topic | Finding / required follow-up |
| --- | --- |
| Architecture proposals | AD-01–AD-10 need team review; schema/endpoint details and retry/retention parameters require implementation specifications |
| Account and lookup policy | Initial operational accounts, verification link expiry/resend limits, editable profile fields and any additional booking-code proof need specification |
| Admin booking actions / reports | Required capabilities exist but exact Admin mutation commands (`FR-15`) and revenue/refund/occupancy formulas (`FR-18`) remain unfinalized; architecture grants no bypass |
| Recovery scope | AD-04 supplies a proposed technical recovery approach; definitive operation contracts, compensation ordering, user feedback and operator permissions still need review |
| Frontend/API domains | Strict cookie requirement must be verified in actual deployment; unrelated default hosting domains cannot be assumed compatible (`AD-06`) |
| Required package/version wording | Requirements flags React Router 8 verification and `services/api` coverage naming across three Express services; still unconfirmed by team/lecturer |
| Hosting and assets | Provider choice, same-site domains, poster/media storage and demonstration SMTP access are not finalized; no paid infrastructure is provisioned here |

The architecture is consistent with the stated three-service boundary, database
ownership, actor permissions, confirmed business policies, and existing
state/process analyses. Remaining unresolved items above are reported rather
than treated as approved. Implementation, measured validation, and deployment
remain subsequent work.

### 12.3 Appendix — Technical risks and glossary

> *Template outline — to be completed:*
> - **Technical risks and debt register:** Track key implementation risks (React Router 8 availability, Strict cookie cross-domain routing, polling load under peak concurrency, three-service CI coverage mapping).
> - **Glossary:** Unified English–Vietnamese terminology table aligned with upstream `doc/` documents.
