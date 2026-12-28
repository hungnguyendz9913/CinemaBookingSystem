## Why

[Issue #97 R1 (A-01)](https://github.com/hungnguyendz9913/CinemaBookingSystem/issues/97) identifies a gap in simulated payment (FR-07, UC-12/13). Payment can complete after Core acknowledges submission while Core still has a pending attempt. If the customer closes the browser and the webhook relay is disabled, the result can go unapplied through hold expiry.

## What Changes

- Give Core durable background reconciliation for unresolved simulated attempts, including attempts whose original submission is already marked delivered. Use the existing Payment lookup and apply verified results under the current confirmation and seat ownership rules.
- Verify late or otherwise unused charges through the existing reversal flow. Track verified reversal completion in Core using Payment's status lookup when the webhook is unavailable.
- Exercise default Compose and webhook-enabled delivery, including restart, duplicate evidence and concurrent delivery. Coordinate deployment environment validation with the infrastructure owner.

## Capabilities

### New Capabilities

### Modified Capabilities

- `payment-result-reconciliation` gains background recovery of verified simulated attempt outcomes, independent of browser activity.
- `payment-compensation` gains background recovery of verified completion for unused-charge reversals.

## Impact

- Core owns the background work, booking and seat disposition, ticket issuance and the logical email intent. Payment remains the source of financial evidence. Notification continues to deliver the committed ticket-email intent.
- Existing `BKG-07/08`, `S2S-02/03/04/05` and notification contracts are reused. R2 booking code, R3 check-in time, checkout UI work and real gateway changes are tracked separately.
