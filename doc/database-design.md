# Database Design — Cinema Ticket Booking System

> Architectural database design deliverable aligned with the `design/system-architecture` baseline.
> Covers PostgreSQL 17 schemas, ERDs, constraints, indexes, locking protocol, and Knex 3 organization across all three isolated service databases.

## 1. Purpose, sources, and decision status

**Sources:** [Software Requirements](requirement.md), [Actor Analysis](actor-analysis.md),
[Business Rules](business-rules.md) (`#2`), [Domain Model](domain-model.md) (`#3`),
[State Analysis](state-models.md) (`#5`), [Business Process Analysis](business-processes.md) (`#6`),
[System Architecture](system-architecture.md) (`#16`), and
[Requirements Traceability Matrix](ui-traceability.md).

This document translates the conceptual domain model, state/process specifications, and
system architecture into physical PostgreSQL 17 database designs for `core_db`,
`payment_db`, and `notification_db`. No upstream document is modified by this deliverable.

### 1.1 Issue dependencies and their application

| Upstream Dependency | Source Scope | Application in Database Design |
| --- | --- | --- |
| [Software Requirements](requirement.md) | `ARC-04`–`ARC-07`, `SEC-01`–`09`, `PERF-01`/`06`/`07`, `OPS-04`, PostgreSQL 17 + Knex 3 | Establishes 3 isolated DBs, `UUID`/VND/`TIMESTAMPTZ` conventions, security constraints, indexing targets, and Compose migrations/seeds |
| `#2` — [Business Rules](business-rules.md) | Business rules `BR-01`–`BR-97` | Enforces 10-min expiry (`BR-08`), segment/Couple metadata (`BR-15`/`87`), pre-payment price lock (`BR-84`), room overlap (`BR-57`), and once-only check-in (`BR-48`) |
| `#3` — [Domain Model](domain-model.md) | 19 conceptual entities + `Report`, cardinalities, `1 QR/Couple`, `EXT-02`/`04` | Maps all conceptual entities and relationships into physical tables, junction tables, and `ON DELETE` rules (§1.4) |
| `#5` — [State Analysis](state-models.md) | Canonical lifecycles (`Showtime`, `Booking`, `SeatReservation`, `ShowtimeSeat`, `Ticket`, `Payment`) | Translates exact state vocabularies and transition guards into `CHECK` constraints, unique ownership rules, and post-lock `clock_timestamp()` checks |
| `#6` — [Business Process Analysis](business-processes.md) | `BP-01`–`BP-09`, handoffs, compensation & failure decoupling | Supports `Core` local tx serialization alongside `AD-04` Outbox/Inbox recovery across `Payment` and `Notification` |
| `#16` — [System Architecture](system-architecture.md) | `AD-01`–`AD-11`, `§3`–`§4`, `§8`–`§10`, `§12.2` | Records accepted ADRs for service DB ownership, cross-service IDs and snapshots, indexing, and lock ordering. §12.2 tracks open specifications. |

### 1.2 Classification of design decisions

| Label | Meaning | Review status |
| --- | --- | --- |
| **`[Required]`** | Directly mandated by [Software Requirements](requirement.md) (`ARC-04`, `SEC-*`, `PERF-*`, `OPS-04`). | Binding baseline |
| **`[Approved]`** | Derived from Phase 0 approved policies in [Business Rules](business-rules.md) (`10-min hold`, isolated-seat rules, `BR-84` lock, `BR-38`–`42`, `BR-55`–`60`, `BR-92`), confirmed `1 Ticket (1 QR) / Couple Seat Selection` (`DEC-07`), and opted-in extensions (`EXT-01`–`EXT-05`). | Confirmed baseline |
| **`[Proposed — Pending Team Review]`** | Physical schema choices within the accepted architecture or open upstream details (`system-architecture.md §12.2`). | **Requires team review before freezing Knex migrations** |

### 1.3 Global database conventions

- **Strict service isolation (`[Required]` `ARC-04`, `[Proposed — AD-03]`):** One PostgreSQL 17 server in local Docker Compose (or separate managed PostgreSQL instances in cloud) hosts three isolated databases with dedicated least-privilege roles (`core_role` → `core_db`, `payment_role` → `payment_db`, `notification_role` → `notification_db`) plus separate `*_test` databases (`QA-02`). Cross-database `FOREIGN KEY` constraints and cross-database SQL queries are prohibited.
- **Naming & identifiers (`[Required]` `ARC-07`):** English lowercase `snake_case` table and column names.
- **Primary keys (`[Proposed — DB Convention]`):** `UUID` (`DEFAULT gen_random_uuid()`) across domain and infrastructure tables so opaque IDs (`booking_id`, `payment_id`, `ticket_id`) can be referenced safely across service boundaries and API URLs without leaking sequential counts (`SEC-03`).
- **Timestamps (`[Required]` `ARC-07`, `BR-12`):** `TIMESTAMPTZ` stored in UTC; server eligibility comparisons (`expires_at`, `scheduled_start`, `locked_until`) always evaluate PostgreSQL `clock_timestamp()` **after** row locks are acquired (never frozen transaction-start `NOW()`), while UI formats timestamps in `Asia/Ho_Chi_Minh`.
- **Currency (`[Required]` `BR-19`, `BR-23`):** Monetary fields store integer **Vietnamese Dong (VND)** using `INTEGER` (unit prices `>= 0`) or `BIGINT` (booking totals/aggregates `>= 0`) — never floating-point types.
- **Canonical state enforcement (`[Approved]` `SA-02`):** `VARCHAR` columns paired with `CHECK (status IN (...))` constraints enforce canonical state vocabularies cleanly in Knex 3 migrations without `ALTER TYPE` enum locks.

### 1.4 Conceptual entity coverage & physical relationships

