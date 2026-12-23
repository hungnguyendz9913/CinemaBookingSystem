## Why

Core already records a reversal when a verified charge cannot confirm a booking. Today that obligation can remain outstanding indefinitely. Issue #42, T-042-04 closes the loop for unused charges and gives the cancellation flow the same execution and status contract for full refunds (FR-07, UC-12/15, BP-06/07).

## What Changes

- Deliver Core's saved compensation command to Payment. Support authenticated intake and lookup by compensation operation ID through S2S-03/04.
- Execute a simulated refund or reversal once per charge, retain uncertain outcomes and reconcile them across restarts under DEC-10.
- Deliver signed `payment_compensation_result` through S2S-05. Project verified completion into Core so callers can distinguish money owed from money returned (PC-02–04).

## Capabilities

### New Capabilities

- `payment-compensation` covers delivery, execution, recovery and verified status of one financial obligation.

### Modified Capabilities

## Impact

Payment owns the ledger and simulated execution. Core owns its outbox, event receipts and booking-facing projection. Shared schemas and service OpenAPI descriptions follow `doc/api-design.md` §§7.1–7.2 and §11 (S2S-03/04/05). The existing initiation and reconciliation capabilities supply the payment and obligation identities.

T-042-05 owns the payment/result screens. DEV-04-05 and DEV-05-02 own eligibility, cancellation transactions and UI. They can use the refund interface with an already committed obligation. Ticketing/email (#43) and optional VNPAY Sandbox are outside this change.
