## Context

`services/payment` contains a package manifest and a Dockerfile that expects `build`, `db:migrate` and `start`. Compose already defines an internal Payment container and initializes `payment_db` with `payment_role`. The Notification service provides nearby examples for the Express perimeter, database lifecycle, service authentication, structured errors and OpenAPI generation. The proposal delivers the first Payment-owned portion of #42 for `FR-07`, `UC-12` and `BP-06`.

## Goals / Non-Goals

**Goals**

- Accept and read simulated executions over `S2S-01/02`, with durable identity and predictable retry behavior.
- Make a terminal simulated result, its collected amount and its pending event recoverable after a service restart.
- Enable isolated Payment integration tests, coverage, OpenAPI checks and a Compose smoke test with a test Core caller.

**Non-Goals**

- Core booking routes and eligibility checks, receipt of `S2S-05`, transport delivery of result events, and refund or reversal execution.
- Browser routes, ticket creation or notification, VNPAY Sandbox and real payment credentials.

## Decisions

### Service boundary and request handling

- Use the project's Express, Knex, PostgreSQL and Zod conventions (`doc/system-architecture.md` §§5.2, 7.1, 8.4 and `ARC-04`). Adapt the established Notification perimeter and library-based service authentication. Share reusable contracts through `packages/shared` and keep service modules and DB connections in their owning workspaces.
- Use `SEC-07` on both private operations. Require the configured Core identity and API key, Payment audience, valid service-token lifetime of at most 60 seconds, `X-Request-Id`, and scope `payment:write` for `S2S-01` or `payment:read` for `S2S-02`. Run authorization before lookup or replay. Follow the shared `401`/`403` error behavior and redact credentials. The browser continues to call Core (`AD-01`).
- Keep the identifiers distinct. Core provides `bookingId` and the stable initiation `operationId`; Payment assigns `paymentId` once. Core owns checkout eligibility, the locked total, the deadline `min(holdExpiresAt, scheduledStart)`, and the one-unresolved-attempt policy. Payment stores the supplied values and owns execution evidence. Treat VND as integer end to end and preserve the locked amount in every response. Mode support follows `doc/api-design.md` §§7.1 and 7.3.

### Intake and replay

- Use `payments` for execution state, `payment_inbox_events` for the authenticated sender/operation identity and digest, and `payment_outbox_events` for pending results. A fixed Core sender is the baseline, consistent with the existing `payments.operation_id` uniqueness and the sender-scoped inbox in `doc/database-design.md` §3.2. Resolve reads through the sender's inbox association. Never use a booking ID as a replay key because a booking can have multiple distinct attempts over time.
- Canonicalize validated request fields for the digest. Keep request IDs and service credentials out of the digest, so a fresh authenticated transport retry still resolves the same execution. Reserve the inbox key and create the execution atomically (`AD-04`, `BR-35`). Matching duplicate requests read the existing execution in its current state per `S2S-01`. A changed amount, booking ID, expiry or execution mode cannot overwrite the stored association. `S2S-02` returns the execution for the authorized sender or `404`.
- The initial acknowledgement is `202` with `pending`; work starts from the committed row. A timeout or interrupted HTTP response never establishes an outcome. Keep intake and results durable across restarts and preserve financial replay identities under `DEC-10` instead of applying the browser's 24-hour key rule.

### Simulation and durable result

- The simulator defaults to success for an eligible mock execution. Drive definitive failure and delayed completion with deterministic test fixtures or an injected local simulator and clock. Store no client-controlled outcome selector and expose no extra field on `S2S-01`. Keep provider fields and redirect URL empty in simulated mode. Apply the approved deadline behavior described below.
- Process pending rows in bounded batches. A short DB transaction can claim a row with `FOR UPDATE SKIP LOCKED`, apply the local simulation result and enqueue its result event. The simulator does no network I/O, so it can use the attempt transaction without an external-call lease. If the transaction rolls back, the attempt stays eligible for recovery. A terminal state is immutable (`PA-02/03`, `AD-08`).
- Apply the terminal outcome and one `payment_attempt_result` record atomically (`AD-04`, API Design §7.2). Use a stable event ID and preserve all three IDs. On success save `amountCollectedVnd` equal to the requested amount and evidence source `simulated`. On definitive failure use a null collected amount and include `simulated` as the event's evidence source. Keep the private execution and event projections consistent with their separate schemas. The later reconciliation change owns relay claims, service-to-service delivery and Core result handling.

## Risks / Trade-offs

- **Attempt and gateway expiry have different lifecycles.** API Design §7.1 requires `PaymentExecution.expiresAt`. The approved `payments.expires_at` is the immutable attempt deadline. Database Design §3.2 lists a separate gateway-specific field for future provider integration.
- **Outbox buildup before the relay exists.** Keep the service internal and use isolated test calls for this slice. Enable live Core initiation once the follow-up integration has an agreed path for processing and reconciling results.
- **A crash between the outcome and event would lose delivery work.** Check rollback and restart recovery around both writes. A committed terminal result and its event must remain independently readable for later reconciliation.

## Migration Plan

1. Reuse the `payment_db` and `payment_role` provisioned by `docker/postgres/init.sql`. Apply the approved Payment-owned migrations in dependency order for `payments`, `payment_inbox_events` and `payment_outbox_events` before reporting readiness. The inbox and outbox have separate concerns and both follow the execution table when linked to it. Reserve gateway logs for the extension.
2. Verify empty DB startup, a populated DB restart with stable IDs, repeatable migration, and disposable rollback in reverse dependency order. Use isolated test fixtures. Shared-environment rollback preserves financial and pending event records.

## Verification

| Layer | Evidence |
|---|---|
| Vitest unit | `QA-01` cases for per-operation scope and perimeter, command normalization, simulation transitions and result projection. Cover at least eight applicable cases per module. |
| Supertest and PostgreSQL | `QA-02` covers both routes, invalid credentials, conflicting and concurrent replay, sender-scoped reads, rollback, restart, deadline cases and durable events. Keep DB isolated and use a test Core identity. |
| Compose and CI | Start Payment with only its owning DB access. Exercise initiation, lookup and restart recovery on Compose. Check the Payment matrix, OpenAPI and four coverage thresholds under Architecture §10.3. Browser component and Playwright scenarios apply when Core's browser API and UI are in place. |

## Confirmed implementation decisions

- The user confirmed that the simulator defaults to success for an eligible execution and that tests choose outcomes through an injected simulator. A fresh `S2S-01` at or after `expiresAt` receives `422 VALIDATION_ERROR`. An accepted pending attempt that expires before collection becomes `failed` with no collected amount. A matching replay retains its stored identity and outcome after the deadline.
- The user relayed Payment/Core approval for `payments.expires_at`, the sender-scoped inbox association and the order of the Payment migrations. The upstream Database Design §3.2 still labels its physical inbox and outbox proposals as proposed.
