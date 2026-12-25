## ADDED Requirements

### Requirement: Verified refund coordination after a committed whole-booking cancellation

Core and Payment SHALL coordinate the full simulated refund of the confirming payment from a committed `BKG-13` cancellation under API Design §§6.6 and 7.1–7.2, UC-15, BR-40/42, PC-02–04, AD-04/08 and DEC-10. Core SHALL report the latest verified booking-level refund through authorized `BKG-12` reads and `BKG-13` replays.

#### Scenario: A paid cancellation completes its simulated refund

- **WHEN** a currently authorized caller commits a whole-booking cancellation and Payment receives its `payment_compensation.required` command through `S2S-03`
- **THEN** the initial cancellation reports `required`, and Payment refunds the full verified amount of the original confirming payment exactly once
- **AND** after Core commits matching authenticated `payment_compensation_result` through `S2S-05`, authorized detail and replay show `completed` while preserving the original cancellation time on replay, invalidated tickets and released seats

#### Scenario: Refund delivery is interrupted or its acknowledgement is lost

- **WHEN** Payment is unavailable or the acknowledgement to the refund command is lost after intake
- **THEN** the booking remains cancelled, seats remain released, and Core presents `required` until verified result delivery succeeds
- **AND** recovery checks the saved compensation `operationId` through `S2S-04` and any permitted resubmission uses the same identity and amount, including across retries and restarts

#### Scenario: Completion delivery is repeated or disagrees with the committed refund

- **WHEN** the completion result is delivered before the command acknowledgement, redelivered, or followed by a matching `required` result
- **THEN** Core applies verified completion once and preserves the original completion evidence
- **AND** an invalid or contradictory result follows the approved `S2S-05` error contract and cannot advance, regress or alter the refund projection, including for an unrelated booking
