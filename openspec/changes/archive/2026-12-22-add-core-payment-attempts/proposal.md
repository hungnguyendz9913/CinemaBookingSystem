## Why

Payment can execute and recover a simulated charge, and Core can lock the checkout from #41. Issue #42 needs the Core boundary that lets a Guest or Customer initiate payment from that snapshot and recover the same attempt after an interrupted response (`FR-07`, `UC-12`, `BP-06`).

## What Changes

- Add Core's `BKG-07` initiation and `BKG-08` lookup using the approved contracts in `doc/api-design.md` §§6.2–6.4 and 11.5. Scope both operations to the booking owner or its active Guest checkout grant.
- Save the Core attempt, browser replay record and Payment initiation intent durably. Enforce the locked amount, original deadline and one unresolved attempt per booking. Connect Core to `S2S-01/02` with bounded delivery and lookup under `DEC-10`.
- Read verified execution state without confirming the booking. Populate `BKG-04`'s existing attempt summary and retry flag from Core's stored attempt state so reloading checkout preserves the same decision.
- Keep Payment-to-Core `S2S-05` delivery, booking confirmation, tickets, compensation execution, VNPAY and the payment/result screens in follow-up changes.

## Capabilities

### New Capabilities

- `core-payment-attempts` — Authorized initiation, delivery and recovery of simulated attempts from a locked booking, including its attempt summary on reload.

### Modified Capabilities

None. The new capability consumes the existing `payment-simulation` contract and the locked checkout delivered by #41.

## Impact

Core routes, shared browser schemas, Core OpenAPI, booking payment persistence and the Core-to-Payment client and worker. The change uses separate Core and Payment databases and needs the archived Payment simulation capability. It exposes the backend contract for `SCR-BKG-04/05`.
