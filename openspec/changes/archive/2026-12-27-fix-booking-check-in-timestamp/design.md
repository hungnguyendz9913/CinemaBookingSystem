## Context

`readOperationalBooking()` resolves a scoped booking in a read-only, repeatable-read transaction and fetches its ticket rows by booking ID. The ticket projection always assigns `checkedInAt: null`. Core's `OPS-11` commits `tickets.status` and the corresponding `check_ins` row together. `OPS-10` already demonstrates a left join from tickets to that table. API Design §§5.6–5.7 and Database Design §§2.5 and 5.2 define the read and admission contracts. The older `operational-booking-management` design describes the baseline before the check-in table existed. Its current spec already allows the operational detail to include authorized admission facts.

## Goals / Non-Goals

**Goals:** Return the stored admission instant for each matching ticket through `OPS-08`. Preserve the current scope, private response contract and null for tickets without a recorded time. Verify `SCR-OPS-06` using its existing display.

**Non-Goals:** Changes to admission writes, cancellation eligibility, `OPS-07` search, ticket ownership flows, migrations, or timestamp backfills. R1 deployment validation is tracked separately.

## Decisions

1. **Join admission records inside the existing authorized detail read.** After the booking passes the current Admin or Manager cluster scope, left join `check_ins` on `ticket_id = tickets.id` in the booking's ticket query. The `UNIQUE(ticket_id)` constraint preserves one result per ticket, including a Couple ticket, and avoids a query per ticket. Keep existing ticket order, status and cancellation guard. The read stays in the existing transaction, so a committed admission timestamp and ticket state use the same snapshot (Architecture §4.3, AD-02, BR-48).
2. **Project the stored timestamp and keep the response narrow.** Select only `check_ins.checked_in_at` from the admission record and serialize it as a UTC ISO instant in `checkedInAt`. Use `null` when the row is missing, including historical tickets without an admission record. Retain the existing nullable field and status semantics, `Cache-Control: no-store`, privacy allowlist, and uniform cross-cluster and missing `404` responses (`FR-15`, `BR-92`, `SEC-03/08`, API Design §5.6). Document the field source in API Design and generated OpenAPI without changing the schema shape.
3. **Use the existing Web reader and formatter.** `SCR-OPS-06` already renders a non-null `checkedInAt` with `formatBusinessTime()` in `Asia/Ho_Chi_Minh`. Its current API consumer and display can handle the corrected value directly.
4. **Test the stored facts and the operator journey.** Use Vitest and Supertest against an isolated Core PostgreSQL schema for exact timestamps, per-ticket nulls, scope, privacy and cancellation eligibility. In Compose/Playwright, capture a successful `OPS-11` admission and verify the timestamp through the authorized detail screen. The functional change is a SQL projection in Core and adds no independent formatting logic or component behavior. The existing Core unit and Web component suites remain regression checks, with the new assertions at the integration and browser boundaries (Requirements §7, Architecture §10.3).

## Risks / Trade-offs

- An inner join would remove unscanned tickets → use a left join and test a booking containing admitted and unscanned tickets.
- A timestamp inferred from ticket issue, update or request time would misrepresent historical data → use the admission record and keep the null fallback.

## Migration Plan

Deploy the Core projection with the existing `check_ins` migration from the check-in feature already applied. The response remains compatible with the current SPA. Rollback restores the previous read projection and leaves admission records intact.

## Open Questions

The permission, storage and display rules are defined by issue #97 R3 and the existing operational contracts.
