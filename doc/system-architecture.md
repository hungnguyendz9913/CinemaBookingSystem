# System Architecture Design — Cinema Ticket Booking System

## 1. Purpose, sources, and architectural drivers

### 1.1 Sources and decision status

This document defines the implementation architecture for the required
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
the approved team baseline. In addition, the team has opted to implement all
extension requirements (**`EXT-01`–`EXT-05`**: WebSocket seat sync, real payment
gateway integration, LLM virtual assistant, Google OAuth, and `k6` load
testing) within the mandatory three-service boundary (`ARC-02`). Decisions
labelled **AD** form the accepted implementation baseline in §11. Authority
for business policies and actor permissions remains with the upstream sources.
§12.2 tracks outstanding business and implementation decisions.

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
- In-scope team extensions (`EXT-01`–`EXT-05`): WebSocket seat sync (`EXT-01`),
  LLM virtual assistant (`EXT-03`), and Google OAuth (`EXT-04`) are hosted as
  modules inside Core; real/sandbox payment gateway integration (`EXT-02`) is
  hosted inside Payment alongside simulated payment; `k6` load testing
  (`EXT-05`) is included in performance verification — preserving the
  three-service Express boundary (ARC-02).

### 1.3 Architectural decisions summary

| Decision | Accepted design | Reason / tradeoff |
| --- | --- | --- |
| AD-01 | The SPA calls Core for business operations. Payment accepts gateway IPN on a dedicated endpoint and uses service authentication for private operations | Keeps end-user authorization in Core and gateway verification in Payment |
| AD-02 | Core uses one transactional boundary and checks PostgreSQL time after acquiring locks | Serializes conflicting cinema operations and enforces BR-80 even after lock waits |
| AD-03 | Separate PostgreSQL databases and least-privilege credentials for all three services | Enforces ARC-04; one PostgreSQL server may host the databases in Compose |
| AD-04 | Persist outbox/inbox work with local state changes. Lease retry work and reconcile unknown gateway compensation outcomes | Preserves work across crashes and prevents retries from duplicating business effects |
| AD-05 | Core publishes versioned post-commit seat deltas over WebSocket. The SPA resynchronizes through REST | Detects missed changes and preserves Core DB authority over availability |
| AD-06 | Use same-origin HTTP API rewrites from Vercel to Core. Connect directly to Render WSS for public, Origin-checked seat updates. | Supports Strict refresh cookies on the assigned demo domain. |
| AD-07 | Use a modular organization inside Core and MVC layers in each Express service | Preserves the required three-service boundary while keeping domain logic testable |
| AD-08 | Track payment attempts, compensation and notification separately from Booking. Record verified amounts actually collected | Preserves SA-02 states and supports reversal of unused successful payments |
| AD-09 | Serve the required sharing-page SSR renderer as a lightweight public HTML route inside Core and compare it with equivalent CSR content | Satisfies CSR/SSR comparison (`ARC-01`) without adding a fourth Express service; requires escaped public DTO filtering |
| AD-10 | Share browser-safe Zod schemas and pure domain rules in the JavaScript monorepo. Generate OpenAPI in server workspaces | Shares validation while keeping OpenAPI tooling out of the SPA bundle |
| AD-11 | Embed `EXT-01`/`EXT-03`/`EXT-04` inside Core and `EXT-02` gateway adapter inside Payment instead of adding new microservices | Preserves the mandatory three-service constraint (`ARC-02`) while delivering all `EXT-01`–`EXT-05` features |

### 1.4 Quality attribute scenarios

The scenarios below translate non-functional requirements from [Software Requirements](requirement.md) (§6–§10) into testable architectural drivers following the SEI 6-part Quality Attribute Scenario model (`Source`, `Stimulus`, `Artifact`, `Environment`, `Response`, `Response Measure`), prioritized with an ATAM-style `(Importance, Difficulty)` rating (`H` = High, `M` = Medium, `L` = Low). Each scenario isolates **one stimulus and one measurable response**, traces forward to planned tactics, and maps to its verification mechanism.

**Baseline measurement & environment conventions:** Unless noted otherwise, runtime scenarios are evaluated against the Docker Compose local deployment seeded with sample cinema/showtime data (`OPS-04`). Targets marked *proposed baseline* (such as polling cadence, concurrency profile, and outbox retry bounds) are initial architectural targets to be finalized and measured during implementation rather than pre-existing test results.

| ID | Quality Attribute | Priority (Imp, Diff) | Source & Stimulus | Artifact & Environment | Response & Measurable Target | Planned Tactic → Section | Verified by |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `QAS-01` | Performance (Latency) | (H, M) | `Guest`/`Customer` requests paginated movie or showtime listing (`pageSize ≤ 100`) | `Core` list API + `Core DB` on seeded Docker Compose local dataset (`p95` under single-client & `EXT-05` `k6` concurrent load) | Returns filtered page without N+1 queries; **`p95 < 200 ms`** (`PERF-06`, `EXT-05`) | Indexing, pagination, N+1 avoidance, Knex pool, compression → `4.2`, `10.1` | Supertest timing, `EXPLAIN ANALYZE`, `k6` (`EXT-05`) |
| `QAS-02` | Performance (Latency) | (H, M) | Client fetches seat availability map for an active showtime | `Core` seat-status API + `Core DB` on seeded Docker Compose local dataset (`p95` under `EXT-05` `k6` concurrent load) | Reads indexed per-showtime seat state cleanly; **`p95 < 100 ms`** (`PERF-07`, `EXT-05`) | `showtime_id` index, lean DTO query, Knex pool → `4.2`, `10.1` | Supertest timing, `EXPLAIN ANALYZE`, `k6` (`EXT-05`) |
| `QAS-03` | Performance (Freshness) | (H, M) | User A holds, books, or releases seats while User B is viewing the same showtime seat map | `SPA` ↔ `Core` WebSocket (`EXT-01`) + fallback polling on Docker Compose local | User B's seat map reflects the authoritative state change in real time via WebSocket (**proposed baseline: `≤ 1 s` push; `≤ 5 s` under REST fallback**) without granting client-side holds (`BR-02`, `EXT-01`) | WebSocket broadcast + bounded TanStack Query fallback (`AD-05`) → `6.4`, `10.1` | Playwright multi-context E2E test for a change during subscription and resync after a version gap or disconnect |
| `QAS-04` | Performance (Payload) | (M, L) | Uncached visitor loads initial SPA entry route | `Web` production build (`dist/`) served over HTTPS/local Nginx | Route-level code splitting excludes admin/secondary routes from initial chunk; **initial JS bundle `≤ 250 KB` gzip** (`PERF-03`) | React Router `lazy()` route splitting → `7.3`, `10.1` | Vite build bundle report (`dist/` size check in CI) |
| `QAS-05` | Performance (UI) | (M, M) | Uncached desktop client opens homepage | Built `SPA` + seeded `Core` on desktop profile | Cached queries, lazy-loaded `2:3` posters with fixed dimensions avoid layout shift; **Lighthouse Performance score `≥ 80`** (`PERF-08`) | TanStack Query cache, `loading="lazy"`, fixed poster dimensions → `7.3`, `10.1` | Lighthouse desktop audit report |
| `QAS-06` | Security (Authentication) | (H, L) | External client sends tampered payload, expired JWT (`> 15 min`), or `alg: none` token to protected route | `Core` auth middleware on any environment | Signature, `iss`, `aud`, `exp`, and algorithm allowlist validation fails immediately; **returns HTTP `401` with `0` state change** (`SEC-01`) | `jose` verification + in-memory access token → `8.2`, `8.3` | Vitest + Supertest security tests (`SEC-01`) |
| `QAS-07` | Security (Session Integrity) | (H, H) | Attacker replays a previously rotated refresh token cookie | `Core` `/auth/refresh` + `Core DB` token family store on any environment | Reuse detection invalidates the entire token family; **returns HTTP `401` and revokes all active sessions in that family** (`SEC-02`) | Hashed refresh token rotation + family tracking → `6.1`, `8.3` | Vitest + Supertest reuse-detection tests (`SEC-02`) |
| `QAS-08` | Security (CSRF / CORS) | (H, M) | Cross-site form or script from an untrusted `Origin` calls `/auth/refresh` or `/auth/logout` with credentials | `Core` CORS & `Origin` validation middleware on any environment | Wildcard `*` is never used with credentials; untrusted `Origin` is rejected; **returns HTTP `403`** (`SEC-05`) | Strict `Origin` check + explicit CORS allowlist → `8.2`, `8.3` | Supertest cross-origin & CSRF checks (`SEC-05`) |
| `QAS-09` | Security (Authorization / IDOR) | (H, M) | `Customer` invokes an admin route, OR user/Manager requests another user's private booking or an out-of-cluster resource | `Core` `authorize`, `scopeToCinema`, and ownership guards on any environment | Role violation returns **HTTP `403`**; accessing another user's private resource or a resource outside assigned cinema cluster returns **HTTP `404`** (`SEC-03`, `BR-70`, `BR-92`) | Server-side `authorize`, `scopeToCinema`, ownership/code check → `2.3`, `8.4` | Supertest role/scope/IDOR matrix (`SEC-03`) |
| `QAS-10` | Security (Injection / XSS) | (H, M) | Attacker submits `' OR 1=1 --` in `q`/`sort` or `<script>` in movie title / booker name | `Core` repositories, `zod` validators, `SPA` JSX, SSR share HTML, and `Notification` email templates | Inputs are validated (`zod`), bound via Knex parameters, sorted via allowlist, and HTML-escaped; **`0` SQL syntax errors and `0` unescaped script executions** (`SEC-04`) | Knex bindings, sort allowlist, `zod`, JSX/HTML escaping → `5.2`, `8.4` | Supertest SQLi/XSS cases + template escape unit tests (`SEC-04`) |
| `QAS-11` | Security (S2S Auth & Replay) | (H, H) | Untrusted caller sends invalid API key, wrong-`aud`/expired (`> 60 s`) Ed25519 service token, or invalid/stale (`> 5 min`) HMAC webhook | `Core`, `Payment`, and `Notification` internal S2S endpoints | Constant-time API key, Ed25519 claim check, or HMAC timestamp/event check rejects request before deduplication; **returns HTTP `401`** (`SEC-07`) | Constant-time API key, Ed25519 (`60 s`), HMAC (`≤ 5 min`) → `5.3`, `8.2` | Vitest unit tests + Supertest S2S/webhook tests (`SEC-07`) |
| `QAS-12` | Security (DoS & Hold Abuse) | (H, M) | Client floods `login`/`lookup`/`hold`/`check-in`, sends oversized body, requests `pageSize > 100`, or attempts excessive seat holds per session/IP | Express rate-limit/body middleware + `Core` hold quota + PostgreSQL on any environment | Rate-limited routes return **HTTP `429`**; oversized payload returns **HTTP `413`**; `pageSize > 100` returns **`400`/`422`**; DB `statement_timeout` & outbound timeouts bound resource usage; hold-abuse guard blocks excessive active holds (`SEC-06`, `BR-03`) | Global & per-route rate limit, body limit, hold cap, DB/HTTP timeouts → `8.4`, `9.4` | Supertest burst/payload tests (`SEC-06`) + hold-abuse tests |
| `QAS-13` | Security (Data Exposure & Secrets) | (H, L) | Client inspects auth/lookup DTOs, triggers an unhandled `500` error, or scans SPA `dist/` and Git/logs | All Express services, `SPA` `dist/` bundle, and CI repository scan | DTO allowlists omit `password_hash`/`token_hash`; guest lookup masks PII; `500` omits stack trace/DB errors; personal routes return `Cache-Control: no-store`; Helmet headers active; **`0` secrets in `dist/`, logs, or Git history** (`SEC-08`, `SEC-09`) | DTO allowlist, PII masking, Helmet, centralized error handler, log redaction → `8.4`, `9.4` | Supertest response/500 inspection, `dist/` grep, `npm audit` in CI |
| `QAS-14` | Concurrency (Seat Contention) | (H, H) | Two users concurrently request to hold the same available seat or Couple pair | `Core` reservation transaction + `Core DB` on Docker Compose / test DB | Serialized lock ordering (`Showtime → Booking/Reservation → ShowtimeSeat`) + unique seat-ownership constraint ensures **exactly `1` winner and `0` double-holds** (`BR-61`, `AD-02`) | Deterministic lock ordering + DB unique constraint → `4.3` | Concurrent Supertest / DB race tests (`BR-61`) |
| `QAS-15` | Concurrency & Consistency (Expiry Race) | (H, H) | A payment confirmation waits on a Core row lock across hold expiry or the scheduled start | Core evaluates PostgreSQL `clock_timestamp()` after obtaining the required row locks at the guarded state change | For a still-pending booking with an expired hold or a showtime past its cutoff or outside `on_sale`, expire the booking, issue zero tickets, and record one reversal obligation for the unused successful payment (`BR-78`, `BR-80`) | Post-lock Core DB time check (§4.3, §6.2) | Integration tests hold a conflicting lock across each cutoff and replay the result event |
| `QAS-16` | Reliability (Crash Recovery) | (H, H) | Service crashes right after local DB commit or REST/SMTP delivery times out | `Core`, `Payment`, `Notification` outbox/inbox tables across service restart on Docker Compose | Outbox worker retries with bounded backoff (**proposed baseline: exponential backoff up to bounded retry budget before operational alert**); **`0` duplicate tickets and `0` lost payment/refund/email obligations across restarts** (`AD-04`) | Durable local Outbox/Inbox + sender-scoped idempotency → `5.4` | Fault-injection tests for an unknown gateway outcome, a reclaimed lease, and an SMTP acknowledgement loss (`AD-04`) |
| `QAS-17` | Maintainability (API Contract) | (M, L) | Developer modifies a shared `zod` 4 request/response schema without updating generated API docs | Monorepo `packages/shared` + 3 Express services in GitHub Actions PR CI | Automated OpenAPI 3.1 generation detects schema drift before merge; **`0` undocumented endpoint/schema mismatches** (`ARC-05`, `OPS-03`) | `zod` 4 → `zod-to-openapi` + CI drift check (`Redocly CLI`) → `5.2`, `7.1` | GitHub Actions OpenAPI drift check on PR |
| `QAS-18` | Operability (Startup & Health) | (M, L) | Service starts with missing/invalid required env vars, or orchestrator probes readiness | `Core`, `Payment`, `Notification` startup bootstrap and `/health` endpoint | Missing/invalid env causes **fail-fast exit (`code ≠ 0`) before listening**; healthy services respond `200` on `/health` verifying DB reachability (`OPS-01`) | Startup `zod` env validation + `/health` readiness check → `9.4` | Startup failure unit/container test + Compose `healthcheck` |
| `QAS-19` | Observability (Tracing) | (M, M) | Multi-service checkout flow executes across `SPA → Core → Payment → Notification` | `pino` / `pino-http` JSON logs across all 3 Express services | Single propagated `requestId` correlates log entries across all 3 services and outbox work; **`0` logged passwords, tokens, or API keys** (`OPS-02`, `SEC-09`) | `requestId` propagation middleware + `pino` redaction → `9.4` | Integration log inspection across services |
| `QAS-20` | Deployability (Local & CI) | (M, L) | Clean machine runs `docker compose up`, or developer opens a Pull Request | Full Docker Compose stack (`web`, 3 services, 3 DBs, `mailpit`) & GitHub Actions | `docker compose up` initializes 3 isolated DBs, runs migrations/seeds (5 roles), and passes `/health` with **`0` manual DB edits**; PR CI runs full test suite (`OPS-04`, `QA-07`) | Automated init/migration/seed containers + PR CI workflow → `9.1`, `9.3` | Clean `docker compose up` + Playwright E2E + PR CI logs |
| `QAS-21` | Testability (Modularity) | (M, M) | Developer runs unit, integration, component, and E2E suites without cross-DB coupling | `packages/shared`, MVC service layers, `apps/web`, and isolated test DBs | Pure rules run without DB; repositories/services test against isolated test PostgreSQL DBs with peer-service/provider stubs; **`≥ 8` unit cases/module, `≥ 2` RTL components, `5` E2E flows, `≥ 60%` backend coverage** (`QA-01`–`QA-06`) | Shared pure domain module + MVC repository separation → `7.1`, `7.2`, `10.3` | Vitest, Supertest, RTL, Playwright, CI coverage report |
| `QAS-22` | Security (OAuth / CSRF `EXT-04`) | (H, M) | Attacker submits tampered/replayed OAuth `state`/`nonce` or unverified external email to Google OAuth callback | `Core` OAuth callback endpoint (`EXT-04`) on any environment | Callback rejects invalid `state`/`nonce` or unverified email claim before issuing JWT or refresh cookie; **returns `401`/`403` with `0` session issued** (`EXT-04`, `SEC-01`, `SEC-05`) | Server-side OAuth `state`/`nonce` validation + verified email check → `6.1`, `8.3` | Supertest OAuth callback security tests (`EXT-04`) |
| `QAS-23` | Security & Availability (LLM Assistant `EXT-03`) | (M, M) | Caller floods LLM assistant, submits prompt-injection input, or external LLM provider times out | `Core` assistant module (`EXT-03`) + external LLM provider | Rate limit returns **`429`**; prompt-injection yields **`0` leaked PII, private bookings, or `LLM_API_KEY`**; provider timeout degrades gracefully without blocking movie discovery/booking (`EXT-03`, `SEC-06`, `SEC-08`) | Dedicated rate limit, public-DTO grounding, server-only API key, bounded timeout → `8.4`, `9.4` | Supertest rate-limit/prompt-injection/mock-timeout tests (`EXT-03`) |

*Scope note on UI/accessibility requirements (`UI-01`–`UI-06`):* Responsive layouts (`360/768/1280 px`), WCAG AA contrast, keyboard navigation, and Vietnamese `Intl` formatting are non-architectural presentation concerns handled at the UI/component layer rather than as structural quality-attribute drivers; they are tracked via Section `7.3` and Section `12.1`.

### 1.5 Architectural verification scenarios (+1 view)

Rather than duplicating full use-case diagrams or user stories from [Use Case Analysis](use-cases.md), the seven cross-cutting scenarios below serve as the **"+1" Scenarios view** to verify that the architecture handles all five mandatory workflows (`UC-01`–`UC-05`), session security, reporting, and key failure branches end-to-end.

