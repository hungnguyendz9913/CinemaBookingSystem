## Why

`T-044-03` commits a full refund obligation when `BKG-13` cancels a paid booking. `T-044-04` must verify that this real cancellation reaches the existing Payment simulator and returns verified completion to authorized `BKG-12` reads and `BKG-13` replays, including recovery from an interrupted handoff (FR-09, UC-15, BR-40/42).

## What Changes

- Cover the full simulated refund of the original confirming payment from a real `BKG-13` cancellation through `S2S-03/04/05`. Recover uncertain delivery with the persisted compensation `operationId` and reconcile only matching, verified completion.
- Verify that cancellations and released seats survive Payment outages, that valid retries preserve the original cancellation time, and that one refund produces one financial effect. Add automated cross-service coverage and fix any scoped runtime gap demonstrated by a failing test.
- Keep the existing API and persistence contracts. Cancellation UI and refund display rendering remain in `T-044-06`. Admin cancellation, production check-in, partial refunds and real gateway execution are outside this change.

## Capabilities

### New Capabilities

### Modified Capabilities

- `booking-lookup-cancellation-api` — specify the verified refund progression observable from authorized detail and cancellation replay after a real cancellation, including recovery across services.

## Impact

- Core owns the booking transition, refund obligation and public projection. Payment owns the simulated financial effect and signed result delivery. The existing `payment-compensation` capability supplies transport, executor and reconciliation contracts.
- Main verification surfaces are the Core dispatcher and event receiver, the Payment ledger, executor and result relay, and the existing Guest checkout and OTP Playwright journey. No API, event-schema or database migration is planned.