All 19 conceptual entities and derived `Report` defined in [Domain Model §1](domain-model.md#1-business-entities) map directly to physical tables across the three isolated databases:

| Conceptual Entity (`domain-model.md`) | Physical Table(s) | Owning DB | Additional Architectural / Infrastructure Tables |
| --- | --- | --- | --- |
| `Cinema Cluster`, `Screening Room`, `Seat Map`, `Seat` | `cinema_clusters`, `screening_rooms`, `seat_maps`, `seats` | `core_db` | `seat_map_versions` (`DB-REV-02`), `core_outbox_events`, `core_inbox_events` (`AD-04`) |
| `Movie`, `Genre` | `movies`, `genres`, `movie_genres` | `core_db` | — |
| `Price Table`, `Concession Combo`, `Showtime`, `Showtime Seat` | `price_tables`, `concession_combos`, `showtimes`, `showtime_seats` | `core_db` | `holiday_dates` (`BR-81`/`DB-REV-01`) |
| `Role`, `User Account` | `roles`, `users` | `core_db` | `oauth_identities`, `oauth_flows` (`EXT-04`), `account_tokens`, `refresh_tokens` (`SEC-02`) |
| `Booking`, `Seat Reservation`, `Seat Selection`, `Concession Selection` | `bookings`, `seat_reservations`, `seat_reservation_items`, `seat_selections`, `seat_selection_items`, `concession_selections` | `core_db` | `booking_payments` *(read-only `Payment` attempt & reversal projection per `PAYMENT-08`)* |
| `Ticket`, `Check-in`, `Report` *(derived)* | `tickets`, `check_ins` *(+ indexed SQL aggregations on `bookings`, `tickets`, `showtime_seats`)* | `core_db` | — |
| `Payment` | `payments` | `payment_db` | `payment_gateway_ipn_logs` (`EXT-02`), `payment_outbox_events`, `payment_inbox_events` |
| *(Email delivery domain)* | *(Derived from `BP-02`/`BP-06` & `§3.1`)* | `notification_db` | `notification_jobs`, `delivery_attempts`, `notification_inbox_events` |

**Physical relationships, cardinalities, foreign keys, and delete actions:**

| Parent → Child (or M:N) | Physical Mechanism | Cardinality | `ON DELETE` / Boundary Rule |
| --- | --- | --- | --- |
| `cinema_clusters` → `screening_rooms` | `screening_rooms.cinema_cluster_id` FK | `1 : 0..*` | `ON DELETE RESTRICT` |
| `screening_rooms` → `seat_maps` | `seat_maps.screening_room_id` UNIQUE FK | `1 : 1` | `ON DELETE RESTRICT` |
| `seat_maps` → `seat_map_versions` | `seat_map_versions.seat_map_id` FK (partial UNIQUE current) | `1 : 1..*` | `ON DELETE RESTRICT` |
| `seat_map_versions` → `seats` | `seats.seat_map_version_id` FK | `1 : 1..*` | `ON DELETE RESTRICT` |
| `movies` ↔ `genres` | `movie_genres (movie_id, genre_id)` PK/FK | `0..* : 0..*` | `movie_id RESTRICT`, `genre_id RESTRICT` |
| `movies` → `showtimes` | `showtimes.movie_id` FK | `1 : 0..*` | `ON DELETE RESTRICT` |
| `screening_rooms` → `showtimes` | `showtimes.screening_room_id` FK | `1 : 0..*` | `ON DELETE RESTRICT` |
| `seat_map_versions` → `showtimes` | `showtimes.seat_map_version_id` FK | `1 : 0..*` | `ON DELETE RESTRICT` |
| `showtimes` → `showtime_seats` | `showtime_seats.showtime_id` FK | `1 : 1..*` | `ON DELETE RESTRICT` |
| `seats` → `showtime_seats` | `showtime_seats.seat_id` FK | `1 : 0..*` | `ON DELETE RESTRICT` |
| `roles` → `users` | `users.role_code` FK | `1 : 0..*` | `ON DELETE RESTRICT` |
| `cinema_clusters` → `users` | `users.cinema_cluster_id` nullable FK (`CHECK` scoped) | `0..1 : 0..*` | `ON DELETE RESTRICT` |
| `users` → `holiday_dates` | `holiday_dates.created_by` nullable FK | `0..1 : 0..*` | `ON DELETE RESTRICT` |
| `users` → `oauth_identities`, `account_tokens`, `refresh_tokens` | `*.user_id` FK | `1 : 0..*` | `ON DELETE CASCADE` |
| `users` → `bookings` | `bookings.user_id` nullable FK (`NULL` for Guest) | `0..1 : 0..*` | `ON DELETE RESTRICT` |
| `showtimes` → `bookings` | `bookings.showtime_id` FK | `1 : 0..*` | `ON DELETE RESTRICT` |
| `bookings` → `booking_payments` | `booking_payments.booking_id` FK (partial UNIQUE pending) | `1 : 0..*` | `ON DELETE RESTRICT` (projection of `payment_db.payments`) |
| `bookings` → `seat_reservations` | `seat_reservations.booking_id` FK (partial unique active) | `1 : 0..*` | `ON DELETE RESTRICT` |
| `seat_reservations` ↔ `showtime_seats` | `seat_reservation_items` junction PK/FK | `0..* : 1..*` | `seat_reservation_id CASCADE`, `showtime_seat_id RESTRICT` |
| `bookings` → `seat_selections` | `seat_selections.booking_id` FK | `1 : 1..*` | `ON DELETE RESTRICT` |
| `price_tables` → `seat_selections` | `seat_selections.price_table_id` FK | `1 : 0..*` | `ON DELETE RESTRICT` |
| `seat_selections` ↔ `showtime_seats` | `seat_selection_items` junction PK/FK | `0..* : 1..2` | `seat_selection_id CASCADE`, `showtime_seat_id RESTRICT` |
| `bookings` → `concession_selections` ← `concession_combos` | `concession_selections.booking_id` & `concession_combo_id` FKs | `1 : 0..*` | `ON DELETE RESTRICT` |
| `bookings` → `tickets` | `tickets.booking_id` FK | `1 : 0..*` | `ON DELETE RESTRICT` |
| `seat_selections` → `tickets` | `tickets.seat_selection_id` UNIQUE FK (`DEC-07`) | `1 : 0..1` | `ON DELETE RESTRICT` |
| `tickets` → `check_ins` ← `users` | `check_ins.ticket_id` UNIQUE FK & `checked_in_by` FK | `1 : 0..1` / `1 : 0..*` | `ON DELETE RESTRICT` |
| `bookings` → `booking_lookup_challenges` | `booking_lookup_challenges.booking_id` | `1 : 0..*` | Booking-scoped OTP and authorization (`BR-102`–`BR-103`) |
| `bookings` (`core_db`) → `payments` (`payment_db`) | `payments.booking_id` opaque UUID (indexed) + `bookings.confirming_payment_id` / `booking_payments.payment_id` | `1 : 0..*` | Cross-DB (`ARC-04`): **No SQL FK** |
| `payments` → `payment_gateway_ipn_logs`, `payment_outbox_events` | `*.payment_id` FK inside `payment_db` | `1 : 0..*` | `ON DELETE RESTRICT` |
| `notification_jobs` → `delivery_attempts` | `delivery_attempts.notification_job_id` FK inside `notification_db` | `1 : 0..*` | `ON DELETE CASCADE` |
| `bookings`/`users` (`core_db`) → `notification_jobs` (`notification_db`) | `booking_id`, `user_id` opaque UUIDs + encrypted delivery payload | `0..1 : 0..*` | Cross-DB (`ARC-04`): **No SQL FK** |

### 1.5 Three-database isolation & boundary diagram

Each Express service exclusively owns one isolated PostgreSQL 17 database (`ARC-04`, `AD-03`).
All cross-database data needs travel strictly over authenticated REST/JSON endpoints (`SEC-07`, `AD-04`)
using opaque UUIDs (`booking_id`, `payment_id`, `operation_id`, `delivery_id`) and minimal immutable snapshots.

```mermaid
flowchart TB
    subgraph CORE_BOUNDARY["Boundary 1: Core Service (services/core)"]
        direction TB
        CORE_APP["Core Service<br/>(Express 5 + Knex 3)"]
        CORE_DB[("core_db (PostgreSQL 17)<br/>Role: core_role | 31 tables<br/>Identity · Venues & Layout Versions · Catalog<br/>Pricing & Holidays · Showtimes · Holds · Bookings<br/>Payment Projection · Tickets · Check-ins · Outbox/Inbox")]
        CORE_APP -->|"SQL/TCP (core_role only)"| CORE_DB
    end

    subgraph PAY_BOUNDARY["Boundary 2: Payment Service (services/payment)"]
        direction TB
        PAY_APP["Payment Service<br/>(Express 5 + Knex 3)"]
        PAY_DB[("payment_db (PostgreSQL 17)<br/>Role: payment_role | 4 tables<br/>payments · ipn_logs<br/>payment_outbox/inbox")]
        PAY_APP -->|"SQL/TCP (payment_role only)"| PAY_DB
    end

    subgraph NOTIF_BOUNDARY["Boundary 3: Notification Service (services/notification)"]
        direction TB
        NOTIF_APP["Notification Service<br/>(Express 5 + Knex 3)"]
        NOTIF_DB[("notification_db (PostgreSQL 17)<br/>Role: notification_role | 3 tables<br/>notification_jobs · delivery_attempts<br/>notification_inbox")]
        NOTIF_APP -->|"SQL/TCP (notification_role only)"| NOTIF_DB
    end

    CORE_APP -.->|"REST/S2S: Ed25519 + API Key<br/>(opaque booking_id, operation_id, amount)"| PAY_APP
    PAY_APP -.->|"REST Webhook: HMAC + event_id<br/>(opaque payment_id, status)"| CORE_APP
    CORE_APP -.->|"REST/S2S: Ed25519 + API Key<br/>(delivery_id, minimal QR/contact snapshot)"| NOTIF_APP

    style CORE_BOUNDARY fill:#eff6ff,stroke:#2563eb,color:#0f172a
    style PAY_BOUNDARY fill:#f0fdf4,stroke:#16a34a,color:#0f172a
    style NOTIF_BOUNDARY fill:#fefce8,stroke:#ca8a04,color:#0f172a
```

---

## 2. Database 1: `core_db` (`services/core`)

**Owner:** `Core Service` (`core_role`, `[Proposed — AD-02 / AD-03]`).
Contains 4 domain areas, including booking OTP/access and payment projection, plus 2 `AD-04` integration tables (**31 tables** total).

### 2.1 Entity-Relationship Diagrams (`core_db` — 31 tables)

#### Overview ERD — All 31 tables in `core_db`

```mermaid
erDiagram
    roles ||--o{ users : "assigns role"
    cinema_clusters ||--o{ users : "scopes staff/manager (0..1)"
    users ||--o{ oauth_identities : "links Google OAuth (EXT-04)"
    users o|--o{ oauth_flows : "targets Customer during linking"
    users ||--o{ account_tokens : "owns verification and invitation proofs"
    users ||--o{ refresh_tokens : "owns rotation families"

    cinema_clusters ||--o{ screening_rooms : "contains"
    screening_rooms ||--|| seat_maps : "has layout"
    seat_maps ||--|{ seat_map_versions : "versions"
    seat_map_versions ||--|{ seats : "defines physical seats"

    movies ||--o{ movie_genres : "classified by"
    genres ||--o{ movie_genres : "classifies"
    movies ||--o{ showtimes : "screened in"
    screening_rooms ||--o{ showtimes : "hosts"
    seat_map_versions ||--o{ showtimes : "pins layout"
    showtimes ||--|{ showtime_seats : "tracks availability"
    seats ||--o{ showtime_seats : "instantiated per show"

    users ||--o{ holiday_dates : "manages holidays (opt)"
    users ||--o{ bookings : "owns (nullable for Guest)"
    showtimes ||--o{ bookings : "booked for"
    bookings ||--o{ booking_payments : "tracks payment attempts & reversals"
    bookings ||--o{ booking_lookup_challenges : "has lookup OTP and grants"
    bookings ||--o{ seat_reservations : "holds via (<=1 active)"
    seat_reservations ||--|{ seat_reservation_items : "reserves"
    showtime_seats ||--o{ seat_reservation_items : "held in"

    bookings ||--|{ seat_selections : "includes units"
    price_tables ||--o{ seat_selections : "prices"
    cinema_clusters ||--o{ price_tables : "optional cluster scope"
    seat_selections ||--|{ seat_selection_items : "maps 1..2 seats"
    showtime_seats ||--o{ seat_selection_items : "selected in"

    bookings ||--o{ concession_selections : "adds combos"
    concession_combos ||--o{ concession_selections : "selected as"

    bookings ||--o{ tickets : "issues upon confirm"
    seat_selections ||--o| tickets : "issues 1 QR (incl. Couple)"
    tickets ||--o| check_ins : "admitted once"
    users ||--o{ check_ins : "checked in by Staff/Manager"

    core_outbox_events {
        uuid id PK
        uuid operation_id UK
        varchar target_service
        varchar status
    }
    core_inbox_events {
        uuid id PK
        varchar sender_service
        varchar event_id UK
        varchar payload_digest
    }
```

#### Sub-ERD A — `core_db` Identity, Venue, Catalog, Pricing & Showtimes (19 tables)

```mermaid
erDiagram
    roles {
        varchar code PK
        varchar name
    }
    cinema_clusters {
        uuid id PK
        varchar name
        varchar location
        boolean is_active
    }
    users {
        uuid id PK
        varchar email UK
        varchar full_name
        varchar phone
        varchar password_hash
        varchar role_code FK
        uuid cinema_cluster_id FK
        timestamptz email_verified_at
        integer session_version
        boolean is_locked
    }
    oauth_identities {
        uuid id PK
        uuid user_id FK
        varchar provider
        varchar provider_subject
        varchar verified_email
    }
    account_tokens {
        uuid id PK
        uuid user_id FK
        varchar token_type
        varchar token_hash UK
        timestamptz expires_at
        timestamptz consumed_at
        timestamptz revoked_at
    }
    refresh_tokens {
        uuid id PK
        uuid user_id FK
        uuid family_id
        varchar token_hash UK
        timestamptz expires_at
        timestamptz used_at
        timestamptz revoked_at
    }
    screening_rooms {
        uuid id PK
        uuid cinema_cluster_id FK
        varchar name
        boolean is_active
    }
    seat_maps {
        uuid id PK
        uuid screening_room_id UK "FK"
    }
    seat_map_versions {
        uuid id PK
        uuid seat_map_id FK
        integer version_number
        boolean is_current
        uuid created_by FK
    }
    seats {
        uuid id PK
        uuid seat_map_version_id FK
        varchar row_label
        integer seat_number
        varchar seat_label
        integer segment_index
        integer segment_order
        varchar seat_type
        varchar couple_group_key
        boolean is_active
    }
    genres {
        uuid id PK
        varchar name UK
    }
    movies {
        uuid id PK
        varchar title
        text description
        integer duration_minutes
        varchar poster_url
        boolean is_active
    }
    movie_genres {
        uuid movie_id PK "FK"
        uuid genre_id PK "FK"
    }
    price_tables {
        uuid id PK
        varchar name
        uuid cinema_cluster_id FK
        varchar format
        varchar day_type
        varchar time_slot
        integer regular_price_vnd
        integer vip_price_vnd
        integer couple_price_vnd
        integer priority
        boolean is_active
    }
    holiday_dates {
        date holiday_date PK
        varchar name
        boolean is_active
        uuid created_by FK
    }
    concession_combos {
        uuid id PK
        varchar name
        integer unit_price_vnd
        boolean is_active
    }
    showtimes {
        uuid id PK
        uuid movie_id FK
        uuid screening_room_id FK
        uuid seat_map_version_id FK
        varchar format
        timestamptz scheduled_start
        timestamptz scheduled_end
        varchar status
        bigint seat_version
        uuid created_by FK
    }
    showtime_seats {
        uuid id PK
        uuid showtime_id FK
        uuid seat_id FK
        varchar status
        uuid active_reservation_id FK
        uuid confirmed_booking_id FK
    }

    roles ||--o{ users : "assigns"
    cinema_clusters ||--o{ users : "scopes (0..1)"
    users ||--o{ oauth_identities : "links"
    users o|--o{ oauth_flows : "targets Customer during linking"
    users ||--o{ account_tokens : "owns"
    users ||--o{ refresh_tokens : "owns"
    users ||--o{ holiday_dates : "manages (opt)"
    cinema_clusters ||--o{ screening_rooms : "contains"
    screening_rooms ||--|| seat_maps : "has 1:1"
    seat_maps ||--|{ seat_map_versions : "versions"
    users ||--o{ seat_map_versions : "authors (opt)"
    seat_map_versions ||--|{ seats : "contains"
    cinema_clusters ||--o{ price_tables : "scopes (opt)"
    movies ||--o{ movie_genres : "has"
    genres ||--o{ movie_genres : "in"
    movies ||--o{ showtimes : "screened"
    screening_rooms ||--o{ showtimes : "hosts"
    seat_map_versions ||--o{ showtimes : "pins layout"
    users ||--o{ showtimes : "created_by"
    showtimes ||--|{ showtime_seats : "has"
    seats ||--o{ showtime_seats : "per show"
```

#### Sub-ERD B — `core_db` Bookings, Holds, Selections, Tickets, Check-ins & Outbox/Inbox (12 tables + anchors)

```mermaid
erDiagram
    bookings {
        uuid id PK
        varchar booking_code UK
        uuid showtime_id FK
        uuid user_id FK
        varchar checkout_token_hash
        varchar client_key_hash
        varchar contact_name
        varchar contact_email
        varchar status
        boolean is_locked
        bigint ticket_total_vnd
        bigint concession_total_vnd
        bigint total_amount_vnd
        uuid confirming_payment_id UK
        varchar refund_status
        varchar cancellation_source
        uuid cancelled_by_user_id FK
        varchar cancellation_reason
        timestamptz cancelled_at
    }
    booking_payments {
        uuid id PK
        uuid booking_id FK
        uuid operation_id UK
        uuid payment_id UK
        varchar execution_mode
        bigint amount_vnd
        bigint collected_amount_vnd
        varchar attempt_status
        varchar compensation_status
        varchar compensation_reason
    }
    seat_reservations {
        uuid id PK
        uuid booking_id FK
        uuid showtime_id FK
        varchar status
        timestamptz expires_at
        timestamptz closed_at
    }
    seat_reservation_items {
        uuid seat_reservation_id PK "FK"
        uuid showtime_seat_id PK "FK"
    }
    seat_selections {
        uuid id PK
        uuid booking_id FK
        uuid price_table_id FK
        varchar seat_type
        varchar unit_label
        integer unit_price_vnd
        boolean is_active
    }
    seat_selection_items {
        uuid seat_selection_id PK "FK"
        uuid showtime_seat_id PK "FK"
    }
    concession_selections {
        uuid id PK
        uuid booking_id FK
        uuid concession_combo_id FK
        varchar combo_name_snapshot
        integer unit_price_vnd
        integer quantity
        integer subtotal_vnd
    }
    tickets {
        uuid id PK
        uuid booking_id FK
        uuid showtime_id FK
        uuid seat_selection_id UK "FK (1 QR/unit)"
        varchar qr_token UK
        varchar status
        timestamptz issued_at
    }
    check_ins {
        uuid id PK
        uuid ticket_id UK "FK"
        uuid showtime_id FK
        uuid checked_in_by FK
        timestamptz checked_in_at
    }
    core_outbox_events {
        uuid id PK
        uuid operation_id UK
        varchar target_service
        varchar event_type
        uuid aggregate_id
        jsonb payload
        varchar status
        integer attempts
        timestamptz next_retry_at
        timestamptz locked_until
    }
    core_inbox_events {
        uuid id PK
        varchar sender_service
        varchar event_id
        varchar payload_digest
        integer response_status
        timestamptz processed_at
    }

    users ||--o{ bookings : "owns (nullable)"
    showtimes ||--o{ bookings : "for"
    booking_lookup_challenges {
        uuid id PK
        uuid booking_id FK
        varchar otp_digest
        timestamptz otp_expires_at
        timestamptz used_at
        timestamptz revoked_at
        varchar grant_hash UK
        timestamptz grant_expires_at
    }
    bookings ||--o{ booking_lookup_challenges : "scopes OTP and grants to booking"
    bookings ||--o{ booking_payments : "tracks projection"
    bookings ||--o{ seat_reservations : "holds (<=1 active)"
    showtimes ||--o{ seat_reservations : "scopes"
    seat_reservations ||--|{ seat_reservation_items : "contains"
    showtime_seats ||--o{ seat_reservation_items : "held in"
    bookings ||--|{ seat_selections : "has"
    price_tables ||--o{ seat_selections : "prices"
    seat_selections ||--|{ seat_selection_items : "1..2 seats"
    showtime_seats ||--o{ seat_selection_items : "selected in"
    bookings ||--o{ concession_selections : "has"
    concession_combos ||--o{ concession_selections : "snapshot of"
    bookings ||--o{ tickets : "issues"
    showtimes ||--o{ tickets : "for"
    seat_selections ||--o| tickets : "1:0..1"
    tickets ||--o| check_ins : "1:0..1"
    showtimes ||--o{ check_ins : "for"
    users ||--o{ check_ins : "checked_in_by"
```

### 2.2 Table specifications — Identity & Access (`core_db`)

#### `roles` (`[Approved]` `domain-model.md`)
| Column | Type | Constraints | Notes |
| --- | --- | --- | --- |
| `code` | `VARCHAR(20)` | `PRIMARY KEY`, `CHECK (code IN ('customer','staff','manager','admin'))` | Fixed 4 system roles (`Guest` is unauthenticated) |
| `name` | `VARCHAR(50)` | `NOT NULL` | Display/admin label |

#### `users` (`UserAccount` — `[Required]` `FR-10`/`FR-16`, `BR-98`–`BR-101`, `[Proposed — EXT-04]`)
| Column | Type | Constraints | Notes |
| --- | --- | --- | --- |
| `id` | `UUID` | `PRIMARY KEY DEFAULT gen_random_uuid()` | User identifier |
| `email` | `VARCHAR(255)` | `NOT NULL`, `UNIQUE` | Normalized lowercase email |
| `full_name` | `VARCHAR(150)` | `NOT NULL` | Customer-editable full name (`BR-99`) |
| `phone` | `VARCHAR(30)` | `NULL` | Optional Customer-editable profile phone (`BR-99`) |
| `password_hash` | `VARCHAR(255)` | `NULL` | Store the bcrypt hash when the recipient sets a password. Pending local registration/invitation and verified Google OAuth-only Customer accounts may have no password hash. |
| `role_code` | `VARCHAR(20)` | `NOT NULL REFERENCES roles(code) ON DELETE RESTRICT` | Single role per account (`domain-model.md §6`) |
| `cinema_cluster_id` | `UUID` | `NULL REFERENCES cinema_clusters(id) ON DELETE RESTRICT` | Single cluster for `staff`/`manager` (`actor-analysis.md`) |
| `email_verified_at` | `TIMESTAMPTZ` | `NULL` | Local password sign-in requires verified email. Activation sets this with the credential hash. |
| `session_version` | `INTEGER` | `NOT NULL DEFAULT 1 CHECK (session_version > 0)` | Include in the access JWT. Increment with role/cluster changes and compare to the live version on protected requests (`BR-101`). |
| `is_locked` | `BOOLEAN` | `NOT NULL DEFAULT FALSE` | `[Proposed — SEC-02]` revokes refresh families when locked |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | |
| `updated_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | |

- **Table `CHECK` constraints:**
  - `chk_users_cluster_scope`: `(role_code IN ('staff', 'manager') AND cinema_cluster_id IS NOT NULL) OR (role_code IN ('customer', 'admin') AND cinema_cluster_id IS NULL)` — enforces `Staff`/`Manager` single-cluster binding at DB level.
  - `chk_users_ops_password`: `role_code = 'customer' OR email_verified_at IS NULL OR password_hash IS NOT NULL` — verified operational accounts require a local password. Reject assigning an operational role to a verified OAuth-only Customer without a local credential.

#### `oauth_identities` (`EXT-04`, `BR-104`)
| Column | Type | Constraints | Notes |
| --- | --- | --- | --- |
| `id` | `UUID` | `PRIMARY KEY DEFAULT gen_random_uuid()` | |
| `user_id` | `UUID` | `NOT NULL REFERENCES users(id) ON DELETE CASCADE` | Linked `users` row |
| `provider` | `VARCHAR(30)` | `NOT NULL CHECK (provider IN ('google'))` | External OIDC provider |
| `provider_subject` | `VARCHAR(255)` | `NOT NULL` | OIDC `sub` claim |
| `verified_email` | `VARCHAR(255)` | `NOT NULL` | Verified email from ID token |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | |

- **Unique:** `uq_oauth_provider_sub (provider, provider_subject)` (`§4.2`).
- **Unique:** `(user_id, provider)` allows one Google identity per Customer.
  Core writes the link after explicit reauthentication and verified-email
  matching. The `verified_email` field is an observed claim, not a login key.

#### `oauth_flows` (`EXT-04`)

| Column | Type | Use |
| --- | --- | --- |
| `id`, `state_hash` | `UUID`, `VARCHAR(128)` | Primary key and unique digest of one-time OAuth state. |
| `browser_binding_hash`, `nonce_hash` | `VARCHAR(128)` | Bind the initiating browser and validate the ID token. |
| `pkce_verifier_ciphertext` | `BYTEA` | Short-lived encrypted verifier for the Google token exchange. |
| `purpose` | `VARCHAR(16)` | `sign_in` or `link`. |
| `target_user_id`, `refresh_family_id`, `session_version` | `UUID`, `UUID`, `INTEGER` | Required for `link`, null for `sign_in`. User FK points to Core users. Family ID is an opaque local family reference. |
| `expires_at`, `consumed_at` | `TIMESTAMPTZ` | Expire after 10 minutes. Atomically claim a matching live state once before token exchange. Scrub the verifier after exchange or expiry. |

Core checks that the target session and role still allow linking before insertion.
No Google access or refresh tokens are persisted.

#### `account_tokens` (`BR-98`, `BR-100`, `BR-101`, `BR-110`)
| Column | Type | Constraints | Notes |
| --- | --- | --- | --- |
| `id` | `UUID` | `PRIMARY KEY DEFAULT gen_random_uuid()` | |
| `user_id` | `UUID` | `NOT NULL REFERENCES users(id) ON DELETE CASCADE` | Target user |
| `token_type` | `VARCHAR(30)` | `NOT NULL CHECK (token_type IN ('email_verification','operational_invitation','password_reset'))` | Scope each proof to its credential action. |
| `token_hash` | `VARCHAR(128)` | `NOT NULL UNIQUE` | SHA-256 hash of single-use token |
| `issued_session_version`, `issued_email_digest` | `INTEGER`, `VARCHAR(128)` | Required for `password_reset` | Compare current version and normalized verified address on redemption. |
| `expires_at` | `TIMESTAMPTZ` | `NOT NULL` | 24 hours for activation; 30 minutes for password reset. |
| `consumed_at` | `TIMESTAMPTZ` | `NULL` | Consume with password update and related account changes. |
| `revoked_at` | `TIMESTAMPTZ` | `NULL` | Replaced proofs and unused invitations with a changed assignment are revoked. |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | |

Index `(user_id, token_type, created_at)` for resend windows. Serialize issuance
and redemption on the user row. Count public reset requests by keyed digests of
normalized address and IP independently of whether an account exists. Retain
issuance history through the rolling limit window. Remove expired, used or
revoked proof records after 24 hours under Architecture §5.4.

#### `password_reset_rate_events` (`BR-110`, `DB-REV-04`, Issue #38)
| Column | Type | Constraints | Notes |
| --- | --- | --- | --- |
| `id` | `UUID` | `PRIMARY KEY DEFAULT gen_random_uuid()` | |
| `key_type` | `VARCHAR(10)` | `NOT NULL CHECK (key_type IN ('email','ip'))` | Separates normalized email digest and IP digest budgets. |
| `key_digest` | `VARCHAR(128)` | `NOT NULL` | Keyed HMAC-SHA256 digest (`RATE_LIMIT_HMAC_KEY`) of normalized email or IP. |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | Evaluated against `clock_timestamp()` for rolling 60s and 1-hour windows. |

Index `(key_type, key_digest, created_at)`. Serves as the single authoritative
durable rolling-window store for `CRD-02` (`POST /api/v1/auth/forgot-password`)
and operator-initiated Admin password resets regardless of whether an account
exists. Serialize concurrent burst checks per `(key_type, key_digest)` with
`pg_advisory_xact_lock`. Purge rows older than 24 hours in Core's periodic
`password_reset` cleanup sweep under Architecture §5.4.

#### `operator_password_reset_commands` (`BR-110`, `system-architecture.md §§5.4, 9.2`, Issue #38)
| Column | Type | Constraints | Notes |
| --- | --- | --- | --- |
| `command_id` | `UUID` | `PRIMARY KEY` | Durable caller-supplied command ID preventing restart replay on controlled startups. |
| `user_id` | `UUID` | `NOT NULL REFERENCES users(id) ON DELETE CASCADE` | Verified, unlocked `admin` account targeted by the command. |
| `operator_id` | `VARCHAR(120)` | `NOT NULL` | Deployment operator identifier for audit trail (§5.4). |
| `reason` | `VARCHAR(500)` | `NOT NULL` | Non-empty operator justification for audit trail (§5.4). |
| `request_id` | `VARCHAR(100)` | `NOT NULL` | Correlation ID linking command execution to outbox/notification delivery. |
| `executed_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | UTC execution timestamp. |

Insert inside the same Core transaction that issues the Admin's 30-minute
`password_reset` proof and enqueues `password_reset.requested`, after checking
the shared per-address rolling budget in `password_reset_rate_events`. Never
store raw proofs or reset URLs in this table.

#### `email_change_requests` (`BR-111`; proposed physical design)

Store the target user, normalized proposed email, issuing session version, one
digest and confirmation timestamp per mailbox, creation/expiry timestamps and
terminal state. Serialize replacement and both confirmations on the user row.
Enforce one open request per user through a partial unique index, expiring or
revoking the prior row before inserting a replacement. The second confirmation
updates the current email and verification timestamp under the same unique
email constraint as registration. A unique-email race closes the request with
no account change. Revoke other credential proofs, invalidate sessions, and
enqueue notices in the same transaction as a successful update. Scrub the
proposed address and proof digests once closed. Retain sanitized request metadata
for the §5.4 account-proof window.

#### `refresh_tokens` (`[Required]` `SEC-02`, `system-architecture.md §8.3`)
| Column | Type | Constraints | Notes |
| --- | --- | --- | --- |
| `id` | `UUID` | `PRIMARY KEY DEFAULT gen_random_uuid()` | |
| `user_id` | `UUID` | `NOT NULL REFERENCES users(id) ON DELETE CASCADE` | Session owner |
| `family_id` | `UUID` | `NOT NULL` | Token rotation family identifier |
| `token_hash` | `VARCHAR(128)` | `NOT NULL UNIQUE` | Salted/peppered hash (`SEC-02`) |
| `expires_at` | `TIMESTAMPTZ` | `NOT NULL` | Session expiry |
| `used_at` | `TIMESTAMPTZ` | `NULL` | Set upon rotation; non-null replay triggers family revocation |
| `revoked_at` | `TIMESTAMPTZ` | `NULL` | Set on logout, reuse detection, lock, or password change |
| `revoked_reason` | `VARCHAR(50)` | `NULL` | `logout`, `reuse_detected`, `password_change`, `account_locked` or `role_or_scope_changed`. Role/scope updates revoke every refresh family and increment `users.session_version` atomically. |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | |

---

### 2.3 Table specifications — Venue & Catalog (`core_db`)

#### `cinema_clusters` (`[Required]` `FR-11`, `[Approved]` archive policy `BR-106`)
| Column | Type | Constraints | Notes |
| --- | --- | --- | --- |
| `id` | `UUID` | `PRIMARY KEY DEFAULT gen_random_uuid()` | |
| `name` | `VARCHAR(150)` | `NOT NULL` | Cluster name |
| `location` | `VARCHAR(255)` | `NOT NULL` | Cluster address/location (`domain-model.md`) |
| `is_active` | `BOOLEAN` | `NOT NULL DEFAULT TRUE` | `FALSE` means archived. Scheduling also checks cluster status when using a room. |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | |
| `updated_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | |

#### `screening_rooms` (`[Required]` `FR-11`, `[Approved]` archive policy `BR-106`)
| Column | Type | Constraints | Notes |
| --- | --- | --- | --- |
| `id` | `UUID` | `PRIMARY KEY DEFAULT gen_random_uuid()` | |
| `cinema_cluster_id` | `UUID` | `NOT NULL REFERENCES cinema_clusters(id) ON DELETE RESTRICT` | Parent cluster stays fixed after creation (`BR-107`). |
| `name` | `VARCHAR(100)` | `NOT NULL` | Room name (`UNIQUE (cinema_cluster_id, name)`) |
| `is_active` | `BOOLEAN` | `NOT NULL DEFAULT TRUE` | Own archive status. Scheduling requires an active room and active parent. |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | |
| `updated_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | |

#### `seat_maps` (`[Required]` `FR-11`, `domain-model.md` `1 : 1`)
| Column | Type | Constraints | Notes |
| --- | --- | --- | --- |
| `id` | `UUID` | `PRIMARY KEY DEFAULT gen_random_uuid()` | |
| `screening_room_id` | `UUID` | `NOT NULL UNIQUE REFERENCES screening_rooms(id) ON DELETE RESTRICT` | Enforces 1:1 room-to-map relationship (`domain-model.md`) |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | |
| `updated_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | |

#### `seat_map_versions` (`[Proposed — Pending Team Review (DB-REV-02)]`)
| Column | Type | Constraints | Notes |
| --- | --- | --- | --- |
| `id` | `UUID` | `PRIMARY KEY DEFAULT gen_random_uuid()` | Immutable layout snapshot pinned by `showtimes` |
| `seat_map_id` | `UUID` | `NOT NULL REFERENCES seat_maps(id) ON DELETE RESTRICT` | Parent room seat map |
| `version_number` | `INTEGER` | `NOT NULL CHECK (version_number >= 1)` | Monotonic per room (`UNIQUE (seat_map_id, version_number)`) |
| `is_current` | `BOOLEAN` | `NOT NULL DEFAULT FALSE` | Partial unique index `(seat_map_id) WHERE is_current = TRUE` marks the room's active layout for new showtimes without circular FKs |
| `created_by` | `UUID` | `NULL REFERENCES users(id) ON DELETE RESTRICT` | Admin who published the revision |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | |

- **Layout immutability (`BR-107`; physical mechanism `[Proposed — DB-REV-02]`):** Publishing inserts the next version and its seat set and switches the current marker in one transaction. Published version contents stay fixed. New showtimes pin the current version at creation, and publication leaves existing `showtimes`, `showtime_seats` and Couple pairings unchanged (`BR-87`).

#### `seats` (`[Required]` `FR-03`/`FR-11`, `[Approved]` `BR-15`/`BR-87`/`BR-88`)
| Column | Type | Constraints | Notes |
| --- | --- | --- | --- |
| `id` | `UUID` | `PRIMARY KEY DEFAULT gen_random_uuid()` | Physical seat identity |
| `seat_map_version_id` | `UUID` | `NOT NULL REFERENCES seat_map_versions(id) ON DELETE RESTRICT` | Owning immutable layout version |
| `row_label` | `VARCHAR(10)` | `NOT NULL` | e.g., `'A'`, `'B'`, `'C'` |
| `seat_number` | `INTEGER` | `NOT NULL` | Numeric position in row |
| `seat_label` | `VARCHAR(20)` | `NOT NULL` | Display label (`UNIQUE (seat_map_version_id, seat_label) WHERE is_active = TRUE`) |
| `segment_index` | `INTEGER` | `NOT NULL CHECK (segment_index >= 0)` | Splits row into continuous seating segments across aisles/gaps (`BR-15`) |
| `segment_order` | `INTEGER` | `NOT NULL CHECK (segment_order >= 0)` | Contiguous sort order within `(row_label, segment_index)` (`BR-88`) |
| `grid_x` | `INTEGER` | `NOT NULL CHECK (grid_x >= 0)` | Visual column index (`UNIQUE (seat_map_version_id, row_label, grid_x) WHERE is_active = TRUE`) |
| `grid_y` | `INTEGER` | `NOT NULL CHECK (grid_y >= 0)` | Visual row index |
| `seat_type` | `VARCHAR(20)` | `NOT NULL CHECK (seat_type IN ('regular','vip','couple'))` | `BR-01` |
| `couple_group_key` | `VARCHAR(30)` | `NULL` | Shared key for both physical seats in one Couple unit (`BR-07`/`BR-87`) |
| `is_active` | `BOOLEAN` | `NOT NULL DEFAULT TRUE` | `[Proposed — DB-REV-02]` marks included slots at publication. Never toggle a slot in a published version. |

- **Table `CHECK` & partial `UNIQUE` constraints:**
  - `chk_seats_couple_key`: `(seat_type = 'couple' AND couple_group_key IS NOT NULL) OR (seat_type IN ('regular', 'vip') AND couple_group_key IS NULL)`.
  - Partial unique indexes: `uq_seats_version_label (seat_map_version_id, seat_label) WHERE is_active = TRUE` and `uq_seats_version_grid (seat_map_version_id, row_label, grid_x) WHERE is_active = TRUE` enforce distinct labels and coordinates among included slots.
- **Application / deferred DB invariant:** Each `(seat_map_version_id, couple_group_key)` among `is_active = TRUE` seats must contain **exactly 2** adjacent physical seats in the same `row_label` and `segment_index`.

#### `genres`, `movies`, `movie_genres` (`[Required]` `FR-12`, `[Approved]` policies `BR-105`–`BR-107`)
| Table | Columns & Types | Constraints / Notes |
| --- | --- | --- |
| **`genres`** | `id` `UUID PRIMARY KEY DEFAULT gen_random_uuid()`, `name` `VARCHAR(100) NOT NULL`, `search_text` `VARCHAR(100) GENERATED ALWAYS AS (normalize_vi_search_text(name)) STORED`, `created_at` `TIMESTAMPTZ NOT NULL DEFAULT NOW()`; unique functional index `uq_genres_lower_name` on `(LOWER(name))`; GIN FTS index `idx_genres_search_tsv` | Admin lists, adds, and renames genres (`BR-105`; no archive/delete). Output is normalized on write and duplicate check is case-insensitive. |
| **`movies`** | `id` `UUID PRIMARY KEY DEFAULT gen_random_uuid()`, `title` `VARCHAR(255) NOT NULL`, `search_text` `VARCHAR(255) GENERATED ALWAYS AS (normalize_vi_search_text(title)) STORED`, `description` `TEXT NOT NULL`, `duration_minutes` `INTEGER NOT NULL CHECK (duration_minutes > 0)` **`[Proposed]`**, `poster_url` `VARCHAR(500) NULL`, `is_active` `BOOLEAN NOT NULL DEFAULT TRUE`, `created_at` `TIMESTAMPTZ NOT NULL DEFAULT NOW()`, `updated_at` `TIMESTAMPTZ NOT NULL DEFAULT NOW()`; GIN FTS index `idx_movies_search_tsv` | `is_active` supports archive/restore. `duration_minutes` enables computing `scheduled_end` without changing existing intervals on a catalog edit (`BR-57`, `BR-107`). `poster_url` references a versioned Cloudinary HTTPS URL. A null value uses the SPA placeholder (`PERF-04`, Architecture §9.2). |
| **`movie_genres`** | `movie_id` `UUID NOT NULL REFERENCES movies(id) ON DELETE RESTRICT`, `genre_id` `UUID NOT NULL REFERENCES genres(id) ON DELETE RESTRICT` | `PRIMARY KEY (movie_id, genre_id)` (`domain-model.md` `0..* : 0..*`). Changing a movie's genre assignments updates these associations without modifying genre rows. |

---

### 2.4 Table specifications — Pricing & Showtimes (`core_db`)

#### `price_tables` (`[Required]` `FR-13`, `[Approved]` `BR-81`–`BR-83`, `[Proposed — Pending Team Review (Pricing Criteria)]`)
| Column | Type | Constraints | Notes |
| --- | --- | --- | --- |
| `id` | `UUID` | `PRIMARY KEY DEFAULT gen_random_uuid()` | |
| `name` | `VARCHAR(150)` | `NOT NULL` | Rule set name |
| `cinema_cluster_id` | `UUID` | `NULL REFERENCES cinema_clusters(id) ON DELETE RESTRICT` | `[Proposed]` NULL = global; non-NULL = cluster override |
| `format` | `VARCHAR(10)` | `NULL CHECK (format IN ('2d','3d','imax') OR format IS NULL)` | `[Proposed]` screening format criterion |
| `day_type` | `VARCHAR(20)` | `NULL CHECK (day_type IN ('weekday','weekend','holiday') OR day_type IS NULL)` | `[Proposed]` calendar criterion |
| `time_slot` | `VARCHAR(20)` | `NULL CHECK (time_slot IN ('morning','afternoon','evening','late') OR time_slot IS NULL)` | `[Proposed]` time-of-day criterion |
| `regular_price_vnd` | `INTEGER` | `NOT NULL CHECK (regular_price_vnd >= 0)` | Ticket price per Regular seat |
| `vip_price_vnd` | `INTEGER` | `NOT NULL CHECK (vip_price_vnd >= 0)` | Ticket price per VIP seat |
| `couple_price_vnd` | `INTEGER` | `NOT NULL CHECK (couple_price_vnd >= 0)` | Ticket price per Couple unit (`1` unit = `2` physical seats) |
| `priority` | `INTEGER` | `NOT NULL DEFAULT 0` | `[Proposed]` explicit tie-breaker for `BR-83` |
| `valid_from` | `DATE` | `NULL` | `[Proposed]` optional effective start date |
| `valid_to` | `DATE` | `NULL` | `[Proposed]` optional effective end date |
| `is_active` | `BOOLEAN` | `NOT NULL DEFAULT TRUE` | |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | |
| `updated_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | |

- **Deterministic `day_type` & `time_slot` evaluation (`Asia/Ho_Chi_Minh`, `[Proposed — DB-REV-01]`):** Core converts `showtimes.scheduled_start` to `Asia/Ho_Chi_Minh` local time (`local_ts := showtimes.scheduled_start AT TIME ZONE 'Asia/Ho_Chi_Minh'`):
  - **`day_type` precedence:** If `local_ts::date` matches an active row in `holiday_dates` → `'holiday'`; else if `EXTRACT(ISODOW FROM local_ts) IN (6, 7)` → `'weekend'`; else → `'weekday'`.
  - **`time_slot` half-open local windows:** `'morning'` `[05:00, 12:00)`, `'afternoon'` `[12:00, 17:00)`, `'evening'` `[17:00, 22:00)`, `'late'` `[22:00, 24:00)` ∪ `[00:00, 05:00)`.
- **Open review note (`system-architecture.md §12.2`):** Exact pricing dimensions (`cinema_cluster_id`, `format`, `day_type`, `time_slot`, `valid_from/to`, `priority`), `holiday_dates`, and `time_slot` cutoffs are `[Proposed — Pending Team Review]`. At checkout, `Core` rejects payment if 0 tables match (`BR-82`) or `>1` active tables tie at the highest priority (`BR-83`).

#### `holiday_dates` (`[Proposed — Pending Team Review (DB-REV-01)]`)
| Column | Type | Constraints | Notes |
| --- | --- | --- | --- |
| `holiday_date` | `DATE` | `PRIMARY KEY` | Calendar date evaluated in `Asia/Ho_Chi_Minh` (supports fixed & Lunar/Tết holidays) |
| `name` | `VARCHAR(150)` | `NOT NULL` | Holiday label (e.g., `'Tết Nguyên Đán'`, `'Quốc Khánh 2/9'`) |
| `is_active` | `BOOLEAN` | `NOT NULL DEFAULT TRUE` | Soft toggle without removing audit history |
| `created_by` | `UUID` | `NULL REFERENCES users(id) ON DELETE RESTRICT` | Admin or seed maintainer |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | |

#### `concession_combos` (`[Required]` `FR-13`, `[Approved]` archive policy `BR-106`, `BR-108`)
| Column | Type | Constraints | Notes |
| --- | --- | --- | --- |
| `id` | `UUID` | `PRIMARY KEY DEFAULT gen_random_uuid()` | |
| `name` | `VARCHAR(150)` | `NOT NULL` | Combo display name |
| `description` | `TEXT` | `NULL` | `[Proposed]` optional combo contents description |
| `unit_price_vnd` | `INTEGER` | `NOT NULL CHECK (unit_price_vnd >= 0)` | Configured VND price |
| `is_active` | `BOOLEAN` | `NOT NULL DEFAULT TRUE` | Active status is checked for new selections and the first booking lock. Preserve archived rows for existing booking references. |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | |
| `updated_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | |

#### `showtimes` (`[Required]` `FR-14`, `[Approved]` `BR-55`–`BR-60`)
| Column | Type | Constraints | Notes |
| --- | --- | --- | --- |
| `id` | `UUID` | `PRIMARY KEY DEFAULT gen_random_uuid()` | |
| `movie_id` | `UUID` | `NOT NULL REFERENCES movies(id) ON DELETE RESTRICT` | |
| `screening_room_id` | `UUID` | `NOT NULL REFERENCES screening_rooms(id) ON DELETE RESTRICT` | |
| `seat_map_version_id` | `UUID` | `NOT NULL REFERENCES seat_map_versions(id) ON DELETE RESTRICT` | `[Proposed — DB-REV-02]` pins immutable room layout version; Core verifies it belongs to `screening_room_id` |
| `format` | `VARCHAR(10)` | `NOT NULL CHECK (format IN ('2d','3d','imax'))` | `FR-02` |
| `scheduled_start` | `TIMESTAMPTZ` | `NOT NULL` | Authoritative cutoff timestamp (`BR-56`, `BR-72`) |
| `seat_version` | `BIGINT` | `NOT NULL DEFAULT 0 CHECK (seat_version >= 0)` | Increment once per committed transaction that changes seat availability for this showtime. REST reads it with the seat states in one snapshot. Each WebSocket delta carries the resulting version (`AD-05`). |
| `scheduled_end` | `TIMESTAMPTZ` | `NOT NULL CHECK (scheduled_end > scheduled_start)` | `scheduled_start + movie.duration_minutes` without a turnover buffer per [API Design §5.4](api-design.md#54-showtime-operations) |
| `status` | `VARCHAR(20)` | `NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','on_sale','started','completed'))` | `BR-55` canonical states |
| `created_by` | `UUID` | `NOT NULL REFERENCES users(id) ON DELETE RESTRICT` | Admin or Manager account |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | |
| `updated_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | |

- **Non-overlap exclusion constraint (`[Approved]` `BR-57`, `[Proposed]` physical mechanism):**
  Requires PostgreSQL extension `btree_gist`:
  ```sql
  ALTER TABLE showtimes
    ADD CONSTRAINT excl_showtimes_room_overlap
    EXCLUDE USING gist (
      screening_room_id WITH =,
      tstzrange(scheduled_start, scheduled_end, '[)') WITH &&
    );
  ```

#### `showtime_seats` (`[Approved]` `BR-04`/`BR-05`, `QAS-14`)
| Column | Type | Constraints | Notes |
| --- | --- | --- | --- |
| `id` | `UUID` | `PRIMARY KEY DEFAULT gen_random_uuid()` | |
| `showtime_id` | `UUID` | `NOT NULL REFERENCES showtimes(id) ON DELETE RESTRICT` | |
| `seat_id` | `UUID` | `NOT NULL REFERENCES seats(id) ON DELETE RESTRICT` | Must belong to `showtimes.seat_map_version_id` (active seats) |
| `status` | `VARCHAR(20)` | `NOT NULL DEFAULT 'available' CHECK (status IN ('available','held','booked'))` | `BR-04` |
| `active_reservation_id` | `UUID` | `NULL REFERENCES seat_reservations(id) ON DELETE RESTRICT` | Non-null iff `status = 'held'` |
| `confirmed_booking_id` | `UUID` | `NULL REFERENCES bookings(id) ON DELETE RESTRICT` | Non-null iff `status = 'booked'` |
| `updated_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | |

- **Unique & invariant constraints:**
  - `uq_showtime_seats_pair (showtime_id, seat_id)` (`§4.2`).
  - `chk_showtime_seats_ownership`:
    - `(status = 'available' AND active_reservation_id IS NULL AND confirmed_booking_id IS NULL)` OR
    - `(status = 'held' AND active_reservation_id IS NOT NULL AND confirmed_booking_id IS NULL)` OR
    - `(status = 'booked' AND active_reservation_id IS NULL AND confirmed_booking_id IS NOT NULL)`
  - Guarantees at the database layer that at most **one** active reservation or confirmed booking occupies any physical seat per showtime (`QAS-14`).
  - **Cross-table room/showtime consistency (`domain-model.md §3`):** Every `showtime_seats` row is instantiated inside `Core`'s `SH-01` showtime-creation transaction from active `seats` under the pinned `showtimes.seat_map_version_id` (derived from `screening_rooms` → `seat_maps` → `seat_map_versions` where `is_current = TRUE`; optionally reinforced with a DB `BEFORE INSERT` trigger verifying `seats.seat_map_version_id = showtimes.seat_map_version_id` and `seat_map_versions` belongs to `showtimes.screening_room_id`). Likewise, `Core` transactions (or composite `(id, showtime_id)` unique FKs) guarantee that all `seat_reservation_items`, `seat_selection_items`, `tickets`, and `check_ins` match their parent `bookings.showtime_id`.

---

### 2.5 Table specifications — Bookings, Holds, Tickets, Check-in & Outbox/Inbox (`core_db`)

#### `bookings` (`[Required]` `FR-05`–`FR-09`, `[Approved]` `BR-23`/`BR-24`/`BR-31`–`BR-42`/`BR-84`)
| Column | Type | Constraints | Notes |
| --- | --- | --- | --- |
| `id` | `UUID` | `PRIMARY KEY DEFAULT gen_random_uuid()` | |
| `booking_code` | `VARCHAR(32)` | `NOT NULL UNIQUE` | Unpredictable lookup code (`BR-34`, kept out of URLs) |
| `showtime_id` | `UUID` | `NOT NULL REFERENCES showtimes(id) ON DELETE RESTRICT` | Single showtime per booking (`BR-06`) |
| `user_id` | `UUID` | `NULL REFERENCES users(id) ON DELETE RESTRICT` | `NULL` = Guest checkout; non-`NULL` = Customer |
| `checkout_token_hash` | `VARCHAR(128)` | `NULL` | `[Proposed — DB-REV-04]` SHA-256 hash of HttpOnly `guest_checkout_token` cookie (required when `user_id IS NULL` so guests cannot hijack pending bookings; raw token never stored in DB) |
| `client_key_hash` | `VARCHAR(128)` | `NULL` | `[Proposed — QAS-12 / BR-03]` salted SHA-256 client/session/IP hash for Guest concurrent active hold limits (`DB-REV-04`) |
| `contact_name` | `VARCHAR(150)` | `NULL` | `[Proposed — BR-73/74]` populated & required before lock |
| `contact_email` | `VARCHAR(255)` | `NULL` | Recorded recipient for tickets and OTPs (`BR-29`, `BR-102`). Required before payment initiation. |
| `contact_phone` | `VARCHAR(30)` | `NULL` | Optional contact phone. Proof delivery uses the booking email. |
| `status` | `VARCHAR(20)` | `NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','confirmed','expired','cancelled'))` | `BR-31` canonical states (`AD-08`) |
| `is_locked` | `BOOLEAN` | `NOT NULL DEFAULT FALSE` | Locked before first payment initiation (`BR-84`) |
| `locked_at` | `TIMESTAMPTZ` | `NULL` | |
| `ticket_total_vnd` | `BIGINT` | `NOT NULL DEFAULT 0 CHECK (ticket_total_vnd >= 0)` | Server-calculated `BR-23` snapshot included in the locked booking total for `BR-95` |
| `concession_total_vnd` | `BIGINT` | `NOT NULL DEFAULT 0 CHECK (concession_total_vnd >= 0)` | Server-calculated `BR-23` snapshot |
| `total_amount_vnd` | `BIGINT` | `NOT NULL DEFAULT 0 CHECK (total_amount_vnd = ticket_total_vnd + concession_total_vnd)` | Immutable once `is_locked = TRUE` |
| `confirming_payment_id` | `UUID` | `NULL UNIQUE` | Opaque `payment_id` from `payment_db` (`BR-32`/`AD-02`) |
| `refund_status` | `VARCHAR(20)` | `NOT NULL DEFAULT 'none' CHECK (refund_status IN ('none','required','completed'))` | Verified cancellation refund projection (`AD-08`; `BR-38`–`42`) |
| `cancellation_source` | `VARCHAR(20)` | `NULL CHECK (cancellation_source IN ('booking_code','customer_owner','admin'))` | Set when cancelled. Identifies the authorized command path, including the Admin path (`BR-93`). |
| `cancelled_by_user_id` | `UUID` | `NULL REFERENCES users(id) ON DELETE RESTRICT` | Required for Admin and account-owner cancellation. Anonymous booking-code cancellation has no user ID. |
| `cancellation_reason` | `VARCHAR(255)` | `NULL` | Trimmed Admin reason of 1–255 characters. Required for the Admin path (`BR-93`). |
| `confirmed_at` | `TIMESTAMPTZ` | `NULL` | |
| `expired_at` | `TIMESTAMPTZ` | `NULL` | |
| `cancelled_at` | `TIMESTAMPTZ` | `NULL` | |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | |
| `updated_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | |

- **Table `CHECK` constraints (`BR-31`, `BR-32`, `BR-84`, `AD-08`):**
  - `chk_bookings_guest_token`: `user_id IS NOT NULL OR checkout_token_hash IS NOT NULL` — prevents anonymous unauthenticated checkout hijacking while allowing signed-in Customer ownership via `user_id`.
  - `chk_bookings_confirming_payment`: `(status IN ('confirmed', 'cancelled') AND confirming_payment_id IS NOT NULL) OR (status IN ('pending', 'expired') AND confirming_payment_id IS NULL)` — prevents an unconfirmed/expired booking from recording a confirming payment and guarantees confirmed/cancelled bookings retain their confirming payment reference.
  - `chk_bookings_lock`: `(NOT is_locked OR locked_at IS NOT NULL) AND (status != 'confirmed' OR is_locked = TRUE)` — enforces pre-payment locking (`BR-84`).
  - `chk_bookings_refund_scope`: `refund_status = 'none' OR status = 'cancelled'` — limits booking-level `refund_status` strictly to cancelled bookings (`BR-38`–`42`); gateway `reversal` compensations on `expired` or already-`confirmed` bookings (`PAYMENT-08`) are tracked per attempt in `booking_payments`.
  - `chk_bookings_status_timestamps`: `(status NOT IN ('confirmed', 'cancelled') OR confirmed_at IS NOT NULL) AND (status != 'expired' OR expired_at IS NOT NULL) AND (status != 'cancelled' OR cancelled_at IS NOT NULL)`. Preserve `confirmed_at` after cancellation for `BR-95`.
  - `chk_bookings_cancellation_audit`: require `cancellation_source` exactly when status is `cancelled`. For `admin`, require a non-null `cancelled_by_user_id` and a reason of 1–255 characters after trimming. For `customer_owner`, require `cancelled_by_user_id`. Core verifies the actor and writes the audit fields alongside the refund obligation.

#### `booking_lookup_challenges` (`BR-102`–`BR-103`)

| Column | Type | Constraints and use |
| --- | --- | --- |
| `id` | `UUID` | Primary key and opaque challenge identifier. |
| `booking_id` | `UUID` | Required FK to `bookings`. Bound to this booking only. |
| `otp_digest` | `VARCHAR(128)` | Server-keyed digest bound to the challenge ID. |
| `created_at`, `otp_expires_at` | `TIMESTAMPTZ` | Required. Issuance and 10-minute expiry. |
| `failed_attempts_at` | `TIMESTAMPTZ[]` | Defaults to an empty array. Retain timestamps through the rolling 10-minute budget window across replacements. |
| `used_at`, `revoked_at` | `TIMESTAMPTZ` | Nullable. A used or replaced OTP cannot be redeemed. |
| `grant_hash`, `grant_expires_at` | `VARCHAR(128)`, `TIMESTAMPTZ` | Nullable until verification. Unique hash of the independent authorization token and its 10-minute expiry. |

Index `(booking_id, created_at)` for issuance history. Serialize issuance,
budget updates and redemption on the booking row. Treat proof and grants as expired at equality with Core DB time. Count recent sends and
failed checks across challenges. Consume the challenge and save the grant
hash atomically. Replacement revokes unused OTPs. Existing grants keep their
original expiry.

#### `seat_reservations` & `seat_reservation_items` (`[Approved]` `BR-08`–`BR-12`, `[Proposed]` retention)
| Table | Columns & Types | Constraints / Notes |
| --- | --- | --- |
| **`seat_reservations`** | `id` `UUID PK`, `booking_id` `UUID NOT NULL REFERENCES bookings(id)`, `showtime_id` `UUID NOT NULL REFERENCES showtimes(id)`, `status` `VARCHAR(20) NOT NULL DEFAULT 'active' CHECK (status IN ('active','consumed','expired','released'))`, `expires_at` `TIMESTAMPTZ NOT NULL`, `closed_at` `TIMESTAMPTZ NULL`, `created_at` `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | Partial unique index: `uq_active_hold_per_booking (booking_id) WHERE status = 'active'`; index `(status, expires_at)`. Historical rows retained (`[Proposed — domain-model.md §6]`). |
| **`seat_reservation_items`** | `seat_reservation_id` `UUID NOT NULL REFERENCES seat_reservations(id) ON DELETE CASCADE`, `showtime_seat_id` `UUID NOT NULL REFERENCES showtime_seats(id) ON DELETE RESTRICT` | `PRIMARY KEY (seat_reservation_id, showtime_seat_id)` |

#### `seat_selections` & `seat_selection_items` (`[Approved]` `BR-24`, `BR-84`, `DEC-07`)
| Table | Columns & Types | Constraints / Notes |
| --- | --- | --- |
| **`seat_selections`** | `id` `UUID PK`, `booking_id` `UUID NOT NULL REFERENCES bookings(id)`, `price_table_id` `UUID NULL REFERENCES price_tables(id)`, `seat_type` `VARCHAR(20) NOT NULL CHECK (seat_type IN ('regular','vip','couple'))`, `unit_label` `VARCHAR(30) NOT NULL`, `unit_price_vnd` `INTEGER NOT NULL DEFAULT 0 CHECK (unit_price_vnd >= 0)`, `is_active` `BOOLEAN NOT NULL DEFAULT TRUE`, `created_at` `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | Pre-lock revisions (`SR-04`) replace or deactivate active rows; locked once `bookings.is_locked = TRUE`. |
| **`seat_selection_items`** | `seat_selection_id` `UUID NOT NULL REFERENCES seat_selections(id) ON DELETE CASCADE`, `showtime_seat_id` `UUID NOT NULL REFERENCES showtime_seats(id) ON DELETE RESTRICT` | `PRIMARY KEY (seat_selection_id, showtime_seat_id)` (`1` seat for Regular/VIP, `2` paired seats for Couple) |

#### `concession_selections` (`[Required]` `FR-05`, `[Approved]` `BR-23`/`BR-24`)
| Column | Type | Constraints | Notes |
| --- | --- | --- | --- |
| `id` | `UUID` | `PRIMARY KEY DEFAULT gen_random_uuid()` | |
| `booking_id` | `UUID` | `NOT NULL REFERENCES bookings(id) ON DELETE RESTRICT` | |
| `concession_combo_id` | `UUID` | `NOT NULL REFERENCES concession_combos(id) ON DELETE RESTRICT` | |
| `combo_name_snapshot` | `VARCHAR(150)` | `NOT NULL` | Preserved name snapshot |
| `unit_price_vnd` | `INTEGER` | `NOT NULL CHECK (unit_price_vnd >= 0)` | Preserved price snapshot (`BR-24`) |
| `quantity` | `INTEGER` | `NOT NULL CHECK (quantity > 0)` | |
| `subtotal_vnd` | `INTEGER` | `NOT NULL CHECK (subtotal_vnd = unit_price_vnd * quantity)` | `BR-23` |

- **Unique:** `uq_concession_per_booking (booking_id, concession_combo_id)`.

#### `booking_payments` (`[Required]` `ARC-04`/`PAYMENT-08`/`AD-08`, `[Proposed — Pending Team Review (DB-REV-07)]`)
Read-only Core projection of payment attempts and gateway reversals synced from `Payment` (`payment_db.payments` remains the single authoritative financial ledger per `ARC-04`). Supports separate attempts after a definitive failure, active checkout resumption, and `reversal` visibility for unusable successful attempts, including ones on bookings that are still `pending` (`PAYMENT-08`) without cross-DB SQL queries.

| Column | Type | Constraints | Notes |
| --- | --- | --- | --- |
| `id` | `UUID` | `PRIMARY KEY DEFAULT gen_random_uuid()` | |
| `booking_id` | `UUID` | `NOT NULL REFERENCES bookings(id) ON DELETE RESTRICT` | Parent Core booking |
| `operation_id` | `UUID` | `NOT NULL UNIQUE` | Payment-initiation idempotency key passed to `Payment` |
| `payment_id` | `UUID` | `NULL UNIQUE` | Opaque `payment_db.payments.id` projected upon ACK / event |
| `execution_mode` | `VARCHAR(20)` | `NOT NULL CHECK (execution_mode IN ('simulated','gateway'))` | |
| `gateway_provider` | `VARCHAR(30)` | `NULL` | e.g., `'vnpay'` |
| `amount_vnd` | `BIGINT` | `NOT NULL CHECK (amount_vnd >= 0)` | Requested amount matching the locked `bookings.total_amount_vnd` |
| `collected_amount_vnd` | `BIGINT` | `NULL CHECK (collected_amount_vnd >= 0)` | Verified actual charge copied from Payment. Required on a successful attempt and checked against the locked total before confirmation. |
| `attempt_status` | `VARCHAR(20)` | `NOT NULL DEFAULT 'pending' CHECK (attempt_status IN ('pending','succeeded','failed'))` | Tracks per-attempt outcome |
| `compensation_status` | `VARCHAR(20)` | `NOT NULL DEFAULT 'none' CHECK (compensation_status IN ('none','required','completed'))` | Synchronized via `core_inbox_events` (`AD-08`) |
| `compensation_reason` | `VARCHAR(30)` | `NULL CHECK (compensation_reason IN ('user_cancellation','late_payment','duplicate_payment','amount_mismatch') OR compensation_reason IS NULL)` | Non-null iff `compensation_status != 'none'`. `user_cancellation` covers full cancellation through either self-service or Operations. `late_payment` includes an expired hold or a showtime that is no longer eligible. `duplicate_payment` denotes another successful payment for the same booking. |
| `checkout_url` | `VARCHAR(1000)` | `NULL` | `[Proposed — EXT-02]` cached redirect URL for resuming an active attempt |
| `gateway_session_expires_at` | `TIMESTAMPTZ` | `NULL` | `[Proposed — EXT-02]` strictly `<= seat_reservations.expires_at` |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | |
| `updated_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | |

- **Partial `UNIQUE` & `CHECK` constraints:**
  - `uq_booking_payments_active_attempt (booking_id) WHERE attempt_status = 'pending'` — allows at most **1** in-flight pending payment attempt per booking at a time while preserving `'failed'` attempts and late `'succeeded'` projections.
  - `chk_booking_payments_collected_amount`: `(attempt_status = 'succeeded') = (collected_amount_vnd IS NOT NULL)`.
  - `chk_booking_payments_comp_reason`: `(compensation_status = 'none' AND compensation_reason IS NULL) OR (compensation_status IN ('required','completed') AND compensation_reason IS NOT NULL)`.

#### `tickets` & `check_ins` (`[Required]` `FR-08`/`FR-17`, `[Approved]` `BR-46`–`BR-50`, `DEC-07`)
| Table | Columns & Types | Constraints / Notes |
| --- | --- | --- |
| **`tickets`** | `id` `UUID PRIMARY KEY DEFAULT gen_random_uuid()`, `booking_id` `UUID NOT NULL REFERENCES bookings(id) ON DELETE RESTRICT`, `showtime_id` `UUID NOT NULL REFERENCES showtimes(id) ON DELETE RESTRICT`, `seat_selection_id` `UUID NOT NULL UNIQUE REFERENCES seat_selections(id) ON DELETE RESTRICT`, `qr_token` `VARCHAR(128) NOT NULL UNIQUE`, `status` `VARCHAR(20) NOT NULL DEFAULT 'valid' CHECK (status IN ('valid','checked_in','cancelled'))`, `issued_at` `TIMESTAMPTZ NOT NULL DEFAULT NOW()`, `cancelled_at` `TIMESTAMPTZ NULL`, `CHECK (status != 'cancelled' OR cancelled_at IS NOT NULL)` | `UNIQUE (seat_selection_id)` enforces **1 Ticket (1 QR) per SeatSelection**, including Couple pairs (`DEC-07`). |
| **`check_ins`** | `id` `UUID PRIMARY KEY DEFAULT gen_random_uuid()`, `ticket_id` `UUID NOT NULL UNIQUE REFERENCES tickets(id) ON DELETE RESTRICT`, `showtime_id` `UUID NOT NULL REFERENCES showtimes(id) ON DELETE RESTRICT`, `checked_in_by` `UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT`, `checked_in_at` `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | `UNIQUE (ticket_id)` guarantees at most **1** successful admission per ticket (`BR-48`). |

#### `core_outbox_events` & `core_inbox_events` (`[Proposed — AD-04]`)
| Table | Columns & Types | Constraints / Notes |
| --- | --- | --- |
| **`core_outbox_events`** | `id` `UUID PRIMARY KEY DEFAULT gen_random_uuid()`, `operation_id` `UUID NOT NULL UNIQUE`, `target_service` `VARCHAR(30) NOT NULL CHECK (target_service IN ('payment','notification'))`, `event_type` `VARCHAR(80) NOT NULL`, `aggregate_id` `UUID NOT NULL`, `payload` `JSONB NOT NULL`, `request_id` `VARCHAR(100) NOT NULL`, `status` `VARCHAR(20) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','processing','delivered','failed_terminal'))`, `attempts` `INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0)`, `next_retry_at` `TIMESTAMPTZ NOT NULL DEFAULT NOW()`, `locked_until` `TIMESTAMPTZ NULL`, `last_error` `TEXT NULL`, `created_at` `TIMESTAMPTZ NOT NULL DEFAULT NOW()`, `updated_at` `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | Index `(status, next_retry_at, locked_until)` supports `FOR UPDATE SKIP LOCKED` relay workers and expired-lease reclaim. |
| **`core_inbox_events`** | `id` `UUID PRIMARY KEY DEFAULT gen_random_uuid()`, `sender_service` `VARCHAR(50) NOT NULL`, `event_id` `VARCHAR(100) NOT NULL`, `payload_digest` `VARCHAR(128) NOT NULL`, `response_status` `INTEGER NULL`, `response_body` `JSONB NULL`, `processed_at` `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | `UNIQUE (sender_service, event_id)` deduplicates Payment HMAC callbacks after `SEC-07` signature/timestamp checks pass. |

- **At-rest secret protection & cleanup (`SEC-08`, Architecture §5.4):** Encrypt email addresses and credential or ticket secrets in `core_outbox_events.payload` before persistence. Scrub them at success, terminal failure or expiry, retaining non-sensitive metadata. Apply the bounded encrypted replay exception for a failed ticket delivery under DEC-10. Keep the original digest for idempotency after scrubbing.

---

## 3. Database 2: `payment_db` (`services/payment`)

**Owner:** `Payment Service` (`payment_role`, `[Required]` `ARC-04`, `[Proposed — AD-03 / AD-08 / EXT-02]`).
Stores **4 tables** with zero FKs or SQL access to `core_db`.

### 3.1 Entity-Relationship Diagram (`payment_db` — 4 tables)

```mermaid
erDiagram
    payments {
        uuid id PK
        uuid operation_id UK
        uuid booking_id "Opaque Core ID (no FK)"
        bigint amount_vnd
        bigint collected_amount_vnd
        varchar execution_mode
        varchar gateway_provider
        varchar gateway_merchant_ref UK
        timestamptz gateway_requested_at
        varchar gateway_tx_ref
        varchar checkout_url
        timestamptz gateway_session_expires_at
        varchar attempt_status
        varchar compensation_status
        varchar compensation_reason
        uuid compensation_operation_id UK
        integer compensation_attempts
        timestamptz compensation_submission_started_at
        uuid compensation_lease_token
        timestamptz compensation_locked_until
        timestamptz next_compensation_retry_at
    }
    payment_gateway_ipn_logs {
        uuid id PK
        uuid payment_id FK
        varchar gateway_provider
        varchar provider_event_id
        boolean signature_valid
        varchar raw_status
        varchar payload_digest
        timestamptz received_at
    }
    payment_outbox_events {
        uuid id PK
        uuid event_id UK
        uuid payment_id FK
        varchar event_type
        jsonb payload
        varchar status
        integer attempts
        timestamptz next_retry_at
        timestamptz locked_until
    }
    payment_inbox_events {
        uuid id PK
        varchar sender_service
        varchar operation_id
        varchar payload_digest
        integer response_status
        timestamptz processed_at
    }

    payments ||--o{ payment_gateway_ipn_logs : "records gateway IPNs (EXT-02)"
    payments ||--o{ payment_outbox_events : "emits HMAC callbacks"
```

### 3.2 Table specifications (`payment_db`)

#### `payments` (`[Required]` `FR-07`, `[Approved]` `BR-35`/`BR-40`/`BR-78`/`BR-79`, `[Proposed — AD-08, EXT-02]`)
| Column | Type | Constraints | Notes |
| --- | --- | --- | --- |
| `id` | `UUID` | `PRIMARY KEY DEFAULT gen_random_uuid()` | Authoritative `payment_id` |
| `operation_id` | `UUID` | `NOT NULL UNIQUE` | Idempotency key from Core initiation (`BR-35`) |
| `booking_id` | `UUID` | `NOT NULL` | Opaque Core `bookings.id` (indexed; no FK) |
| `amount_vnd` | `BIGINT` | `NOT NULL CHECK (amount_vnd >= 0)` | Requested charge amount |
| `collected_amount_vnd` | `BIGINT` | `NULL CHECK (collected_amount_vnd >= 0)` | Actual charge verified by Payment on success. Authoritative amount for reversing an unused successful payment, including an incorrect charge (`BR-78`). |
| `execution_mode` | `VARCHAR(20)` | `NOT NULL CHECK (execution_mode IN ('simulated','gateway'))` | Default `'simulated'`; `'gateway'` for `EXT-02` |
| `gateway_provider` | `VARCHAR(50)` | `NULL` | `vnpay` for VNPAY Sandbox gateway attempts. |
| `gateway_merchant_ref` | `VARCHAR(32)` | `NULL UNIQUE` | `vnp_TxnRef` generated by Payment once per attempt. Required for gateway mode. |
| `gateway_requested_at` | `TIMESTAMPTZ` | `NULL` | Original VNPAY `vnp_CreateDate`, persisted at second precision and reused for the provider transaction date in QueryDr/refund. |
| `gateway_tx_ref` | `VARCHAR(255)` | `NULL` | VNPAY `vnp_TransactionNo`, separate from the merchant reference. |
| `success_source` | `VARCHAR(30)` | `NULL CHECK (success_source IN ('simulated','verified_ipn','verified_reconciliation'))` | Required on a verified successful attempt, included in the result event. |
| `checkout_url` | `VARCHAR(1000)` | `NULL` | `[Proposed — EXT-02]` hosted gateway payment redirect URL |
| `gateway_session_expires_at` | `TIMESTAMPTZ` | `NULL` | `[Proposed — EXT-02]` gateway checkout cutoff bounded by `seat_reservations.expires_at` |
| `attempt_status` | `VARCHAR(20)` | `NOT NULL DEFAULT 'pending' CHECK (attempt_status IN ('pending','succeeded','failed'))` | Dimension 1 (`PA-01`–`PA-03`) |
| `failure_reason` | `VARCHAR(255)` | `NULL` | Gateway/simulation failure detail |
| `compensation_status` | `VARCHAR(20)` | `NOT NULL DEFAULT 'none' CHECK (compensation_status IN ('none','required','completed'))` | Dimension 2 (`PC-01`–`PC-04`) |
| `compensation_reason` | `VARCHAR(20)` | `NULL CHECK (compensation_reason IN ('refund','reversal') OR compensation_reason IS NULL)` | `'refund'` (`BR-40`) vs `'reversal'` (`BR-78`) |
| `compensation_operation_id` | `UUID` | `NULL UNIQUE` | Idempotency key for compensation command |
| `compensation_attempts` | `INTEGER` | `NOT NULL DEFAULT 0 CHECK (compensation_attempts >= 0)` | `[Proposed — PC-04]` retry count for external gateway refund/reversal execution |
| `compensation_submission_started_at` | `TIMESTAMPTZ` | `NULL` | Persist before the first gateway submission. If the result is unknown, reconcile the existing operation before another submission. |
| `compensation_lease_token` | `UUID` | `NULL` | Unique claim token for the current worker. Check it when applying worker updates. |
| `compensation_locked_until` | `TIMESTAMPTZ` | `NULL` | Compensation lease expiry. A new claim after expiry replaces the token. |
| `next_compensation_retry_at` | `TIMESTAMPTZ` | `NULL` | Next automatic attempt. A `required` operation without a scheduled attempt stays visible for reconciliation. |
| `last_compensation_error` | `TEXT` | `NULL` | `[Proposed — SEC-09]` sanitized compensation error detail |
| `gateway_refund_ref` | `VARCHAR(255)` | `NULL` | VNPAY refund transaction reference. A returned reference or accepted request alone does not complete compensation. |
| `compensated_at` | `TIMESTAMPTZ` | `NULL` | |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | |
| `updated_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | |

- **Unique & invariant constraints:**
  - Partial unique index: `uq_payments_gateway_ref (gateway_provider, gateway_tx_ref) WHERE gateway_tx_ref IS NOT NULL` (`§4.2`).
  - Partial worker index: `idx_payments_comp_retry (compensation_status, next_compensation_retry_at) WHERE compensation_status = 'required'` supports retrying failed gateway refunds/reversals without stalling confirmation callbacks.
  - `chk_payments_collected_amount`: `(attempt_status = 'succeeded') = (collected_amount_vnd IS NOT NULL)`.
  - `chk_payments_compensation_lease`: the claim token and lease expiry are both set or both null.
  - `chk_payments_comp_only_on_success`: `compensation_status = 'none' OR attempt_status = 'succeeded'` (only a succeeded payment can be refunded or reversed).
  - `chk_payments_gateway_session`: Require VNPAY provider, merchant reference, original request timestamp and gateway expiry for a VNPAY attempt. Leave provider fields null for simulated attempts.
  - A verified success result stores its evidence source (`simulated`, `verified_ipn` or `verified_reconciliation`) before outbox emission. Reconciliation evidence allows compensation only. An IPN replay preserves the existing outcome.

#### `payment_gateway_ipn_logs`, `payment_outbox_events`, `payment_inbox_events` (`[Proposed — AD-04, EXT-02]`)
| Table | Key Columns | Constraints & Purpose |
| --- | --- | --- |
| **`payment_gateway_ipn_logs`** | `id` `UUID PRIMARY KEY DEFAULT gen_random_uuid()`, `payment_id` `UUID NULL REFERENCES payments(id) ON DELETE RESTRICT`, `gateway_provider` `VARCHAR(50) NOT NULL`, `provider_event_id` `VARCHAR(150) NOT NULL`, `signature_valid` `BOOLEAN NOT NULL`, `raw_status` `VARCHAR(80) NULL`, `payload_digest` `VARCHAR(128) NOT NULL`, `received_at` `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | **Partial unique index:** `uq_ipn_valid_event (gateway_provider, provider_event_id) WHERE signature_valid = TRUE` (`[Proposed — EXT-02 / SEC-07]`). For VNPAY, derive `provider_event_id` from a digest of the canonical verified provider fields. Audit invalid signatures separately. Serialize result application on the attempt and reuse its stable internal event identity. |
| **`payment_outbox_events`** | `id` `UUID PRIMARY KEY DEFAULT gen_random_uuid()`, `event_id` `UUID NOT NULL UNIQUE`, `payment_id` `UUID NOT NULL REFERENCES payments(id) ON DELETE RESTRICT`, `event_type` `VARCHAR(80) NOT NULL`, `payload` `JSONB NOT NULL`, `request_id` `VARCHAR(100) NOT NULL`, `status` `VARCHAR(20) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','processing','delivered','failed_terminal'))`, `attempts` `INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0)`, `next_retry_at` `TIMESTAMPTZ NOT NULL DEFAULT NOW()`, `locked_until` `TIMESTAMPTZ NULL`, `last_error` `TEXT NULL`, `created_at` `TIMESTAMPTZ NOT NULL DEFAULT NOW()`, `updated_at` `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | Relays signed HMAC result events (`Payment → Core`) across restarts (`QAS-16`) via `(status, next_retry_at, locked_until)` lease index. |
| **`payment_inbox_events`** | `id` `UUID PRIMARY KEY DEFAULT gen_random_uuid()`, `sender_service` `VARCHAR(50) NOT NULL`, `operation_id` `VARCHAR(100) NOT NULL`, `payload_digest` `VARCHAR(128) NOT NULL`, `response_status` `INTEGER NULL`, `response_body` `JSONB NULL`, `processed_at` `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | `UNIQUE (sender_service, operation_id)` guarantees idempotent payment/refund commands (`§4.2`, `§5.4`). |

---

## 4. Database 3: `notification_db` (`services/notification`)

**Owner:** `Notification Service` (`notification_role`, `[Required]` `ARC-04`, `[Proposed — AD-03 / AD-04]`).
Stores **3 tables** containing only minimal snapshots required for template/QR rendering (`SEC-08`).

### 4.1 Entity-Relationship Diagram (`notification_db` — 3 tables)

```mermaid
erDiagram
    notification_jobs {
        uuid id PK
        uuid delivery_id UK
        varchar request_id
        varchar template_type
        uuid booking_id "Opaque Core ID (no FK)"
        uuid user_id "Opaque Core ID (no FK)"
        bytea payload_ciphertext
        timestamptz send_before
        varchar status
        integer attempts
        timestamptz next_retry_at
        timestamptz locked_until
        timestamptz sent_at
    }
    delivery_attempts {
        uuid id PK
        uuid notification_job_id FK
        integer attempt_number
        varchar smtp_message_id
        varchar outcome
        varchar error_summary
        timestamptz attempted_at
    }
    notification_inbox_events {
        uuid id PK
        varchar sender_service
        uuid delivery_id
        varchar payload_digest
        integer response_status
        timestamptz processed_at
    }

    notification_jobs ||--o{ delivery_attempts : "tracks SMTP tries"
```

### 4.2 Table specifications (`notification_db`)

| Table | Columns & Types | Constraints & Notes |
| --- | --- | --- |
| **`notification_jobs`** | `id` `UUID PRIMARY KEY DEFAULT gen_random_uuid()`, `delivery_id` `UUID NOT NULL UNIQUE`, `request_id` `VARCHAR(100) NOT NULL` (`QAS-19`), `template_type` `VARCHAR(40) NOT NULL CHECK (template_type IN ('email_verification','operational_invitation','booking_lookup_otp','ticket_e_tickets','password_reset','email_change_confirmation','credential_change_notice'))`, `booking_id` `UUID NULL`, `user_id` `UUID NULL`, `payload_ciphertext` `BYTEA NULL`, `send_before` `TIMESTAMPTZ NOT NULL`, `status` `VARCHAR(20) NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','processing','retrying','sent','failed_terminal'))` **`[Proposed]`**, `attempts` `INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0)`, `next_retry_at` `TIMESTAMPTZ NOT NULL DEFAULT NOW()`, `locked_until` `TIMESTAMPTZ NULL`, `sent_at` `TIMESTAMPTZ NULL`, `created_at` `TIMESTAMPTZ NOT NULL DEFAULT NOW()`, `updated_at` `TIMESTAMPTZ NOT NULL DEFAULT NOW()`, `CHECK (status != 'sent' OR sent_at IS NOT NULL)` | Encrypt recipient and minimal message data in the payload. Index `(status, next_retry_at, locked_until)` and `(booking_id)`. Add lease claim token and protected replay deadline/used marker for the one permitted manual ticket retry. |
| **`delivery_attempts`** | `id` `UUID PRIMARY KEY DEFAULT gen_random_uuid()`, `notification_job_id` `UUID NOT NULL REFERENCES notification_jobs(id) ON DELETE CASCADE`, `attempt_number` `INTEGER NOT NULL CHECK (attempt_number > 0)`, `smtp_message_id` `VARCHAR(255) NULL`, `outcome` `VARCHAR(20) NOT NULL CHECK (outcome IN ('accepted','transient_error','permanent_error','unknown'))` **`[Proposed]`**, `error_summary` `VARCHAR(500) NULL`, `attempted_at` `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | `UNIQUE (notification_job_id, attempt_number)`; preserve the Message-ID for a job and sanitize errors (`SEC-09`). |
| **`notification_inbox_events`** | `id` `UUID PRIMARY KEY DEFAULT gen_random_uuid()`, `sender_service` `VARCHAR(50) NOT NULL`, `delivery_id` `UUID NOT NULL`, `payload_digest` `VARCHAR(128) NOT NULL`, `response_status` `INTEGER NULL`, `response_body` `JSONB NULL`, `processed_at` `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | `UNIQUE (sender_service, delivery_id)` (`§4.2`). |

- **At-rest protection and cleanup (`SEC-08`, `DEC-10`):** Clear
  `payload_ciphertext` on success, terminal failure or expiry. Keep encrypted
  failed ticket delivery data only during the permitted manual retry window
  in Architecture §5.4. The durable job ID and inbox digest survive scrubbing
  so retries do not create a new logical job. The service-local operator audit
  stores the work ID, action, operator identity, reason, time and result.

---

## 5. Indexing strategy & concurrency locking (`PERF-01`, `QAS-01`–`QAS-02`, `QAS-14`–`QAS-16`)

### 5.1 Required indexes aligned with `system-architecture.md §4.2`

| DB | Table | Index / Constraint Definition | Target Driver |
| --- | --- | --- | --- |
| `core_db` | `seat_map_versions`, `seats` | `uq_seat_map_current_version (seat_map_id) WHERE is_current = TRUE`, `uq_seats_version_label (seat_map_version_id, seat_label) WHERE is_active = TRUE`, `uq_seats_version_grid (seat_map_version_id, row_label, grid_x) WHERE is_active = TRUE` | `DB-REV-02`, `FR-11`, `BR-15` |
| `core_db` | `movies`, `showtimes` | `idx_showtimes_movie_start (movie_id, scheduled_start)`, `idx_showtimes_room_start (screening_room_id, scheduled_start)`, `idx_showtimes_status_start (status, scheduled_start)`, `idx_showtimes_layout_version (seat_map_version_id)` | `PERF-01`, `PERF-06`, `BR-72`, `QAS-01` |
| `core_db` | `showtime_seats` | `uq_showtime_seats_pair (showtime_id, seat_id)`, `idx_showtime_seats_showtime (showtime_id, status)`, `idx_showtime_seats_active_res (active_reservation_id) WHERE active_reservation_id IS NOT NULL`, `idx_showtime_seats_confirmed_bkg (confirmed_booking_id) WHERE confirmed_booking_id IS NOT NULL` | `PERF-07`, `QAS-02`, `QAS-14`, expiry/cancel FK lookups |
| `core_db` | `seat_reservations`, `seat_selections` | `uq_active_hold_per_booking (booking_id) WHERE status = 'active'`, `idx_reservations_status_exp (status, expires_at)`, `idx_seat_selections_booking (booking_id)` | `BR-08`, `QAS-15`, booking summary/lock FK lookup |
| `core_db` | `bookings`, `booking_payments` | `uq_bookings_code (booking_code)`, `idx_bookings_user_created (user_id, created_at DESC)`, `idx_bookings_showtime_status (showtime_id, status, created_at)`, `idx_bookings_client_key_pending (client_key_hash) WHERE status = 'pending' AND user_id IS NULL`, `uq_booking_payments_active_attempt (booking_id) WHERE attempt_status = 'pending'`, `idx_booking_payments_booking (booking_id, created_at DESC)` | `BR-34`, `BR-03`, `QAS-12`, `PAYMENT-08`, `FR-15`, `FR-18`, `AVS-07` |
| `core_db` | `tickets`, `check_ins` | `uq_tickets_qr (qr_token)`, `uq_tickets_selection (seat_selection_id)`, `idx_tickets_booking (booking_id)`, `idx_tickets_showtime (showtime_id)`, `uq_checkins_ticket (ticket_id)` | `BR-46`, `BR-48`, `DEC-07`, e-ticket & door-list joins |
| `core_db` | `users`, `refresh_tokens`, `oauth_identities` | `uq_users_email (email)`, `uq_refresh_hash (token_hash)`, `idx_refresh_family (family_id)`, `uq_oauth_provider_sub (provider, provider_subject)` | `SEC-02`, `QAS-07`, `EXT-04` |
| `core_db` | `core_outbox_events`, `core_inbox_events` | `idx_core_outbox_due (status, next_retry_at, locked_until)`, `uq_core_inbox (sender_service, event_id)` | `AD-04`, `QAS-16`, `SKIP LOCKED` + lease reclaim |
| `payment_db` | `payments`, `payment_gateway_ipn_logs`, `payment_outbox_events`, `payment_inbox_events` | `idx_payments_booking (booking_id)`, `uq_payments_gateway_ref (gateway_provider, gateway_tx_ref) WHERE gateway_tx_ref IS NOT NULL`, `idx_payments_comp_retry (compensation_status, next_compensation_retry_at) WHERE compensation_status = 'required'`, `uq_ipn_valid_event (gateway_provider, provider_event_id) WHERE signature_valid = TRUE`, `idx_ipn_payment (payment_id) WHERE payment_id IS NOT NULL`, `idx_pay_outbox_due (status, next_retry_at, locked_until)`, `uq_pay_inbox (sender_service, operation_id)` | `AD-04`, `EXT-02`, `SEC-07`, `PC-04`, `QAS-16` |
| `notification_db` | `notification_jobs`, `notification_inbox_events` | `idx_notif_jobs_due (status, next_retry_at, locked_until)`, `idx_notif_jobs_booking (booking_id)`, `uq_notif_inbox (sender_service, delivery_id)` | `AD-04`, `BR-66`, `QAS-16`, `SKIP LOCKED` + lease reclaim |

### 5.2 Transaction & concurrency control protocol in `core_db` (`[Proposed — AD-02, §4.3]`)

- **Isolation level & locking model:** Transactions execute under PostgreSQL default **`READ COMMITTED`** paired with explicit **`SELECT ... FOR UPDATE`** on contested rows. After acquiring a row lock, `READ COMMITTED` re-fetches the latest committed version, ensuring guards never evaluate stale pre-wait snapshots while avoiding `SERIALIZABLE` retry storms.
- **Deterministic lock ordering (deadlock prevention):** Every competing transaction in `core_db` locks rows in ascending canonical order:
  1. `showtimes` row (`id`)
  2. `bookings` row(s) (`ORDER BY id ASC`)
  3. `seat_reservations` row(s) (`ORDER BY id ASC`)
  4. `showtime_seats` row(s) (`ORDER BY id ASC`)
  5. `tickets` row(s) (`ORDER BY id ASC`)
- **Authoritative server clock (`BR-12`, `BR-56`, `BR-80`, `QAS-15`):** Because PostgreSQL `NOW()` / `CURRENT_TIMESTAMP` freezes at transaction start (`BEGIN`) and goes stale if a transaction blocks waiting for a lock, Core transactions MUST evaluate `SELECT clock_timestamp() AS server_now` **after** acquiring `SELECT ... FOR UPDATE` row locks — never `NOW()` and never application memory clocks.
- **Worker claiming & lease reclaim (`FOR UPDATE SKIP LOCKED`):** Relay and dispatch workers on `core_outbox_events`, `payment_outbox_events`, and `notification_jobs` claim batches matching `((status = 'pending' AND next_retry_at <= clock_timestamp()) OR (status = 'processing' AND locked_until < clock_timestamp()))` (using `status IN ('queued','retrying')` for `notification_jobs`) via **`SELECT ... FOR UPDATE SKIP LOCKED LIMIT :batch_size`**, immediately updating `status = 'processing'` and `locked_until = clock_timestamp() + INTERVAL '60 seconds'` inside a short DB transaction before releasing the connection for network I/O. Payment claims due `required` compensation rows with no active lease using `SKIP LOCKED`. It sets `compensation_lease_token` and `compensation_locked_until` before committing the claim, then performs gateway I/O. Worker writes require the same unexpired claim token. An expired claim with a saved submission intent requires gateway reconciliation before any resubmission (`AD-04`, architecture §5.4).
- **Inline lazy expiry during hold creation (`BR-08`, `QAS-14`, `QAS-15`):** If target `showtime_seats` are still `status = 'held'` while their owning `seat_reservations.expires_at <= clock_timestamp()` before the background reaper runs, the hold-creation handler performs atomic **inline lazy expiry** while strictly preserving canonical lock ordering: (1) acquire locks top-down (`showtimes` → candidate expired `bookings ORDER BY id ASC` [+ caller's booking if revising] → owning `seat_reservations ORDER BY id ASC` → union of target and expired-hold `showtime_seats ORDER BY id ASC`), (2) re-check `clock_timestamp() >= expired_res.expires_at` and `expired_booking.status = 'pending'` **post-lock** (returning `409 Conflict` if confirmed/extended concurrently), (3) mark those expired holds/bookings `'expired'` and release their seats to `'available'` before allocating `'held'` to the new request inside the same transaction.
- **Timeout guard (`[Required]` `SEC-06`):** Each Knex pool sets PostgreSQL `statement_timeout` per connection so slow/hung queries abort cleanly without exhausting connections.

**Concurrency race-condition resolution matrix:**

| Competing Race Scenario | Locked Rows (`ORDER BY id ASC`) | Commit-Time Guards & DB Enforcement | Deterministic Outcome |
| --- | --- | --- | --- |
| **Competing seat holds & inline lazy expiry (`BR-61`, `QAS-14`)** | `showtimes` → expired/active `bookings` → `seat_reservations` → target (+ expired-hold) `showtime_seats` | Evaluate `clock_timestamp()` **post-lock**: `showtimes.status = 'on_sale'`, `server_now < scheduled_start`, expired holds cleanly transitioned if `expires_at <= server_now`, target seats `'available'`, Couple/segment/`client_key_hash` cap valid | **Exactly 1 winner** commits `status = 'held'` (`chk_showtime_seats_ownership`); loser sees `held` and returns `409 Conflict` with fresh availability |
| **Pre-payment hold revision (`SR-04`)** | `showtimes` → `bookings` → `seat_reservations` → union of old & new `showtime_seats` | `bookings.status = 'pending'`, `is_locked = FALSE`, active hold `clock_timestamp() < expires_at` evaluated post-lock | Atomic `released` on prior hold + `held` on requested selection; if new selection fails validation, tx rolls back without partial release |
| **Payment confirmation vs. expiry / cutoff (`BR-80`, `QAS-15`)** | `showtimes` → `bookings` → `seat_reservations` → `showtime_seats` | `bookings.status = 'pending'`, `confirming_payment_id IS NULL`, `active` hold owns all seats, post-lock `clock_timestamp() < expires_at`, `showtimes.status = 'on_sale'`, `clock_timestamp() < scheduled_start` | If confirmation commits first: `confirmed` + `consumed` + `booked` + `tickets`; stale expiry skips non-`pending`. If expiry/start wins first: `expired` + `available`, and late payment queues `reversal` outbox (`PC-03`) synced to `booking_payments` |
| **Cancellation (`UC-15`) vs. QR check-in (`UC-22`)** | `showtimes` → `bookings` → (`showtime_seats` on cancel) → `tickets` | Both re-check post-lock `showtimes.status = 'on_sale'` & `clock_timestamp() < scheduled_start`; cancel requires `0` `checked_in` tickets; check-in requires `tickets.status = 'valid'` | **At most 1 winner:** if check-in wins, cancel gets `409/422`; if cancel wins, check-in rejects invalidated ticket |
| **Duplicate QR scans (`BR-48`)** | `showtimes` → `bookings` → `tickets` | `tickets.status = 'valid'` + `UNIQUE (ticket_id)` on `check_ins` | **1** `Check-in` row created; second concurrent scan sees `'checked_in'` and returns `409 Conflict` |
| **Parallel relay / SMTP workers (`QAS-16`)** | Eligible/expired-lease rows in `core_outbox_events`, `payment_outbox_events`, or `notification_jobs` | `FOR UPDATE SKIP LOCKED` + post-lock `locked_until` lease assignment via `clock_timestamp()` | An active lease prevents another worker from claiming the same job. Expired leases can be reclaimed, and SMTP response loss can still cause a repeated submission of the same logical job. |

### 5.3 Performance considerations (`[Required]` `PERF-01`, `PERF-06`, `PERF-07`, `EXT-05`)

- **Connection pooling (`PERF-01`):** Each Express service maintains its own bounded Knex `pg` pool (`min`/`max` tuned per service role) with `statement_timeout` configured at pool connect.
- **N+1 prevention (`PERF-01`):** Public movie discovery (`FR-01`), audience lists (`FR-17`), and `SCR-BKG-07` ticket views fetch related `genres`, `seat_selections`, and `showtime_seats` via SQL `JOIN`s or single `WHERE ... IN (...)` batch queries rather than per-row loops.
- **Partial & search indexing (`FR-01`, `PERF-06`, `PERF-07`):**
  - Partial indexes (`uq_seat_map_current_version WHERE is_current = TRUE`, `uq_active_hold_per_booking WHERE status = 'active'`, `uq_booking_payments_active_attempt WHERE attempt_status = 'pending'`, `uq_payments_gateway_ref WHERE gateway_tx_ref IS NOT NULL`, `uq_ipn_valid_event WHERE signature_valid = TRUE`) keep hot active index working sets small while eliminating spoof/stale collisions.
  - `[Proposed]` Add PostgreSQL `pg_trgm` GIN index on `movies (title gin_trgm_ops)` if autocomplete (`FR-01`) `ILIKE '%q%'` latency approaches the `200 ms` threshold. Use `EXPLAIN ANALYZE` for query-plan evidence.
- **Benchmark targets:** `EXPLAIN ANALYZE` provides query-plan evidence. The `k6` EXT-05 run measures client-observed `p95 < 200 ms` on the `PUB-05` list API (`QAS-01`) and `p95 < 100 ms` on the `BKG-01` seat-status API (`QAS-02`).

---

**Reporting sources (`BR-94`–`BR-97`, `DEC-08`).** Use the scoped `showtimes`
set selected by `[local start, local day after the end date)` converted to UTC.
Resolve the cinema dimension through `screening_rooms.cinema_cluster_id`.
Aggregate three independent contributions per showtime and combine their results.

- Use `bookings.confirmed_at` and the immutable `bookings.total_amount_vnd` for gross
  VND. Join the single confirming attempt from `booking_payments` by booking ID
  and `bookings.confirming_payment_id = booking_payments.payment_id`. Attribute
  `collected_amount_vnd` to completed or pending cancellation refunds according
  to the verified booking-level `refund_status`. Core writes `required` with the
  cancellation and applies authenticated Payment completion to that confirming
  attempt. The booking-level projection excludes unused-payment reversals.
- Count Tickets with status `valid` or `checked_in`, once per Ticket.
- Count `showtime_seats` rows for capacity and `booked` rows for occupied seats.
  Sum counts across showtimes before dividing. Return `null` at zero capacity.

**Verification example.** Two eligible showtimes have 10 and 20 physical seats.
A confirmed Couple booking for 200,000 VND is still valid. A second booking for
100,000 VND was cancelled and its seats released. Gross revenue remains 300,000 VND.
With that refund pending, net revenue is 300,000 VND and pending refunds are 100,000 VND.
Once Payment verifies completion, net revenue is 200,000 VND and pending refunds
are zero. Both readings show one net Ticket and `2 / 30 ≈ 6.67%` occupancy.

## 6. Knex migration & seed architecture (`OPS-04`, `QA-02`, `AD-03`)

- Each service owns an independent Knex 3 migration history and seed folder:
  - `services/core/src/db/migrations/` & `services/core/src/db/seeds/` (roles, sample clusters/rooms/seat maps & initial `seat_map_versions` with Regular/VIP/Couple segments, genres, movies, price tables, `holiday_dates`, combos, showtimes, and fictional 5-role demo accounts; `DEMO_SEED_ENABLED` disabled in `prod`).
  - `services/payment/src/db/migrations/` (`payments`, `payment_gateway_ipn_logs`, `payment_outbox_events`, `payment_inbox_events`).
  - `services/notification/src/db/migrations/` (`notification_jobs`, `delivery_attempts`, `notification_inbox_events`).
- **Docker Compose init (`OPS-04`, `§9.1`):** A PostgreSQL init SQL script provisions `core_db`, `payment_db`, `notification_db`, their least-privilege roles, `btree_gist` (and optional `pg_trgm`) extension on `core_db`, and optional `*_test` databases. Each service runs its own `knex migrate:latest` (plus `core` idempotent seed) on container startup before `/health` reports `200 OK`.

- **Cloud demo (`OPS-05`, Architecture §9.2).** Provision `core_db`, `payment_db` and `notification_db` as three logical PostgreSQL 17 databases on one Render Free instance. Use a separate login and scoped migrations per DB. Revoke default `PUBLIC` connection privileges on those databases, grant each runtime role access to its own DB, and verify both allowed and denied connections. Disable external DB access after operator provisioning/backup. Apps use the internal address with TLS required. Plan the submission within the 30-day instance lifetime.

### 6.1 Acyclic Knex migration dependency order

Tables are ordered so every `FOREIGN KEY` references an already-created table without circular migration dependencies:

1. **`core_db` migration order (31 baseline tables + 2 Issue #38 password-reset control tables):**
   1. Extensions (`pgcrypto` if needed for `gen_random_uuid()`, `btree_gist`)
   2. `roles`, `cinema_clusters`, `genres`, `movies`, `concession_combos`
   3. `screening_rooms`, `users`, `price_tables`, `movie_genres`
   4. `seat_maps`, `holiday_dates`, `oauth_identities`, `oauth_flows`, `account_tokens`, `password_reset_rate_events`, `operator_password_reset_commands`, `refresh_tokens`
   5. `seat_map_versions`
   6. `seats`, `showtimes` (with `EXCLUDE USING gist`)
   7. `bookings`, `booking_payments`, `seat_reservations`, `seat_selections`, `concession_selections`
   8. `showtime_seats`, `seat_reservation_items`, `seat_selection_items`, `tickets`, `check_ins`
   9. `booking_lookup_challenges`, `core_outbox_events`, `core_inbox_events`
2. **`payment_db` migration order:** `payments` → `payment_gateway_ipn_logs` → `payment_outbox_events`, `payment_inbox_events`.
3. **`notification_db` migration order:** `notification_jobs` → `delivery_attempts` → `notification_inbox_events`.

---

## 7. Open database decisions for joint team review (`[Proposed — Pending Team Review]`)

These database questions remain for migration review within the accepted `AD-01`–`AD-11` architecture and the applicable business decisions.

| Review ID | Linked Reference | Database Design Question to Confirm | Current Proposed Baseline in This Document |
| --- | --- | --- | --- |
| `DB-REV-01` | `BR-81`–`BR-83`, `§12.2` | Exact pricing criteria columns on `price_tables`, holiday calendar, and time-slot cutoffs | `cinema_cluster_id`, `format`, `day_type`, `time_slot`, `priority`, `valid_from/to` + `holiday_dates` table and `Asia/Ho_Chi_Minh` windows (`morning` `[05:00,12:00)`, `afternoon` `[12:00,17:00)`, `evening` `[17:00,22:00)`, `late` `[22:00,05:00)`) |
| `DB-REV-02` | `BR-57`, `BR-107`, `domain-model.md §6` | Verify the physical layout-pinning design, publication transaction, and overlap constraints in migrations | Immutable published `seat_map_versions`, current version marker, `showtimes.seat_map_version_id` and `EXCLUDE USING gist` |
| `DB-REV-03` | `BR-105`–`BR-108`, `domain-model.md §6` | Verify archive/reference constraints and concurrent guards. Decide retention for historical `expired`/`released` `seat_reservations`. | `ON DELETE RESTRICT` and `is_active` flags for archived records. Historical reservation retention remains a proposal. |
| `DB-REV-04` | `BR-98`–`BR-103`, `BR-109`–`BR-111` | Verify proof expiry, atomic email confirmation, session invalidation, rate budgets under concurrency and cleanup | `account_tokens`, `password_reset_rate_events`, `operator_password_reset_commands`, `email_change_requests`, `users.session_version`, booking-grant hashes and durable issuance/attempt history |
| `DB-REV-05` | `BR-93`–`BR-97`, `DEC-02`, `DEC-08` | Verify the migration constraints and report query plan for the approved policies | Admin audit columns and reporting from scoped showtimes, booking/payment snapshots, Tickets and physical seat rows |
| `DB-REV-06` | `EXT-02`, `EXT-04`, System Architecture §6.6 | Verify VNPAY reference/evidence constraints, refund reconciliation, and one-use Google flows in migrations and integration tests | VNPAY merchant reference/date, gateway transaction/refund references, and unique Google identity and Customer/provider constraints |
| `DB-REV-07` | `AD-04`, `AD-08`, `PAYMENT-08`, `DEC-10` | Verify migrations and cleanup against the retry, retention and operator rules in Architecture §5.4 | Durable outbox/inbox, leased compensation, attempt counters, audit records and a synchronized `booking_payments` projection |