| Scenario ID | Workflow & Source UC | Actors & Collaborators | Related QAS | Architectural Stress & Failure Branches Verified | Pass Criteria & Test Evidence | Covering Sections |
| --- | --- | --- | --- | --- | --- | --- |
| `AVS-01` | Customer registration & email verification (`UC-02`) | `Guest` → `SPA` → `Core` → `Notification` → `Mailpit` | `QAS-10`, `QAS-11`, `QAS-13`, `QAS-16`, `QAS-18`, `QAS-19` | Core-mediated orchestration (`AD-01`), durable outbox dispatch to `Notification` when Mailpit/SMTP stalls or restarts, HTML escaping in emails, and no leaked verification proofs/secrets | Unverified user cannot sign in; email arrives in Mailpit after restart/retry with one logical verification job; `0` secrets/proofs in DTOs or logs (`E2E-UC-02` Playwright + `SEC-04`/`SEC-08` Supertest) | [Interface catalog](#51-interface-catalog), [Outbox/Inbox](#54-delivery-guarantees), [Account lifecycle](#61-account-registration-email-verification-and-session-lifecycle), [Security controls](#82-security-control-allocation-sec-01sec-09) |
| `AVS-02` | Customer booking, live seat sync, payment & QR delivery (`UC-03`, `UC-10`–`UC-13`, `EXT-01`, `EXT-02`) | `Customer` → `SPA` → `Core` ↔ `Payment` ↔ `Real Payment Gateway (EXT-02)` → `Notification` → `Mailpit` | `QAS-01`–`QAS-05`, `QAS-10`–`QAS-12`, `QAS-14`–`QAS-17`, `QAS-19`, `QAS-21` | **Happy path & edge branches:** SPA renders `SCR-BKG-04` and calls Core only (`AD-01`, no browser→Payment CORS); WebSocket seat sync (`EXT-01`) + polling fallback (`AD-05`); FE Flux draft vs. server lock (`BR-84`); couple/isolated-seat rules; Core serialized commit (`BR-80`); simulated or `EXT-02` real gateway checkout + verified IPN. **Failure branches:** (1) payment declined/timed out or browser redirect without verified IPN leaves booking `pending` for valid retry without extending hold; (2) late HMAC webhook after hold expiry/start (`QAS-15`) expires booking and triggers `reversal` once; (3) `Notification` outage at confirmation (`AD-08`) keeps booking `confirmed` & `1 Ticket/1 QR` per Couple pair valid while outbox retries email | Exactly `1` winner on competing hold; `0` tickets issued on failed/late payment or unverified gateway return URL; `reversal` recorded once for unusable success; one issuance per ticket, with the same QR identifiers if `Notification` resubmits the email after recovery (`E2E-UC-03` Playwright + concurrency/fault-injection Supertest) | [Core transactions](#43-cinema-transactions-in-core), [S2S security](#53-server-to-server-security-contract-sec-07), [Booking flow](#62-reservation-payment-and-ticket-delivery), [Seat sync & rules](#64-seat-synchronization-and-isolated-seat--couple-seat-concurrency), [Frontend](#73-frontend-architecture--routes-components-flux-and-state-placement) |
| `AVS-03` | Guest checkout, masked lookup & policy cancellation (`UC-04`, `UC-14`, `UC-15`) | `Guest` → `SPA` → `Core` ↔ `Payment` | `QAS-09`–`QAS-13`, `QAS-16`, `QAS-19` | No-account checkout, unpredictable `booking_code` lookup with PII masking (`SEC-08`) & rate limiting (`SEC-06`), whole-booking cancellation before start, and simulated/gateway `refund` decoupled from `Booking` state (`AD-08`) | Wrong code reveals no booking data; lookup masks PII; eligible cancellation invalidates tickets, releases seats (including Couple pairs), and records `1` `refund` obligation (`required → completed`) even if `Payment` retries later (`E2E-UC-04` Playwright + `SEC-06`/`SEC-08` Supertest) | [State alignment](#32-canonical-state-machine-alignment), [Outbox/Inbox](#54-delivery-guarantees), [Lookup & cancel](#63-lookup-cancellation-compensation-and-check-in), [Security controls](#82-security-control-allocation-sec-01sec-09) |
| `AVS-04` | Session lifecycle, Google OAuth, token rotation & reuse detection (`UC-08`, `EXT-04`) | `Customer`/`Staff`/`Manager`/`Admin` → `SPA` ↔ `Core` ↔ `Google Identity Provider (EXT-04)` | `QAS-04`, `QAS-06`–`QAS-08`, `QAS-12`, `QAS-13`, `QAS-22` | Password login & Google OAuth (`EXT-04`) `state`/`nonce` validation; memory-only 15-minute access token (`localStorage` unused); hashed `SameSite=Strict` refresh cookie (`AD-06` domain compatibility); `Origin` check on `/auth/refresh` & `/auth/logout`; rotation & token-family revocation on replay | Tampered/expired/`alg: none` JWT → `401`; replayed refresh token → `401` and entire token family revoked; untrusted `Origin` or invalid OAuth `state` → `403`/`401` (`SEC-01`/`SEC-02`/`SEC-05`/`EXT-04` Vitest + Supertest) | [Session lifecycle](#61-account-registration-email-verification-and-session-lifecycle), [Frontend state](#73-frontend-architecture--routes-components-flux-and-state-placement), [Token lifecycle](#83-token-lifecycle-and-csrfcors-controls-sec-01-sec-02-sec-05), [Cloud topology](#92-cloud-topology-and-samesitestrict-compatibility) |
| `AVS-05` | Showtime operation & cancellation vs. QR check-in contention (`UC-05`, `UC-19`, `UC-22`) | `Manager` / `Staff` → `SPA` → `Core` | `QAS-09`, `QAS-12`, `QAS-14`, `QAS-15` | `scopeToCinema` & HTTP `404` out-of-cluster enforcement (`BR-92`), showtime lifecycle (`draft → on_sale → started → completed`), Core DB clock cutoff even while `on_sale`, and serialized cancellation vs. QR check-in (including 1 QR Couple pair admission) | Out-of-cluster access returns `404`; `Admin` check-in denied (`403`); check-in at/after start denied; concurrent cancel + check-in yields at most `1` winner, never both (`E2E-UC-05` Playwright + concurrency Supertest) | [Authz boundaries](#23-service-responsibilities-exclusions-and-core-authorization-boundaries), [Core transactions](#43-cinema-transactions-in-core), [Check-in flow](#63-lookup-cancellation-compensation-and-check-in), [Authz matrix](#84-authorization-matrix-scopetocinema-and-stride-threat-model-sec-03-sec-04-sec-06sec-09) |
| `AVS-06` | System setup, seat-map modeling, room overlap & price-lock immutability (`UC-01`, `UC-16`–`UC-19`) | `Admin` → `SPA` → `Core` | `QAS-09`, `QAS-10`, `QAS-17`, `QAS-18`, `QAS-20`, `QAS-21` | Clean `docker compose up` bootstrap, seat-map editor modeling Regular/VIP/Couple units & aisle segments, room-time overlap rejection (`BR-57`), and editing price tables/combos after bookings exist without mutating locked booking snapshots (`BR-24`, `BR-84`) | Clean Compose starts & seeds without manual edits; non-Admin setup denied (`403`); overlapping room showtimes rejected; existing bookings keep locked unit prices after price-table edits (`E2E-UC-01` Playwright + integration tests) | [Core transactions](#43-cinema-transactions-in-core), [Seat & couple rules](#64-seat-synchronization-and-isolated-seat--couple-seat-concurrency), [Local Compose](#91-local-environment-docker-compose), [Testing](#103-architecture-level-testing-strategy-qa-01qa-07) |
| `AVS-07` | Revenue, ticket sales & occupancy reporting (`FR-18`, `UC-23`) | Manager / Admin → SPA → Core | `QAS-01`, `QAS-09` | Core filters by authorized cluster, movie and local showtime date. It aggregates locked booking totals, verified cancellation refunds, Tickets and physical seat rows in Core DB (`BR-94`–`BR-97`). | Out-of-scope Manager cinema filter returns `404`. Verify local midnight, pending vs. completed refunds, one Couple Ticket/two seats, and weighted occupancy (`FR-18` Supertest, `EXPLAIN ANALYZE`). | [Report calculation](#65-operational-report-calculation), [Authorization](#84-authorization-matrix-scopetocinema-and-stride-threat-model-sec-03-sec-04-sec-06sec-09) |
| `AVS-08` | LLM virtual assistant discovery guidance (`UC-24`, `EXT-03`) | `All roles` → `SPA` → `Core` ↔ `External LLM Service (EXT-03)` | `QAS-10`, `QAS-12`, `QAS-13`, `QAS-19`, `QAS-23` | `Core`-hosted assistant module grounds prompts strictly on public movie/showtime DTOs, applies dedicated rate limiting and prompt sanitization, keeps `LLM_API_KEY` server-only, and isolates LLM failures from core discovery/booking | Rate-limit burst → `429`; prompt injection exposes `0` PII/private records/secrets; provider timeout returns safe fallback message without degrading `SCR-PUB-*` or booking (`EXT-03` Supertest) | [Authz boundaries](#23-service-responsibilities-exclusions-and-core-authorization-boundaries), [Security controls](#82-security-control-allocation-sec-01sec-09), [Observability](#94-observability-ci-and-cross-cutting-concerns) |

*Bidirectional QAS coverage check:* Every scenario in §1.4 (`QAS-01`–`QAS-23`) is exercised by at least one verification scenario above (`AVS-01`–`AVS-08`).

## 2. System context and service boundaries

### 2.1 C4 Level 1 — System Context Diagram

- **Scope:** Whole-system business context covering online discovery, public link sharing, seat selection, booking/payment, QR ticketing, venue operations, and reporting. Cloud hosting platforms (Vercel, Render, DigitalOcean) belong to Deployment (§9), and `EXT-05` (`k6`) is an offline/QA load-testing tool covered in §10.
- **Version / Date:** `v1.2 — 2026-12-11`
- **Legend:** Diagram colors follow C4 conventions (`#08427b` Person, `#1168bd` Software System, `#8a8a8a` External System). Solid arrows (`──▶`) denote **mandatory baseline** interactions; dashed arrows (`-.▶` / `Extension: EXT-*`) denote **in-scope extension integrations (`EXT-02`–`EXT-04`)** which can be omitted cleanly if disabled in configuration.

```mermaid
---
config:
  layout: dagre
title: System Context diagram — Cinema Ticket Booking System
---
flowchart TB
    %% Personas
    GUEST(["Guest<br/>[Person]<br/>Unauthenticated visitor or<br/>shared-link recipient"])
    CUSTOMER(["Customer<br/>[Person]<br/>Registered, email-verified account"])
    STAFF(["Staff<br/>[Person]<br/>Employee of an assigned cinema cluster"])
    MANAGER(["Manager<br/>[Person]<br/>Manager of an assigned cinema cluster"])
    ADMIN(["Admin<br/>[Person]<br/>System-wide administrator"])

    %% Software System
    SYS["Cinema Ticket Booking System<br/>[Software System]<br/>Showtime discovery, seat selection, booking &amp; payment,<br/>QR e-tickets, cinema operations, reporting, and public share pages"]

    %% External Systems
    EMAIL["Email Delivery System<br/>[External System]<br/>Transactional email service"]
    CRAWLER["Social Platform Crawler<br/>[External System]<br/>Facebook &amp; Zalo link-preview bots"]
    GOOGLE["Google Identity Provider<br/>[External System · Extension: EXT-04]<br/>OAuth / OIDC authentication"]
    PGW["Payment Gateway<br/>[External System · Extension: EXT-02]<br/>Online payment &amp; refund processing"]
    LLM["External LLM Service<br/>[External System · Extension: EXT-03]<br/>AI virtual assistant provider"]

    %% User -> System Relationships
    GUEST -->|"Browse showtimes, view shared links,<br/>book/cancel as guest, register, ask AI assistant"| SYS
    CUSTOMER -->|"Book &amp; cancel tickets, manage profile,<br/>view history, ask AI assistant"| SYS
    STAFF -->|"View audience list, check in QR tickets"| SYS
    MANAGER -->|"Manage cluster showtimes, view bookings<br/>&amp; reports, check in tickets"| SYS
    ADMIN -->|"Configure cinemas, movies, pricing,<br/>users, and view global reports"| SYS

    %% External System Relationships
    CRAWLER -->|"Fetch public share pages &amp; Open Graph metadata"| SYS
    SYS -->|"Send verification, invitation, booking OTP and e-ticket emails"| EMAIL
    EMAIL -->|"Deliver e-tickets, verification and booking OTP emails"| GUEST & CUSTOMER
    EMAIL -->|"Deliver operational invitations"| STAFF & MANAGER & ADMIN

    CUSTOMER -.->|"Authenticate via Google account"| GOOGLE
    SYS -.->|"Exchange code &amp; verify ID token [OIDC]"| GOOGLE
    SYS -.->|"Create payment &amp; refund transactions"| PGW
    PGW -.->|"Send signed IPN / webhook result"| SYS
    SYS -.->|"Send public movie/showtime prompts (no PII)"| LLM

    %% Standard C4 Legend
    subgraph LEGEND["Legend"]
        direction LR
        LP(["Person"])
        LS["Software System"]
        LE["External System"]
    end

    classDef person fill:#08427b,stroke:#052e56,color:#ffffff
    classDef system fill:#1168bd,stroke:#0b4884,color:#ffffff
    classDef external fill:#8a8a8a,stroke:#5f5f5f,color:#ffffff

    class GUEST,CUSTOMER,STAFF,MANAGER,ADMIN,LP person
    class SYS,LS system
    class EMAIL,CRAWLER,GOOGLE,PGW,LLM,LE external
```

| Element | Kind | Classification | Context Responsibility & Notes |
| --- | --- | --- | --- |
| **Cinema Ticket Booking System** | Software System | Mandatory | Central platform for discovery, public sharing SSR pages (`ARC-01`), seat booking, payment, QR e-tickets, cinema operations, and reporting |
| **Guest** | Person | Mandatory | Unauthenticated visitor or shared-link recipient browsing showtimes, opening public share links, asking the AI assistant, booking/cancelling via booking code, or registering for a Customer account |
| **Customer** | Person | Mandatory | Verified account holder managing profile/history, booking with prefill, asking the AI assistant, and signing in via credentials or Google (`EXT-04`) |
| **Staff** | Person | Mandatory | Cinema employee viewing audience lists and checking in QR tickets within one assigned cinema cluster |
| **Manager** | Person | Mandatory | Cluster manager managing showtimes, viewing cluster bookings/reports, and checking in QR tickets within one assigned cluster |
| **Admin** | Person | Mandatory | System-wide administrator configuring venues, rooms, seat maps, catalog, pricing, showtimes, users, and global reports |
| **Email Delivery System** | External System | Mandatory | Delivers verification links, operational invitations, booking OTPs and QR e-tickets. Mailpit simulates SMTP in dev/demo. |
| **Social Platform Crawler** | External System | Mandatory | Social preview bots (e.g., Facebook, Zalo) fetching escaped Open Graph SSR HTML from public sharing pages (`ARC-01`) |
| **Google Identity Provider** | External System | Extension (`EXT-04`) | External OAuth2/OIDC provider authenticating Customers via browser redirect and authorization-code / ID-token verification |
| **Payment Gateway** | External System | Extension (`EXT-02`) | External sandbox/real payment gateway processing transactions/refunds and sending signed IPN/webhooks; internal simulated payment remains default and gateway mode is switched via configuration |
| **External LLM Service** | External System | Extension (`EXT-03`) | External LLM API receiving only public movie/showtime context (`0` PII or secrets) to answer discovery questions |

### 2.2 C4 Level 2 — Container Diagram

- **Scope:** Internal runtime containers (`React SPA`, `Core`, `Payment`, `Notification`, and three isolated PostgreSQL databases) plus their external integrations matching §2.1.
- **Version / Date:** `v1.2 — 2026-12-11`
- **Legend:** Diagram colors follow C4 conventions (`#08427b` Person, `#438dd5` Container, `#8a8a8a` External System). Solid arrows denote logical runtime interfaces; the dashed boundary encloses the containers owned by the Cinema Ticket Booking System.

```mermaid
---
config:
  layout: dagre
title: Container diagram — Cinema Ticket Booking System
---
flowchart TB
    %% Persons (Consistent with Level 1)
    GUEST(["Guest<br/>[Person]<br/>Unauthenticated visitor or<br/>shared-link recipient"])
    CUSTOMER(["Customer<br/>[Person]<br/>Registered, email-verified account"])
    STAFF(["Staff<br/>[Person]<br/>Employee of an assigned cinema cluster"])
    MANAGER(["Manager<br/>[Person]<br/>Manager of an assigned cinema cluster"])
    ADMIN(["Admin<br/>[Person]<br/>System-wide administrator"])

    %% Software System Boundary
    subgraph SYS["Cinema Ticket Booking System [Software System]"]
        SPA["React SPA<br/>[Container: React 19, Vite, JavaScript]<br/>Customer booking UI, live seat map,<br/>operations &amp; admin dashboard"]
        CORE["Core Service<br/>[Container: Node.js 22, Express 5]<br/>Auth, showtimes, seat holds, bookings,<br/>QR check-in, reporting &amp; SSR share pages"]
        PAY["Payment Service<br/>[Container: Node.js 22, Express 5]<br/>Payment orchestration, gateway adapter,<br/>refunds &amp; IPN webhook handling"]
        NOTIFY["Notification Service<br/>[Container: Node.js 22, Express 5]<br/>Email rendering, QR generation &amp; delivery retry"]

        CDB[("Core Database<br/>[Container: PostgreSQL 17]<br/>Users, venues, showtimes,<br/>bookings, tickets &amp; outbox")]
        PDB[("Payment Database<br/>[Container: PostgreSQL 17]<br/>Payment attempts, gateway refs,<br/>refunds &amp; outbox")]
        NDB[("Notification Database<br/>[Container: PostgreSQL 17]<br/>Email jobs, ticket snapshots<br/>&amp; delivery logs")]
    end

    %% External Systems (Consistent with Level 1)
    EMAIL["Email Delivery System<br/>[External System]<br/>Transactional email service"]
    CRAWLER["Social Platform Crawler<br/>[External System]<br/>Facebook &amp; Zalo link-preview bots"]
    GOOGLE["Google Identity Provider<br/>[External System]<br/>OAuth / OIDC authentication (Extension: EXT-04)"]
    PGW["Payment Gateway<br/>[External System]<br/>Online payment &amp; refund processing (Extension: EXT-02)"]
    LLM["External LLM Service<br/>[External System]<br/>AI virtual assistant provider (Extension: EXT-03)"]

    %% Persons -> Containers
    GUEST -->|"Browse, book/cancel by code,<br/>register, ask AI [HTTPS]"| SPA
    GUEST -->|"Open shared link [HTTPS]"| CORE
    CUSTOMER -->|"Book &amp; cancel, profile, history, ask AI [HTTPS]"| SPA
    STAFF & MANAGER & ADMIN -->|"Check-in, showtimes, config, reports [HTTPS]"| SPA
    CUSTOMER -->|"Authenticate via Google account [HTTPS]"| GOOGLE

    %% SPA <-> Core
    SPA -->|"Makes API calls [HTTPS, REST/JSON]"| CORE
    CORE -->|"Pushes live seat updates [WSS]"| SPA

    %% Service-to-service
    CORE -->|"Creates payment &amp; refund requests [HTTPS, REST/JSON]"| PAY
    PAY -->|"Sends payment result events [HTTPS, Webhook]"| CORE
    CORE -->|"Submits email delivery jobs [HTTPS, REST/JSON]"| NOTIFY

    %% Containers -> Databases
    CORE -->|"Reads from and writes to [SQL/TCP]"| CDB
    PAY -->|"Reads from and writes to [SQL/TCP]"| PDB
    NOTIFY -->|"Reads from and writes to [SQL/TCP]"| NDB

    %% Containers <-> External Systems
    CRAWLER -->|"Fetches SSR share pages &amp; Open Graph tags [HTTPS]"| CORE
    NOTIFY -->|"Sends verification, e-ticket &amp; reset emails [SMTP]"| EMAIL
    EMAIL -->|"Delivers e-tickets, verification &amp; reset emails"| GUEST & CUSTOMER
    EMAIL -->|"Delivers operational invitations"| STAFF & MANAGER & ADMIN
    CORE -->|"Exchanges auth code &amp; verifies ID token [HTTPS, OIDC]"| GOOGLE
    CORE -->|"Sends public movie/showtime prompts [HTTPS, REST/JSON]"| LLM
    PAY -->|"Creates charges &amp; refunds [HTTPS, REST/JSON]"| PGW
    PGW -->|"Sends signed payment webhooks [HTTPS, Webhook]"| PAY

    %% Standard C4 Legend
    subgraph LEGEND["Legend"]
        direction LR
        LP(["Person"])
        LC["Container (Application / Service)"]
        LD[("Container (Database)")]
        LE["External System"]
    end

    classDef person fill:#08427b,stroke:#052e56,color:#ffffff
    classDef container fill:#438dd5,stroke:#2e6295,color:#ffffff
    classDef external fill:#8a8a8a,stroke:#5f5f5f,color:#ffffff

    style SYS fill:#f8fafc,stroke:#64748b,stroke-dasharray: 5 5,color:#0f172a

    class GUEST,CUSTOMER,STAFF,MANAGER,ADMIN,LP person
    class SPA,CORE,PAY,NOTIFY,CDB,PDB,NDB,LC,LD container
    class EMAIL,CRAWLER,GOOGLE,PGW,LLM,LE external
```

| Container | Technology Stack | Architectural Role |
| --- | --- | --- |
| **React SPA** | React 19, Vite, React Router 8 (Data Router), TanStack Query 5, Tailwind CSS 4, shadcn/ui, Recharts | Client-rendered SPA covering public discovery, booking, simulated & gateway checkout UI (`SCR-BKG-04`), WebSocket seat sync (`EXT-01`), assistant drawer (`EXT-03`), and role-scoped operational/admin UI |
| **Core Service** | Node.js 22 LTS+, Express 5 (ESM, MVC), `zod` 4, `jose`, `ws` | Primary business/auth API, transaction coordinator (`Core DB`), public sharing SSR route (`AD-09`), WebSocket seat broadcaster (`EXT-01`), Google OAuth (`EXT-04`), LLM orchestrator (`EXT-03`), in-process outbox relay and hold/cutoff expiry workers, and Swagger UI |
| **Payment Service** | Node.js 22 LTS+, Express 5 (ESM, MVC), `zod` 4 | Authoritative payment execution (default simulated mode and configurable `EXT-02` gateway adapter), IPN verification, refund/reversal handling, in-process outbox relay for HMAC result callbacks, and Swagger UI |
| **Notification Service** | Node.js 22 LTS+, Express 5 (ESM, MVC), Nodemailer, `qrcode` | Email job intake/deduplication, HTML template and QR rendering from Core-issued ticket data, SMTP delivery with in-process retry worker, and Swagger UI |
| **Core Database** | PostgreSQL 17, Knex 3 | Exclusive persistence for accounts/tokens, cinema/room/seat catalog, pricing, showtimes, per-showtime seats, reservations, bookings/snapshots, tickets, check-ins, and Core inbox/outbox |
| **Payment Database** | PostgreSQL 17, Knex 3 | Exclusive persistence for payment attempts, gateway references, compensation (`refund`/`reversal`) outcomes, and Payment inbox/outbox |
| **Notification Database** | PostgreSQL 17, Knex 3 | Exclusive persistence for email jobs, minimal ticket/recipient snapshots, SMTP delivery attempts, and request deduplication (`inbox`) |

Arrows represent logical interfaces, not permission to inspect another service's
database. Reply traffic is implicit. SMTP is an infrastructure interface; it
does not replace REST/JSON communication between application services. To preserve
the mandatory three-service Express boundary (`ARC-02`), WebSocket seat sync
(`EXT-01`), LLM assistant orchestration (`EXT-03`), Google OAuth (`EXT-04`), and
the public sharing SSR route (`AD-09`) run inside **Core**, while the real
payment gateway adapter (`EXT-02`) runs inside **Payment** (switchable via
environment configuration alongside the default simulated mode). When external
gateway mode (`EXT-02`) is active, browser checkout redirects and return URLs
are brokered between `SPA`, `Core`, and `Payment`, while authoritative booking
confirmation still depends strictly on signed IPN webhooks delivered to
`Payment` and verified result events sent to `Core`. Showtime status
transitions (`draft → on_sale → started → completed`) remain explicit authorized
Admin/Manager actions rather than automatic background transitions; scheduled
start time triggers pending-booking expiry (`BR-72`).

### 2.3 Service responsibilities, exclusions, and core authorization boundaries

| Component | Responsibilities | Exclusions |
| --- | --- | --- |
| SPA | Discovery, account and booking forms, live synchronized seat display (`EXT-01`), assistant drawer (`EXT-03`), role-appropriate operational UI, charts | No direct database access, service secrets, LLM keys, or authoritative seat/payment decisions |
| Core | Accounts/sessions & Google OAuth (`EXT-04`); cinema, movies, pricing, showtimes; holds/bookings & WebSocket sync (`EXT-01`); ticket identity; cancellation/check-in; scoped views/reports; public-grounded LLM assistant (`EXT-03`) | Cannot directly modify Payment or Notification storage |
| Payment | Simulated payment & external gateway adapter (`EXT-02`), stable attempt identifiers, authoritative outcomes, IPN verification, refund/reversal operations, result-event delivery | Cannot confirm bookings, issue admission rights, or reserve seats |
| Notification | Validated email jobs, template rendering, QR image rendering from Core-issued ticket data, SMTP submission, delivery-attempt tracking | Cannot mint ticket identities, decide booking confirmation, or change ticket validity |
| Email Delivery System (SMTP / Mailpit) | Simulated SMTP/mailbox in dev/demo (`Mailpit`) or configured SMTP in production | SMTP acceptance is not proof that a real customer has read an email |

Guest/Customer booking does not inherit operational roles. Manager is limited
to viewing bookings within the assigned cluster. Admin can view and cancel an
eligible whole booking system-wide under `BR-93`.
Staff/Manager check in tickets; Admin is not granted check-in or dedicated
audience-list permission by default. These restrictions apply inside Core even
if the SPA has hidden routes/buttons.

## 3. Logical view and domain alignment

This section bridges the conceptual analyses in [Domain Model](domain-model.md)
and [State Analysis](state-models.md) to the three-service SOA boundary (`ARC-02`,
`ARC-04`) without duplicating full class/state diagrams or prescribing SQL table
schemas (which belong to §4 and the subsequent Database Design deliverable).

### 3.1 Domain entity allocation across services

Each conceptual business entity is assigned to a single authoritative bounded
context matching `AD-02`, `AD-03`, and `AD-11`. Physical database tables, column
types, and internal foreign-key/index definitions are deferred to Database Design
in accordance with these boundaries.

```mermaid
---
config:
  layout: dagre
title: Bounded Context & Domain Entity Allocation
---
flowchart TB
    subgraph CORE_CTX["Core Domain (Local Transactional Boundary — AD-02)"]
        direction LR
        subgraph ID_PKG["Package: Identity &amp; Access"]
            ID_ENT["UserAccount (incl. OAuth EXT-04)<br/>Role<br/>RefreshTokenFamily"]
        end
        subgraph CAT_PKG["Package: Venue &amp; Catalog"]
            CAT_ENT["CinemaCluster · ScreeningRoom<br/>SeatMap · Seat<br/>Movie · Genre"]
        end
        subgraph PR_PKG["Package: Pricing &amp; Showtimes"]
            PR_ENT["PriceTable · ConcessionCombo<br/>Showtime · ShowtimeSeat"]
        end
        subgraph BKG_PKG["Package: Booking, Ticketing &amp; Admission"]
            BKG_ENT["SeatReservation · Booking (locked snapshot)<br/>SeatSelection · ConcessionSelection<br/>Ticket (1 QR / SeatSelection, incl. Couple)<br/>Check-in · Derived Report"]
        end

        CAT_ENT -->|"Assigns room, seats &amp; movie"| PR_ENT
        ID_ENT -->|"Customer ownership / Staff check-in"| BKG_ENT
        PR_ENT -->|"Showtime, seats &amp; prices"| BKG_ENT
    end

    subgraph PAY_CTX["Payment Domain (ARC-04)"]
        subgraph PAY_PKG["Package: Payment &amp; Compensation"]
            PAY_ENT["Payment (Attempt + EXT-02 Gateway Ref<br/>+ Compensation: refund / reversal)<br/>Inbox / Outbox"]
        end
    end

    subgraph NOTIFY_CTX["Notification Domain (ARC-04)"]
        subgraph NOTIF_PKG["Package: Email Delivery"]
            NOTIF_ENT["NotificationJob · DeliveryAttempt<br/>Inbox (Deduplication)"]
        end
    end

    BKG_ENT -.->|"Cross-context IDs only: booking_id,<br/>locked_total, operation_id"| PAY_ENT
    PAY_ENT -.->|"Verified outcome event:<br/>payment_id, status"| BKG_ENT
    BKG_ENT -.->|"Immutable ticket &amp; contact snapshot:<br/>booking_id, ticket QR, email"| NOTIF_ENT
    ID_ENT -.->|"Verification &amp; reset snapshot:<br/>user_id, email, proof"| NOTIF_ENT

    style CORE_CTX fill:#eff6ff,stroke:#2563eb,color:#0f172a
    style PAY_CTX fill:#f0fdf4,stroke:#16a34a,color:#0f172a
    style NOTIFY_CTX fill:#fefce8,stroke:#ca8a04,color:#0f172a
```

| Service Domain | Logical Sub-domain / Module | Owned Entities & Concepts | Domain Coupling & Boundary Rationale |
| --- | --- | --- | --- |
| **Core** | Identity & Access | `UserAccount` (with optional `EXT-04` Google OAuth linkage), `Role`, refresh-token family sessions | Keeps authentication, `authorize`, `scopeToCinema`, and session revocation centralized behind Core (`SEC-01`–`SEC-03`) |
| **Core** | Venue & Catalog | `CinemaCluster`, `ScreeningRoom`, `SeatMap`, `Seat`, `Movie`, `Genre` | Shared reference catalog read by discovery, SSR sharing (`AD-09`), and public-grounded LLM assistant (`EXT-03`) |
| **Core** | Pricing & Showtimes | `PriceTable`, `ConcessionCombo`, `Showtime`, `ShowtimeSeat` | `ShowtimeSeat` tracks per-showtime availability independently of physical `Seat` configuration (`BR-04`) |
| **Core** | Booking, Ticketing & Admission | `SeatReservation`, `Booking`, `SeatSelection`, `ConcessionSelection`, `Ticket` (**1 Ticket / 1 QR per `SeatSelection`**, including Couple pairs), `Check-in`, and derived `Report` views | Co-located inside Core's single transactional boundary (`AD-02`) so competing holds, price locking (`BR-84`), confirmation (`BR-80`), cancellation, and QR check-in serialize locally without distributed 2PC |
| **Payment** | Payment & Compensation | `Payment` (attempt outcome ledger, `EXT-02` gateway mode/references, and independent compensation ledger) | Isolated payment authority (`ARC-04`); Core retains only verified payment references/outcomes without touching Payment storage |
| **Notification** | Email Delivery | `NotificationJob`, `DeliveryAttempt` | Isolated delivery tracking using minimal immutable snapshots from Core; SMTP failures or retries never alter Core booking or ticket validity (`BR-66`) |

**Extension domain placement (`AD-11`):**
- **`EXT-01` (WebSocket sync):** Operates over `ShowtimeSeat` updates emitted by Core after local DB commits; never mutates holds outside Core transactions.
- **`EXT-02` (Real Payment Gateway):** Extends `Payment` with gateway provider/reference attributes inside `Payment`'s domain; `Payment` remains the sole ledger for payment attempts, IPN verification, and refunds/reversals.
- **`EXT-03` (LLM Virtual Assistant):** Reads strictly public `Venue & Catalog`, `Showtime`, and `PriceTable` DTOs inside Core; introduces no new authoritative business entities.
- **`EXT-04` (Google OAuth):** Extends `UserAccount` identity linkage inside Core; `Staff`/`Manager`/`Admin` operational roles remain governed by explicit Core cluster/role assignment.

### 3.2 Canonical state machine alignment

All services must enforce the exact states, transitions, and guards defined in
[State Analysis](state-models.md) (`SA-02`), without renaming states or merging
distinct lifecycle dimensions. Downstream Database Design translates these
canonical state sets into service-local enum/check constraints.

```mermaid
---
title: Canonical Composite State Machine (SA-02 Alignment)
---
stateDiagram-v2
    state "Core: Showtime Lifecycle" as SH {
        state "draft" as sh_draft
        state "on_sale" as sh_on_sale
        state "started" as sh_started
        state "completed" as sh_completed

        [*] --> sh_draft : SH-01 schedule
        sh_draft --> sh_on_sale : SH-02 open sales
        sh_on_sale --> sh_started : SH-03 manual start
        sh_started --> sh_completed : SH-04 manual end
        sh_completed --> [*]
    }

    state "Core: Booking, Hold and Seat" as BKH {
        state "pending" as bk_pending
        state "confirmed" as bk_confirmed
        state "expired" as bk_expired
        state "cancelled" as bk_cancelled

        [*] --> bk_pending : BK-01 create with hold
        bk_pending --> bk_confirmed : BK-02 G-06 valid + payment succeeded
        bk_pending --> bk_expired : BK-03 expiry or cutoff
        bk_confirmed --> bk_cancelled : BK-04 G-07 cancel whole booking
        bk_expired --> [*]
        bk_cancelled --> [*]
        --
        state "active (Proposed here)" as sr_active
        state "consumed (Proposed here)" as sr_consumed
        state "expired (Proposed here)" as sr_expired
        state "released (Proposed here)" as sr_released

        [*] --> sr_active : SR-01 10-min hold
        sr_active --> sr_consumed : SR-02 confirm
        sr_active --> sr_expired : SR-03 deadline / cutoff
        sr_active --> sr_released : SR-04 pre-pay change
        sr_consumed --> [*]
        sr_expired --> [*]
        sr_released --> [*]
        --
        state "available" as ss_avail
        state "held" as ss_held
        state "booked" as ss_booked

        [*] --> ss_avail : SS-01 init room seats
        ss_avail --> ss_held : SS-02 reserve
        ss_held --> ss_booked : SS-03 confirm
        ss_held --> ss_avail : SS-04 expire / release
        ss_booked --> ss_avail : SS-05 cancel booking
    }

    state "Core: Ticket Lifecycle (Proposed here)" as TK {
        state "valid" as tk_valid
        state "checked_in" as tk_checked_in
        state "cancelled" as tk_cancelled

        [*] --> tk_valid : TK-01 issue 1 QR per SeatSelection
        tk_valid --> tk_checked_in : TK-02 serialized G-08 scan
        tk_valid --> tk_cancelled : TK-03 booking cancelled
        tk_checked_in --> [*]
        tk_cancelled --> [*]
    }

    state "Payment Service: Payment (2D Orthogonal, Proposed here)" as PAY {
        state "pending" as pa_pending
        state "succeeded" as pa_succeeded
        state "failed" as pa_failed

        [*] --> pa_pending : PA-01 initiate attempt
        pa_pending --> pa_succeeded : PA-02 simulation or verified gateway charge
        pa_pending --> pa_failed : PA-03 definitive failure
        pa_succeeded --> [*]
        pa_failed --> [*]
        --
        state "none" as pc_none
        state "required" as pc_required
        state "completed" as pc_completed

        [*] --> pc_none : PC-01 init
        pc_none --> pc_required : PC-02 refund / PC-03 reversal
        pc_required --> pc_completed : PC-04 verified compensation
        pc_completed --> [*]
    }
```

| Entity | Canonical States (`SA-02`) | Owning Service | Architectural Guards & Modeling Constraints |
| --- | --- | --- | --- |
| **Showtime** | `draft → on_sale → started → completed` | Core | No `scheduled` or `cancelled` state. Transitions require explicit authorized `Admin`/`Manager` commands (`SH-01`–`SH-04`); scheduled start time closes booking/cancellation/check-in eligibility (`BR-56`) without automatically flipping status to `started`. |
| **Seat Reservation** | `active → consumed / expired / released` *(vocabulary `Proposed here`)* | Core | 10-minute hold (`BR-08`); invalid at `clock_timestamp() >= reservationExpiresAt` (`BR-12`). Refresh/payment retry never extends expiry (`BR-10`). Couple units hold and release together (`BR-07`). |
| **Showtime Seat** | `available ↔ held → booked`; `booked → available` on valid cancel | Core | Enforced per `(showtime_id, seat_id)` inside Core transactions; WebSocket (`EXT-01`) / REST sync only reflects committed states and never grants holds. |
| **Booking** | `pending → confirmed / expired`; `confirmed → cancelled` | Core | No `paid`, `failed`, `checked_in`, or `refunded` booking states (`AD-08`). Contents and prices lock before first payment initiation (`BR-84`). |
| **Payment** | Attempt: `pending → succeeded / failed`; Compensation: `none → required → completed` *(vocabulary `Proposed here`)* | Payment | Two orthogonal dimensions (`AD-08`): `refund` (eligible cancellation) vs. `reversal` (unusable success). Browser redirects or unverified `EXT-02` IPNs leave attempt `pending`. |
| **Ticket** | `valid → checked_in / cancelled` *(vocabulary `Proposed here`)* | Core | Issued once at confirmation (`1 Ticket / 1 QR` per `SeatSelection`, including Couple pairs). Email delivery failure leaves tickets `valid`; check-in serializes against whole-booking cancellation. |

**Cross-entity state choreography (authoritative transitions):**

| Business Event | Core State Effects (Atomic Local Tx) | Cross-Service State Effects |
| --- | --- | --- |
| **Confirm Booking (`BK-02`)** | `Booking`: `pending → confirmed`; `SeatReservation`: `active → consumed`; `ShowtimeSeat`: `held → booked`; `Ticket`: `→ valid` (once); Core outbox job queued | Triggered by a simulated success or verified VNPAY IPN with Core guards satisfied. `Notification` creates `NotificationJob` asynchronously (`BR-66` keeps tickets `valid` if SMTP fails) |
| **Hold Expiry / Start Cutoff (`BK-03`)** | `Booking`: `pending → expired`; `SeatReservation`: `active → expired`; `ShowtimeSeat`: `held → available` (only seats still owned by this hold) | An unused successful payment associated with this expired booking requires a `reversal` (`PC-03 → PC-04`). A repeated event for the same payment reuses the stored outcome |
| **Eligible Cancellation (`BK-04`)** | `Booking`: `confirmed → cancelled`; all `Ticket`: `valid → cancelled`; `ShowtimeSeat`: `booked → available`; Core outbox refund queued | `Payment` compensation `none → required → completed` (`refund`, `PC-02 → PC-04`) asynchronously; `Booking` remains `cancelled` even if refund retries |
| **QR Check-in (`TK-02`)** | `Ticket`: `valid → checked_in` (records `Check-in` once); serialized against `BK-04`; `Booking` & `ShowtimeSeat` unchanged | None (purely inside Core; for Couple units, 1 QR check-in admits the complete pair) |

Infrastructure tracking states (Core/Payment/Notification `outbox`/`inbox` records
and `EXT-01` WebSocket connection states) remain operational metadata and never
introduce new domain states on `Booking` or `Ticket`.

### 3.3 CSR and SSR execution model

Under `ARC-01`, `AD-01`, `AD-09`, and `AD-11`, the presentation tier splits cleanly
between the interactive CSR SPA and the required public sharing SSR path without
introducing Next.js, React Router framework mode, or a fourth Express service:

```mermaid
---
config:
  layout: dagre
title: Hybrid CSR / SSR Execution & Routing Flow
---
flowchart LR
    subgraph PATH_A["Path A: Interactive CSR Flow (Main Application)"]
        direction LR
        USR_A(["Guest / Customer /<br/>Staff / Manager / Admin"])
        SPA_A["React SPA (CSR)<br/>React Router 8 lazy() · TanStack Query 5<br/>BookingContext + useReducer · RAM JWT<br/>React JSX escaping (SEC-04)"]
        CORE_A["Core API &amp; Realtime<br/>REST/JSON + WSS (EXT-01)<br/>authorize + scopeToCinema<br/>Cache-Control: no-store (private)"]
        DB_A[("Core DB")]

        USR_A -->|"Browse, book, check-in, admin [HTTPS]"| SPA_A
        SPA_A -->|"REST/JSON + WSS [HTTPS/WSS]"| CORE_A
        CORE_A -->|"Authorized tx &amp; queries [SQL]"| DB_A
    end

    subgraph PATH_B["Path B: Public Sharing SSR Flow (Share Pages — AD-09)"]
        direction LR
        USR_B(["Guest (Share Recipient)<br/>or Social Crawler"])
        SSR_B["Core Public SSR Route<br/>Stateless HTTPS GET<br/>(no auth cookies read)"]
        DTO_B["Public DTO Allowlist<br/>&amp; HTML Escaper (SEC-04)<br/>0 PII · 0 booking data"]
        HTML_B["SSR HTML Response<br/>Open Graph (og:*) tags<br/>+ Deep link CTA to CSR"]

        USR_B -->|"Open share URL [HTTPS GET]"| SSR_B
        SSR_B -->|"Read public catalog only"| DB_A
        SSR_B --> DTO_B --> HTML_B
    end

    HTML_B -.->|"User clicks Book / View Showtime CTA"| SPA_A

    style PATH_A fill:#eff6ff,stroke:#2563eb,color:#0f172a
    style PATH_B fill:#f0fdf4,stroke:#16a34a,color:#0f172a
```

- **Primary interactive path (CSR — `React SPA`):** All discovery, live seat maps (`EXT-01` WebSocket + REST fallback), checkout (`SCR-BKG-01`–`08`), LLM assistant drawer (`EXT-03`), customer account pages, and Staff/Manager/Admin operations run in the client-side React SPA using React Router 8 Data Router (`loader`/`action`, route `lazy()` splitting) and TanStack Query 5 against Core JSON APIs.
- **Public sharing path (SSR — `Core` public renderer):** When a `Guest` (shared-link recipient) or `Social Platform Crawler` (Facebook, Zalo) opens a public sharing URL (`/share/movies/:id` or `/share/showtimes/:id`), `Core` queries only published public movie/showtime catalog fields from `Core DB`, filters through a strict public DTO allowlist, HTML-escapes all untrusted strings (`SEC-04`), and renders lightweight HTML containing Open Graph tags (`og:title`, `og:description`, `og:image`, `og:url`, canonical URL) plus a deep link into the corresponding CSR discovery/booking route (`/movies/:id` or `/showtimes/:id/seats`) on the `React SPA`.

| Aspect | Main Application (`CSR` — `React SPA`) | Public Sharing Page (`SSR` — `Core`) |
| --- | --- | --- |
| **Serving container** | Static bundle (`React SPA`) backed by `Core` JSON REST & WSS APIs | Lightweight public HTML route inside `Core` (`AD-09`) |
| **Allowed data scope** | Public catalog + authenticated/authorized user, booking, operational, and report DTOs | Strictly published public movie/showtime metadata (`0` PII, `0` booking/seat-hold secrets) |
| **Session & transport** | In-memory 15-minute JWT (`Authorization` header) + `SameSite=Strict` refresh cookie; `EXT-04` Google OAuth | Stateless public `HTTPS GET` (no auth cookies read or embedded into rendered HTML) |
| **Caching headers** | Private/personal endpoints enforce `Cache-Control: no-store` (`SEC-08`) | Safe public cacheability with escaped DTO output; never caches authenticated data |
| **XSS protection** | React JSX escaping + no `dangerouslySetInnerHTML` on user data (`SEC-04`) | Explicit server-side HTML/attribute escaping on all dynamic catalog fields (`SEC-04`) |

*(The CSR vs. SSR measurement and benchmark plan is defined in §10.2.)*

## 4. Data ownership and transactional scope

### 4.1 Service database ownership and permitted references

| Owner | Authoritative data | Permitted references / snapshots |
| --- | --- | --- |
| Core database | User accounts, roles/cluster assignments, refresh-token hashes/families, cinema/room/seat configuration, genres/movies, price tables/combos, showtimes and per-showtime seats, reservations, bookings/selections/locked prices, confirming-payment reference, tickets, Check-in, Core delivery work and processed-event records | Payment IDs/outcomes received through verified APIs; copied business payment evidence is not Payment's ledger |
| Payment database | Identified payment attempts, booking reference, requested and verified collected amounts, execution result, refund/reversal reason and outcome, request deduplication, pending result delivery | Core booking reference and request snapshot; no cross-database foreign key or SQL read of Core |
| Notification database | Identified notification jobs, minimal recipient/template/ticket snapshots, attempts and SMTP outcome, request deduplication | Core booking/ticket references and necessary email content; no independent admission authority |

The Domain Model remains conceptual. This ownership table proposes allocation,
not a finalized ERD. Exact tables, constraints, retention, and migrations require
a subsequent database design consistent with it.

### 4.2 Cross-service reference rules and indexing direction

Exact table definitions, column types, internal foreign keys, and Knex migrations
belong to the subsequent Database Design deliverable; this subsection establishes
the binding cross-database rules and indexing directions required by `ARC-04`,
`AD-03`, `AD-04`, `PERF-01`, `PERF-06`, and `PERF-07`.

**Cross-service reference and snapshot rules:**

- **Strict database isolation (`ARC-04`, `AD-03`):** Services never declare
  cross-database `FOREIGN KEY` constraints or execute SQL reads/writes against
  another service's database. Even when local Docker Compose hosts three databases
  on one PostgreSQL server, each service authenticates with a distinct
  least-privilege database role scoped strictly to its own schema/database.
- **Opaque IDs vs. immutable snapshots:** Cross-service associations store opaque
  identifiers only (`booking_id`, `payment_id`, `ticket_id`, `operation_id`).
  Immutable snapshots are stored only where business correctness (`BR-24`,
  `BR-84`) or autonomous service retries (`AD-04`, `BR-66`) require them, while
  minimizing retained PII (`SEC-08`):

| Data Flow / Boundary | Reference / Snapshot Stored | Rationale & Architectural Rule |
| --- | --- | --- |
| **Core internal (`Booking` lock)** | Immutable snapshot of selected `ShowtimeSeat` prices, `ConcessionCombo` unit prices, and locked totals on `SeatSelection`/`ConcessionSelection`/`Booking` | Locked before first payment initiation (`BR-24`, `BR-84`) so subsequent `PriceTable` or combo edits by Admin never alter existing bookings (`AVS-06`) |
| **Core ↔ Payment** | Opaque `booking_id`, `operation_id`, `payment_id`, locked amount, and gateway reference (`EXT-02`) | `Payment DB` never queries `Core DB`; `Core DB` stores only verified confirming/compensation references and never acts as Payment's ledger |
| **Core → Notification** | `booking_id` / `ticket_id` references plus minimal immutable email payload snapshot (recipient address, movie/cinema/showtime display fields, booking code, Core-issued QR payload) | Enables `Notification` to render and retry SMTP delivery independently (`BR-66`) without querying `Core DB`; snapshots contain only fields required by templates (`SEC-08`) |
| **Identity (`EXT-04` Google OAuth)** | External provider identifier and verified subject ID linked to `UserAccount` inside `Core DB` | Isolates OAuth linkage inside `Core`; upstream Google tokens are not persisted as long-lived application session credentials |

**Indexing and constraint direction for performance and concurrency:**

| Service DB | Hot Access Path / Invariant | Required Indexing & Constraint Direction | Target Driver |
| --- | --- | --- | --- |
| **Core DB** | Movie search/autocomplete and showtime filtering (`cinema`, `date`, `format`, `time slot`, `status`) | Indexes on filter, sort, and join columns across movies, genres, rooms, and showtimes (avoiding N+1 queries) | `PERF-01`, `PERF-06`, `QAS-01` |
| **Core DB** | Per-showtime seat availability map & competing hold/booking serialization | Index `ShowtimeSeat` by `showtime_id`; enforce unique seat ownership so at most one active reservation or confirmed booking holds each `(showtime_id, seat_id)` | `PERF-07`, `BR-61`, `QAS-02`, `QAS-14` |
| **Core DB** | Hold expiry (`BR-08`) and scheduled-start cutoff (`BR-72`) cleanup | Composite index on reservation/booking `(status, expires_at)` and showtime `(status, scheduled_start)` | `BR-08`, `BR-72`, `QAS-15` |
| **Core DB** | Guest lookup (`BR-34`), auth session family (`SEC-02`), and once-only QR check-in (`BR-48`) | Unique index on `booking_code`, `UserAccount` email / OAuth `(provider, subject)`, `refresh_tokens` `(token_hash)` & `(family_id)`, unique `Ticket` QR identifier, and unique successful `Check-in` per `ticket_id` | `SEC-02`, `BR-34`, `BR-48`, `QAS-07` |
| **Core DB** | Scoped operational bookings & `FR-18` reports (`Manager` cluster scope vs. `Admin` global) | Indexes supporting cluster-scoped joins/aggregations over `(cinema_cluster_id, showtime_id, created_at, status)` | `FR-15`, `FR-18`, `QAS-01`, `AVS-07` |
| **Payment DB** | Attempt lookup by `booking_id`, `EXT-02` gateway reference, and outbox/inbox reliability | Index on `booking_id` and unique external gateway reference (`EXT-02`); unique sender-scoped inbox key `(sender, operation_id)` and outbox scan `(status, next_retry_at)` | `AD-04`, `EXT-02`, `QAS-16` |
| **Notification DB** | Job deduplication & SMTP retry scheduling | Unique sender-scoped inbox key `(sender, delivery_id)` and SMTP retry scan `(status, next_retry_at)` | `AD-04`, `BR-66`, `QAS-16` |

### 4.3 Cinema transactions in Core

For a seat allocation or business transition, Core performs authorization and
domain validation inside its own database transaction. Proposed implementation:

1. Acquire the relevant rows in canonical order (`Showtime` → `Booking`
   → `SeatReservation` → `ShowtimeSeat` → `Ticket`), with rows of
   each type locked by ascending ID. Operations skip types they do not need.
2. Re-read current ownership, booking/ticket state, locked amount, and scheduled
   start/expiry after acquiring locks. Evaluate authoritative current server time
   at the guarded update; do not rely on a stale transaction-start timestamp.
3. Apply the accepted transition and related seat/ticket effects atomically.
   Database constraints reinforce unique seat ownership, ticket identity,
   confirming-payment association, and one successful Check-in per ticket.
4. Commit outbound notification/refund work in the same local transaction when
   required. Perform network calls after commit; never hold cinema locks while
   waiting for SMTP or another service.

Core applies `BR-105`–`BR-108` to Admin configuration. Archive and restore
are status updates. Scheduling and opening sales serialize with archive on
the affected catalog rows. Lock those rows before showtime rows in a consistent
order and validate the active status and showtime references inside the same
transaction. Publication and new showtime creation also serialize on the room
so each showtime pins one complete layout. Checkout serializes the first
booking lock with combo archive and rechecks the selected combos before
writing the snapshot. A retry of an already locked booking uses that snapshot.
Historical lookups and reports retain their authorization checks and include
archived references.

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
| Identity and sessions | SPA → Core | Register, resend and redeem proof. Sign in, profile/history, refresh/logout. Admin invites Staff/Manager. Role/scope changes invalidate sessions (`BR-98`–`BR-101`). |
| Reservations and checkout | SPA → Core | Server validates seat selection and contact information, calculates prices, locks booking before payment |
| Booking result/lookup/cancellation | SPA → Core | Owned booking or authorized checkout, or code summary plus email OTP for QR and cancellation. Code-path authorization is short-lived and scoped to one booking (`BR-102`–`BR-103`). |
| Operations | SPA → Core | Role and cinema scope on each request. Admin-only `POST /api/v1/operations/bookings/{bookingId}/cancel` accepts a cancellation `reason` (§6.3). Manager and Admin read reports through Core (§6.5). |
| Payment commands | Core → Payment | Stable operation ID, booking association, locked amount, operation type; authenticated service request |
| Payment result events | Payment → Core | Stable event/payment IDs, booking association, evidence source, collected VND on verified success, outcome, and `SEC-07` signature and timestamp |
| Payment verification | Core → Payment | Read authoritative outcome by stable attempt/operation ID for unresolved delivery; authenticated and bounded |
| Notification requests | Core → Notification | Stable delivery ID, template type, required recipient/content snapshot, existing ticket identities; authenticated and validated |
| Notification result | Core → Notification | Read stored job/submission result; no database inspection or booking mutation |

### 5.2 REST API conventions and OpenAPI 3.1

All three Express services (`Core`, `Payment`, `Notification`) follow uniform
REST/JSON conventions (`ARC-03`, `ARC-05`, `ARC-07`) and derive machine-readable
OpenAPI 3.1 specifications directly from shared validation schemas rather than
hand-maintained documentation. Exact route paths and field schemas belong to
subsequent API implementation and generated OpenAPI artifacts.

- **Versioning & resource naming:** Endpoints are mounted under `/api/v1` using
  plural English resource nouns and English JSON fields (`ARC-07`), while
  user-facing validation/UI text remains Vietnamese in the presentation tier.
  HTTP verbs match standard semantics (`GET` safe reads, `POST` resource
  creation/commands, `PATCH`/`PUT` updates, `DELETE` removals where permitted).
- **Pagination, filtering, and sort allowlists (`SEC-04`, `SEC-06`, `PERF-01`):**
  Every list/report endpoint enforces bounded pagination (`pageSize ≤ 100`,
  rejecting out-of-range values with `400`/`422`), `zod`-validated filter
  parameters, and strict per-endpoint **sort-column allowlists** mapped to
  parameterized Knex queries (`0` raw string interpolation in `ORDER BY`).
- **DTO allowlists & uniform JSON error envelope (`SEC-08`, `OPS-02`):**
  Responses are shaped through explicit DTO mappers (excluding `password_hash`,
  `token_hash`, internal keys, and masking PII on guest booking lookup). Errors
  return a single JSON structure (`code`, `message`, `requestId`, and optional
  field-level `details` for `400`/`422`) without stack traces or SQL messages.

| HTTP Status | Standard Architectural Usage |
| --- | --- |
| `200` / `201` / `204` | Successful query/mutation (`200`), resource creation (`201`), or empty-body action (`204`) |
| `400` / `422` | Malformed request or `zod` schema/domain validation failure (e.g., `pageSize > 100`, isolated-seat or incomplete Couple unit rejection) |
| `401` | Missing, tampered, expired, or `alg: none` JWT (`SEC-01`); reused refresh token (`SEC-02`); invalid/stale S2S or HMAC credentials (`SEC-07`); invalid OAuth state/email (`EXT-04`) |
| `403` | Authenticated caller lacks required role (`SEC-03`), or untrusted `Origin` on `/auth/refresh` / `/auth/logout` (`SEC-05`) |
| `404` | Nonexistent resource, another user's private booking/ticket (`BR-70`), or individual operational resource outside assigned cinema cluster (`BR-92`) |
| `409` | Concurrency or state conflict (seat already held/booked `BR-61`, duplicate check-in `BR-48`, showtime room overlap `BR-57`, or locked booking edit `BR-84`) |
| `413` | Request payload exceeds configured Express body-size limit (`SEC-06`) |
| `429` | Global or per-route rate limit exceeded (`login`, `forgot-password`, `lookup`, `hold`, `check-in`, `EXT-03` assistant) (`SEC-06`) |
| `500` / `502` / `504` | Unexpected internal error (sanitized, no stack trace) or bounded upstream service/gateway timeout (`SEC-06`, `SEC-08`) |

- **Automated OpenAPI 3.1 pipeline (`ARC-05`, `OPS-03`, `QAS-17`):**
  Shared `zod` 4 request/response schemas in `packages/shared` feed
  `zod-to-openapi` generators inside each service to emit OpenAPI 3.1
  documents served via `swagger-ui-express`. Public Swagger UI exposes safe
  API specifications only (private S2S endpoints still enforce §5.3 credentials),
  and GitHub Actions PR CI validates OpenAPI syntax and blocks schema/spec
  drift using `Redocly CLI`.

### 5.3 Server-to-server security contract (`SEC-07`)

Internal service endpoints (`Payment`, `Notification`, and `Core`'s payment
result callback) never trust end-user JWTs or browser-originated requests. Every
inter-service call enforces cryptographic authentication, replay bounds, and
fixed destination pinning (`SEC-07`, `QAS-11`):

| Channel | Authentication & Integrity Controls | Required Claims / Headers & Replay Bounds | Failure & Anti-SSRF Policy |
| --- | --- | --- | --- |
| **`Core → Payment`** (commands & verification) | Constant-time API key comparison (`crypto.timingSafeEqual`) **+** `Ed25519`-signed service JWT | `X-API-Key`; `Authorization: Bearer <token>` with `iss`, `aud: payment-service`, `scope` (least-privilege), `iat`, `exp ≤ 60 s`; `X-Request-Id` | Reject invalid/expired key, signature, `aud`, or `scope` with `401` (`403` on valid token lacking scope) |
| **`Core → Notification`** (job intake & status read) | Constant-time API key comparison (`crypto.timingSafeEqual`) **+** `Ed25519`-signed service JWT | `X-API-Key`; `Authorization: Bearer <token>` with `iss`, `aud: notification-service`, `scope`, `iat`, `exp ≤ 60 s`; `X-Request-Id` | Reject invalid/expired key, signature, `aud`, or `scope` with `401`; reject client-supplied callback targets |
| **`Payment → Core`** (result webhook events) | Service authentication **+** `HMAC` signature over canonical payload (`timestamp` + `event_id` + body) | `X-Timestamp` (Unix time), `X-Event-Id` (unique event ID), `X-Signature` (HMAC), plus S2S credentials and `X-Request-Id` | Reject invalid signature or timestamp skew `> 5 min` (`300 s`) with **`401` prior to inbox deduplication**; callback URL fixed via server env only |
| **VNPAY Sandbox → Payment (`EXT-02`)** | VNPAY-native signature verification | Merchant terminal, transaction reference, amount, provider transaction result and signature | Verify IPN with the adapter before emitting authenticated internal evidence. `SEC-07` timestamp and event ID apply on Payment → Core, separate from VNPAY IPN. |

- **Secret isolation & key hygiene (`SEC-07`, `SEC-09`):** API keys, `Ed25519`
  signing keys, `HMAC` secrets, and `EXT-02` gateway secrets are server-only
  environment variables, separated per service and per environment
  (`local`/`test`/`prod`), and never embedded in `VITE_*` client bundles or logs.
- **Correlation across hops (`OPS-02`, `QAS-19`):** Every S2S call forwards
  `X-Request-Id` so `pino` logs trace checkout, compensation, and notification
  work end-to-end without exposing secrets or PII.

### 5.4 Delivery guarantees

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
- Payment claims compensation work with a time-limited lease and a unique
  claim token in a short DB transaction. It persists the submission intent
  before external I/O and accepts worker updates only from the current lease
  holder. Every attempt uses the same compensation operation identity.
- After a timeout, an expired lease, or a crash with a saved submission intent,
  Payment reconciles the operation with the gateway before sending it again.
  It records completion only after verification. When safe resubmission cannot
  be established, the obligation stays `required` for operational review.
- Notification deduplicates logical email jobs by delivery ID. After SMTP
  response loss, the same job can be submitted again with the same ticket/QR
  identities. Record the uncertain outcome. Acceptance tests check one logical
  job, one issuance per Ticket, and recovery of email submission.
- Use the automatic budgets below (`DEC-10`). Timeouts are end to end per
  call. Delays run from the prior failed attempt. Workers claim with a **60 s**
  lease and require the current unexpired claim when writing results. Count attempts
  before external I/O so restarts and expired leases cannot reset the budget.

| Operation | Timeout | Automatic budget and retry rule |
| --- | --- | --- |
| Core requests a Payment attempt | 5 s | 6 total delivery attempts with delays of 15 s, 1 min, 5 min, 15 min and 1 h. Replay the same attempt only while checkout is eligible. After cutoff use status/result reconciliation for the existing attempt. |
| Core or Payment reads peer status | 5 s | One call per scheduled reconciliation round or user status read. On timeout show an unknown/pending outcome. Mutations and automatic retries use their own durable budgets. |
| Payment delivers a result to Core, or Core submits a job to Notification or a compensation command to Payment | 5 s | 6 total attempts with delays of 15 s, 1 min, 5 min, 15 min and 1 h. Reuse the original operation ID. Stop proof-bearing delivery at its expiry. |
| Payment queries or submits a gateway refund or reversal | 10 s per call | 6 automatic rounds with delays of 1 min, 5 min, 15 min, 1 h and 6 h. At most 3 outbound submissions per operation, counting both automatic and manual work. After uncertain submission, query first and resubmit only when provider evidence establishes the earlier request was not applied and a retry is safe. |
| Notification submits to SMTP | 15 s | 4 total attempts with delays of 30 s, 2 min and 5 min. Retry transient or unknown outcomes using the same job and Message-ID. Stop at the job's send deadline. |

Retry transport failures, `408`, `429` and retryable `5xx` within those budgets.
A provider retry delay can postpone the next attempt within the applicable
deadline. Validation, authorization, payload conflicts and definitive SMTP
rejections stop automatic retries. A verified terminal provider outcome is
processed under the existing payment contract. A timeout alone never marks a
payment, refund or email as completed. SMTP response loss may produce a second
copy of the same message with the same ticket identities. Use proof expiry as
the deadline for proof email, scheduled start for ticket email, and 24 hours
after creation for credential-change notices.

**Manual recovery.** The deployment operator uses an audited service-local
command under the existing controlled deployment workflow. Only the service
that owns the job may resume it. The operator may request a gateway status
check or requeue one eligible round using the existing operation ID. Payment
obtains the provider evidence and applies it through its normal handler.
The command accepts an operation ID and audit reason, never a supplied outcome
or amount. Public routes and Admin screens show the verified result. The same
lease and submission cap apply to manual work. Record operator identity, reason,
operation ID, timestamp and outcome.
An unresolved compensation remains `required`, including after a failed
operational review. Notification may make one manual SMTP attempt for a
terminal ticket email while its protected data is available and before
scheduled start. For an expired or failed proof email, issue a new proof
through its authorized flow.

**Retention.** Keep financial operation IDs, deduplication digests and
reconciliation evidence with the linked payment, refund or booking record.
Keep unresolved financial jobs until their disposition is verified. For non-financial
terminal jobs, keep sanitized operational and audit metadata for **90 days**.
Retain expired, used or revoked account-proof metadata for **24 hours** after
termination to support rate limiting and investigation. Remove email addresses
and encrypted secrets from delivery payloads on success, terminal failure or
expiry. A failed ticket email may retain an encrypted replay payload until the
earlier of **24 hours after exhausting retries** and the scheduled start, for
its allowed manual retry. Delete it sooner when sent or no longer eligible.
These are application retention rules within the lifetime of the environment.

## 6. Process view — Main runtime flows and concurrency

### 6.1 Account registration, email verification, and session lifecycle

**Diagram A — Customer Registration, Email Verification (`UC-02`), and Google OAuth (`EXT-04`):**

```mermaid
---
title: Account Registration, Email Verification & Google OAuth Flow
---
sequenceDiagram
    actor User as Guest / Customer
    participant SPA as React SPA
    participant Google as Google Identity Provider
    participant Core as Core Service
    participant CDB as Core DB
    participant Notify as Notification Service
    participant Email as Email Delivery System

    alt Standard email registration (UC-02)
        User->>SPA: Submit registration form (SCR-AUTH-02)
        SPA->>Core: POST /api/v1/auth/register
        Core->>CDB: Validate, check duplicate email, save unverified user, proof and outbox job
        Core-->>SPA: 202 Accepted (generic verification guidance)
        Note over Core,Notify: Async outbox relay (AD-04), SMTP failure does not block registration acceptance
        Core->>Notify: Deliver verification email job [API Key + Ed25519]
        Notify->>Email: Submit verification email [SMTP]
        Email-->>User: Deliver verification link/proof
        User->>SPA: Open verification link (SCR-AUTH-03)
        SPA->>Core: Submit proof and new password
        Core->>CDB: Consume proof, store password hash and verify email atomically
        Core-->>SPA: 200 OK (account verified, proceed to sign-in)
    else Google OAuth onboarding or sign-in (EXT-04)
        Note over User,Core: Scoped to Customer onboarding/sign-in by default (Staff/Manager/Admin remain role-provisioned)
        User->>SPA: Click Continue with Google
        SPA->>Core: Initiate OAuth (create CSRF state and nonce)
        Core-->>SPA: Redirect URL + bound state/nonce cookie
        SPA->>Google: Redirect browser for Google consent
        Google-->>SPA: Redirect to /auth/google/callback with code and state
        SPA->>Core: Forward authorization code and state
        Core->>Google: Exchange code and verify ID token + verified email [OIDC]
        Core->>CDB: Resolve verified Google subject and sign in or start an eligible new Customer; never link by email
        Core-->>SPA: 200 OK (15m RAM JWT + Strict refresh cookie)
    end
```

**Diagram B — Session Sign-In, Refresh Rotation & Reuse Revocation (`UC-08`, `SEC-01`, `SEC-02`, `SEC-05`):**

```mermaid
---
title: Session Lifecycle, Refresh Rotation & Reuse Detection
---
sequenceDiagram
    actor User as Authenticated User
    participant SPA as React SPA
    participant Core as Core Service
    participant CDB as Core DB

    User->>SPA: Submit sign-in credentials (SCR-AUTH-01)
    SPA->>Core: POST /api/v1/auth/login (rate-limited)
    Core->>CDB: Verify password hash, verified status, role and cluster scope, store hashed refresh token and family_id
    Core-->>SPA: 200 OK (15m access JWT in RAM + HttpOnly/Secure/SameSite=Strict cookie)

    SPA->>Core: Protected request (Authorization Bearer JWT)
    Core->>Core: Verify signature, iss, aud, exp, alg allowlist + authorize/scopeToCinema

    SPA->>Core: POST /api/v1/auth/refresh (Strict cookie + Origin header)
    alt Untrusted Origin (SEC-05)
        Core-->>SPA: 403 Forbidden (CSRF/Origin check failed)
    else Valid Origin
        Core->>CDB: Lookup hashed refresh token and family_id
        alt Active unused refresh token
            Core->>CDB: Rotate token (invalidate old hash, store new hash in same family)
            Core-->>SPA: 200 OK (new 15m RAM JWT + rotated Strict cookie)
        else Reused or already rotated refresh token (SEC-02)
            Core->>CDB: Revoke entire token family (all sessions in family invalidated)
            Core-->>SPA: 401 Unauthorized (clear refresh cookie, force re-login)
        end
    end

    User->>SPA: Sign out
    SPA->>Core: POST /api/v1/auth/logout (with Origin check)
    Core->>CDB: Revoke active refresh token family
    Core-->>SPA: 204 No Content (clear cookie, SPA discards RAM JWT)
    Note over Core,CDB: Password changes or Admin account locks also revoke active refresh families server-side (SEC-02)
```

Core creates a pending Customer from the full name and normalized email. It
queues verification with the outbox and gives generic guidance for new or
existing emails. The recipient sets the password while redeeming the one-time
24-hour link. Opening the page alone leaves the account unverified. Use a URL
fragment for the verification or invitation proof, clear it from browser
history, and send proof in the POST body when the recipient submits the
password. Serialize issue, resend and redemption on the user row. Resend uses
the same rate-limit buckets for known and unknown normalized emails (BR-98).
Customer profile field edits are limited to full name and optional phone
(BR-99). Password change/reset and email change use BR-109–BR-111. The SPA
receives one-time proofs in the URL fragment from the configured public
origin, clears the fragment into memory, then submits the proof in a same-origin
POST body after user action. A link preview or GET never consumes a proof. Use
no-store and no-referrer on proof screens. Store only proof digests in Core;
encrypt delivery data separately and expire it under §5.4. Return the reset
response independently of delivery. Apply the same public response and rate-limit
path for known and unknown addresses and avoid observable account-dependent
timing. Compare the captured
session version and current role, account state and email when redeeming. Apply
success, proof invalidation, session-version increment, refresh revocation and
notification outbox writes in the same Core transaction. The deployment
operator initiates an Admin reset through a Core command, using only the
Admin's current verified address. A successful reset or change requires a new
sign-in.

The deployment operator invites the first Admin via the Core bootstrap command. The Free cloud demo enables it during a controlled startup as described in §9.2.
The command creates at most one initial Admin and may reissue that pending
account's link. Core serializes bootstrap attempts. Admin invites Staff/Manager
by email with one Cinema Cluster. The invitee sets their own password under
the same expiry and resend rules. Pending invitations are invalidated on a role
or cluster change and can be reissued for the current assignment. Demo identity
fixtures run only in local/test. Operational password sign-in requires verified email and a local password. A
newly invited account supplies the password at activation. Google OAuth remains a Customer flow.

Access JWTs carry the Core session version and remain in SPA memory for up to
15 minutes. Role or cluster change increments the user version and revokes all
refresh families atomically. Protected requests resolve current account state,
version, role and scope before authorization. Core checks current state again
on refresh. Refresh tokens stay hashed and rotated under SEC-02 with the
restricted `HttpOnly`, `Secure`, `SameSite=Strict` cookie. Verify the real
browser deployment and Origin behavior under AD-06.

### 6.2 Reservation, payment, and ticket delivery

```mermaid
---
title: Reservation, Payment & Ticket Delivery Flow
---
sequenceDiagram
    actor User as Guest or Customer
    participant SPA as React SPA
    participant Core as Core Service
    participant CDB as Core DB
    participant Pay as Payment Service
    participant Notify as Notification Service
    participant Email as Email Delivery System

    User->>SPA: Select showtime, seats and optional combos
    SPA->>Core: Request reservation and reviewed checkout
    Core->>CDB: Validate and commit hold, pending booking and locked price
    Core-->>SPA: Booking reference and authoritative expiry
    Core-->>SPA: Broadcast held seats after commit [WSS, EXT-01]
    SPA->>Core: Initiate payment (default simulated or EXT-02 gateway)
    Core->>CDB: Recheck eligibility and persist identified payment work
    Core->>Pay: Deliver identified attempt [API Key + Ed25519]
    Pay->>Pay: Process simulated payment or EXT-02 gateway + IPN, persist in Payment DB
    Pay->>Core: Deliver signed payment result [HMAC + timestamp + event_id]
    Core->>CDB: Deduplicate and check Core DB time after taking the required locks
    alt New success and all confirmation guards hold
        Core->>CDB: Confirm, consume hold, book seats, issue tickets (1 QR/unit) and outbox
        Core-->>SPA: Broadcast booked seats [WSS, EXT-01]
        Core->>Notify: Deliver identified email request with ticket snapshot [API Key + Ed25519]
        Notify->>Email: Submit QR e-ticket email [SMTP]
        Notify-->>Core: Stored submission outcome when queried
    else Successful payment cannot confirm
        Core->>CDB: Preserve booking state unless hold/showtime eligibility ended
        Core->>Pay: Durable reversal of verified amount collected for the unused payment
    else Definitive payment failure
        Core->>CDB: No confirmation, expire only when eligibility ends
    end
    SPA->>Core: Read authoritative booking result (SCR-BKG-05)
    Core-->>SPA: Booking, ticket and compensation information allowed to caller
```

The diagram groups activity for readability; reservation and final checkout
locking are separate guarded steps (UC-10/11). Pricing and information are locked
before first payment initiation. When external gateway mode (`EXT-02`) is active,
`SPA` redirects the user to the gateway checkout page and returns to `SCR-BKG-05`
while `Payment Service` verifies the signed gateway IPN before emitting its
internal HMAC event to `Core`. Unknown outcomes and duplicate callbacks follow
section 5, not the new-result branches above.

After acquiring the required locks, Core checks the payment/booking association,
the verified amount collected against the locked total, the owned hold,
`on_sale` status, and absence of another confirming payment. It uses
`clock_timestamp()` for the expiry and scheduled-start guards at the
state-changing statement (BR-32/56/80). When the amount mismatches, Core records
an `amount_mismatch` reversal for the verified amount collected. The booking
remains `pending` while its hold and showtime are eligible and expires when
that eligibility ends.
A browser return URL cannot establish success. A valid repeat of confirming
payment A preserves its result even after start; a different successful payment B
is reversed separately. A wrong-booking payment cannot alter either booking's
legitimate association.

WebSocket seat updates (`EXT-01`) emitted after Core commits, together with
bounded REST polling fallback, update displayed availability while reservation
acceptance remains transactional. Expired holds require a new valid booking
attempt. Customer bookings use authenticated ownership/prefill; Guest bookings
have no account association and retain code-based protected lookup. Each confirmed
`SeatSelection` (including a Couple pair) issues one QR ticket, and email
delivery failure preserves confirmed bookings and ticket identities.

### 6.3 Lookup, cancellation, compensation, and check-in

**Diagram A — Authorized Booking Lookup with Masked PII (`UC-14`, `SCR-BKG-06` / `SCR-BKG-07`):**

```mermaid
---
title: Authorized Booking Lookup Flow (UC-14)
---
sequenceDiagram
    actor User as Guest or Customer
    participant SPA as React SPA
    participant Core as Core Service
    participant CDB as Core DB

    participant Notify as Notification

    alt Guest or Customer uses booking code (SCR-BKG-06)
        User->>SPA: Enter booking code
        SPA->>Core: Lookup summary with code in request body
        Core-->>SPA: Limited summary, or safe 404
        opt Request QR or cancellation
            SPA->>Core: Request booking OTP
            Core->>CDB: Replace unused challenge and queue email atomically
            Core->>Notify: Deliver OTP to the booking email
            User->>SPA: Enter email OTP
            SPA->>Core: Verify challenge and OTP
            Core->>CDB: Check limits and consume challenge
            Core-->>SPA: Short-lived booking authorization
            SPA->>Core: Read booking with scoped authorization
            Core-->>SPA: Masked details and eligible QR tickets
        end
    else Authenticated Customer views own history (SCR-ACC-02)
        User->>SPA: Select owned booking
        SPA->>Core: GET /api/v1/bookings/:bookingId [JWT + ownership]
        Core-->>SPA: Owned booking details, or safe 404
    end
```

**Diagram B — Whole-Booking Cancellation & Full Compensation (`UC-15` / `BP-07`, `SCR-BKG-08`):**

```mermaid
---
title: Whole-Booking Cancellation & Refund Flow (UC-15)
---
sequenceDiagram
    actor User as Guest or Customer
    participant SPA as React SPA
    participant Core as Core Service
    participant CDB as Core DB
    participant Pay as Payment Service
    participant PDB as Payment DB

    User->>SPA: Review terms and confirm whole-booking cancellation (SCR-BKG-08)
    SPA->>Core: POST /api/v1/bookings/:bookingId/cancel [Idempotency-Key]
    Core->>Core: Verify the current booking OTP authorization or Customer ownership
    Core->>CDB: Begin TX and lock booking, showtime, and ticket rows (serialize vs UC-22)
    Core->>CDB: Check confirmed status, showtime on_sale, Core DB time before start, 0 checked_in tickets
    alt Eligible and guards hold at commit
        Core->>CDB: Transition booking cancelled, tickets cancelled, seats released, record PC-02 refund outbox
        CDB-->>Core: Commit transaction
        Core-->>SPA: Broadcast released seats [WSS, EXT-01]
        Core-->>SPA: 200 OK (booking cancelled, refund status pending)
        Note over Core,Pay: Durable outbox relay (AD-04), booking cancelled stays distinct from completed refund
        Core->>Pay: Deliver identified full-refund job [API Key + Ed25519]
        Pay->>PDB: Deduplicate and execute simulated refund or EXT-02 gateway refund
        Pay->>Core: Deliver signed refund outcome [HMAC + timestamp + event_id]
        Core->>CDB: Deduplicate event and mark refund completed (PC-04) or keep pending for retry
    else Booking already cancelled (idempotent repeat, BR-42)
        CDB-->>Core: Rollback lock
        Core-->>SPA: 200 OK (existing cancelled state and current refund status, no second refund)
    else Check-in won race, past start time, or ineligible state
        CDB-->>Core: Rollback lock
        Core-->>SPA: 409 Conflict / 422 Unprocessable (no cancellation or refund)
    else Unauthorized or another user booking (BR-70)
        CDB-->>Core: Rollback lock
        Core-->>SPA: 404 Not Found
    end
```

**Diagram C — Scoped Audience List & Single QR Check-in (`UC-22` / `BP-08`, `SCR-OPS-04`):**

```mermaid
---
title: Operational Audience List & QR Check-in Flow (UC-22)
---
sequenceDiagram
    actor Ops as Staff or Manager
    participant SPA as React SPA
    participant Core as Core Service
    participant CDB as Core DB

    Ops->>SPA: Open showtime check-in console (SCR-OPS-04)
    SPA->>Core: GET /api/v1/operations/showtimes/:showtimeId/audience [JWT]
    Core->>Core: Verify role (Staff or Manager) and derived cinema_id scope
    alt Wrong role (e.g. Admin or Customer, QAS-07)
        Core-->>SPA: 403 Forbidden
    else Showtime outside assigned cinema cluster (BR-92)
        Core-->>SPA: 404 Not Found (no existence leak)
    else Scoped Staff or Manager
        Core->>CDB: Query paginated audience list (independent of check-in time window)
        Core-->>SPA: 200 OK (audience list and ticket admission states)
    end

    Ops->>SPA: Scan or submit ticket QR identifier
    SPA->>Core: POST /api/v1/operations/showtimes/:showtimeId/check-in [JWT]
    Core->>Core: Enforce scan rate limit (BR-71), role, and cinema scope
    Core->>CDB: Begin TX and lock ticket, booking, and showtime rows (serialize vs UC-15)
    Core->>CDB: Check showtime match, confirmed booking, valid ticket, on_sale, Core DB time before start
    alt All admission guards hold
        Core->>CDB: Update ticket checked_in (1 QR admits full Couple pair) and insert CheckIn record
        CDB-->>Core: Commit transaction
        Core-->>SPA: 200 OK (admitted, timestamp, responsible account)
    else Invalid, cancelled, wrong showtime, already checked in, or time window closed (BR-68)
        CDB-->>Core: Rollback lock
        Core-->>SPA: 409 Conflict / 422 Unprocessable (no CheckIn created, state unchanged)
    end
```

**Behavioral and concurrency invariants:**

- **Protected lookup (`UC-14`, `BR-102`–`BR-103`).** Core accepts booking codes in request bodies and enforces the send and attempt limits. Code-only responses omit QR and contact details. Store a keyed OTP digest tied to the challenge. On success, consume the OTP and issue an independent random authorization whose digest is stored in Core. The SPA keeps the token in memory and sends `X-Booking-Access` on authorized detail and cancellation requests. Core checks expiry and booking binding on use. Apply `no-store` and redact those credentials. The checkout context, Customer ownership and Admin cancellation paths retain their existing separate authorization.
- **Cancellation serialization and full scope (`UC-15`, `UC-20`, `BR-36`–`BR-42`, `BR-93`):** Core authorizes the self-service or Admin path and calls the same whole-booking cancellation service. It takes the canonical locks and rechecks confirmed booking, `on_sale`, `clock_timestamp()` strictly before scheduled start, and zero checked-in tickets. The transaction cancels the booking, invalidates tickets, releases seats and records one full refund obligation. An Admin cancellation also records the authenticated actor, reason and time in that transaction.
- **Local cancellation, seat release, and compensation (`BP-07`, `AD-04`, `EXT-01`, `EXT-02`):** A successful local cancellation transitions Booking to `cancelled` (`BK-04`), invalidates all associated tickets (`TK-03`), releases booked seats (`SS-05`) with a post-commit `WSS` availability broadcast (`EXT-01`) alongside polling fallback, and records one full-refund obligation (`PC-02`) with durable outbox work in Core. Payment executes the simulated refund (or `EXT-02` gateway refund when enabled) idempotently; Core learns completion through authenticated HMAC result delivery/verification (`PC-04`). User feedback reflects the verified outcome.
- **Unused-payment reversal consistency (`BR-78`–`BR-79`):** Unused successful payments are reversed through the same compensation interface, with a distinct reason and operation identity (`PC-03`). Failed or unknown compensation stays pending for bounded retry and never recreates a booking or restores cancelled tickets.
- **Scoped audience viewing and atomic QR check-in (`UC-22`, `BR-43`–`BR-50`, `BR-68`–`BR-69`, `BR-92`):** Staff/Manager check-in verifies rate limits (`BR-71`), role (`403 Forbidden` for `Admin` or non-operational callers), derived `cinema_id` scope (`404 Not Found` for resources outside the assigned cluster), QR identity, showtime match, confirmed booking, unused ticket, `on_sale` status, and `clock_timestamp() < scheduled_start`. One atomic Core transaction records the single `CheckIn` row with server timestamp and responsible account (1 QR check-in admits the complete pair for a Couple Seat Selection). Cancellation and check-in cannot both win. Audience-list viewing is scoped independently of admission's time window, and check-in neither releases a booked seat nor changes Booking state (`TK-02`).

The Admin endpoint accepts `{ reason }` trimmed to 1–255 characters. On success
it returns HTTP `200` with authoritative booking and refund statuses. Core
returns `403` for a disallowed role, `404` for a missing booking, `422` for an
invalid reason, and `409` when the current state prevents cancellation. A repeat
after cancellation creates no new obligation. The UI re-reads authorized
details after a timeout or conflict. A verified completed refund updates the
refund status independently of cancellation.

### 6.4 Seat synchronization and isolated-seat / couple-seat concurrency

```mermaid
---
title: Real-Time Seat Sync, Polling Fallback & Guarded Hold Flow (UC-10)
---
sequenceDiagram
    actor User as Guest or Customer
    participant SPA as React SPA
    participant Shared as Shared Domain Rules
    participant Core as Core Service
    participant CDB as Core DB

    User->>SPA: Open showtime seat map (SCR-BKG-01)
    SPA->>Core: Subscribe WSS showtime channel and buffer seat deltas [EXT-01]
    SPA->>Core: GET /api/v1/showtimes/:id/seats [TanStack Query]
    Core->>CDB: Read current ShowtimeSeat states, layout and seat version together
    Core-->>SPA: 200 OK (authoritative versioned seat map snapshot)
    SPA->>SPA: Apply buffered deltas newer than the snapshot, in version order

    par Continuous seat synchronization (QAS-03)
        alt WebSocket healthy (EXT-01 primary)
            Core-->>SPA: Push versioned seat delta [WSS, post-commit only]
            SPA->>SPA: Apply the next version or refetch on a gap
        else WebSocket unavailable or disconnected (AD-05 fallback)
            loop Bounded non-overlapping poll (paused in background tab)
                SPA->>Core: Poll seats via TanStack Query [AbortSignal dedupe]
                Core-->>SPA: 200 OK (latest seat states, <= 5s freshness target)
            end
        end
    and Seat selection and hold submission
        User->>SPA: Toggle Regular, VIP, or Couple unit
        SPA->>Shared: Run pure Couple and segment isolated-seat check
        Shared-->>SPA: Instant UI validation feedback
        User->>SPA: Confirm seat selection
        SPA->>Core: POST /api/v1/showtimes/:id/holds [unitIds]
        Core->>Core: Enforce rate limit (BR-71) and hold-cap per session/IP (QAS-12)
        Core->>CDB: Begin TX and lock Showtime -> Booking -> ShowtimeSeat
        Core->>CDB: Re-read seats and verify on_sale and Core DB time before start
        Core->>Shared: Expand Couple pairs and run pure segment check on locked rows
        alt Seats available, Couple intact, and selection satisfies BR-86
            Core->>CDB: Reserve unit seats (expires_at = Core DB time + 10 min)
            CDB-->>Core: Commit transaction
            Core-->>SPA: Broadcast held seats to channel subscribers [WSS, EXT-01]
            Core-->>SPA: 201 Created (hold ID, locked unit list, authoritative expiresAt)
        else Competing hold won, hold-cap exceeded, or rule failed (BR-61, BR-86)
            CDB-->>Core: Rollback lock
            Core-->>SPA: 409 Conflict or 422 Unprocessable (fresh seat availability)
        end
    end
```

#### 1. Real-time synchronization and bounded polling fallback (`EXT-01`, `AD-05`, `QAS-03`)

- **Versioned post-commit updates (`EXT-01`):** Increment a per-showtime seat version in the same Core transaction as each committed change to availability, including hold revision and expiry. Emit one delta for the resulting version after commit. REST reads the seats and version from the same database snapshot. On initial subscription and reconnect, the SPA buffers deltas while fetching the snapshot, ignores versions already included, and applies consecutive newer versions. A gap triggers another REST snapshot. A low-frequency refresh while the tab is visible also repairs a missed final delta. The initial deployment uses one Core instance. Additional replicas require distribution of committed updates to each instance serving subscribers.
- **Bounded non-overlapping polling (`AD-05`):** `React SPA` manages seat-map reads with `TanStack Query 5`. When WebSocket is connected and healthy, periodic REST polling is throttled/disabled; when WebSocket disconnects or degrades, bounded REST polling activates (`≤ 5 s` fallback target in `QAS-03` vs. `≤ 1 s` push via `WSS`). `TanStack Query` avoids overlapping network requests through key-based request deduplication, `AbortSignal` cancellation of superseded fetches, and disabling background-tab polling (`refetchIntervalInBackground: false`). On reconnect or window refocus, the SPA resynchronizes against an authoritative REST snapshot.
- **Advisory UI vs. transactional authority (`QAS-12`, `QAS-14`):** Neither `WSS` updates nor polling responses reserve seats in the browser. Two competing users clicking the same seat within network latency both reach `Core`, where deterministic lock ordering (`§4.3`) and the unique per-showtime seat ownership constraint guarantee **at most `1` winner** while the losing client receives `409 Conflict` plus updated availability to re-render `SeatMap`. Rate limiting (`BR-71`) and per-session/IP active-hold limits (`BR-03`, `QAS-12`) prevent phantom seat locking.

#### 2. Atomic Couple-seat semantics (`BR-07`, `BR-87`, `DEC-07`)

- **Single reservation unit:** A `Couple` pair maps two adjacent physical seats in `SeatMap` to **one logical selectable unit**. Both `SPA` (`SeatMap` + `bookingReducer`) and `Core` hold/release APIs operate on unit identifiers or validated complete pairs; requests naming half of a Couple pair are rejected (`422`).
- **All-or-nothing lifecycle coupling:** Holding (`SS-02`), expiring (`SS-03`), confirming (`SS-04`), and releasing upon whole-booking cancellation (`SS-05`) mutate both physical `ShowtimeSeat` rows within the same `Core DB` transaction. Upon confirmation (`BK-02`), one Couple `SeatSelection` produces **1 `Ticket` (1 QR identifier)** (`DEC-07`), and one `TK-02` check-in admits the complete pair (`UC-22`).

#### 3. Shared segment-based isolated-seat validation (`BR-13`–`BR-17`, `BR-85`–`BR-88`)

- **Continuous seating segments (`BR-15`, `BR-88`):** Seat layouts partition each row into ordered **seating segments** split wherever an aisle, structural gap, or row boundary occurs. Units across separate segments are never treated as adjacent, and a `Couple` unit counts as one contiguous selectable node within its segment (`BR-87`).
- **Before-vs-after differential invariant (`BR-14`, `BR-16`, `BR-85`, `BR-86`):** Every unit `booked` or `held` by *another* caller is treated as unavailable; the requesting caller's own active holds are overlaid with their requested final selection (`BR-85`). An `available` unit is isolated when it has no `available` neighbor within the same segment. The server compares isolated units *before* and *after* applying the requested selection:
  - **Permitted:** Selections that leave zero new isolated units may fill or preserve a pre-existing isolated gap (BR-16). BR-86 also permits a contiguous group with exactly one newly isolated unit at a physical segment edge when the same segment offers no eligible gap-free placement of the same party size and seat-type counts.
  - **Rejected (`422`):** New isolation outside the BR-86 exception.
- **Single pure domain implementation (`packages/shared`, `QA-01`, `AVS-06`):** Both segment partitioning and isolated-seat diff evaluation live as pure, side-effect-free JavaScript functions in `packages/shared`. `React SPA` runs them locally before dispatch for immediate UX guidance, while `Core Service` re-executes the identical function inside its serialized `Core DB` transaction over locked seat rows (`BR-17`). Keeping the logic pure guarantees FE/BE parity and lets Vitest verify edge cases (aisles, row edges, Couple units, existing holds, pre-existing gaps) without a database.

### 6.5 Operational report calculation

`GET /api/v1/operations/reports` accepts the required `dateFrom` and `dateTo`
local calendar dates and optional `movieId` and `cinemaId`. Here `cinemaId`
identifies a `Cinema Cluster` through the showtime's screening room. Core
validates the range and applies Manager cluster scope before grouping. An explicitly selected
cinema outside the assigned cluster returns `404`. Admin may query all clusters.

Core calculates `BR-94`–`BR-97` using one consistent view of Core DB. It first
selects the showtimes, then aggregates bookings/refunds, Tickets and physical
seat rows separately to avoid multiplying totals across joins. The response
includes the applied period, gross and net VND revenue, completed and pending
refund VND amounts, net ticket count, booked and sellable seat counts, and
occupancy (`null` for zero capacity). The same definitions apply to totals and
movie/cinema/date breakdowns. See [Database Design](database-design.md#53-performance-considerations-required-perf-01-perf-06-perf-07-ext-05).

### 6.6 Extension providers and account linking

#### EXT-02 — VNPAY Sandbox

- Payment owns the VNPAY 2.1.0 Sandbox adapter. Enable it only in configured
  demo environments with a Sandbox merchant terminal and public HTTPS IPN.
  Simulation remains the default for local/E2E/CI. The SPA offers VNPAY only
  when server configuration and the order meet the Sandbox limits. It shows
  an unavailable state before starting an attempt if the mode is unusable.
- Use a stable, merchant-generated `vnp_TxnRef` per Payment attempt and persist
  it with the original request date so Payment can query and refund the same
  charge. Core and Payment store integer VND. The VNPAY option requires at least 5,000 VND. Convert to VNPAY's `vnp_Amount`
  units (VND × 100) at the adapter boundary. Bound `vnp_ExpireDate` to the
  original hold or earlier showtime cutoff and format it in GMT+7.
- The return URL only sends the browser to the Core-backed result screen.
  Payment verifies the VNPAY IPN signature, terminal, merchant reference,
  transaction result and collected amount. Payment success requires both
  `vnp_ResponseCode` and `vnp_TransactionStatus` equal to `00`. An authentic successful charge
  can confirm a booking only through the signed IPN and Core's `BR-32`/`BR-80`
  guards. A signed amount mismatch never confirms a booking. Record it for
  inquiry and reverse the verified unused charge under `BR-78`. Apply the
  provider's IPN acknowledgement codes after durable classification.
- Deduplicate valid callbacks by a digest of verified provider fields. Each
  accepted result uses the same local attempt and an immutable internal event.
  Replays reuse that result. A later distinct outcome gets a new event identity.
  Reconcile unknown outcomes with authenticated QueryDr or the merchant
  reconciliation process. An inquiry does not confirm a booking. A verified
  charge found after the booking cutoff goes through Core's unused-payment
  reversal path with evidence source `verified_reconciliation`, which Core
  accepts only for compensation. Allow a new attempt or mode switch only after the previous
  attempt is known to allow a retry under the original hold.
- Both an eligible cancellation refund and reversal of an unused charge use
  VNPAY full refund (`vnp_TransactionType=02`). Payment preserves their distinct
  internal reasons and uses one compensation operation ID. An API acceptance
  or processing status (`05` or `06`) is not terminal completion. Verify the refund outcome
  for the specific operation before recording completion or attempting reissue.

[VNPAY payment and IPN](https://sandbox.vnpayment.vn/apis/docs/thanh-toan-pay/pay.html),
[QueryDr and refund](https://sandbox.vnpayment.vn/apis/docs/truy-van-hoan-tien/querydr%26refund.html),
[transaction status codes](https://sandbox.vnpayment.vn/apis/docs/bang-ma-loi/).

#### EXT-03 — Gemini 3.1 Flash-Lite

Core calls the Gemini API using `gemini-3.1-flash-lite`. Core maps Vietnamese
questions to an allowlisted discovery intent and validated catalog filters
(movie, cinema or public time range). It sends the intent, permitted filter
values and published DTOs only. Raw user questions, conversation history,
private records and session data stay out of model requests. The model has
no tools or access to database queries, booking mutations or live seat holds.

Request structured suggestions containing approved response types and
movie/showtime IDs. Core validates the schema and membership in the supplied
public records. Render guidance from local templates and facts and links from
Core's DTOs. For unsupported questions, unknown facts, timeout,
quota limits or invalid output, offer the normal movie/showtime filters.
Local/CI use stubs. Demo enables the model with a server-only key and a
bounded request timeout. Keep booking usable while the assistant is offline.

[Gemini model and structured output support](https://aistudio.google.com/docs/models/gemini-3.1-flash-lite).

#### EXT-04 — Google identity and explicit linking

Core uses Google OpenID Connect authorization code flow with PKCE `S256`.
Bind one-time `state` and `nonce` to a short-lived browser flow. Verify the ID
token signature, issuer, audience, expiry, nonce and verified email. Store
Google `sub` as the provider subject, and keep provider tokens out of SPA
storage. The SPA callback removes the authorization code and state from the
address before forwarding them to Core.

For sign-in, Core resolves `(google, sub)` first. A linked identity signs in
only to an active, verified Customer. A changed Google email never changes the
local email or account ownership. With no identity or local email match,
Core can create a verified Customer only if Google is authoritative for the
address (`@gmail.com` or managed Workspace indicated by `hd`). Other addresses
use local verification under `BR-98`. An existing email match provides no
authentication or link. Offer generic guidance to use existing sign-in.

Linking starts in the authenticated Customer profile after password
reauthentication. Store the purpose, target user, current session version
and refresh family with the browser-bound OAuth flow. After the browser returns,
the SPA posts the code and state to Core's auth path. Core reads the existing
restricted refresh cookie on this same-site request to check the bound active
family and role. It requires matching verified
emails, and atomically inserts the link with unique constraints on the
Google subject and the Customer's provider slot. A collision leaves the
accounts and current session intact. Successful linking preserves the local
account, booking history and current session.

[Google OpenID Connect](https://developers.google.com/identity/openid-connect/openid-connect),
[Google guidance on email authority](https://developers.google.com/identity/gsi/web/reference/html-reference),
[Google OIDC discovery](https://accounts.google.com/.well-known/openid-configuration),
[OAuth security best current practice](https://www.rfc-editor.org/rfc/rfc9700.html).

#### Extension acceptance checks

| Integration | Required verification |
| --- | --- |
| VNPAY | Check amount encoding and hold cutoff. Browser return alone issues zero tickets. A verified IPN confirms once. Wrong-amount, duplicate and late outcomes preserve Core rules. Refund processing and timeout stay outstanding until specifically verified. |
| Gemini | Capture outbound calls to prove that only approved intent/filters and public DTOs leave Core. Reject out-of-catalog IDs and exercise Vietnamese queries, timeout/quota fallback and continued checkout. |
| Google | Test sign-in by `sub`, same-email collision without automatic linking, explicit link after password confirmation, replayed callback, and cancellation or role/session change during consent. |

Provider contract tests use stubs in CI. Run a separate demo smoke test with
the configured Sandbox merchant, Gemini project and Google OAuth client.

## 7. Development view — Internal backend and frontend architecture

### 7.1 Monorepo structure and package dependencies

Following `AD-10`, the codebase uses a single JavaScript (`ES2023`, ESM `"type": "module"`) monorepo separating the browser client, the three independent Express 5 services, and a strictly pure shared package. This repository selects a pnpm Workspace, pinned in the root package manifest; workspace tooling is outside the prompt's prescribed stack and must be paired with consistent CI enforcement.

#### Proposed monorepo directory layout

*(Proposed module boundaries below define target code organization; they do not claim pre-existing source directories prior to implementation.)*

```text
CinemaBookingSystem/
├── apps/
│   └── web/                  # React 19 SPA (Vite, CSR)
├── services/
│   ├── core/                 # Core Service (Express 5, Knex 3)
│   ├── payment/              # Payment Service (Express 5, Knex 3)
│   └── notification/         # Notification Service (Express 5, Knex 3)
├── packages/
│   └── shared/               # Pure ESM contracts & domain logic
│       ├── schemas/          # Browser-safe Zod 4 schemas
│       ├── contracts/        # Canonical enums & S2S envelopes
│       ├── domain/           # Seat, Couple & pricing rules
│       └── formatters/       # Intl time, VND & mask helpers
├── e2e/                      # Playwright E2E (UC-01..UC-05)
├── docker-compose.yml        # Local full-stack Compose setup
├── .env.example              # Non-secret env templates (ARC-06)
└── .github/workflows/        # Automated PR CI/CD workflows
```

| Workspace / Path | Tech Stack | Primary Responsibilities |
| --- | --- | --- |
| `apps/web` | React 19, Vite, React Router 8, TanStack Query 5, Flux, shadcn/ui, Recharts | CSR discovery, live `SeatMap`, booking/checkout flow, operations & admin UI (`SCR-*`) |
| `services/core` | Node.js 22, Express 5, Knex 3, `pino`, `jose`, `ws` | Auth & `EXT-04` Google OAuth, catalog/pricing, showtimes, holds & `EXT-01` WS sync, bookings, QR check-in, reports, SSR share pages, `EXT-03` LLM assistant, outbox & hold-expiry workers |
| `services/payment` | Node.js 22, Express 5, Knex 3, `pino` | Payment attempts, simulated checkout, `EXT-02` gateway adapter & IPN verification, compensation/refunds, signed result outbox |
| `services/notification` | Node.js 22, Express 5, Knex 3, Nodemailer, `qrcode` | Email job intake/inbox deduplication, escaped HTML templates, QR rendering, SMTP delivery & retry outbox |
| `packages/shared` | Pure ES2023 modules with `zod` 4 | Shared validation schemas, canonical enums/error codes, pure isolated-seat/Couple/`BR-23` rules, `Asia/Ho_Chi_Minh` & VND formatters |

#### UML package diagram — Monorepo compile-time dependencies

```mermaid
---
config:
  layout: dagre
title: UML Package Diagram — Monorepo Compile-Time & Subpath Dependencies
---
flowchart TB
    subgraph CONSUMERS["Workspace Consumer Packages (Zero Lateral Imports)"]
        direction LR
        WEB["«package»<br/>apps/web<br/>(React 19 Vite SPA)"]
        CORE["«package»<br/>services/core<br/>(Express 5 + WS + SSR)"]
        PAY["«package»<br/>services/payment<br/>(Express 5 + EXT-02)"]
        NOTIF["«package»<br/>services/notification<br/>(Express 5 + SMTP + QR)"]
        E2E["e2e/ (Playwright)<br/>tests/performance/ (k6)"]
    end

    subgraph SHARED_PKG["«package» packages/shared (Pure ES2023 ESM — Zero Framework, DB, DOM, or Secrets)"]
        direction LR
        P_SCH["«package» ./schemas<br/>Browser-safe Zod 4 DTO schemas"]
        P_CTR["«package» ./contracts<br/>Canonical enums, errors &amp; S2S envelopes"]
        P_DOM["«package» ./domain<br/>Isolated-seat, Couple &amp; BR-23 rules"]
        P_FMT["«package» ./formatters<br/>Intl VN time, VND &amp; PII maskers"]
    end

    WEB -.->|"«import» tree-shaken client subpaths"| P_SCH & P_DOM & P_FMT
    CORE -.->|"«import» all subpaths"| SHARED_PKG
    PAY -.->|"«import» S2S contracts, schemas, money utils"| P_CTR & P_SCH & P_FMT
    NOTIF -.->|"«import» job contracts, schemas, formatters"| P_CTR & P_SCH & P_FMT
    E2E -.->|"«use» assertions &amp; formatters (black-box)"| P_SCH & P_FMT

    style CONSUMERS fill:#f8fafc,stroke:#64748b,color:#0f172a
    style SHARED_PKG fill:#eff6ff,stroke:#2563eb,color:#1e3a8a
```

#### Dependency, purity, and coverage rules

| Rule / Concern | Architectural Constraint | Rationale & Driver |
| --- | --- | --- |
| **Strict DAG into `packages/shared`** | Only `apps/web` and `services/*` import from `packages/shared`. Lateral imports (`core ↔ payment`, `core ↔ notification`, `web → services/*`) are forbidden at lint/package level | Enforces service independence (`ARC-02`, `ARC-04`) and prevents browser builds from pulling server code (`QAS-04`, `ARC-06`) |
| **Zero side effects in `packages/shared`** | `packages/shared` imports no `express`, `knex`, `pg`, `fs`, `window`/`document`, or `process.env` secrets; functions take explicit inputs/clocks | Allows Vitest unit tests (`≥ 8` cases/module) to run without DBs and guarantees FE/BE parity on `BR-17`, `BR-23`, and `BR-87` (`QAS-17`, `QAS-21`) |
| **Client bundle hygiene** | Only public `VITE_*` configuration and client-safe shared modules enter `apps/web/dist/`; backend env schemas and S2S secrets stay inside `services/*` | Prevents credential leakage in SPA bundles (`SEC-09`, `ARC-06`, `QAS-13`) and protects the `≤ 250 KB` gzip initial payload budget (`QAS-04`) |
| **Backend coverage mapping (`services/api`)** | QA-06 maps to three Vitest coverage jobs, one for each of `services/core`, `services/payment`, and `services/notification`. Each job must meet 60% independently on all four metrics. | §10.3 defines source inclusion, thresholds and evidence. |

#### External library boundaries and tech stack allocation

All workspaces target `Node.js >= 22 LTS` with native ESM (`"type": "module"`) and `ES2023` JavaScript (`.js`/`.jsx`, retaining React Router 8 package verification and `pnpm` audit clarification in `§12.2`). External libraries are scoped per package so browser bundles never include server dependencies and shared code stays pure:

| Package / Scope | Allocated External Dependencies | Isolation & Tree-Shaking Rule |
| --- | --- | --- |
| **`packages/shared`** | `zod` 4 for `./schemas`. `./contracts`, `./domain` and `./formatters` use pure ESM. | Browser-safe schema and rule imports. OpenAPI generators and registry metadata belong to the Express workspaces. |
| **`apps/web`** | `react` 19, `react-dom`, `react-router` (Data Router v8), `@tanstack/react-query` 5, `react-hook-form`, `@hookform/resolvers`, `tailwindcss` 4, copied `shadcn/ui` primitives, `recharts`, `vite` | Browser-only runtime (`PERF-03` initial bundle `≤ 250 KB` gzip); receives only public `VITE_*` config (`ARC-06`) |
| **`services/core`** | `express` 5, `knex` 3, `pg` (PostgreSQL 17), `jose`, `bcrypt`, `cookie-parser`, `helmet`, `cors`, `express-rate-limit`, `pino`, `pino-http`, `swagger-ui-express`, `ws` (`EXT-01`), Node built-in `crypto`/`fetch` (S2S Ed25519/HMAC, OAuth `EXT-04`, LLM `EXT-03`) | Owns browser auth, CORS/Origin checks, `scopeToCinema`, and WebSocket seat hub; never exposes DB driver or private keys to `apps/web` |
| **`services/payment`** | `express` 5, `knex` 3, `pg`, `helmet`, `express-rate-limit`, `pino`, `pino-http`, `swagger-ui-express`, Node built-in `crypto`/`fetch` (S2S auth, HMAC webhook, `EXT-02` gateway HTTP/IPN) | No browser CORS or session cookies (`AD-01`); accepts S2S commands and signed gateway IPNs only |
| **`services/notification`** | `express` 5, `knex` 3, `pg`, `helmet`, `express-rate-limit`, `pino`, `pino-http`, `swagger-ui-express`, `nodemailer`, `qrcode` | No browser CORS; renders escaped HTML/QR e-tickets and dispatches via SMTP |
| **Monorepo root (`devDependencies`)** | `eslint`, `vitest`, `supertest`, `@testing-library/react`, `@playwright/test`, `redocly` CLI (OpenAPI lint/drift), `npm audit` | QA and contract verification tooling stay outside runtime container layers. The EXT-05 runner installs the k6 binary separately. |

#### Build outputs, test layout, and packaging artifacts

- **Build & OpenAPI contract pipeline:** Because all packages use pure `ES2023` JavaScript, `packages/shared` is consumed directly via workspace ESM `exports` without an extra TypeScript build step. During build/CI, each Express service generates its `OpenAPI 3.1` document from shared `zod` 4 schemas via `zod-to-openapi` (served via `swagger-ui-express` and verified with `Redocly CLI`), while `apps/web` runs `vite build` to emit static assets under `apps/web/dist/` with route-level `lazy()` chunks (`≤ 250 KB` gzip entry budget).
- **Test placement in the repository:**
  - *Unit & component suites:* `Vitest` unit specs (`*.test.js`, `≥ 8` cases/module) and React Testing Library (`RTL`, `≥ 2` components) live inside `packages/shared`, `apps/web`, and `services/*` domain layers (`QA-01`, `QA-03`).
  - *API integration suites:* `Vitest + Supertest` suites live under `services/*/tests/integration/`, executing against isolated test PostgreSQL databases with controlled peer-service stubs (`QA-02`). Include them with each service's unit tests in the §10.3 coverage run.
  - *End-to-end & load suites:* `Playwright` specs (`UC-01`–`UC-05`) live in `e2e/` and run against the integrated Docker Compose stack (`QA-04`). The [k6 EXT-05 benchmarks](../tests/performance/README.md) live in `tests/performance/` and run separately against local Compose or the selected benchmark deployment.
- **Deployable packaging artifacts:** Builds produce **four** clean runtime artifacts:
  1. **Static SPA bundle (`apps/web/dist/`):** Deployable to static edge hosting (Vercel in cloud) or the local Nginx/static `web` Compose container.
  2. **Three Express Docker images (`core`, `payment`, `notification`):** Multi-stage Node 22 LTS container images copying only the owning service, `packages/shared`, its Knex `migrations/` and `seeds/`, and pruned production `node_modules` (excluding test suites, dev tooling, `.env`, and sibling service code).

```mermaid
---
config:
  layout: dagre
title: Build, Contract Generation & Packaging Artifact Flow
---
flowchart LR
    subgraph SRC["1. Workspace Sources"]
        direction TB
        S_WEB["apps/web<br/>(React 19 JSX + Vite)"]
        S_SH["packages/shared<br/>(Pure ESM: zod 4, rules, Intl)"]
        S_CORE["services/core<br/>(+ Knex migrations &amp; seeds)"]
        S_PAY["services/payment<br/>(+ Knex migrations &amp; seeds)"]
        S_NOTIF["services/notification<br/>(+ Knex migrations &amp; seeds)"]
        S_E2E["e2e/ (Playwright)<br/>tests/performance/ (k6)"]
    end

    subgraph BLD["2. Build, Contract &amp; Verification Gates"]
        direction TB
        B_VITE["Vite Production Build<br/>(lazy chunks, public VITE_* only)"]
        B_OAPI["OpenAPI 3.1 Generation<br/>(zod-to-openapi + Redocly lint)"]
        B_TEST["Unit, Integration &amp; E2E Gates<br/>(Vitest, RTL, Supertest &gt;= 60%, Playwright)"]
        B_DOCKER["Docker Multi-Stage Packaging<br/>(Node 22 slim, prod deps + migrations)"]
    end

    subgraph ART["3. Packaging &amp; QA Artifacts"]
        direction TB
        A_SPA["Static SPA Bundle<br/>apps/web/dist/ (&lt;= 250 KB init gzip)"]
        A_CORE["core Docker Image<br/>(core + shared + migrations + openapi)"]
        A_PAY["payment Docker Image<br/>(payment + shared + migrations + openapi)"]
        A_NOTIF["notification Docker Image<br/>(notify + shared + migrations + openapi)"]
        A_RPT["Contract &amp; QA Evidence<br/>(openapi.json, coverage, Playwright/k6)"]
    end

    S_WEB & S_SH --> B_VITE --> A_SPA
    S_SH & S_CORE & S_PAY & S_NOTIF --> B_OAPI
    SRC -->|"All workspaces"| B_TEST

    B_OAPI & B_TEST -->|"Pass gates"| B_DOCKER
    B_OAPI & B_TEST --> A_RPT

    B_DOCKER --> A_CORE & A_PAY & A_NOTIF

    style SRC fill:#f8fafc,stroke:#64748b,color:#0f172a
    style BLD fill:#eff6ff,stroke:#2563eb,color:#1e3a8a
    style ART fill:#f0fdf4,stroke:#16a34a,color:#14532d
```

### 7.2 Backend service modules and C4 Level 3 MVC component diagrams

Each Express 5 service separates HTTP routes and middleware guards, controllers,
domain/service logic, Knex persistence repositories, and response DTOs/views
(`AD-07`). Express controllers validate requests and delegate business operations;
domain services enforce rules and transaction boundaries; Knex repositories
execute parameterized persistence; DTO mappers and HTML/email renderers define
permitted output. These are proposed module boundaries, not claims about
pre-existing source directories.

#### Uniform MVC pipeline across all backend services

```mermaid
---
title: Standard Express 5 MVC Request & Worker Pipeline
---
flowchart LR
    REQ(["HTTP / S2S Request"]) --> RT["1. Routes & OpenAPI<br/>(/api/v1, /health, Swagger UI)"]
    RT --> MW["2. Middleware Pipeline<br/>(helmet, cors/Origin, requestId, rateLimit,<br/>JWT/S2S auth, authorize, scopeToCinema, zod)"]
    MW -->|"Validated input"| CTRL["3. Controllers<br/>(extract actor/scope context,<br/>invoke domain service)"]
    CTRL --> SVC["4. Domain Services<br/>(TX boundary, §4.3 locks,<br/>packages/shared rules, outbox)"]
    SVC <--> REPO["5. Knex Repositories<br/>(parameterized SQL, sort allowlists,<br/>trx handle)"]
    REPO <--> DB[("Owned PostgreSQL<br/>Database")]
    SVC -->|"Domain result"| DTO["6. DTOs & Renderers<br/>(allowlists, PII mask,<br/>escaped HTML/email)"]
    DTO --> RES(["HTTP / JSON / HTML<br/>Response"])

    MW -.->|"400 / 401 / 403 / 413 / 429"| ERR["Centralized Error Handler<br/>(uniform JSON + requestId,<br/>0 stack/SQL leaks)"]
    SVC -.->|"404 / 409 / 422 / 500"| ERR
    ERR --> RES

    WRK["In-Process Workers<br/>(outbox relay, expiry cleanup, SMTP retry)"] -->|"Poll / execute"| SVC
```

| Layer | Strict Responsibility | Prohibited Coupling |
| --- | --- | --- |
| **Routes & OpenAPI** | Mount `/api/v1/*` and `/health`; register `zod` schemas with `zod-to-openapi` | No business logic, SQL, or direct `req`/`res` HTML building |
| **Middlewares** | Enforce security headers, `requestId` tracing, rate/body limits, JWT/S2S auth, RBAC `authorize`, `scopeToCinema`, and `zod` input parsing | No DB writes beyond auth/rate-limit checks or silent cross-cluster fallbacks |
| **Controllers** | Map validated inputs to one service call and serialize via DTO mapper | No Knex queries, raw password/token fields, or `stack` exposure |
| **Services (Domain)** | Own local TX boundaries (`§4.3`), post-lock Core DB time guards, `packages/shared` rules, and post-commit triggers (`WSS`, outbox) | No Express `req`/`res` objects or cross-service DB access (`ARC-04`) |
| **Repositories (Knex)** | Parameterized queries, allowlisted `ORDER BY` columns (`SEC-04`), TX handle (`trx`) propagation | No raw SQL string concatenation or reading sibling-service schemas |
| **Workers (In-process)** | Outbox relay (`AD-04`), hold-expiry / showtime cutoff cleanup (`Core`), SMTP retry (`Notification`) | No browser-facing state or bypassing `Core` confirmation invariants |

#### Diagram A — C4 Level 3 Component Diagram: Core Service (`services/core`)

```mermaid
---
config:
  layout: dagre
title: Component diagram — Core Service (C4 Level 3)
---
flowchart TB
    %% External Containers & Systems (Consistent with Level 2)
    SPA["React SPA<br/>[Container]<br/>Customer &amp; staff web application"]
    CRAWLER["Social Platform Crawler<br/>[External System]<br/>Facebook &amp; Zalo link-preview bots"]
    GOOGLE["Google Identity Provider<br/>[External System]<br/>OAuth / OIDC authentication (Extension: EXT-04)"]
    LLM["External LLM Service<br/>[External System]<br/>AI virtual assistant provider (Extension: EXT-03)"]
    PAY_EXT["Payment Service<br/>[Container]<br/>Payment &amp; refund orchestration"]
    NOTIF_EXT["Notification Service<br/>[Container]<br/>Email rendering &amp; delivery"]
    CDB[("Core Database<br/>[Container: PostgreSQL 17]<br/>Core domain tables, inbox &amp; outbox")]

    %% Container Boundary
    subgraph CORE_SVC["Core Service [Container: Node.js 22, Express 5]"]
        direction TB

        subgraph CORE_WEB["HTTP &amp; Realtime Edge"]
            ROUTES["API &amp; SSR Router<br/>[Component: Express Router]<br/>/api/v1, /share/:id, /health &amp; OpenAPI spec"]
            MW["Security &amp; Validation Pipeline<br/>[Component: Express Middleware]<br/>CORS, rate limit, JWT/HMAC auth, RBAC &amp; Zod"]
            CTRL["MVC Controllers &amp; DTO Mappers<br/>[Component: Controllers]<br/>Request orchestration, PII masking &amp; error envelope"]
            WSS_MOD["Realtime Seat Hub<br/>[Component: WebSocket Server]<br/>Per-showtime rooms &amp; post-commit seat broadcast"]
        end

        subgraph CORE_DOM["Domain Service Modules"]
            MOD_ID["Identity &amp; Access Module<br/>[Component: Domain Service]<br/>Auth, refresh token families &amp; Google OIDC"]
            MOD_CAT["Catalog &amp; Showtime Module<br/>[Component: Domain Service]<br/>Cinemas, rooms, movies, pricing &amp; showtime lifecycle"]
            MOD_BKG["Reservation &amp; Booking Module<br/>[Component: Domain Service]<br/>Seat holds, Couple rules, booking lock &amp; cancellation"]
            MOD_TKT["Ticketing, Check-in &amp; Reports<br/>[Component: Domain Service]<br/>QR ticket issuance, admission &amp; scoped analytics"]
            MOD_PUB["Public Share &amp; AI Assistant<br/>[Component: Domain Service]<br/>Escaped SSR Open Graph pages &amp; grounded LLM prompts"]
            MOD_INT["Integration &amp; Outbox Module<br/>[Component: Application Service]<br/>Transactional outbox staging &amp; payment webhook inbox"]
        end

        subgraph CORE_DATA["Persistence &amp; Background Execution"]
            REPO["Data Access Layer<br/>[Component: Knex Repositories]<br/>Parameterized SQL &amp; row-level locking"]
            WORKERS["Background Workers<br/>[Component: In-Process Scheduler]<br/>Outbox relay &amp; hold/showtime expiry jobs"]
        end
    end

    %% Incoming External Traffic
    SPA -->|"Makes API calls [HTTPS, REST/JSON]"| ROUTES
    CRAWLER -->|"Fetches SSR share pages [HTTPS]"| ROUTES
    PAY_EXT -->|"Delivers signed payment results [HTTPS, Webhook]"| ROUTES
    SPA <-->|"Subscribes to live seat updates [WSS]"| WSS_MOD

    %% Edge Pipeline
    ROUTES --> MW --> CTRL
    CTRL --> CORE_DOM

    %% Internal Domain & Realtime Interactions
    MOD_BKG & MOD_ID -->|"Stages events &amp; processes webhooks"| MOD_INT
    MOD_BKG -->|"Emits post-commit seat delta"| WSS_MOD
    WORKERS -->|"Triggers expired hold &amp; cutoff release"| MOD_BKG

    %% Persistence
    CORE_DOM -->|"Reads/writes domain &amp; outbox state"| REPO
    WORKERS -->|"Polls pending outbox &amp; expiry candidates"| REPO
    REPO -->|"Executes queries [SQL/TCP]"| CDB

    %% Outgoing External Calls
    MOD_ID -->|"Exchanges auth code &amp; verifies ID token [HTTPS, OIDC]"| GOOGLE
    MOD_PUB -->|"Sends grounded public movie prompts [HTTPS, REST/JSON]"| LLM
    WORKERS -->|"Dispatches payment &amp; refund commands [HTTPS, REST/JSON]"| PAY_EXT
    WORKERS -->|"Dispatches email delivery jobs [HTTPS, REST/JSON]"| NOTIF_EXT

    %% Standard C4 Legend
    subgraph LEGEND["Legend"]
        direction LR
        LC_IN["Component (Internal Module)"]
        LC_EXT["Container (External Service / DB)"]
        LE["External System"]
    end

    classDef component fill:#85bbf0,stroke:#5d82a8,color:#000000
    classDef container fill:#438dd5,stroke:#2e6295,color:#ffffff
    classDef external fill:#8a8a8a,stroke:#5f5f5f,color:#ffffff

    style CORE_SVC fill:#f8fafc,stroke:#64748b,stroke-dasharray: 5 5,color:#0f172a
    style CORE_WEB fill:#eff6ff,stroke:#93c5fd,color:#1e3a8a
    style CORE_DOM fill:#eff6ff,stroke:#93c5fd,color:#1e3a8a
    style CORE_DATA fill:#eff6ff,stroke:#93c5fd,color:#1e3a8a

    class ROUTES,MW,CTRL,WSS_MOD,MOD_ID,MOD_CAT,MOD_BKG,MOD_TKT,MOD_PUB,MOD_INT,REPO,WORKERS,LC_IN component
    class SPA,PAY_EXT,NOTIF_EXT,CDB,LC_EXT container
    class CRAWLER,GOOGLE,LLM,LE external
```

#### Diagram B — C4 Level 3 Component Diagrams: Payment & Notification Services

```mermaid
---
config:
  layout: dagre
title: Component diagrams — Payment & Notification Services (C4 Level 3)
---
flowchart TB
    %% Sibling Containers & External Systems (Consistent with Level 2)
    CORE_CALL["Core Service<br/>[Container]<br/>Booking, checkout &amp; refund orchestration"]
    PGW["Payment Gateway<br/>[External System]<br/>Online payment &amp; refund (Extension: EXT-02)"]
    EMAIL["Email Delivery System<br/>[External System]<br/>Transactional email service (SMTP)"]
    PDB[("Payment Database<br/>[Container: PostgreSQL 17]<br/>Attempts, refunds &amp; outbox")]
    NDB[("Notification Database<br/>[Container: PostgreSQL 17]<br/>Email jobs, templates &amp; logs")]

    subgraph PAY_SVC["Payment Service [Container: Node.js 22, Express 5]"]
        direction TB

        subgraph P_EDGE["S2S &amp; IPN Edge"]
            P_ROUTES["Payment &amp; IPN Router<br/>[Component: Express Router]<br/>/api/v1/payments, /ipn, /health &amp; OpenAPI"]
            P_MW["S2S &amp; IPN Security Pipeline<br/>[Component: Express Middleware]<br/>API Key + Ed25519, signed IPN &amp; Zod"]
            P_CTRL["Controllers &amp; DTO Mappers<br/>[Component: Controllers]<br/>Command handling &amp; safe DTO responses"]
        end

        subgraph P_DOM["Domain Service Modules"]
            P_ATT["Attempts, Simulation &amp; Gateway<br/>[Component: Domain Service]<br/>Charge lifecycle, mock &amp; EXT-02 adapter"]
            P_COMP["Compensation &amp; Outbox Module<br/>[Component: Domain Service]<br/>Idempotent refund, reversal &amp; inbox dedupe"]
        end

        subgraph P_DATA["Persistence &amp; Relay"]
            P_REPO["Data Access Layer<br/>[Component: Knex Repositories]<br/>Parameterized SQL &amp; tx safety"]
            P_WORK["Outbox Relay Worker<br/>[Component: In-Process Scheduler]<br/>Signed HMAC result delivery"]
        end
    end

    subgraph NOTIF_SVC["Notification Service [Container: Node.js 22, Express 5]"]
        direction TB

        subgraph N_EDGE["S2S API Edge"]
            N_ROUTES["Notification Router<br/>[Component: Express Router]<br/>/api/v1/notifications, /health &amp; OpenAPI"]
            N_MW["S2S Security Pipeline<br/>[Component: Express Middleware]<br/>API Key + Ed25519, rateLimit &amp; Zod"]
            N_CTRL["Controllers &amp; DTO Mappers<br/>[Component: Controllers]<br/>Job intake &amp; delivery status DTOs"]
        end

        subgraph N_DOM["Domain &amp; Delivery Modules"]
            N_IN["Job Intake &amp; Inbox Module<br/>[Component: Domain Service]<br/>Idempotent sender + delivery_id guard"]
            N_TPL["Templates &amp; QR Renderer<br/>[Component: Renderer Service]<br/>Escaped HTML emails &amp; QR generation"]
            N_SMTP["SMTP Delivery Adapter<br/>[Component: Infrastructure Adapter]<br/>Nodemailer send &amp; attempt recording"]
        end

        subgraph N_DATA["Persistence &amp; Retry"]
            N_REPO["Data Access Layer<br/>[Component: Knex Repositories]<br/>Parameterized SQL &amp; delivery logs"]
            N_WORK["SMTP &amp; Outbox Retry Worker<br/>[Component: In-Process Scheduler]<br/>Bounded retry for failed SMTP jobs"]
        end
    end

    %% Payment Service Flows
    CORE_CALL -->|"Submits payment &amp; refund commands [HTTPS, REST/JSON]"| P_ROUTES
    PGW -->|"Sends signed IPN webhook [HTTPS]"| P_ROUTES
    P_ROUTES --> P_MW --> P_CTRL --> P_DOM
    P_DOM -->|"Reads/writes attempts &amp; outbox"| P_REPO
    P_ATT -->|"Creates charges &amp; refunds [HTTPS]"| PGW
    P_WORK -->|"Polls pending payment results"| P_REPO
    P_WORK -->|"Delivers signed HMAC event [HTTPS, Webhook]"| CORE_CALL
    P_REPO -->|"Executes queries [SQL/TCP]"| PDB

    %% Notification Service Flows
    CORE_CALL -->|"Submits verification, ticket &amp; reset jobs [HTTPS, REST/JSON]"| N_ROUTES
    N_ROUTES --> N_MW --> N_CTRL --> N_IN
    N_IN --> N_TPL --> N_SMTP
    N_DOM -->|"Reads/writes jobs &amp; attempts"| N_REPO
    N_WORK -->|"Polls due retry jobs"| N_REPO
    N_WORK -->|"Triggers bounded SMTP retry"| N_SMTP
    N_SMTP -->|"Sends HTML e-tickets &amp; emails [SMTP]"| EMAIL
    N_REPO -->|"Executes queries [SQL/TCP]"| NDB

    %% Standard C4 Legend
    subgraph LEGEND["Legend"]
        direction LR
        LC_IN["Component (Internal Module)"]
        LC_EXT["Container (Sibling Service / DB)"]
        LE["External System"]
    end

    classDef component fill:#85bbf0,stroke:#5d82a8,color:#000000
    classDef container fill:#438dd5,stroke:#2e6295,color:#ffffff
    classDef external fill:#8a8a8a,stroke:#5f5f5f,color:#ffffff

    style PAY_SVC fill:#f8fafc,stroke:#64748b,stroke-dasharray: 5 5,color:#0f172a
    style NOTIF_SVC fill:#f8fafc,stroke:#64748b,stroke-dasharray: 5 5,color:#0f172a
    style P_EDGE fill:#eff6ff,stroke:#93c5fd,color:#1e3a8a
    style P_DOM fill:#eff6ff,stroke:#93c5fd,color:#1e3a8a
    style P_DATA fill:#eff6ff,stroke:#93c5fd,color:#1e3a8a
    style N_EDGE fill:#eff6ff,stroke:#93c5fd,color:#1e3a8a
    style N_DOM fill:#eff6ff,stroke:#93c5fd,color:#1e3a8a
    style N_DATA fill:#eff6ff,stroke:#93c5fd,color:#1e3a8a

    class P_ROUTES,P_MW,P_CTRL,P_ATT,P_COMP,P_REPO,P_WORK,N_ROUTES,N_MW,N_CTRL,N_IN,N_TPL,N_SMTP,N_REPO,N_WORK,LC_IN component
    class CORE_CALL,PDB,NDB,LC_EXT container
    class PGW,EMAIL,LE external
```

#### Service module ownership summary

- **Core Service (`services/core`):** Identity & sessions (`EXT-04` Google OAuth), cinema configuration, catalog, pricing, showtimes, reservations (`EXT-01` WSS seat sync), bookings, tickets/check-in, reporting (`FR-18`), SSR public sharing & AI assistant (`EXT-03`), and integration delivery (outbox/inbox + hold-expiry cleanup).
- **Payment Service (`services/payment`):** Payment attempts, simulation, external gateway adapter & IPN verification (`EXT-02`), compensation (refunds and reversals), and signed HMAC result delivery.
- **Notification Service (`services/notification`):** Idempotent job intake, escaped HTML template & QR code rendering, Nodemailer SMTP transport, and bounded retry/delivery attempt tracking.

### 7.3 Frontend architecture — routes, components, Flux, and state placement

`apps/web` is a client-rendered (`CSR`) React 19 SPA using Vite, React Router 8 Data
Router (`createBrowserRouter`, subject to package-version confirmation noted in
`§12.2`), TanStack Query 5, Context + `useReducer` (Flux), `react-hook-form` +
`zod`, copied `shadcn/ui` primitives, Tailwind CSS 4, and Recharts. Client route
guards and pure client validation support responsiveness and usability; server-side
authentication, RBAC/cinema scoping, and transactional validation in `Core` remain
authoritative (`AD-01`, `SEC-03`).

#### Nested Data Router tree and bundle-splitting strategy (`SCR-*`, `QAS-04`)

To keep the initial entry bundle `≤ 250 KB` gzip (`PERF-03`, `QAS-04`), public
discovery routes load eagerly while secondary, checkout, operational, admin, and
chart-heavy modules load via `lazy()` route boundaries. All route definitions align
with [Information Architecture and Sitemap](sitemap.md):

| Route Group & Shell | Matched `SCR-*` & Extension Routes | Guard / Context | `loader` / `action` & Bundle Strategy |
| --- | --- | --- | --- |
| **Public & Auth** (`PublicShell`) | `/` (`SCR-PUB-01`), `/movies/:movieId` (`SCR-PUB-02`), `/sign-in` (`SCR-AUTH-01` + `EXT-04`), `/register` (`SCR-AUTH-02`), `/verify-email` (`SCR-AUTH-03`), `/auth/google/callback` (`EXT-04`), `/booking-lookup` (`SCR-BKG-06`), contextual AI Drawer (`EXT-03`) | Public / Guest; authenticated callers redirect away from auth forms | Eager core shell; `loader` primes public catalog/showtimes into TanStack Query; `action` submits login/lookup (`POST`, code kept out of URL) |
| **Customer Account** (`PublicShell`) | `/account/profile` (`SCR-ACC-01`), `/account/bookings` (`SCR-ACC-02`) | Authenticated `Customer` | Route `lazy()` chunk; `loader` requires valid in-memory session (`refresh` recovery if needed) and reads own profile/history |
| **Checkout & Booking Detail** (`CheckoutShell`) | `/showtimes/:showtimeId/seats` (`SCR-BKG-01` + `EXT-01`), `/checkout/:bookingId/concessions` (`SCR-BKG-02`), `/checkout/:bookingId/review` (`SCR-BKG-03`), `/checkout/:bookingId/payment` (`SCR-BKG-04` + `EXT-02`), `/checkout/:bookingId/result` (`SCR-BKG-05`), `/bookings/:bookingId` (`SCR-BKG-07` + modal `SCR-BKG-08`) | `Guest` / `Customer` with verified booking context (never URL ID alone) | Route `lazy()` chunk; `loader` verifies current server booking/hold state without extending deadlines; `action` commits hold/lock/payment/cancel via `Core` |
| **Operations** (`OpsAdminShell`) | `/operations/showtimes*` (`SCR-OPS-01`–`03`, `S/M/A`), `.../check-in` (`SCR-OPS-04`, `S/M`), `/operations/bookings*` (`SCR-OPS-05`–`06`, `M/A`), `/operations/reports` (`SCR-OPS-07`, `M/A`) | Authenticated `Staff` / `Manager` / `Admin` (UX role guard; `Core` enforces `403`/`404`) | Separate `lazy()` Ops chunk; `SCR-OPS-07` additionally isolates heavy `Recharts` into a dedicated dynamic chunk |
| **Admin Setup** (`OpsAdminShell`) | `/admin/cinemas*` (`SCR-ADM-01`–`02`), `.../rooms*` (`SCR-ADM-03`–`04`), `/admin/rooms/:roomId/seat-map` (`SCR-ADM-05`), `/admin/genres` (`SCR-ADM-06`), `/admin/movies*` (`SCR-ADM-07`–`08`), `/admin/prices*` (`SCR-ADM-09`–`10`), `/admin/combos*` (`SCR-ADM-11`–`12`), `/admin/users*` (`SCR-ADM-13`–`14`) | Authenticated `Admin` only | Separate `lazy()` Admin chunk; mutations invalidate relevant TanStack Query keys upon `200`/`201` |
| **Fallback & Recovery** (`SCR-SYS-01`) | `/forbidden`, unmatched `*`, contextual `errorElement` boundaries | Any caller | Safe feedback with role-preserving recovery links; never leaks private owner or stack details |

#### Diagram A — Component and shell hierarchy

```mermaid
---
config:
  layout: dagre
title: Frontend Shell & Reusable Component Architecture (apps/web)
---
flowchart TB
    APP["App Root<br/>(Router + QueryClient + AuthSession + Booking + ErrorBoundary)"]

    subgraph SHELLS["1. Layout Shells (Responsive 360 / 768 / 1280 px)"]
        direction LR
        PUB_S["PublicShell<br/>(Nav, filters, AI Drawer EXT-03)"]
        CHK_S["CheckoutShell<br/>(Step progress, expiresAt timer, Summary)"]
        OPS_S["OpsAdminShell<br/>(Role-scoped sidebar, Breadcrumbs)"]
    end

    subgraph VIEWS["2. Feature Screens (Lazy Route Outlets)"]
        direction LR
        V_PUB["Public &amp; Account<br/>(Discovery, Movie, Auth/OAuth, Profile)"]
        V_BKG["Booking Flow<br/>(Seats, Combos, Checkout, Ticket)"]
        V_OPS["Cinema Ops<br/>(Showtimes, QR Check-in, Reports)"]
        V_ADM["System Admin<br/>(Cinemas, Rooms, Seat Editor, Pricing, Users)"]
    end

    subgraph PRIMS["3. Shared Feature Components"]
        direction LR
        SEATMAP["SeatMap<br/>(Tiles, WSS EXT-01 + polling,<br/>shared segment rules)"]
        FORMS_TBL["Forms &amp; DataTable<br/>(react-hook-form + zod,<br/>URL pagination &amp; filters)"]
        QR_VIEW["TicketQRCard &amp; Dialogs<br/>(QR quiet zone, readable ID,<br/>confirmation modals)"]
        CHARTS["ReportsCharts (Lazy)<br/>(Recharts revenue, sales<br/>&amp; occupancy)"]
    end

    BASE["4. UI Primitives &amp; Shared Utilities<br/>(shadcn/ui + Tailwind 4 + packages/shared: Dialog, Sheet, Button, Badge, VND &amp; VN time)"]

    APP --> PUB_S & CHK_S & OPS_S

    PUB_S --> V_PUB
    CHK_S --> V_BKG
    OPS_S --> V_OPS & V_ADM

    V_BKG & V_ADM -->|"Seat grid &amp; editor"| SEATMAP
    V_BKG & V_OPS & V_PUB -->|"Ticket &amp; modals"| QR_VIEW
    V_OPS -->|"Analytics"| CHARTS
    VIEWS -->|"CRUD forms &amp; tables"| FORMS_TBL

    PRIMS --> BASE

    style SHELLS fill:#f8fafc,stroke:#64748b,color:#0f172a
    style VIEWS fill:#eff6ff,stroke:#2563eb,color:#1e3a8a
    style PRIMS fill:#f0fdf4,stroke:#16a34a,color:#14532d
```

#### Diagram B — Booking Flux data flow synchronized with server lock (`BR-84`)

```mermaid
---
title: Booking Draft Flux Flow & Authoritative Server Lock Handoff
---
flowchart LR
    ACT["UI Action<br/>(toggle seat/Couple, set combo qty, edit contact)"] --> DISP["dispatch(action)<br/>(with packages/shared pure rules)"]
    DISP --> RED["bookingReducer<br/>(pure draft state transitions,<br/>blocked once serverLocked = true)"]
    RED --> CTX["BookingContext<br/>(showtimeId, draftUnits, draftCombos,<br/>contact, bookingId, lockStatus)"]
    CTX --> VIEW["React View<br/>(SeatMap, Concessions, Review, Header Timer)"]

    VIEW -->|"Submit hold or Confirm review"| MUT["React Router action /<br/>TanStack Mutation -> Core API"]
    MUT -->|"Core commits hold (UC-10) or<br/>locks Booking & price snapshot (BR-84)"| SRV["Core Server State<br/>(Authoritative hold expiresAt, locked total)"]
    SRV -->|"Invalidate & refetch Query cache +<br/>dispatch(SYNC_SERVER_LOCK)"| RED
```

- **Pre-lock Flux draft (`SCR-BKG-01`–`SCR-BKG-03`):** User selections flow strictly along `Action → dispatch → bookingReducer → BookingContext → View`, running `packages/shared` Couple, isolated-seat, and VND pricing helpers for instant UI previews without asserting server ownership.
- **Post-lock read-only enforcement (`BR-84`):** Once the user confirms review and initiates payment (`SCR-BKG-04`), `Core` locks the pending booking contents and price snapshot, returning `lockStatus = locked`. `bookingReducer` blocks local cart mutations (`draft` actions ignored), `TanStack Query` holds the authoritative server snapshot, and back navigation renders read-only review states until a terminal result (`confirmed`, `expired`, `cancelled`) resets the draft.

#### Frontend state placement rules

| Frontend state | Proposed home | Examples |
| --- | --- | --- |
| Server-owned resources | TanStack Query 5 | Movies, seat availability (`WSS` delta + fallback polling), booking results, scoped reports; invalidate/refetch after mutations |
| Shareable navigation choices | URL/search parameters | Cinema/date/format/time filters, table pagination, sort parameters (never booking codes or PII) |
| Cross-component booking draft | Context + `useReducer` | Selected showtime/seats/combos before server lock; transitions read-only once `BR-84` locks checkout |
| Form and transient UI state | `react-hook-form` / local state | Field validation (`zod`), open modal/drawer (`EXT-03`), active scan tab |
| Access token | Memory-only session state | Held in React auth context RAM (15-min JWT); never stored in `localStorage`, `sessionStorage`, or URL |

Use React Router Data Router with loaders/actions/nested routes and coordinate
loader data with the query cache so reloads re-read authoritative server state.
Components never duplicate business authority, and route guards remain a UX aid
behind mandatory server authorization. All views enforce responsive layouts at
`360` / `768` / `1280` px (`UI-01`–`UI-06`), WCAG AA contrast, keyboard-accessible
focus restoration across dialogs, clear Vietnamese labels, and shared `Intl`
formatters (`Asia/Ho_Chi_Minh`, `VND`).

## 8. Security and trust boundaries

### 8.1 Trust boundary diagram

All browser inputs, URL identifiers, client-computed totals, third-party redirects,
and external provider callbacks are treated as **untrusted** until verified at a
server perimeter. Internal services and PostgreSQL databases sit behind explicit
service-authentication and least-privilege isolation boundaries (`ARC-02`, `ARC-04`,
`SEC-01`–`SEC-09`).

```mermaid
---
config:
  layout: dagre
title: Security Trust Boundaries & Perimeter Controls
---
flowchart TB
    subgraph Z1["Boundary 1: Untrusted External Zone (Clients &amp; External Systems)"]
        direction LR
        BRW(["End-User Browser<br/>(Untrusted client, RAM JWT + Strict cookie)"])
        CRW["Social Crawlers<br/>(Public SSR GET bots)"]
        GGL["Google IdP [EXT-04]<br/>(OIDC provider)"]
        PGW["Payment Gateway [EXT-02]<br/>(Redirect return &amp; IPN sender)"]
        LLM["External LLM [EXT-03]<br/>(External inference API)"]
    end

    subgraph Z2["Boundary 2: Edge / Static SPA Zone"]
        EDGE["Static SPA Edge Hosting<br/>(apps/web dist/ via HTTPS: Nginx / Vercel)<br/>Public VITE_* only · CSP / HSTS · AD-06 origin"]
    end

    subgraph Z3["Boundary 3: Public &amp; User-Auth Application Zone (Core Service)"]
        CORE_B["Core Service Perimeter [Express 5 + WS Hub]<br/>Explicit CORS &amp; Origin check · Rate/Body limit ·<br/>jose JWT · Refresh cookie · authorize · scopeToCinema ·<br/>zod validate · SSR HTML escape · LLM grounding"]
    end

    subgraph Z4["Boundary 4: Private Service APIs and Signed Gateway IPN"]
        direction LR
        PAY_B["Payment Service Perimeter [Express 5]<br/>Constant-time API Key + Ed25519 (60s) ·<br/>Signed Gateway IPN verifier · HMAC emitter"]
        NOTIF_B["Notification Service Perimeter [Express 5]<br/>Constant-time API Key + Ed25519 (60s) ·<br/>HTML &amp; QR escaping · Minimal snapshot intake"]
    end

    subgraph Z5["Boundary 5: Isolated Data, Mailbox &amp; Secret Zone (Private Network Only)"]
        direction LR
        CDB[("Core PostgreSQL<br/>(core_role only)")]
        PDB[("Payment PostgreSQL<br/>(payment_role only)")]
        NDB[("Notification PostgreSQL<br/>(notification_role only)")]
        MAIL["Mailpit / SMTP<br/>(Internal transport)"]
        SECRETS["Per-Service Env Secrets<br/>(JWT, Refresh, Ed25519,<br/>HMAC, Gateway, LLM keys)"]
    end

    BRW -->|"Load static CSR SPA [HTTPS]"| EDGE
    BRW -->|"API REST + Bearer JWT / Strict cookie<br/>+ WSS seat updates [EXT-01]"| CORE_B
    CRW -->|"GET SSR share HTML [HTTPS]"| CORE_B
    BRW -.->|"OAuth / Gateway browser redirect<br/>(redirect params never trusted)"| GGL & PGW

    CORE_B -->|"OIDC verify [Server client secret]"| GGL
    CORE_B -->|"Public movie/showtime prompt [0 PII]"| LLM

    CORE_B -->|"S2S Boundary: API Key + Ed25519 (aud/scope/60s)"| PAY_B & NOTIF_B
    PAY_B -->|"Webhook Boundary: HMAC + ts (&lt;= 5m) + event_id"| CORE_B
    PAY_B -->|"Signed charge/refund [Gateway secret]"| PGW
    PGW -->|"IPN Boundary: Signature verify"| PAY_B

    CORE_B -->|"Bound SQL + statement_timeout"| CDB
    PAY_B -->|"Bound SQL + statement_timeout"| PDB
    NOTIF_B -->|"Bound SQL + statement_timeout"| NDB
    NOTIF_B -->|"Internal SMTP"| MAIL
    Z3 & Z4 -.->|"Fail-fast env validation at boot (OPS-01)"| SECRETS

    style Z1 fill:#fef2f2,stroke:#dc2626,stroke-dasharray: 5 5,color:#7f1d1d
    style Z2 fill:#fffbeb,stroke:#d97706,stroke-dasharray: 5 5,color:#78350f
    style Z3 fill:#eff6ff,stroke:#2563eb,stroke-dasharray: 5 5,color:#1e3a8a
    style Z4 fill:#f5f3ff,stroke:#7c3aed,stroke-dasharray: 5 5,color:#4c1d95
    style Z5 fill:#f0fdf4,stroke:#16a34a,stroke-dasharray: 5 5,color:#14532d
```

| Boundary Crossing | Exposed Surface | Mandatory Security Gate | Explicit Prohibitions |
| --- | --- | --- | --- |
| **External → Edge (`Z1 → Z2`)** | Static HTML/JS/CSS (`apps/web/dist/`) | HTTPS transport, security headers (`CSP`, `nosniff`, `HSTS`), build-time public `VITE_*` filtering (`SEC-08`, `SEC-09`) | Zero API keys, DB URLs, S2S secrets, or server code in `dist/` |
| **External → Core (`Z1 → Z3`)** | `/api/v1/*`, `/share/:id`, `/auth/google/callback`, `WSS` | Explicit credentialed CORS allowlist + `Origin` check (`SEC-05`), rate/body limits (`SEC-06`), JWT verification (`SEC-01`), hashed `Strict` refresh cookies (`SEC-02`), `authorize` + `scopeToCinema` + `404` IDOR (`SEC-03`), `zod` + HTML escaping (`SEC-04`), prompt sanitization (`EXT-03`) | Browser never trusts client totals/states (`BR-23`, `BR-84`); Guest lookup codes stay out of URLs; redirect returns never confirm payments |
| **Core ↔ Auxiliary Services (`Z3 ↔ Z4`)** | Internal REST commands & HMAC result callbacks | Constant-time `X-API-Key` + short-lived `Ed25519` service token (`60 s`, `aud`/`scope`); webhook callbacks add `HMAC` + `timestamp ≤ 5 min` + `event_id` (`SEC-07`) + configured destinations | End-user JWTs and browser CORS are rejected at `Payment` and `Notification` (`AD-01`); services never accept client-supplied callback URLs |
| **External Gateways → Payment (`Z1 → Z4`)** | `EXT-02` gateway IPN webhook endpoint | Gateway cryptographic IPN signature/checksum verification + idempotent attempt matching before emitting HMAC event to `Core` | Raw browser return URL parameters cannot mark a payment attempt successful |
| **Services → Data & Secrets (`Z3/Z4 → Z5`)** | PostgreSQL TCP, internal SMTP, process environment | Separate database & least-privilege DB role per service (`AD-03`), Knex parameter bindings + `statement_timeout`, `pino` log redaction, separate secrets per service/env (`SEC-09`) | Zero cross-service SQL (`ARC-04`); zero unredacted secrets/tokens in logs or `.env` commits |

### 8.2 Security control allocation (`SEC-01`–`SEC-09`)

| Requirement / Scope | Architectural responsibility |
| --- | --- |
| SEC-01 | Core signs/validates 15-minute access JWTs (`exp`, `iss`, `aud`, algorithm allowlist); signing key from env ≥ 32 bytes; SPA keeps access token strictly in memory |
| SEC-02 | Core owns hashed refresh tokens, restricted `HttpOnly`/`Secure`/`SameSite=Strict` cookies, rotation, family reuse detection, and mandatory revocation (logout, password change, account lock) |
| SEC-03 | Core applies `authorize`, `scopeToCinema`, owned-resource/code checks, scoped reports; returns `404` for another user's private resource or approved `BR-92` out-of-cluster resource (`403` on role mismatch) |
| SEC-04 | Each service validates inputs via `zod`; repositories use Knex parameter binding and sort allowlists; React JSX avoids `dangerouslySetInnerHTML` on untrusted input; SSR share pages and email templates escape untrusted data |
| SEC-05 | Public APIs use `Authorization` headers for access tokens; Core validates `Origin` on `/auth/refresh` and `/auth/logout` and configures explicit credentialed CORS origins (no `*` with credentials) |
| SEC-06 | All HTTP services enforce body/rate limits and DB `statement_timeout` / HTTP timeouts; Core additionally rate-limits login, forgot-password, lookup, holds, and check-in, enforces `pageSize ≤ 100`, and caps active holds per session/IP against phantom-hold abuse |
| SEC-07 | S2S requests use constant-time API keys and Ed25519 service tokens (`aud`, `scope`, 60-second lifetime); webhook result delivery additionally uses HMAC, timestamp, and `event_id` (stale signatures `> 5` minutes rejected with `401`) |
| SEC-08 | DTO allowlists and masked guest-lookup PII; no stack traces or DB error leakage; Helmet headers (`CSP`, `HSTS`, `nosniff`), HTTPS, `Cache-Control: no-store` on personal data, and minimal notification snapshots |
| SEC-09 | Fail-fast env validation, separate secrets per service/environment, `.env.example` only in Git, secret/token redaction in `pino` logs, zero secrets in `apps/web/dist/`, and required CI dependency audit (`npm audit`) |
| EXT-01 (WebSocket sync) | Core enforces `Origin` check and connection/subscription rate limits on `WSS` handshakes; broadcasts strictly post-commit sanitized seat deltas with zero PII or private booking details |
| EXT-02 (Gateway IPN) | Payment verifies cryptographic gateway IPN signatures and matches stored attempt/booking IDs before emitting signed HMAC events to Core; browser redirect query parameters are never trusted |
| EXT-03 (LLM assistant) | Core enforces dedicated rate limits (`429`), prompt input validation/length bounds against prompt injection, strict public movie/showtime DTO grounding (`0` PII or private records), and server-only `LLM_API_KEY` |
| EXT-04 (Google OAuth) | Core enforces server-side OAuth `state`/`nonce` validation, verifies Google OIDC ID token signature, `aud`, and verified-email claim (`QAS-22`), and keeps OAuth client secrets server-only |

API keys, HMAC secrets, OAuth client secrets, `LLM_API_KEY`, gateway keys, and
service-token signing material are strictly server-only. Normal end-user JWTs
cannot call private payment/notification commands. Exposed result or gateway IPN
callbacks still require cryptographic verification and never trust browser-supplied
amounts or status. Payment and Notification never accept arbitrary client-provided
callback URLs; destinations come from validated configuration.

Credential distribution/rotation and the user JWT signing algorithm remain in
§12.2. BR-98–BR-104 and BR-109–BR-111 govern account proofs, booking OTPs,
Google linking and credential changes.

### 8.3 Token lifecycle and CSRF/CORS controls (`SEC-01`, `SEC-02`, `SEC-05`)

Complementing the runtime sequence in `§6.1`, the control model below separates
**short-lived bearer authentication** (memory-only JWT for business APIs) from
**stateful refresh session rotation** (restricted cookie + server-side token family)
and pairs both with strict `Origin`/CORS gates (`AD-06`, `QAS-06`–`QAS-08`, `QAS-22`).

```mermaid
---
config:
  layout: dagre
title: Token Lifecycle, Rotation, Reuse Revocation & CSRF/CORS Controls
---
flowchart TB
    subgraph ISSUE["1. Session Issuance (POST /auth/login or Google OAuth EXT-04)"]
        CREDS["Credentials Verified / OIDC ID Token +<br/>state &amp; nonce Validated (QAS-22)"]
        SIGN["Core signs 15-min Access JWT<br/>(iss, aud, exp, alg allowlist, >= 32B env key)"]
        RT_GEN["Generate CSPRNG Refresh Token -> Store token_hash<br/>&amp; family_id in Core DB (status = active)"]
        CREDS --> SIGN & RT_GEN
    end

    subgraph ACCESS["2. Protected Business APIs (SEC-01, SEC-05)"]
        RAM["SPA Memory Only (AuthSessionContext)<br/>Never localStorage, sessionStorage, or URL"]
        API_REQ["Authorization: Bearer JWT<br/>(No session cookie sent to non-auth routes)"]
        JWT_CHK{"Core jose Verifier<br/>Valid sig, iss, aud, exp<br/>&amp; non-'none' alg?"}
        API_OK["200..204 Business Handler<br/>(+ authorize &amp; scopeToCinema)"]
        API_401["401 Unauthorized (QAS-06)<br/>0 state change"]

        RAM --> API_REQ --> JWT_CHK
        JWT_CHK -->|"Yes"| API_OK
        JWT_CHK -->|"Tampered / Expired / alg:none"| API_401
    end

    subgraph REFRESH["3. Refresh, Rotation, Reuse Detection & Revocation (SEC-02, SEC-05)"]
        COOKIE["Browser Cookie (HttpOnly, Secure,<br/>SameSite=Strict, Path=/api/v1/auth)"]
        ORIG{"Explicit CORS &amp;<br/>Origin Check<br/>on /refresh &amp; /logout"}
        CSR_403["403 Forbidden (QAS-08)<br/>Untrusted Origin blocked"]
        DB_CHK{"Lookup token_hash<br/>&amp; family_id in Core DB"}
        ROTATE["Rotate Token (Single-Use)<br/>Mark old hash used, insert new token_hash<br/>in same family_id -> Issue new 15m JWT + cookie"]
        REUSE["REUSE / REPLAY DETECTED (QAS-07)<br/>Token already rotated or revoked -> 401"]
        TRIG["Mandatory Revocation Triggers<br/>Logout · Password Change · Admin Account Lock"]
        REVOKE["Revoke Token Family in Core DB<br/>Clear refresh cookie &amp; wipe RAM JWT"]

        COOKIE --> ORIG
        ORIG -->|"Untrusted Origin / CORS mismatch"| CSR_403
        ORIG -->|"Allowlisted Origin"| DB_CHK
        DB_CHK -->|"Active &amp; Unused"| ROTATE
        DB_CHK -->|"Already Rotated / Revoked"| REUSE
        REUSE --> REVOKE
        TRIG -->|"Origin-checked on /logout"| REVOKE
    end

    SIGN --> RAM
    RT_GEN --> COOKIE
    ROTATE -.->|"Next 15m window"| RAM
    ROTATE -.->|"Updated cookie"| COOKIE

    style ISSUE fill:#f8fafc,stroke:#64748b,color:#0f172a
    style ACCESS fill:#eff6ff,stroke:#2563eb,color:#1e3a8a
    style REFRESH fill:#fef2f2,stroke:#dc2626,color:#7f1d1d
```

#### Token parameters and browser storage contract (`SEC-01`, `SEC-02`)

| Control Attribute | Access Token (`SEC-01`) | Refresh Token (`SEC-02`) |
| --- | --- | --- |
| **Format & Lifetime** | Signed JWT (`15 minutes`), verified by `jose` | CSPRNG opaque random string; bounded session TTL |
| **Validated Claims / Fields** | Cryptographic signature, `iss`, `aud`, `exp`, explicit algorithm allowlist (`alg: none` rejected with `401`) | Stored as one-way `token_hash` linked to `user_id`, `family_id`, `expires_at`, and `revoked_at`/`used_at` in `Core DB` |
| **Key Material** | Env secret/key `≥ 32 bytes`, separate per environment (`SEC-09`) | Hash verification + random secret material strictly in `Core` env |
| **Client Storage & Transport** | **React memory only** (`AuthSessionContext`); transmitted via `Authorization: Bearer` header | Cookie only: `HttpOnly`, `Secure` (HTTPS), `SameSite=Strict`, restricted `Path=/api/v1/auth` |
| **Reuse & Revocation** | Short TTL limits exposure; discarded immediately in SPA on logout or `401` | Single-use rotation; reusing a rotated token triggers **`401` + full `family_id` revocation**; logout, password change, and Admin account lock revoke active families server-side |

#### CSRF, CORS, and OAuth edge controls (`SEC-05`, `AD-06`, `QAS-08`, `QAS-22`)

- **Why business APIs avoid CSRF:** Non-auth API endpoints authenticate exclusively via `Authorization: Bearer` headers rather than cookies, and the refresh cookie's restricted `Path` stops browsers from attaching it outside auth endpoints.
- **`Origin` & CORS perimeter:** Core rejects credentialed wildcard `*` CORS configurations, maintains an explicit allowlist of trusted frontend origins, and validates `Origin` (or `Referer` only if absent per policy check) on `/api/v1/auth/refresh` and `/api/v1/auth/logout`, returning `403 Forbidden` to untrusted cross-site callers (`QAS-08`).
- **Google OAuth (`EXT-04`) session parity.** Core validates a one-time browser-bound OIDC flow and the Google ID token. A sign-in may issue the standard Core session only for an eligible active Customer or a new Customer under BR-104. Explicit linking uses the existing password-reauthenticated Customer session and preserves it on success. See §6.6.
- **Free demo origin (`AD-06`).** Use Vercel's same-origin `/api/*` rewrite for the browser APIs. Keep `SameSite=Strict` on the host-only refresh cookie. Public seat WebSocket uses the Render host with its own Origin check. Verify both paths under §9.2.

### 8.4 Authorization matrix, `scopeToCinema`, and STRIDE threat model (`SEC-03`, `SEC-04`, `SEC-06`–`SEC-09`)

#### Role × Resource × Action authorization matrix

Aligned with [Actor Analysis](actor-analysis.md), access is determined strictly on the
server (`Public` = unauthenticated/open data, `Own` = authenticated user's own records,
`Code` = validated booking-code authorization, `Cinema` = caller's server-assigned
`cinema_cluster_id`, `All` = system-wide, `—` = denied / `N/S` = unspecified and denied
by default):

| Resource & Capability Group | Guest | Customer | Staff | Manager | Admin | Enforcement Notes |
| --- | :---: | :---: | :---: | :---: | :---: | --- |
| **Movie/showtime discovery, SSR share & LLM assistant (`EXT-03`)** | Public | Public | Public | Public | Public | Published DTOs only (`0` PII or private bookings) |
| **Customer sign-up, verification & Google OAuth (`EXT-04`)** | ✓ | — | N/S | N/S | N/S | Operational password sign-in uses BR-100 |
| **Customer profile & booking history** | — | Own | N/S | N/S | N/S | Foreign private resources return `404` (`BR-70`) |
| **Seat selection, holds, booking & checkout (`BR-25`, `EXT-01`/`EXT-02`)** | ✓ | ✓ | — | — | — | Operational roles do not book under default role permissions (`actor-analysis.md`) |
| **Booking-code summary and protected QR/cancellation (`UC-14`, `UC-15`)** | Code | Code / Own | — | — | — | Code returns a limited summary. QR or cancellation requires booking-scoped OTP authorization or authenticated Customer ownership. |
| **Showtime audience list & QR check-in (`FR-17`, `UC-22`)** | — | — | Cinema | Cinema | N/S (`403`) | `Admin` denied by default (`BR-50` note); cross-cluster returns `404` (`BR-92`) |
| **Showtime CRUD, room assignment & lifecycle (`FR-14`, `UC-19`)** | — | — | — | Cinema | All | `Manager` limited to own cluster & own cluster's rooms; no room/seat-map editing |
| **Operational booking viewing (`FR-15`, `UC-20`)** | — | — | — | Cinema (read) | All (read) | Manager read scope is tied to the assigned cluster |
| **Operational whole-booking cancellation (`BR-93`, `UC-20`)** | — | — | — | — | All | Admin reason and audit required. Core applies the same cancellation and check-in race guards as self-service. |
| **Revenue, sales & occupancy reports (`FR-18`, `UC-23`)** | — | — | — | Cinema | All | Apply scope before aggregating with `BR-94`–`BR-97` |
| **Cinemas, rooms, seat maps, genres, movies, prices, combos, users (`FR-11`–`FR-13`, `FR-16`)** | — | — | — | — | All | System-wide admin only (`403` for all other roles) |

#### Server-side enforcement: `authorize`, `scopeToCinema`, and IDOR `404` (`BR-70`, `BR-92`, `QAS-09`)

1. **Authentication gate (`auth` middleware):** Verifies the in-memory `Authorization: Bearer` JWT via `jose` against `Core` signing keys and claims (`SEC-01`). Missing, expired, or tampered tokens fail fast with **`401 Unauthorized`**.
2. **Role gate (`authorize(allowedRoles)`):** Checks the authenticated caller's server-resolved role before accessing protected business handlers. Role mismatches (e.g., `Customer` calling `/admin/*`, `Staff` creating showtimes, or `Admin` calling `/operations/.../check-in`) return **`403 Forbidden`** (`QAS-09`).
3. **Tenant/cluster & ownership isolation (`scopeToCinema` + ownership/code checks):**
   - For `Staff` and `Manager`, `scopeToCinema` derives `cinema_cluster_id` strictly from authenticated server account state—never trusting client-supplied `cinemaId`, query filters, or URL segments.
   - Collection queries and `FR-18` reports bind `WHERE cinema_cluster_id = req.auth.cinemaClusterId`; explicit single-resource requests (`showtime`, `room`, `booking`, `ticket`) belonging to an unassigned cluster return **`404 Not Found`** without revealing existence (`BR-92`, `AVS-05`, `AVS-07`).
   - Private Customer/Guest lookups or cancellations targeting another owner's resource likewise return **`404 Not Found`** (`BR-70`, `UC-14`).

#### STRIDE threat model mapped to `SEC-01`–`SEC-09` and extensions

| STRIDE Threat | Concrete Attack Vectors | Mitigating Controls (`SEC-*` / `BR-*`) | Primary Component & Verification |
| --- | --- | --- | --- |
| **Spoofing** | Tampered/expired/`alg: none` JWT; replayed rotated refresh cookie; spoofed S2S callers or gateway IPNs; forged OAuth `state`/`nonce` | `SEC-01` (`jose` verify + env key `≥ 32 B`), `SEC-02` (hashed refresh cookie + family reuse revoke), `SEC-07` (`API Key` constant-time + `Ed25519` `60 s`), gateway IPN signature verify (`EXT-02`), OAuth `state`/`nonce` + verified email (`EXT-04`) | `Core` & `Payment` middlewares (`QAS-06`, `QAS-07`, `QAS-11`, `QAS-22`) |
| **Tampering** | Client-modified prices/totals or post-payment carts; SQL injection in `q`/`sort`; `<script>` XSS in movie titles, booker names, SSR pages, or emails; tampered gateway redirect URLs | Server pricing & `BR-84` lock; `SEC-04` (Knex parameter binding, sort allowlist, `zod`, JSX auto-escape, zero `dangerouslySetInnerHTML`, SSR & email HTML escaping); S2S `HMAC` + `timestamp ≤ 5 min` (`SEC-07`) + `EXT-02` IPN check | `packages/shared`, `Core`, `Payment`, `Notification` (`QAS-10`, `QAS-11`, `AVS-02`) |
| **Repudiation** | Disputed check-in attribution; conflicting cancel vs. payment/refund outcomes; untraced failures across services | Attributable `CheckIn` (Core DB time + actor `user_id`, `BR-50`); decoupled `Outbox`/`Inbox` logs & signed `event_id` (`AD-04`, `AD-08`); end-to-end `requestId` correlation in `pino` JSON logs (`OPS-02`) | `Core`, `Payment`, `Notification` (`QAS-16`, `QAS-19`) |
| **Information Disclosure** | Cross-user booking/ticket IDOR or cross-cluster enumeration; unmasked guest PII; `password_hash`/`token_hash` or SQL/stack traces in responses; secrets in `dist/` or logs; LLM prompt injection (`EXT-03`) | `SEC-03` (`404` on foreign/out-of-cluster IDs), `SEC-08` (DTO allowlists, PII masking, centralized error handler, `Helmet` headers, `Cache-Control: no-store`), `SEC-09` (`pino` secret redaction, clean `dist/`), `EXT-03` public-DTO grounding & `0` PII | All Express services & Vite `dist/` (`QAS-09`, `QAS-13`, `QAS-23`) |
| **Denial of Service** | Floods on login, forgot-password, lookup, holds, check-in, `WSS`, or LLM assistant; phantom seat-holding (`giữ ghế ảo`); huge JSON payloads; `pageSize > 100`; hung queries | `SEC-06` (global & route-specific `express-rate-limit` → `429`, body size cap → `413`, `pageSize ≤ 100`, PostgreSQL `statement_timeout`, bounded HTTP timeouts, per-session/IP active hold cap, `WSS` connection limits, `EXT-03` rate limit) | `Core`, `Payment`, `Notification` (`QAS-12`, `QAS-23`) |
| **Elevation of Privilege** | `Customer` hitting `/admin/*`; `Manager` editing rooms or querying foreign-cluster `FR-18` reports via filters; `Admin` attempting QR check-in; user JWT sent to `Payment`/`Notification` | `SEC-03` (`authorize`, `scopeToCinema` overwriting untrusted `cinemaId` params), `SEC-07` / `AD-01` (private commands use service authentication, and Payment verifies gateway IPN separately), explicit cluster/role provisioning (`Staff`/`Manager`/`Admin` excluded from default `EXT-04` OAuth self-signup) | `Core`, `Payment`, `Notification` (`QAS-09`, `QAS-11`, `QAS-22`) |

## 9. Deployment, operations, and cross-cutting concerns

### 9.1 Local environment (Docker Compose)

```mermaid
---
config:
  layout: dagre
title: Local Docker Compose Topology, Network Isolation & Startup Order
---
flowchart TB
    DEV(["Host Browser · Playwright E2E ·<br/>k6 EXT-05"])

    subgraph COMPOSE["Docker Compose Stack (cinema_net internal bridge network)"]
        direction TB

        subgraph PUBLIC_PORTS["Host-Exposed Services (Configurable Defaults)"]
            direction LR
            WEB_C["web Container<br/>(Nginx serving apps/web/dist)<br/>Host port: 3000 (SPA)"]
            CORE_C["core Container<br/>(Express 5 + WS Hub + SSR)<br/>Host port: 4000 (/api/v1, /share, /docs, WSS)<br/>Boot: Zod env -> Knex migrate &amp; seed -> /health"]
            MAIL_UI["mailpit Container<br/>(Local Demo Mailbox)<br/>Host UI: 8025 · Internal SMTP: 1025"]
        end

        subgraph INTERNAL_ONLY["Internal-Only Containers (No Host Public Exposure Required)"]
            direction LR
            PAY_C["payment Container<br/>(Express 5, S2S internal: 4001)<br/>Boot: Zod env -> Knex migrate -> /health"]
            NOTIF_C["notification Container<br/>(Express 5, S2S internal: 4002)<br/>Boot: Zod env -> Knex migrate -> /health"]
        end

        subgraph DATA_LAYER["Isolated Data &amp; Persistent Storage (Internal Network Only)"]
            direction LR
            PG[("postgres Container (PostgreSQL 17, :5432)<br/>Healthcheck: pg_isready<br/>Init script -> 3 isolated DBs &amp; roles:<br/>core_db · payment_db · notification_db<br/>(+ optional *_test DBs for QA-02)")]
            VOL[("Persistent Volume<br/>pgdata")]
        end
    end

    DEV -->|"HTTPS/HTTP SPA"| WEB_C
    DEV -->|"REST API, SSR, Swagger UI, WSS"| CORE_C
    DEV -->|"Inspect demo OTP &amp; QR emails"| MAIL_UI

    WEB_C -.->|"depends_on: core (service_healthy)"| CORE_C
    CORE_C -->|"Ed25519 + API Key [S2S]"| PAY_C & NOTIF_C
    PAY_C -->|"Signed HMAC webhook [S2S]"| CORE_C

    CORE_C -->|"SQL (core_role) · depends_on healthy"| PG
    PAY_C -->|"SQL (payment_role) · depends_on healthy"| PG
    NOTIF_C -->|"SQL (notification_role) · depends_on healthy"| PG
    NOTIF_C -->|"SMTP :1025 (internal)"| MAIL_UI
    PG --- VOL

    style COMPOSE fill:#f8fafc,stroke:#64748b,color:#0f172a
    style PUBLIC_PORTS fill:#eff6ff,stroke:#2563eb,color:#1e3a8a
    style INTERNAL_ONLY fill:#f5f3ff,stroke:#7c3aed,color:#4c1d95
    style DATA_LAYER fill:#f0fdf4,stroke:#16a34a,color:#14532d
```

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

| Compose Component | Exposure & Startup Gate | Initialization & Runtime Notes |
| --- | --- | --- |
| **`postgres` (PostgreSQL 17)** | Internal `:5432` only; `healthcheck` via `pg_isready`; mounted `pgdata` volume | First-boot init SQL provisions separate `core_db`, `payment_db`, `notification_db`, least-privilege roles (`AD-03`), and optional `*_test` schemas (`QA-02`) |
| **`core` (`services/core`)** | Exposed API/SSR/Swagger/WSS port; waits on `postgres` (`service_healthy`); `/health` readiness check | Validates env (`OPS-01`), runs Core Knex migrations and idempotent 5-role demo seed (`Guest` test data, `Customer`, `Staff`, `Manager`, `Admin` fictional creds), then starts Express + workers |
| **`payment` (`services/payment`)** | Internal S2S port (`cinema_net` only); waits on `postgres` (`service_healthy`); `/health` readiness check | Runs Payment Knex migrations; defaults to deterministic simulated payment mode locally (with `EXT-02` sandbox adapter configurable via env) |
| **`notification` (`services/notification`)** | Internal S2S port (`cinema_net` only); waits on `postgres` (`service_healthy`) & `mailpit` | Runs Notification Knex migrations; delivers verification, invitation, booking OTP and e-ticket messages to `mailpit:1025` |
| **`web` (`apps/web`)** | Exposed static SPA port (`3000`); waits on `core` (`service_healthy`) | Serves production Vite bundle (`dist/`) over Nginx (and can proxy `/api/*` + `/ws` to `core` on same origin to preserve `AD-06` `SameSite=Strict` cookies locally) |
| **`mailpit`** | Web UI exposed (`8025`); SMTP internal (`1025`) | Captures all local demonstration emails without external SMTP credentials (`OPS-04`) |

### 9.2 Cloud topology and `SameSite=Strict` compatibility

The submission cloud profile uses free tiers only for the non-commercial
course demo. It uses the assigned provider domains and synthetic demo data.
Keep usage within provider quotas with paid upgrades and billing disabled.

| Component | Free demo deployment |
| --- | --- |
| SPA | Vercel Hobby at `https://<project>.vercel.app`. Serve the Vite bundle and configure an SPA history fallback for deep links and the Google callback. |
| Core | Render Free Web Service in the same region as the other services and database. Its HTTPS hostname serves Core REST, WSS, `/share/*`, `/docs` and health. Vercel forwards browser HTTP API calls to Core. |
| Payment | Render Free Web Service. VNPAY Sandbox sends signed IPN to its HTTPS hostname. Internal commands use the same HTTPS transport on dedicated routes with SEC-07 service credentials. |
| Notification | Render Free Web Service. Job intake and status use HTTPS with SEC-07 service credentials. The SMTP worker uses Brevo Free during the demo. |
| PostgreSQL | One Render Free PostgreSQL 17 instance with separate `core_db`, `payment_db` and `notification_db` databases, login roles and migration histories. Use internal database addresses with required TLS. |

```mermaid
flowchart LR
    B[Browser] -->|HTTPS| SPA["Vercel Hobby · project.vercel.app"]
    SPA -->|HTTPS API rewrites| CORE[Render Free Core]
    B -->|Direct WSS| CORE
    CORE -->|HTTPS plus service auth| PAY[Render Free Payment]
    PAY -->|HTTPS plus signed result| CORE
    CORE -->|HTTPS plus service auth| N[Render Free Notification]
    V[VNPAY Sandbox] -->|HTTPS signed IPN| PAY
    subgraph PG["One Render Free PostgreSQL 17 instance"]
        D1[(core_db)]
        D2[(payment_db)]
        D3[(notification_db)]
    end
    CORE --> D1
    PAY --> D2
    N --> D3
    N -->|SMTP STARTTLS 2525| M[Brevo Free]
    B -->|HTTPS poster delivery| CDN[Cloudinary Free]
```

#### Assigned domains and session routing

- Vercel forwards `/api/*` over HTTPS to the fixed Core origin before SPA
  routing fallback. Browser auth and business HTTP requests use relative
  `/api/v1/...` URLs. Core sends a host-only `HttpOnly`, `Secure`,
  `SameSite=Strict` refresh cookie with `Path=/api/v1/auth`. Verify the rewrite
  preserves `Set-Cookie`, request cookies, and `Cache-Control: no-store` on
  auth/private responses. Core checks the actual SPA `Origin` for refresh
  and logout. Core's own HTTPS URL serves public Swagger and sharing pages.
- Seat updates open `wss://<core-service>.onrender.com/ws` directly from the
  SPA. Core checks `Origin` against the exact Vercel URL. The public seat
  channel uses no refresh cookie. Reconnect, version resync and REST
  fallback follow AD-05.
- Register the Vercel callback URL for Google OAuth. VNPAY's return URL
  goes to the Vercel result page and its IPN goes directly to Payment.
  Server-to-server URLs use the Render HTTPS hostnames because Free services
  cannot receive private network traffic. Keep S2S handlers behind SEC-07,
  separate from browser routes and outside the Vercel browser rewrite.

[Vercel Hobby](https://vercel.com/docs/plans/hobby),
[Vercel external rewrites](https://vercel.com/docs/routing/rewrites#rewrites-to-external-origins),
[Render Free limits](https://render.com/docs/free),
[Render WebSockets](https://render.com/docs/websocket).

#### Database isolation and free-tier limits

Use the operator connection to provision the three logical databases and
their respective roles on the Free instance. Revoke default public `CONNECT`
where appropriate and grant each service access only to its own database.
Check that each credential succeeds on its own database and is denied on the
other two. Temporarily allow only the operator's IP for bootstrap and backup
via the external connection, then remove external access. Runtime services
use only the internal address and their own credentials.

The three web services share 750 instance-hours per workspace each month.
A service can sleep after 15 minutes without inbound traffic. Check
readiness of all three through real HTTPS before the demo; pending work
remains in PostgreSQL during sleep/restarts. The Free PostgreSQL instance
has 1 GB shared storage and expires after 30 days. Schedule setup within the
submission/demo window and export authorized demo data before expiration.
With no shell or one-off job on Free compute, the operator enables the
atomic first-Admin bootstrap during a controlled Core startup and clears
that bootstrap configuration after successful provisioning. Use the same
controlled startup mechanism for authorized recovery commands on the owning
service. Record a durable, unique command ID before execution so a restart
cannot replay the operation, then clear the temporary configuration.

[Render Free limits](https://render.com/docs/free),
[Render Postgres connectivity and logical databases](https://render.com/docs/postgresql-creating-connecting#adding-multiple-databases-to-a-single-instance).

#### Poster storage and delivery

Use Cloudinary Free for the team's public poster images. Administrators may
upload `JPG`, `PNG`, or `WebP` poster files directly from `SCR-ADM-08` using a
short-lived SHA-1 signature issued by Core (`ADM-16B`,
`POST /api/v1/admin/movies/poster-upload-signature`), targeting the signed
`cinema_posters` upload preset (storing assets in `cinema/posters` with
incoming `800 × 1200` normalization), or paste a versioned HTTPS delivery URL
uploaded through the Media Library. `CLOUDINARY_API_SECRET` stays strictly on
Core (`ARC-06`, `SEC-09`). Core validates the configured account and image path
before storing only `movies.poster_url`. Browsers and crawlers fetch directly
from Cloudinary. Keep `2:3` dimensions, lazy loading and a packaged SPA
placeholder for missing or failed images. Share metadata uses an absolute
approved URL.

[Cloudinary Free plan](https://cloudinary.com/pricing).

#### Email transport and provider limits

Use Brevo Free for the cloud demo. Notification connects to
`smtp-relay.brevo.com:2525` with mandatory STARTTLS (`secure: false`,
`requireTLS: true`) and verifies the server certificate. Use an approved
test sender and check the sender address seen by recipients. Brevo may
replace the domain with `brevosend.com` when the sender uses a free mailbox.
Use test recipients and verify account activation, relay connectivity and
receipt before the demo. Brevo documents 300 daily sends on its Free plan. Keep link tracking disabled for proof-bearing
email. Local and CI use Mailpit at `mailpit:1025`. Treat quota exhaustion or
outages as pending delivery and exercise the full Compose flow in Mailpit
when the external relay is unavailable.

Use Gemini Free quota only with public DTOs. If that quota is unavailable,
the assistant uses the established discovery fallback. VNPAY stays in
Sandbox and Google uses the configured demo OAuth client.

[Render outbound SMTP limits](https://render.com/articles/can-i-send-email-over-smtp-from-render),
[Brevo relay ports](https://help.brevo.com/hc/en-us/articles/10905415650322-Which-SMTP-port-should-I-use-Port-587-465-or-2525),
[Brevo sender-domain behavior](https://help.brevo.com/hc/en-us/articles/16045394674066-Troubleshooting-Domain-authentication),
[Brevo plans](https://help.brevo.com/hc/en-us/articles/208589409-About-Brevo-s-pricing-plans),
[Gemini pricing and Free quota](https://aistudio.google.com/docs/pricing#gemini-31-flash-lite).

#### Cloud acceptance

Record public HTTPS SPA and Swagger URLs, SPA direct-route reload, login,
refresh and logout through the rewrite, direct WSS handshake and fallback,
authenticated S2S calls, database access isolation, poster delivery/fallback,
and receipt of verification and QR mail. Check the active free plans and
quotas before provisioning. This is a time-bounded demo deployment.

### 9.3 Environment variable### 9.3 Environment variable### 9.3 Environment variable matrix and CI/CD pipeline

All configuration uses validated environment variables with **separate secret sets**
across services and environments (`local`, `test`, `prod`). Only non-secret template
keys live in `.env.example`; real `.env` files and credentials are never committed
to Git (`ARC-06`, `SEC-09`). Variable names below illustrate the intended contract;
final keys are frozen in `.env.example` during implementation.

#### Environment variable allocation matrix

| Component | `local` / `test` / `prod` Differences | Public Variables (`VITE_*` Allowed) | Server-Only Secrets & Config (Strict `0` Exposure in Browser / `dist/`) |
| --- | --- | --- | --- |
| **`apps/web` (`Web`)** | `local`/`test`: Compose origin; cloud demo: Vercel Hobby with a relative `/api/v1` base and direct Render `wss` URL (`AD-06`) | `VITE_API_BASE_URL`, `VITE_WS_URL` (`EXT-01`), non-secret availability loaded from Core | **None permitted** (`ARC-06`: all `VITE_*` variables are compiled into static client JS chunks) |
| **`services/core` (`Core`)** | Separate DB (`core_db` / `core_db_test` / managed PostgreSQL), separate signing keys per env; `DEMO_SEED_ENABLED` off in `prod` | N/A | `PORT`, `NODE_ENV`, `CORE_DATABASE_URL`, `CORS_ALLOWED_ORIGINS`, `APP_ORIGIN`, `CORE_PUBLIC_ORIGIN`, `JWT_ACCESS_SECRET` (`≥ 32 B`), `JWT_ISSUER`, `JWT_AUDIENCE`, `REFRESH_TOKEN_PEPPER`, `COOKIE_SECURE`, `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`, `CLOUDINARY_POSTER_UPLOAD_PRESET`, `CLOUDINARY_POSTER_FOLDER`, `PAYMENT_SERVICE_URL`, `NOTIFICATION_SERVICE_URL`, `S2S_ED25519_PRIVATE_KEY`, `PAYMENT_S2S_API_KEY`, `NOTIFICATION_S2S_API_KEY`, `PAYMENT_WEBHOOK_HMAC_SECRET`, `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` / `GOOGLE_CALLBACK_URL` (`EXT-04`), `LLM_API_KEY`, `LLM_MODEL=gemini-3.1-flash-lite` (`EXT-03`) |
| **`services/payment` (`Payment`)** | Separate DB (`payment_db` / `payment_db_test` / managed PostgreSQL); simulation default in local/test, optionally enable VNPAY Sandbox in the demo | N/A | `PORT`, `NODE_ENV`, `PAYMENT_DATABASE_URL`, `CORE_WEBHOOK_URL` (fixed config destination), `CORE_S2S_ED25519_PUBLIC_KEY`, `CORE_S2S_API_KEY_HASH`, `CORE_WEBHOOK_HMAC_SECRET`, `VNPAY_SANDBOX_ENABLED`, `VNPAY_TMN_CODE`, `VNPAY_HASH_SECRET`, `VNPAY_RETURN_URL` (`EXT-02`; fixed Sandbox provider endpoints) |
| **`services/notification` (`Notification`)** | Separate DB (`notification_db` / `notification_db_test` / managed PostgreSQL); `mailpit:1025` in `local`/`test`; Brevo STARTTLS on port `2525` in the cloud demo | N/A | `PORT`, `NODE_ENV`, `NOTIFICATION_DATABASE_URL`, `CORE_S2S_ED25519_PUBLIC_KEY`, `CORE_S2S_API_KEY_HASH`, `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_REQUIRE_TLS`, `SMTP_USER`, `SMTP_PASS`, `EMAIL_FROM` |

#### GitHub Actions CI/CD pipeline (`QA-07`, `OPS-06`)

```mermaid
---
config:
  layout: dagre
title: GitHub Actions PR Verification & Deployment Pipeline
---
flowchart LR
    PR(["Pull Request / Push to main"]) --> PREP["1. Setup &amp; Lint<br/>(ESLint, Node 22 ESM install)"]

    PREP --> UNIT["2a. Unit &amp; Component Tests<br/>(Vitest shared/BE/FE >= 8/module,<br/>RTL >= 2 components)"]
    PREP --> SPEC["2b. Contract &amp; Security Scan<br/>(zod-to-openapi gen, Redocly CLI drift check,<br/>npm audit / equivalent)"]
    PREP --> INTEG["2c. API Integration Tests<br/>(Vitest + Supertest on isolated test DBs,<br/>enforce each service and each metric >= 60%)"]

    UNIT & SPEC & INTEG --> BUILD["3. Build Artifacts &amp; Bundle Audit<br/>(Vite build <= 250 KB init gzip,<br/>grep 0 secrets in apps/web/dist/)"]
    BUILD --> E2E["4. Integrated E2E<br/>(Clean docker compose up -> /health -> migrate/seed<br/>-> Playwright UC-01..UC-05)"]
    E2E --> GATE{"All PR Checks<br/>Green &amp; main branch?"}
    GATE -->|"No (PR feedback)"| STOP(["Block merge &amp; report failures"])
    GATE -->|"Yes (Deploy Gate)"| DEPLOY["5. Deploy Cloud Targets<br/>(Vercel SPA + Render services,<br/>post-deploy /health verification)"]

    style PREP fill:#f8fafc,stroke:#64748b,color:#0f172a
    style BUILD fill:#eff6ff,stroke:#2563eb,color:#1e3a8a
    style E2E fill:#eff6ff,stroke:#2563eb,color:#1e3a8a
    style DEPLOY fill:#f0fdf4,stroke:#16a34a,color:#14532d
```

- Every Pull Request runs linting, Vitest unit tests, React Testing Library component checks, isolated-DB Supertest integration suites and the independent service coverage gates in §10.3, OpenAPI 3.1 drift detection (`Redocly CLI`), dependency auditing (`npm audit`, or lecturer-confirmed equivalent if `pnpm` is used per `§12.2`), `apps/web/dist/` size/secret checks, and Playwright E2E (`UC-01`–`UC-05`) on Docker Compose (`QA-07`).

### 9.4 Observability, CI, and cross-cutting concerns

#### Cross-cutting startup, health, logging, and error-handling standards

| Mechanism | Required Behavior & Implementation Contract | Verified Drivers |
| --- | --- | --- |
| **Fail-fast env validation (`OPS-01`)** | Each service validates `process.env` against a service-specific `zod` 4 schema before creating DB pools or binding Express listeners (verifying URL formats, `JWT_ACCESS_SECRET ≥ 32 B`, key material, and non-wildcard credentialed CORS origins). Missing/invalid variables log safe key names only and exit with status `≠ 0` | `OPS-01`, `SEC-09`, `QAS-18` |
| **Per-service `/health` probe (`OPS-01`)** | Every Express service exposes `GET /health` running a bounded `SELECT 1` probe against its owned PostgreSQL DB. Returns `200 OK` (`{ status: "ok", service, db: "up", timestamp }`) or `503 Service Unavailable` (`{ status: "degraded", service, db: "down", timestamp }`) with zero DB URLs, credentials, or stack traces | `OPS-01`, `OPS-04`, `QAS-18` |
| **`pino` tracing & log redaction (`OPS-02`, `SEC-09`)** | `pino-http` assigns or propagates `X-Request-Id` (`requestId`) across browser calls, outbound S2S headers (`Ed25519`/`HMAC`), and durable outbox/inbox rows (`operation_id`, `event_id`, `delivery_id`). Global `pino.redact` masks `req.headers.authorization`, `req.headers.cookie`, `req.headers['x-api-key']`, `*.password`, `*.password_hash`, `*.token`, `*.refreshToken`, `*.token_hash`, `*.hmac`, `*.secret`, `*.client_secret`, and sensitive PII/codes | `OPS-02`, `SEC-09`, `QAS-19` |
| **Centralized error handler & timeouts (`SEC-06`, `SEC-08`)** | Terminal Express error middleware maps domain/validation/middleware exceptions (`400`, `401`, `403`, `404`, `409`, `413`, `422`, `429`, `500`) to the uniform JSON envelope (`{ code, message, requestId, details? }`). Internal stack traces, raw SQL/`pg` messages, and upstream URLs stay in redacted server logs only, alongside `Helmet` headers, `Cache-Control: no-store` on personal endpoints, HTTP `compression`, PostgreSQL `statement_timeout`, and bounded S2S timeouts | `SEC-06`, `SEC-08`, `PERF-02`, `QAS-12`, `QAS-13` |

- Pino/pino-http structured logs carry a request ID through service calls and
  durable work. Payment/event/job IDs support reconciliation without logging
  tokens, API keys, passwords, or unnecessary contact data.
- Record health, request latency/errors, database failures, seat conflicts,
  outstanding delivery/compensation work, and SMTP attempts. Apply the operator
  rights and sanitized audit rules in §5.4. Alert thresholds can be tuned during
  deployment verification.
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

AD-05 WebSocket seat updates (`EXT-01`) and bounded REST polling fallback must
avoid overlapping requests, resync state on reconnect, and recover from stale
results; final fallback cadence follows measurement. Synchronization cannot
replace transactional reservation checks. `Core` hosts WebSocket support
inside the existing service boundary (`AD-11`), avoiding a fourth Express service.
The [k6 EXT-05 benchmark](../tests/performance/README.md) measures `PUB-05` and
`BKG-01` from a separate runner and contributes to the final performance
report. Run the benchmark separately from mandatory PR checks.

### 10.2 CSR and SSR evaluation plan

CSR remains the main application rendering model. For the required CSR/SSR
comparison, use equivalent public sharing content and record the environment,
dataset, cold/warm conditions, repeated runs, response timing, browser paint
metrics, transferred JavaScript, and Lighthouse results. AD-09 uses a small
Core HTML renderer using escaped public DTOs for that comparison/sharing case;
service-to-service traffic remains REST/JSON. No authenticated personal/booking
data is embedded in share HTML or public caches. Do not replace the main SPA
with Next.js or React Router framework mode.

Measured Cold/Warm Playwright (`N = 5`) and Desktop Lighthouse results for both movie (`/movies/:id` vs. `/share/movies/:id`) and showtime (`/showtimes/:id/seats` vs. `/share/showtimes/:id`) page types are recorded in [doc/csr-ssr-evaluation.md](csr-ssr-evaluation.md) (reproducible via `scripts/benchmark-csr-ssr.js` and `scripts/benchmark-lighthouse.js`).

### 10.3 Architecture-level testing strategy (`QA-01`–`QA-07`)

Testing follows a layered pyramid aligned with the monorepo package boundaries (`§7.1`)
and executed automatically on every Pull Request (`§9.3`):

| Test Layer | Tooling & Isolation Scope | Target Coverage & Verified Architectural Properties | Minimum Threshold & Evidence |
| --- | --- | --- | --- |
| **Unit Tests** | `Vitest` in `packages/shared`, `apps/web`, and `services/*` domain helpers (zero DB or network) | Pure rules (`bookingReducer`, segment-based isolated-seat check, Couple normalization, `BR-23` VND pricing), canonical state guards, `zod` 4 schemas, `Intl` formatters, `Ed25519`/`HMAC` helpers, HTML escaping (`SEC-04`) | `≥ 8` test cases per module (`QA-01`, `QAS-21`) |
| **Component Tests** | `Vitest` + `React Testing Library` (`RTL`) in `apps/web` with mocked API fixtures | Reusable UI primitives: `Form` (`react-hook-form` + `zod` validation & server-error mapping), `SeatMap` (Regular/VIP/Couple selection & live status visuals), and `DataTable` (pagination, filter, allowlisted sort) | `≥ 2` components required; all three primary primitives targeted (`QA-03`, `QAS-21`) |
| **API Integration, Security & Concurrency** | `Vitest` and `Supertest` against each service's own test DB with peer-service stubs | Success/error cases for principal APIs, required security cases, contention and crash recovery | Core, Payment and Notification each meet 60% statements, branches, functions and lines under QA-06. |
| **End-to-End (E2E)** | `Playwright` in `e2e/` against clean Docker Compose stack (`web`, 3 services, `postgres`, `mailpit`) | All 5 mandatory workflows (`UC-01`–`UC-05` / `AVS-01`–`AVS-06`), including 5-role demo seed, Mailpit email verification/QR delivery, `WSS` + fallback seat sync (`QAS-03`), `1 QR/Couple unit` check-in, and masked Guest lookup | All 5 E2E workflows passing on Compose (`QA-04`, `OPS-04`) |
| **Performance, Contract & Supply-Chain** | `k6` (`EXT-05`), `EXPLAIN ANALYZE`, `Lighthouse`, `Vite` bundle check, `Redocly CLI`, `npm audit` | API `p95 < 200 ms` (list) & `< 100 ms` (seat status); initial JS `≤ 250 KB` gzip & `0` secrets in `dist/`; homepage Lighthouse `≥ 80`; OpenAPI 3.1 parity; dependency audit (`npm audit` or agreed equivalent) | Existing CI PR gates and final evidence report. EXT-05 k6 runs provide separate report evidence (`QA-05`, `QA-07`, `PERF-01`–`PERF-08`). |

- **Cross-service stubbing boundary:** Integration suites for `Core` stub HTTP responses from `Payment`, `Notification`, `Google IdP`, and `External LLM` using contract shapes validated against `packages/shared`; `Payment` and `Notification` integration suites stub `Core` callbacks and SMTP (`Mailpit` or mock transport). No integration test reads or writes across another service's test database (`ARC-04`).

#### QA-06 coverage gates for three services

Run a GitHub Actions PR job for each service workspace with Vitest and the V8
provider. Combine that service's unit and isolated API integration tests in
the same coverage run. Explicitly include all runtime JavaScript files in
`src` (including files the tests never import). Include bootstrap, routes,
middleware, services, repositories, workers and adapters. Exclude tests,
fixtures, seeds, migrations and generated artifacts. Evaluate the shared
package and SPA independently of the backend threshold.

Set `coverage.thresholds` to `lines: 60`, `statements: 60`, `functions: 60`,
and `branches: 60` in each service. A shortfall on any metric in any service
fails the PR gate. For example, line coverage of 80% in Core, 46% in Payment
and 90% in Notification still fails because Payment is below 60%.

Archive each job's text summary, HTML report, LCOV and JSON summary, including
when a threshold fails. In the final report, label the three jobs as coverage
for QA-06 `services/api` and include the three reports and a backend total
calculated from the sum of covered and total items for each metric. The
backend total is reporting evidence and each service still has its own gate.
Record the assignment's directory wording as a submission mapping. The
project's per-service gate is the baseline while the lecturer's interpretation
of the directory label remains unconfirmed.

[Vitest coverage configuration](https://vitest.dev/config/coverage).

## 11. Architecture Decision Records (ADRs)

The eleven decisions below justify the architectural choices summarized in `§1.3` and
trace how extension features (`EXT-01`–`EXT-05`) fit within the mandatory project
constraints. `AD-01`–`AD-11` are accepted for implementation. §12.2 records the
remaining specifications, deployment checks, and policy decisions.

### `AD-01`: Core-Mediated Browser Communication (No Direct SPA Calls to Payment or Notification)
- **Context:** The system splits backend responsibilities across `Core`, `Payment`, and `Notification`, while the SPA renders checkout and payment simulation UI (`SCR-BKG-04`) and needs confirmation/lookup feedback.
- **Decision:** The React SPA communicates with Core and follows hosted payment redirects. Payment and Notification accept application traffic only through authenticated S2S routes. In the free demo these routes are HTTPS on the Render hostnames. Payment also exposes the gateway-signed VNPAY IPN route. Core returns authoritative booking results to the SPA.
- **Alternatives Considered:** Letting the browser call `Payment` directly with a user JWT for checkout and polling. Rejected because it expands CORS/CSRF/XSS trust surfaces (`SEC-05`, `AD-01`), forces user-auth awareness into `Payment`, and tempts client-authoritative payment confirmation before `Core` transaction guards run (`BR-32`, `BR-80`).
- **Consequences / Trade-offs:** Centralizes end-user auth, rate limits, and booking state authority in `Core`; increases `Core`'s orchestration responsibility (`AD-04`) without delaying `Payment` settlement isolation (`ARC-04`).

### `AD-02`: Single Transactional Boundary in Core for Booking, Holds, Tickets, and Check-in
- **Context:** Seat holds (`BR-08`), isolated-seat/Couple invariants (`BR-17`, `BR-87`), booking price locking (`BR-84`), payment confirmation races (`BR-80`), cancellation (`BR-38`), and QR check-in (`BR-48`) compete concurrently over the same showtime and ticket entities.
- **Decision:** Co-locate cinema configuration, showtimes, seat holds, bookings, ticket issuance, and check-in inside `Core Service` backed by `Core DB` using deterministic lock ordering (`§4.3`). Evaluate `clock_timestamp()` in Core DB after acquiring the required locks at each guarded state change.
- **Alternatives Considered:** Extracting a separate Booking or Check-in microservice, or using distributed 2PC/sagas across services for hold vs. confirmation vs. check-in. Rejected because it would violate `ARC-02` (exactly three Express services) and introduce distributed lock failures on tightly coupled operations.
- **Consequences / Trade-offs:** Guarantees atomic serialization (`1` winner on competing holds, `1` winner between cancel and check-in) with standard PostgreSQL ACID transactions; concentrates domain complexity inside `Core`, mitigated via internal modular boundaries (`AD-07`).

### `AD-03`: Separate PostgreSQL Databases and Least-Privilege Roles per Service
- **Context:** `ARC-04` prohibits any service from reading or writing data owned by another service, while local Compose (`OPS-04`) favors a compact footprint.
- **Decision:** Provision three logically isolated PostgreSQL databases (`core_db`, `payment_db`, `notification_db`) with dedicated least-privilege database roles and separate Knex migration/seed histories, hosted on one PostgreSQL 17 instance per environment: local Compose plus one Render Free instance for the cloud demo (§9.2).
- **Alternatives Considered:** Shared database schemas queried across services with table prefixes. Rejected because cross-schema joins violate `ARC-04` and erode service isolation over time.
- **Consequences / Trade-offs:** Enforces strict database ownership at the DB credential layer (`Z5`); cross-service data needs (`Core ↔ Payment`, `Core → Notification`) use explicit REST contracts and immutable snapshots (`§4.2`, `§5.1`).

### `AD-04`: Asynchronous Work Delivery over REST with Durable Outbox / Inbox
- **Context:** `Core`, `Payment`, and `Notification` must exchange commands/outcomes reliably across crashes, timeouts, and retries without losing payment reversals, refunds, or QR e-tickets, while staying within the required REST + Express/PostgreSQL stack.
- **Decision:** Persist outbound integration work (`outbox`) inside the sender's local domain transaction and relay asynchronously/idempotently over authenticated REST (`API Key + Ed25519`, plus `HMAC + timestamp + event_id` on result webhooks). Deduplicate in the receiver's inbox using the authenticated sender, stable message identity and payload digest. Lease compensation work and reconcile unknown outcomes as specified in §5.4.
- **Alternatives Considered:** (a) Introducing Kafka/RabbitMQ message brokers (rejected as unmandated operational overhead in Compose/cloud); (b) Distributed two-phase commit (`2PC`) across DBs (rejected for availability and complexity); (c) Fire-and-forget HTTP calls (rejected because crashes lose refunds/tickets).
- **Consequences / Trade-offs:** Survives service restarts without losing obligations (`QAS-16`) using only PostgreSQL and Express; adds outbox/inbox tables and in-process relay loops, and leaves exact retry/alert/retention tuning for implementation (`§12.2`).

### `AD-05`: Core-Hosted WebSocket Seat Sync (`EXT-01`) with Bounded REST Polling Fallback
- **Context:** `FR-04` requires continuous seat availability updates during selection, and the team opted into real-time WebSocket updates (`EXT-01`) alongside reliable degradation if `WSS` connections drop or proxy environments block upgrades.
- **Decision:** Host per-showtime WebSocket channels inside `Core` (`AD-11`) emitting versioned post-commit seat deltas (`≤ 1 s` target), paired with bounded, non-overlapping `TanStack Query` REST polling (`≤ 5 s` fallback target, `refetchIntervalInBackground: false`, `AbortSignal` deduplication, snapshot resync on initialization, version gaps and reconnect). Core alone grants holds.
- **Alternatives Considered:** (a) Polling-only without WebSocket (leaves `EXT-01` unused); (b) WebSocket-only without REST fallback or authoritative DB checks (fragile across proxy disconnects and unsafe under race conditions).
- **Consequences / Trade-offs:** Achieves low-latency UX under `EXT-01` while remaining resilient on degraded networks (`QAS-03`); adds WebSocket room broadcast hooks after `Core DB` commits (`§6.4`).

### `AD-06`: Same-Origin or Explicitly Verified Same-Site HTTPS Routing for `SameSite=Strict` Cookies
- **Context:** `SEC-02` mandates `HttpOnly`, `Secure`, `SameSite=Strict`, and restricted-`Path` refresh cookies, and the selected cloud deployment splits the SPA (Vercel) and Core (Render).
- **Decision:** Use same-origin HTTP API rewriting on the assigned Vercel hostname in the free cloud demo. Connect directly to Render WSS for public seat updates with explicit Origin checks. Use the same-origin Compose proxy locally. Preserve the host-only Strict refresh cookie.
- **Alternatives Considered:** Storing refresh tokens in `localStorage` or loosening cookies to `SameSite=None`. Rejected as direct violations of `SEC-02` and `SEC-05`.
- **Consequences / Trade-offs:** Preserves strong cookie CSRF protection; creates a deployment verification dependency (`§9.2`, `§12.2`) across selected cloud providers.

### `AD-07`: Domain-Modular Organization in Core and Uniform MVC Layering Across Services
- **Context:** `ARC-02` limits the backend to three Express services while `Core` houses nine functional domains and requires high testability (`≥ 60%` coverage).
- **Decision:** Organize all three Express 5 services with identical MVC layers (`routes → middlewares → controllers → domain services → Knex repositories → DTOs/renderers`, `§7.2`) and isolate `Core` into cohesive domain modules sharing deterministic transaction locks (`§4.3`).
- **Alternatives Considered:** Fat Express route handlers mixing SQL and validation directly, or splitting `Core` into extra HTTP services. Rejected as untestable or non-compliant with `ARC-02`.
- **Consequences / Trade-offs:** Enables isolated unit tests without DBs, straightforward Supertest repository/service integration tests, and clean OpenAPI generation (`QAS-17`, `QAS-21`).

### `AD-08`: Decouple Payment Attempts, Compensation, and Email Delivery from Booking State
- **Context:** Confirmed bookings must survive email delivery outages (`BR-66`), and cancelled bookings can exist before refunds settle (`BP-07`, `SA-02`), while multiple payment attempts (`Payment A` vs. `Payment B`) require independent reversal handling (`BR-78`–`BR-79`).
- **Decision:** Keep `Booking` (`pending`, `confirmed`, `expired`, `cancelled`) and `Ticket` (`valid`, `checked_in`, `cancelled`) cleanly separated from `Payment` attempt/compensation ledgers and `Notification` delivery states. Payment records the verified amount collected alongside the requested amount. Core checks it against the booking total and records `amount_mismatch` when scheduling reversal of an incorrect charge.
- **Alternatives Considered:** Collapsing payment/refund/email flags into overloaded `Booking` states (e.g., `paid` or `refund_pending`). Rejected because it contradicts `state-models.md` (`SA-02`) and breaks `BR-66`/`BR-79`.
- **Consequences / Trade-offs:** Preserves canonical state machines and prevents email failures from cancelling valid tickets; requires UI (`SCR-BKG-05`, `SCR-BKG-07`) to render booking, ticket, and compensation statuses truthfully without conflating them.

### `AD-09`: CSR for Primary SPA with SSR Scoped Strictly to Public Sharing Pages
- **Context:** `ARC-01` requires a React CSR SPA (`React Router 8` Data Router) and explicitly forbids Next.js / React Router framework mode for the main app, while requiring SSR link previews (`Facebook`/`Zalo` crawlers) and measured CSR vs. SSR comparison data (`§10.2`).
- **Decision:** Keep the entire booking/auth/ops/admin product in the `Vite` React CSR SPA (`apps/web`), and serve lightweight SSR HTML pages (`/share/movies/:id` and `/share/showtimes/:id` with escaped public movie/showtime DTOs, canonical URLs, and Open Graph tags) directly from `Core` (`§3.3`).
- **Alternatives Considered:** Migrating to Next.js or React Router SSR framework mode. Rejected by `ARC-01`.
- **Consequences / Trade-offs:** Satisfies crawler Open Graph previews and provides an apples-to-apples CSR/SSR benchmark surface (`§10.2`) using only the public DTO allowlist for cacheable sharing pages.

### `AD-10`: Pure `ES2023` Monorepo Layout with `packages/shared` *(Implementation Decision)*
- **Context:** Frontend (`SeatMap`, checkout price preview, `react-hook-form`) and Backend (`Core` transaction guards, `zod-to-openapi`, `Payment`/`Notification` S2S validators) must share validation schemas, VND/timezone `Intl` formatters, Couple unit rules, and segment-based isolated-seat logic without duplicating code (`QA-01`, `ARC-05`).
- **Decision:** Organize the repository as a single JavaScript (`"type": "module"`) monorepo (`apps/web`, `services/core`, `services/payment`, `services/notification`, `packages/shared`), using subpath `exports` for browser-safe Zod schemas and pure modules (`§7.1`). Each Express workspace owns its `zod-to-openapi` generator.
- **Alternatives Considered:** Separate repositories or copy-pasted validation/isolated-seat code between FE and BE. Rejected due to high risk of schema/rule drift (`QAS-17`) and duplicated test effort.
- **Consequences / Trade-offs:** Guarantees FE/BE parity on `BR-17`, `BR-23`, `BR-87` and simplifies PR CI (`QA-07`); requires keeping `services/core`, `services/payment`, and `services/notification` strictly isolated from each other and applying the QA-06 per-service coverage gates in §10.3.

### `AD-11`: Embed Extensions (`EXT-01`–`EXT-04`) Within the Existing Three Express Services
- **Context:** The team opted into WebSocket seat sync (`EXT-01`), real/sandbox payment gateway integration (`EXT-02`), an LLM virtual assistant (`EXT-03`), and Google OAuth (`EXT-04`), while `ARC-02` strictly bounds the architecture to three Express services.
- **Decision:** Embed `EXT-01`, `EXT-03`, and `EXT-04` as isolated internal modules inside `Core Service`, and embed the `EXT-02` gateway adapter/IPN verifier inside `Payment Service` alongside simulated mode.
- **Alternatives Considered:** Creating standalone Express microservices for WebSocket, AI Gateway, or Auth Proxy. Rejected as a direct breach of `ARC-02` and unnecessary Compose/cloud deployment complexity.
- **Consequences / Trade-offs:** Preserves the 3-service boundary and database ownership (`ARC-04`); requires strict rate limiting, bounded external timeouts, and fault isolation so `EXT-03`/`EXT-04`/`EXT-02` outages never degrade core local flows (`QAS-23`).

## 12. Verification, traceability, unresolved findings, and appendix

### 12.1 Verification and requirements traceability

| Required area | Design coverage | Planned verification |
| --- | --- | --- |
| FR-01–FR-02 | Core discovery, autocomplete and filtering; SPA URL/query state | Filter/search integration and public discovery UI checks |
| FR-03–FR-04 | Per-showtime seat ownership, guarded transactions, WebSocket + fallback synchronization | Competing holds, Couple/isolated-seat rules, expiry equality, WS/polling updates |
| FR-05–FR-06 | Core checkout/locked pricing; Customer ownership/prefill versus Guest contact/code path | Both mandatory booking journeys; no-account checkout and protected lookup |
| FR-07–FR-08 | Payment authority, serialized Core confirmation, durable ticket delivery | Failed/unknown/duplicate/late payments; reverse actual charge on amount mismatch and preserve an eligible booking; crash recovery without ticket reissuance |
| FR-09 | Scope-separated lookup, OTP authorization, serialized cancellation and verified refund | Code-only summary, missing/expired/reused/wrong-booking proof, five failed attempts across replacements, owner history, cancellation vs. check-in and refund outcome |
| FR-10 | Email verification, profile and secure session lifecycle (`BR-98`–`BR-101`) | Generic registration/resend, 24-hour expiry and one-time consumption, only name/phone editable, refresh rotation and revocation |
| FR-11–FR-13 | Core configuration/catalog/pricing modules | Admin setup flow, invalid configuration/pricing, non-Admin denial |
| FR-14 | Core showtime lifecycle and server-time guards | Room conflict, scope, lifecycle, cutoff even while on_sale |
| FR-15–FR-16 | Scoped viewing, Admin cancellation and operational accounts | Verify Admin cancellation guards, audit and one refund. Verify single-cluster invitations and rejection of old access/refresh tokens after scope changes. |
| FR-17 | Core ticket/check-in authority | Wrong/used/cancelled QR, cross-cluster access, concurrent scans, Admin denial by default |
| FR-18 | Core scoped report aggregation under `BR-94`–`BR-97` | Verify source scope, local date boundaries, refunds, ticket vs. seat counts and zero capacity. |
| ARC-01–ARC-07 | Sections 1–10 | Three-service boundary, OpenAPI/DB isolation, CSR comparison, env and locale review |
| SEC-01–SEC-09 | Section 8 | Required positive/negative security cases from Requirements section 6 |
| QA-01–QA-07 | Section 9.4 and Section 10.3 | Required per-module/endpoint/component tests, five E2E flows, coverage and CI evidence |
| PERF-01–PERF-08 | Section 10.1 | EXPLAIN ANALYZE, API timings, bundle report, Lighthouse |
| UI-01–UI-06 | Section 7.3 | Responsive, accessible Vietnamese UI and feedback checks |
| OPS-01–OPS-07 | Section 9 | Env/health/log checks and Compose startup/seed. Free-demo evidence includes HTTPS SPA/Swagger, same-origin refresh, direct WSS, scoped databases, poster delivery and receipt of Brevo mail. |
| EXT-01–EXT-05 | Sections 1.3–2.3, 6.2, 6.6, 10.1 (`UC-08`, `UC-10`, `UC-12`, `UC-24`) | WebSocket seat sync, VNPAY IPN/refund and inquiry, Gemini grounding/fallback, explicit Google linking, and `k6` load tests |

Follow the required QA minima: at least eight cases per module, success/error
coverage for principal APIs, at least two tested components, and all five E2E
workflows on Compose. The QA-06 `services/api` requirement maps to the three
per-service coverage gates and submission report in §10.3. CI audit uses the
required `npm audit` command or an explicitly approved equivalent.

Cross-review preserves UC-01–UC-05, UC-24, and BP-01–BP-09. Cinema state changes remain
the SA-02 transitions: confirmation consumes the hold/books seats/issues tickets;
expiry affects pending bookings; cancellation invalidates tickets/releases seats;
check-in does not change booking/seat ownership. Proposed internal outbox/inbox
delivery statuses are infrastructure records, not new Booking states.

### 12.2 Unresolved decisions and consistency findings

**Confirmed baseline (resolved in Phase 0):**

- **Approved business rules (`business-rules.md`):** Hold duration (10 minutes), equality expiry cutoff, segment-based isolated-seat validation, pre-payment booking/price locking, full-booking cancellation and full simulated refund policy, showtime lifecycle (`draft → on_sale → started → completed`), check-in concurrency guards, and HTTP `404` out-of-scope response (`BR-92`) are confirmed team baseline.
- **Couple ticket cardinality (`domain-model.md`, `ui-traceability.md DEC-07`):** Confirmed as **1 Ticket (1 QR identifier) per Couple Seat Selection** (`Seat Selection — Ticket = 1 : 0..1`).

**EXT-02 through EXT-04.** VNPAY Sandbox, Gemini 3.1 Flash-Lite and explicit Customer Google linking follow §6.6.

**DEC-03 through DEC-05.** Provisioning, email verification, profile scope,
session invalidation and code-based booking authorization follow BR-98–BR-103.

**DEC-02 and DEC-08:** Admin cancellation and report formulas follow the
approved `BR-93`–`BR-97` policies in [Business Rules](business-rules.md).

**DEC-01 and DEC-06.** Genre entry/listing and catalog archive/restore
follow `BR-105`–`BR-108`. Validate archive versus sales opening, seat-map
publication versus showtime creation, and combo archive versus first payment
lock in database integration tests. The upstream wording difference in FR-12
is recorded in [UI Traceability §6](ui-traceability.md#6-missing-coverage-inconsistencies-and-resolution-register).

**DEC-09 and DEC-10.** BR-109–BR-111 and §6.1 define credential changes and
account recovery. §5.4 defines delivery timeouts, automatic retry budgets,
record retention and the deployment operator's manual reconciliation scope.

**Deployment and coverage decisions.** §9.2 records the cloud topology, domains, poster delivery and SMTP transport. §10.3 records how QA-06 maps to the three service workspaces.

**Pending implementation and verification:**

| Topic | Finding / required follow-up |
| --- | --- |
| Implementation specifications | Finalize OpenAPI shapes and migrations. Verify credential proof races, cross-session revocation, rate-limit parity, retry exhaustion, cleanup and operator audit against §5.4 and §6.1. |
| Extension configuration and verification | Set up the VNPAY Sandbox terminal/IPN, Gemini API credentials and Google OAuth client/redirect URI. Verify the selected integrations end-to-end against §6.6. |
| Cloud rollout and verification | Provision the selected free-tier resources and verify the assigned-domain HTTPS rewrite, Strict cookie, direct WSS, isolated database access, poster delivery and SMTP in §9.2. Schedule the demo before the Render Free database expires. |
| Assignment wording and build verification | Track lecturer confirmation of the `services/api` report label if needed and verify the React Router 8 build. Apply the per-service QA-06 CI gates in §10.3. Confirm the audit command with the lecturer if an equivalent to `npm audit` is proposed. |

The architecture is consistent with the stated three-service boundary, database
ownership, actor permissions, confirmed business policies, and existing
state/process analyses. Remaining unresolved items above are reported rather
than treated as approved. Implementation, measured validation, and deployment
remain subsequent work.

### 12.3 Appendix — Technical risks and glossary

#### Technical risks and architectural debt register

| Risk ID | Risk Description & Architectural Impact | Severity | Mitigation & Contingency | Linked Section / Item |
| --- | --- | :---: | --- | --- |
| **`RISK-01`** | **React Router 8 package availability:** Assignment mandates React Router 8 (`requirement.md §5.1`), which must be verified against versions published in the package registry during project initialization | Medium | Verify package version early before scaffolding routes; escalate to lecturer if version adjustment is required rather than silently altering the spec | `§1.2`, `§7.3`, `§12.2` |
| **`RISK-02`** | **Strict cookie and WSS on assigned domains (`AD-06`)** | High | Verify that the Vercel HTTP rewrite preserves the Strict cookie and that direct Render WSS accepts only the SPA Origin. | `§8.3`, `§9.2`, `§12.2` |
| **`RISK-03`** | **`WSS` fallback polling load & proxy drops:** Cloud proxies closing idle `WSS` connections trigger REST polling fallback, increasing `Core` read load during peak showtime sales | Medium | Use `TanStack Query` `AbortSignal` deduplication, pause background tabs (`refetchIntervalInBackground: false`), index `ShowtimeSeat(showtime_id)`, and benchmark with `k6` (`EXT-05`) | `§6.4`, `§9.2`, `§10.1` |
| **`RISK-04`** | **QA terminology and evidence:** `services/api` is the assignment label for a backend split into three workspaces | Low | Keep each service's four independent CI thresholds and show the directory mapping in the submission. Record approval for any audit equivalent. | `§7.1`, `§10.3`, `§12.2` |
| **`RISK-05`** | **External integration failures:** VNPAY IPN delays or unknown refund results, Gemini timeout/quota, and Google consent/callback errors | Medium | Test reconciliation without duplicate refunds, discovery fallback and one-time OAuth binding against §6.6. | `§6.6`, `§11 AD-11`, `§12.2` |
| **`RISK-06`** | **Account and code-proof abuse:** Stale operational sessions, mail delays and repeated OTP attempts | Medium | Test session version revocation, one-time proof consumption, resend/attempt limits and booking-scoped authorization | `§6.1`, `§6.3`, `BR-98`–`BR-103` |

#### Canonical domain and architecture glossary (English ↔ Vietnamese)

Aligned strictly with [Domain Model](domain-model.md) and [State Analysis](state-models.md):

| English Identifier / Term | Vietnamese Equivalent | Canonical Meaning & Boundary |
| --- | --- | --- |
| **Cinema Cluster** | Cụm rạp | Operational cinema unit governing `Staff`/`Manager` access scope (`scopeToCinema`) |
| **Screening Room** | Phòng chiếu | Physical screening room inside one cluster, owning one `Seat Map` |
| **Seat Map / Seating Segment** | Sơ đồ ghế / Phân đoạn ghế | Visual seat layout partitioned at aisles/gaps/row edges for isolated-seat checks (`BR-15`) |
| **Showtime (`draft` / `on_sale` / `started` / `completed`)** | Suất chiếu | Scheduled movie screening (`scheduled` is disallowed; booking/cancel/check-in require `on_sale` and `clock_timestamp() < scheduled_start`) |
| **Showtime Seat (`available` / `held` / `booked`)** | Trạng thái ghế theo suất chiếu | Per-showtime availability of a physical seat (`SS-01`–`SS-05`) |
| **Seat Reservation (Hold)** | Giữ chỗ tạm thời | 10-minute temporary lock (`active`, `consumed`, `expired`, `released`; invalid at `clock_timestamp() >= expires_at`) |
| **Seat Selection (`Regular` / `VIP` / `Couple`)** | Đơn vị chọn ghế | Logical seat unit (`1` physical seat, or `2` paired seats for `Couple`); each confirmed unit issues **1 `Ticket` (1 QR)** (`DEC-07`) |
| **Booking (`pending` / `confirmed` / `expired` / `cancelled`)** | Đơn đặt vé | Transaction record with locked contents/VND total (`BR-84`; `paid` is not a Booking state) |
| **Booking Code** | Mã đặt vé | Unique unpredictable lookup identifier for Guest/authorized retrieval (`BR-34`, kept out of URLs) |
| **Concession Combo / Selection** | Combo bắp nước / Mục bắp nước | Optional food/drink add-on locked with unit-price snapshot prior to payment (`BR-84`) |
| **Payment Attempt & Compensation (`refund` / `reversal`)** | Giao dịch thanh toán & Bồi hoàn | `Payment Service` ledger entities separate from `Booking` state (`AD-08`: `refund` for cancelled bookings, `reversal` for unused successes) |
| **Ticket (`valid` / `checked_in` / `cancelled`) & Check-in** | Vé điện tử (QR) & Soát vé | Single-admission QR ticket and its attributable admission record (`BR-48`, `BR-50`) |
| **Outbox / Inbox (`AD-04`)** | Hàng đợi gửi / Nhật ký chống trùng | Infrastructure tables in each service DB ensuring durable S2S delivery and idempotent processing without 2PC |
