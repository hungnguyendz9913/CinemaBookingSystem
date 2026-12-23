## Why

Payment already records simulated execution results, and Core already accepts payment attempts. Issue #42 (`T-042-03`) needs durable delivery and a single Core reconciliation decision so a repeated result cannot confirm a booking twice and a verified unused charge remains traceable for reversal.

## What Changes

- Deliver `payment_attempt_result` from Payment's outbox to Core via authenticated `S2S-05`. Persist receipts and surface conflicting evidence for reconciliation.
- Reconcile event delivery and verified `S2S-02` recovery against the same locked booking and seat state. Preserve the last verified result through retries, worker restarts and out-of-order delivery.
- Commit eligible confirmation with seat consumption, tickets and email intent in one Core transaction. Issue #43 supplies the ticket and email-intent participant. Keep this path unavailable for rollout until the complete transaction passes integration checks.
- Record one reversal obligation per verified unused charge and expose its state through the existing authorized `BKG-04/08` reads. Issue #42 `T-042-04` owns executing compensation and consuming its verified completion event. `T-042-05` owns the checkout and result UI. Optional VNPAY remains outside this change.

## Capabilities

### New Capabilities

- `payment-result-reconciliation` — durable result delivery and receipt, verified booking disposition, and the reversal obligation for an unused charge.

### Modified Capabilities

- `core-payment-attempts` — terminal execution evidence recovered through `S2S-02` goes through booking disposition. The same stored decision governs the existing attempt and booking reads and eligibility to create a replacement attempt.

## Impact

- Payment owns its result outbox and execution evidence. Core owns `S2S-05`, the inbox, booking and seat transitions, and the reversal obligation. Each service uses its own database.
- The approved contracts and response shapes stay as specified in API Design §§6.2–6.4 and 7.1–7.2. `S2S-05` attempt results are the delivery slice implemented here.
- `FR-07/08`, `UC-12/13`, `BR-32/35/65/77–80/84`, `AD-04/08`, `SEC-07` and `DEC-10` govern the change. Database Design §§2.5 and 5.2 govern persistence and confirmation.
