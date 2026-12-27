## ADDED Requirements

### Requirement: Recover verified unused-charge reversal completion without callback delivery

Core SHALL use bounded durable `S2S-04` lookups by the original compensation operation ID to verify completion of an outstanding unused-charge reversal when `payment_compensation_result` is unavailable, under `PC-03/04`, DEC-10, API Design §§7.1–7.2 and issue #97 R1.

#### Scenario: Payment accepts a reversal and later verifies completion
- **WHEN** Payment has acknowledged the reversal and the relay is disabled or delayed
- **THEN** Core keeps the reversal required until it reads matching verified completion from Payment
- **AND** Core records the verified completion timestamp on the attempt, while Payment retains one reversal for the original verified charge

#### Scenario: Completion lookup races the webhook or sees stale evidence
- **WHEN** lookup and `S2S-05` provide matching completion concurrently, or a later reply only reports required
- **THEN** both sources converge on the same verified completion and original timestamp, with no duplicate reversal or changes to booking disposition

#### Scenario: Status cannot prove successful reversal
- **WHEN** status lookup returns no matching evidence, times out, reports a conflict or exhausts automatic retries
- **THEN** Core preserves the latest verified compensation state and recoverable evidence
- **AND** Core records no completion or additional financial effect based on the unresolved result
