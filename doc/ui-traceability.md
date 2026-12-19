# Requirements Traceability Matrix — Cinema Ticket Booking System

Deliverable for [UX-05 — Requirements Traceability Matrix](https://github.com/hungnguyendz9913/CinemaBookingSystem/issues/11).

## 1. Purpose, sources, and resolution model

**Sources:** [Software Requirements](requirement.md), [Actor Analysis](actor-analysis.md),
[Business Rules](business-rules.md), [Domain Model](domain-model.md),
[Use Case Analysis](use-cases.md), [State Analysis](state-models.md),
[Business Process Analysis](business-processes.md), [System Architecture](system-architecture.md),
[Design System](design-system.md), [Sitemap](sitemap.md),
[Screen Specification](screen-specification.md), [UI State Analysis](ui-states.md),
and [User Flow Design](user-flows.md).

This matrix establishes bidirectional traceability across requirements, business rules,
use cases, user flows, screens, and UI states so that low-fidelity wireframes (`#13`)
and subsequent high-fidelity Figma designs can be systematically reviewed.

### 1.1 Issue dependencies and their application

| Dependency specified in issue #11 | Source sections | Application in this document |
| --- | --- | --- |
| #4 - SA-01: Use Case Analysis | [Use case catalog](use-cases.md#2-use-case-catalog-and-actors), [Traceability](use-cases.md#7-requirement-and-acceptance-traceability), [Upstream gaps](use-cases.md#8-upstream-gaps-and-decisions-requiring-confirmation) | Sections 2, 3, and 6 map `UC-01`–`UC-23` and carry forward upstream specification gaps |
| #8 - UX-02: Screen Inventory and Specification | [Screens](screen-specification.md#4-public-screens), [Coverage](screen-specification.md#9-requirement-and-use-case-coverage), [Limitations](screen-specification.md#10-upstream-limitations-affecting-screens) | Maps all 37 `SCR-*` identifiers to the functional requirements and UI-facing business rules |
| #9 - UX-03: UI State Analysis | [State families](ui-states.md#4-common-shared-states), [Per-screen matrix](ui-states.md#14-per-screen-state-applicability) | Connects each requirement and rule to observable UI feedback and recovery states |
| #10 - UX-04: User Flow Design | [Composite workflows](user-flows.md#2-five-mandatory-composite-business-workflows), [User flows](user-flows.md#3-user-flow-catalog) | Maps `UF-01`–`UF-11` and `UC-01`–`UC-05` to screens and functional requirements |

### 1.2 Gap-resolution status definitions

Per [AGENTS.md](../AGENTS.md), this document
does not silently invent or alter upstream business policies. Gaps and open items are
classified into three explicit statuses:

| Status | Meaning | Design & #11 review impact |
| --- | --- | --- |
| `Resolved` | UX/documentation gap within UX scope (flows, screens, states, or traceability links) that is now covered in `user-flows.md`, `ui-traceability.md`, or `wireframes.md`. | Resolved for UX design |
| `Accommodated` | Upstream policy is still unfinalized, but the UX layout and states safely support all documented candidate variants without prematurely picking one. | Resolved at UX/wireframe level; policy sign-off still required before high-fidelity/implementation |
| `Escalated` | Cannot be designed without an upstream business, security, or scope decision. Reported without modifying upstream docs. | Blocked for affected high-fidelity details until team decision |

## 2. Functional requirements (`FR-01` – `FR-18`) traceability matrix

| FR | Requirement summary | Use cases | User flows | Screens (`SCR-*`) | Key UI state families | Coverage status |
| --- | --- | --- | --- | --- | --- | --- |
| `FR-01` | Movie/showtime browsing, details, search & autocomplete | `UC-06`; `UC-03`, `UC-04` | `UF-03` | `SCR-PUB-01`, `SCR-PUB-02` | `COMMON-01/02/03/04/05` | Covered |
| `FR-02` | Filter by cinema, date, 2D/3D/IMAX format & time slot | `UC-06`; `UC-03`, `UC-04` | `UF-03` | `SCR-PUB-01`, `SCR-PUB-02` | `COMMON-01/04/06` | Covered |
| `FR-03` | Visual seat map; Regular, VIP, and Couple seats | `UC-10`, `UC-16`; `UC-03`–`05` | `UF-04`, `UF-05`, `UF-08` | `SCR-BKG-01`, `SCR-ADM-05` | `SEAT-01/02/05/06/10` | Covered |
| `FR-04` | Continuous seat sync, controlled hold, anti-abuse | `UC-10`, `UC-12` | `UF-04`, `UF-05`, `UF-06` | `SCR-BKG-01`–`SCR-BKG-05` | `SEAT-03/04/07/08/09`, `CHECKOUT-06/08`, `COMMON-11` | Covered (`[Approved]` rules) |
| `FR-05` | Select showtime, seats, combos & review details before payment | `UC-10`, `UC-11`, `UC-12`; `UC-03`–`04` | `UF-04`, `UF-05` | `SCR-BKG-01`–`SCR-BKG-04` | `CHECKOUT-01`–`09` | Covered |
| `FR-06` | Guest checkout without account and code lookup | `UC-11`, `UC-14`, `UC-04` | `UF-05`, `UF-07` | `SCR-BKG-03`, `SCR-BKG-06/07` | `CHECKOUT-02/09`, `BOOKING-01/02/12/13` | Code summary and email OTP for QR under `BR-102`–`BR-103`. |
| `FR-07` | Simulated payment integration in booking flow | `UC-12`; `UC-03`, `UC-04` | `UF-06` | `SCR-BKG-04`, `SCR-BKG-05` | `PAYMENT-01`–`12` | Covered (`[Approved]` rules) |
| `FR-08` | QR e-ticket delivery via email after confirmation | `UC-13`; `UC-03`, `UC-04` | `UF-06` | `SCR-BKG-05`, `SCR-BKG-07` | `BOOKING-04/05` | Covered (`DEC-07`: 1 QR/Couple pair confirmed) |
| `FR-09` | Summary by code, scoped OTP for QR/cancellation, owner access | `UC-14`, `UC-15` | `UF-07` | `SCR-BKG-06/07/08` | `BOOKING-01/02/06`–`13`, `PAYMENT-09/10/11`, `COMMON-11/12` | Covered by `BR-38`–`BR-42` and `BR-102`–`BR-103`. |
| `FR-10` | Registration, email verification, session, profile and history | `UC-07/08/09`, `UC-02` | `UF-01`, `UF-02` | `SCR-AUTH-01`–`03`, `SCR-ACC-01/02` | `AUTH-01`–`12`, `COMMON-06/07/08/11` | Verification and editable fields follow `BR-98`–`BR-99`. Credential changes and account recovery follow `BR-109`–`BR-111`. |
| `FR-11` | Admin manages cinema clusters, rooms & seat maps | `UC-16`; `UC-01` | `UF-08` | `SCR-ADM-01`–`SCR-ADM-05` | `OPERATIONS-01/02/03/04`, `COMMON-04/06/09` | Covered in screen specification; archive/restore and version notices are visual updates (`DEC-06`) |
| `FR-12` | Admin manages genres and movies | `UC-17`; `UC-01` | `UF-08` | `SCR-ADM-06`, `SCR-ADM-07`, `SCR-ADM-08` | `OPERATIONS-01/02/03/04` | Covered for approved genre listing/entry/rename and movie management (`DEC-01`, `DEC-06`); movie archive controls are a visual update |
| `FR-13` | Admin configures price tables and concession combos | `UC-18`, `UC-11`; `UC-01` | `UF-08` | `SCR-ADM-09`–`SCR-ADM-12` | `OPERATIONS-01/02/03/04`, `CHECKOUT-04` | Covered (criteria/priority `Accommodated`) |
| `FR-14` | Admin/Manager manage showtimes, rooms & `on_sale`/`started`/`completed` | `UC-19`; `UC-01`, `UC-05` | `UF-08`, `UF-09` | `SCR-OPS-01`, `SCR-OPS-02`, `SCR-OPS-03` | `OPERATIONS-01`–`06`, `COMMON-12` | Covered (`[Approved]` lifecycle) |
| `FR-15` | Admin system-wide viewing and eligible cancellation; Manager views only within assigned cluster | `UC-20` | `UF-08`, `UF-09` | `SCR-OPS-05`, `SCR-OPS-06` | `OPERATIONS-01`, `BOOKING-06`–`09`, `PAYMENT-*`, `COMMON-12` | Covered in the screen specification. Prototype delta tracked in §6. |
| `FR-16` | Admin manages users and invites Staff/Manager | `UC-21` | `UF-08` | `SCR-ADM-13/14`, `SCR-AUTH-03` | `OPERATIONS-01/02/04/07`, `AUTH-02`–`05`, `AUTH-08` | Invitations, single-role scope and session revocation follow `BR-100`–`BR-101`. |
| `FR-17` | Staff/Manager ticket check-in & audience lists in assigned cluster | `UC-22`; `UC-05` | `UF-10` | `SCR-OPS-01`, `SCR-OPS-03`, `SCR-OPS-04` | `ADMISSION-01`–`11`, `OPERATIONS-01`, `COMMON-11/12` | Covered |
| `FR-18` | Scoped revenue, net ticket sales and physical-seat occupancy by showtime period | `UC-23` | `UF-08`, `UF-09` | `SCR-OPS-07` | `REPORT-01`–`04` | Covered in the screen specification by `BR-94`–`BR-97`. |

## 3. Five mandatory workflows and use case coverage

### 3.1 Five mandatory workflows (`UC-01` – `UC-05`)

| Workflow | User flows | Screen sequence |
| --- | --- | --- |
| `UC-01` System setup | `UF-02`, `UF-08`, `UF-09` | `SCR-AUTH-01` → `SCR-ADM-01/02` → `SCR-ADM-03/04/05` → `SCR-ADM-06/07/08` → `SCR-ADM-09/10/11/12` → `SCR-OPS-01/02/03` |
| `UC-02` Customer account | `UF-01`, `UF-02` | `SCR-AUTH-02` → `SCR-AUTH-03` → `SCR-AUTH-01` → `SCR-ACC-02` (+ `SCR-ACC-01`) |
| `UC-03` Customer booking | `UF-03`, `UF-04`, `UF-06` | `SCR-PUB-01/02` → `SCR-BKG-01` → `SCR-BKG-02` → `SCR-BKG-03` → `SCR-BKG-04` → `SCR-BKG-05` → `SCR-BKG-07` |
| `UC-04` Guest booking | `UF-03`, `UF-05`, `UF-06`, `UF-07` | `SCR-PUB-01/02` → `SCR-BKG-01` → `SCR-BKG-02` → `SCR-BKG-03` → `SCR-BKG-04` → `SCR-BKG-05` → `SCR-BKG-06` → `SCR-BKG-07` |
| `UC-05` Showtime operation | `UF-09`, `UF-04`/`05`, `UF-06`, `UF-10` | `SCR-OPS-01/02/03` (`draft` → `on_sale`) → `SCR-BKG-01..05` → `SCR-OPS-04` → `SCR-OPS-03` (`started` → `completed`) |

### 3.2 Supporting use cases (`UC-06` – `UC-23`)

- `UC-06` → `UF-03` → `SCR-PUB-01`, `SCR-PUB-02`
- `UC-07` → `UF-01` → `SCR-AUTH-02`, `SCR-AUTH-03`
- `UC-08` → `UF-02` → `SCR-AUTH-01`, shell sign-out, `SCR-SYS-01`
- `UC-09` → `UF-02` → `SCR-ACC-01`, `SCR-ACC-02`
- `UC-10` → `UF-04`, `UF-05` → `SCR-BKG-01`
- `UC-11` → `UF-04`, `UF-05` → `SCR-BKG-02`, `SCR-BKG-03`
- `UC-12` → `UF-06` → `SCR-BKG-04`, `SCR-BKG-05`
- `UC-13` → `UF-06` → `SCR-BKG-05`, `SCR-BKG-07` (+ email infrastructure)
- `UC-14` → `UF-07` → `SCR-BKG-06`, `SCR-BKG-07`, `SCR-ACC-02`
- `UC-15` → `UF-07` → `SCR-BKG-07`, `SCR-BKG-08`
- `UC-16` → `UF-08` → `SCR-ADM-01`–`SCR-ADM-05`
- `UC-17` → `UF-08` → `SCR-ADM-06`–`SCR-ADM-08`
- `UC-18` → `UF-08` → `SCR-ADM-09`–`SCR-ADM-12`
- `UC-19` → `UF-08`, `UF-09` → `SCR-OPS-01`–`SCR-OPS-03`
- `UC-20` → `UF-08`, `UF-09` → `SCR-OPS-05`, `SCR-OPS-06`
- `UC-21` → `UF-08` → `SCR-ADM-13`, `SCR-ADM-14`
- `UC-22` → `UF-10` → `SCR-OPS-01`, `SCR-OPS-03`, `SCR-OPS-04`
- `UC-23` → `UF-08`, `UF-09` → `SCR-OPS-07`

## 4. Business rules traceability

| Rule range | Topic & classification | UI-observable screens & states | Server / backend enforcement |
| --- | --- | --- | --- |
| `BR-01`–`BR-07` | Seat map, types, continuous sync, held/booked states, single showtime, complete Couple unit (`BR-01`–`03` `[Required]`; `BR-04`–`07` `[Approved]`) | `SCR-BKG-01`, `SCR-ADM-05`; `SEAT-01`–`10` | Serialized hold creation & couple-unit atomicity in Core |
| `BR-08`–`BR-12` | 10-minute expiry, release only held seats, no refresh/retry extension, server time (`[Approved]`) | `SCR-BKG-01`–`05`; `CHECKOUT-06`, `SEAT-04` | Server-time deadline check & periodic cleanup |
| `BR-13`–`BR-17`, `BR-85`–`BR-88` | Isolated-seat rules, segments, couple unit evaluation (`BR-13` `[Required]`; rest `[Approved]`) | `SCR-BKG-01`, `SCR-ADM-05`; `SEAT-07` | Server-side segment validation & required unit tests (`QA-01`) |
| `BR-18`–`BR-24`, `BR-81`–`BR-84` | Pricing, VND, combos, server formulas, snapshots, single-table resolution, pre-payment lock (`BR-18`–`22` `[Required]`; rest `[Approved]`) | `SCR-BKG-02`–`05`, `SCR-BKG-07`, `SCR-ADM-09`–`12`; `CHECKOUT-03/04/05`, `OPERATIONS-03` | Server-side calculation, conflict rejection, immutable lock |
| `BR-25`–`BR-35`, `BR-73`–`BR-76` | Checkout paths, Guest/Customer contact, simulated payment, QR email, lookup, booking states, idempotency, scoped operational booking (`BR-25`–`30`, `73`–`76` `[Required]`; `BR-31`–`35` `[Approved]`) | `SCR-BKG-01`–`07`, `SCR-OPS-05`–`06`; `CHECKOUT-02`, `PAYMENT-01`–`07`, `BOOKING-01`–`05` | Payment association, unique booking code, deduplication, `scopeToCinema` |
| `BR-36`–`BR-42` | Cancellation eligibility, ownership/code, full-booking scope, full simulated refund, seat release (`BR-36`–`37` `[Required]`; `BR-38`–`42` `[Approved]`) | `SCR-BKG-07`, `SCR-BKG-08`; `BOOKING-06`–`09`, `PAYMENT-09`–`11` | Serialized cancellation vs check-in; idempotent refund |
| `BR-43`–`BR-50` | Audience lists, QR check-in once, cluster scope, pre-start `on_sale` window, audit (`BR-43`–`45` `[Required]`; `BR-46`–`50` `[Approved]`) | `SCR-OPS-01`, `SCR-OPS-03`, `SCR-OPS-04`; `ADMISSION-01`–`11` | Serialized check-in, unique QR validation, `scopeToCinema` |
| `BR-51`–`BR-60` | Showtime management, room assignment, `draft → on_sale → started → completed`, non-overlap, edit locks (`BR-51`–`54`, `58` `[Required]`; rest `[Approved]`) | `SCR-OPS-01`–`03`, `SCR-PUB-02`, `SCR-BKG-01`; `OPERATIONS-03/05/06`, `CHECKOUT-07` | Cluster validation, overlap check, transition guards |
| `BR-61`–`BR-72`, `BR-77`–`BR-80`, `BR-91`–`BR-92` | Exceptional concurrency, late/duplicate/wrong-amount payment reversals, email retry, rate limiting, PII masking, 404 cross-cluster (`BR-67`, `69`–`71`, `91` `[Required]`; rest `[Approved]`) | `SCR-BKG-01/04/05/06/07`, `SCR-OPS-04`, `SCR-SYS-01`; `SEAT-08`, `PAYMENT-03/08/12`, `BOOKING-02/05`, `COMMON-11/12` | Core serialized commit/expiry, Payment reversal, rate limits, DTO masking |
| `BR-89`–`BR-90`, `BR-94`–`BR-97` | Scoped reporting, local showtime dates, refund handling, net ticket count and weighted physical-seat occupancy | `SCR-OPS-07`; `REPORT-01`–`04` | Authorize source rows before aggregation and show the approved metric definitions |
| `BR-93` | Admin-only eligible full cancellation with audit | `SCR-OPS-06`; `BOOKING-06`–`09` | Require a reason, preserve the check-in guard, and show booking/refund outcomes separately |
| `BR-98`–`BR-101` | Email verification, editable profile, operational invitations and session invalidation | `SCR-AUTH-02/03`, `SCR-ACC-01`, `SCR-ADM-13/14`; `AUTH-02`–`05`, `AUTH-08`, `OPERATIONS-07` | Enforce proof lifetime, verify role/cluster state and invalidate old sessions |
| `BR-102`–`BR-103` | Booking-code summary and booking-scoped email OTP | `SCR-BKG-06/07/08`; `BOOKING-01/02/12/13` | Enforce OTP limits, disclosure, ownership and verified cancellation eligibility |
| `BR-104` | Explicit Google linking | `SCR-AUTH-01/02`, `SCR-ACC-01`, `/auth/google/callback`; `EXT-AUTH-01`–`03` | Identify by `sub`, preserve accounts on collisions, and reauthenticate before linking |
| `BR-109`–`BR-111` | Password change/reset, verified email change and session revocation | `SCR-AUTH-01`, `SCR-ACC-01`, signed-in shell; `AUTH-08/11/12` | Generic reset guidance, single-use proofs, two confirmations for email change, and separate sign-in after success |

## 5. Three-way classification of non-screen requirements

### 5.1 UI and wireframe-visible requirements

| Requirement | Observable UI / wireframe impact | Verification target |
| --- | --- | --- |
| `UI-01` | Visual hierarchy, prominent primary CTA, alignment, spacing scale, consistent shadcn/ui structure | `doc/wireframes.md` & `design-system.md` |
| `UI-02` | Loading/empty/success/error feedback, destructive confirmation modal (`SCR-BKG-08`, showtime transitions) | `ui-states.md` & wireframe state panels |
| `UI-03` | Responsive customer layouts at `360 / 768 / 1280 px`; operational/admin layouts at `768 / 1280 px` | Responsive frames in `doc/wireframes/*.svg` |
| `UI-04` | Visible form labels & adjacent errors, WCAG AA contrast, keyboard navigation, image `alt`, non-color seat markers | `design-system.md` & wireframe annotations |
| `UI-05`, `ARC-07` | Vietnamese UI copy, `Intl` VND (`95.000 ₫`), `DD/MM/YYYY`, 24h time (`Asia/Ho_Chi_Minh`) | Sample Vietnamese labels in wireframes |
| `UI-06` | Reusable modular components, Flexbox/Grid, Tailwind layout structure | Component structure in wireframes & code |
| `PERF-03`, `PERF-04`, `PERF-08` | Fixed `2:3` poster slots, lazy poster loading, route splitting, Lighthouse ≥ 80 | Wireframe poster placeholders & implementation audit |
| `SEC-03`, `SEC-04`, `SEC-08` (UI surface) | Role-scoped navigation, identical `404` (`COMMON-12`), masked PII on `SCR-BKG-07`, escaped content, no secrets/codes in URL | `sitemap.md`, `SCR-BKG-06/07`, `SCR-SYS-01` |

### 5.2 Frontend non-wireframe requirements

| Requirement | Frontend technical responsibility (not drawn in wireframes) |
| --- | --- |
| `ARC-01` | Single React SPA using CSR; no Next.js or React Router framework mode for main app |
| `ARC-06` | No secrets in `VITE_*` client bundle variables |
| `SEC-01` | Store 15-minute JWT access token in memory only (never `localStorage` or URL) |
| `SEC-02`, `SEC-05` | Cookie-based refresh rotation handling, Origin checks on refresh/logout (`AUTH-08`, `AUTH-10`), `Authorization` header usage |
| `PERF-05` | TanStack Query 5 caching, invalidation, and bounded seat polling (`AD-05`) |
| `QA-03`, `QA-04` | React Testing Library component tests (forms, SeatMap, DataTable) and Playwright E2E for `UC-01`–`UC-05` |

### 5.3 Backend-only, infrastructure, and in-scope extensions (`EXT-01`–`05`)

| Requirement | Responsibility outside frontend UI |
| --- | --- |
| `ARC-02`–`ARC-05`, `AD-01`–`AD-04`, `AD-09` | Three Express 5 MVC services (Core, Payment, Notification), isolated PostgreSQL 17 databases, OpenAPI 3.1 from Zod 4, durable outbox/inbox, optional sharing-page SSR renderer in Core (`AD-09`, no dedicated `SCR-*`) |
| `SEC-06`, `SEC-07`, `SEC-09` | Rate limits, body limits, `pageSize ≤ 100`, DB `statement_timeout`, constant-time API keys, Ed25519 service tokens (60 s), HMAC webhooks (5 min window), secret redaction, `npm audit` |
| `PERF-01`, `PERF-02`, `PERF-06`, `PERF-07` | DB indexes, N+1 prevention, Knex pooling, HTTP compression, `< 200 ms` list APIs, `< 100 ms` seat-status API, `EXPLAIN ANALYZE` |
| `QA-01`, `QA-02`, `QA-05`–`07` | Vitest unit and Supertest integration tests, security verification, and a PR gate of ≥ 60% on lines, statements, branches and functions independently for Core, Payment and Notification. See [System Architecture §10.3](system-architecture.md#103-architecture-level-testing-strategy-qa-01qa-07). |
| `OPS-01`–`07` | Compose health/seed checks, Vercel Hobby API rewrite, three Render Free services, public Core Swagger, Cloudinary Free posters, and Brevo Free SMTP verification. See [System Architecture §9.2](system-architecture.md#92-cloud-topology-and-samesitestrict-compatibility). |
| `EXT-01`–`05` | Seat WebSocket, VNPAY Sandbox, Gemini 3.1 Flash-Lite, Google sign-in/explicit linking, and backend `autocannon` load tests | Visual deltas cover `SCR-BKG-01/04/05`, `SCR-AUTH-01/02`, `SCR-ACC-01`, and the Storefront Assistant Drawer. |

## 6. Missing coverage, inconsistencies, and resolution register

| Item / source | Type | Classification | Handling in UX deliverables |
| --- | --- | --- | --- |
| `UC-05` composite flow, Admin operational paths, Guest reload restoration, 6 `ui-states.md §15` pending scenarios | Missing UX coverage | `Resolved` | Explicitly added in `doc/user-flows.md` Sections 2, 7–14; upstream `Pending` flags preserved until team updates `#8`/`#9` |
| Non-screen requirement separation (`SEC-01/02/05`, `PERF-05`, `ARC-01/06`, `QA-03/04`) | Traceability gap | `Resolved` | Separated into UI-visible, Frontend non-wireframe, and Backend-only in Section 5 |
| Couple ticket QR cardinality (`domain-model.md §6`) | Upstream ambiguity | `Resolved` | Confirmed **1 QR ticket per Couple Seat Selection pair** (`DEC-07` Option A); `SCR-BKG-07` and `SCR-OPS-04` render/scan 1 Ticket per selected unit |
| Report definitions and visual labels (`UC-23`) | Approved policy; asset delta | `Resolved` in policy | `SCR-OPS-07` specifies local showtime dates, gross/net revenue, pending refunds and Couple occupancy counting. Apply the labels to the older mockups. |
| Price-table criteria & conflict precedence (`BR-81`–`83`) | Upstream ambiguity | `Accommodated` | `SCR-ADM-09/10` and `SCR-BKG-03` handle generic criteria and server conflict alerts (`OPERATIONS-03`, `CHECKOUT-04`) |
| Pre-payment hold revision strategy (`SR-04`) | Upstream ambiguity | `Accommodated` | `CHECKOUT-08` re-reads authoritative hold ownership without promising old-hold retention |
| Failed refund user-facing interim UX (`state-models.md §6.2`) | Approved policy | `Resolved` | `PAYMENT-09/11` show unverified status. DEC-10 governs backend retry and operator recovery. |
| Admin cancellation (`FR-15`, `UC-20`) | Approved policy; asset delta | `Resolved` in policy | `SCR-OPS-06` specifies Admin-only whole cancellation with a required reason. Apply the control/dialog to the older mockups. |
| Genre management scope: `FR-12` ("manage") vs `actor-analysis.md` ("enter") | Upstream wording difference (affects `FR-12`) | `Resolved` in project scope | `DEC-01` and `BR-105` confirm the list, entry form, and rename dialog in `SCR-ADM-06`. Genre assignment is part of the movie editor. |
| Account verification and provisioning | Approved policy; visual delta | `Resolved` in policy | Update SCR-AUTH-02/03, SCR-ACC-01 and SCR-ADM-13/14 mockups to match BR-98–BR-101. Google linking follows BR-104. |
| Account recovery and credential changes | Approved policy; visual delta | `Resolved` in policy | Apply password reset, password change and email verification steps to SCR-AUTH-01, the signed-in shell and SCR-ACC-01 under DEC-09. |
| Booking-code proof (`UC-14`) | Approved policy; visual delta | `Resolved` in policy | Apply code summary, OTP request/verification, and proof-expiry feedback to SCR-BKG-06/07 mockups. |
| Removing referenced clusters, rooms, layouts, movies or combos | Approved policy; visual delta | `Resolved` in policy | `DEC-06` and `BR-106`–`BR-108` specify archive/restore, guarded scheduling, versioned layouts and combo review. Apply updated controls and feedback to the older mockups. |
| Approved business rules and architecture decisions | Decision status | `Resolved` | `business-rules.md` records the approved business baseline. [System Architecture §11](system-architecture.md#11-architecture-decision-records-adrs) records accepted `AD-01`–`AD-11`. |

## 7. Team decisions needed (in-repo sign-off)

This table records the approved choices for team review. Open follow-ups appear
with the corresponding screen and architecture contracts.

| ID | Topic & affected scope | Chosen behavior | Status / Decision |
| --- | --- | --- | --- |
| `DEC-01` | **Genre management (`FR-12`, `SCR-ADM-06`)** | Admin lists, adds, and renames genres (no archive/delete). Movie edits can change genre assignments. | `Approved` — `BR-105` |
| `DEC-02` | **Admin booking mutations (`FR-15`, `UC-20`, `SCR-OPS-06`)** | Admin may cancel an eligible whole booking system-wide with a required reason and recorded actor/time. Manager remains read-only. | `Approved` — `BR-93` |
| `DEC-03` | **Customer email verification and profile** | Pending registration, set password with a single-use 24-hour link, resend cooldown and limits. Edit name and optional phone. | `Approved` — `BR-98`–`BR-99`; see `DEC-09` for credential workflows. |
| `DEC-04` | **Initial Admin, Staff/Manager invitation and role changes** | Deployment bootstrap, Admin invitation with one cluster, and session invalidation on role/cluster change. | `Approved` — `BR-100`–`BR-101` |
| `DEC-05` | **Booking-code lookup** | Code shows a limited summary. Email OTP grants 10 minutes of scoped access for QR or cancellation. Customer ownership path stays available. | `Approved` — `BR-102`–`BR-103` |
| `DEC-06` | **Catalog and cinema configuration (`FR-11`–`FR-13`, `SCR-ADM-*`)** | Archive/restore venues, rooms, movies and combos. Preserve historical references and published layouts. Block venue/room/movie archive while a showtime is `on_sale` or `started`. | `Approved` — `BR-106`–`BR-108` |
| `DEC-07` | **Couple ticket QR cardinality (`domain-model.md §6`, `SCR-BKG-07`, `SCR-OPS-04`):** Number of QR tickets issued per Couple Seat Selection | 1 QR ticket per pair | `Approved` |
| `DEC-08` | **Report formulas (`FR-18`, `SCR-OPS-07`)** | Group by local showtime dates. Use locked confirmed totals, subtract completed cancellation refunds, and distinguish Ticket count from physical-seat occupancy. | `Approved` — `BR-94`–`BR-97`; business baseline approved and `AD-01`–`AD-11` accepted. |
| `DEC-09` | **Account recovery and credential changes (`FR-10`, `SEC-02`, `SEC-06`)** | Reauthenticate for password change. Use a 30-minute single-use proof for reset and confirm both mailboxes for Customer email change. End existing sessions after success. | `Approved` — `BR-109`–`BR-111` |
| `DEC-10` | **Delivery and compensation recovery (`AD-04`)** | Use bounded retries and evidence-based reconciliation. The deployment operator uses audited service-local recovery; existing screens show verified outcomes. | `Approved` — [System Architecture §5.4](system-architecture.md#54-delivery-guarantees) |

## 8. Design coverage checklist (for `#13` Wireframes & Figma review)

- [ ] All 37 `SCR-*` screens have corresponding low-fidelity wireframes linked from `doc/wireframes.md`.
- [ ] All customer-facing screens (`SCR-PUB-*`, `SCR-AUTH-*`, `SCR-ACC-*`, `SCR-BKG-*`, `SCR-SYS-01`) are verified across `360 px`, `768 px`, and `1280 px`.
- [ ] All operational/admin screens (`SCR-OPS-*`, `SCR-ADM-*`) are verified across `768 px` and `1280 px`.
- [ ] Every `UF-01`–`UF-11` step and `UC-01`–`UC-05` E2E path can be traversed across the wireframes.
- [ ] Exceptional UI states (`COMMON-04/05/06/11/12/13`, `SEAT-07/08/09`, `CHECKOUT-04/06/07`, `PAYMENT-03/04/08/09/11`, `BOOKING-05/09`, `ADMISSION-05`–`11`, `REPORT-03/04`) are visibly represented.
- [ ] Vietnamese copy, `2:3` poster ratio, non-color seat markers, and labelled form errors follow `design-system.md` & `UI-01`–`UI-06`.
- [ ] Escalated items in Section 6 are resolved before moving from low-fidelity wireframes to high-fidelity Figma screens.
- [ ] In-scope extension deltas (`EXT-01`–`EXT-04` controls/states on `SCR-AUTH-01/02`, `SCR-ACC-01`, `SCR-BKG-01`, `SCR-BKG-04/05`, and Storefront Assistant Drawer) are added to wireframes/Figma before Frontend implementation.
