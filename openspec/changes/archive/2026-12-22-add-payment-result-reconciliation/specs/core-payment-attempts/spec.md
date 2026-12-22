## MODIFIED Requirements

### Requirement: Return verified execution and safe retry eligibility

Core SHALL project stored attempt information in `BKG-08` and the latest attempt in `BKG-04` according to `AD-08`, `PA-02/03` and API Design §§6.2–6.4 and 7.1–7.2. Retry eligibility SHALL agree with the decision enforced by `BKG-07`.

#### Scenario: Verified definitive failure
- **WHEN** matching Payment evidence establishes a definitive failure
- **THEN** Core records `failed` with no collected amount. It allows a fresh intent only for an eligible pending booking under the original hold and sale cutoff with no unresolved conflicting evidence or attempt. The failed attempt remains readable by its own ID after a later attempt.

#### Scenario: Verified success awaits booking disposition
- **WHEN** matching Payment evidence establishes a successful simulated execution
- **THEN** Core records the verified execution amount, applies the payment-result reconciliation guards and reports confirmation as pending until the booking confirmation transition is committed. An unresolved disposition or evidence conflict blocks a replacement attempt, and an older pending response cannot overwrite the verified result.

#### Scenario: Reload or read an earlier attempt
- **WHEN** a caller reads an authorized booking or a specific attempt after reload, checkout expiry or temporary Payment unavailability
- **THEN** `BKG-04` returns the latest stored attempt summary and current retry decision, and `BKG-08` returns the selected attempt's last verified projection in the existing v1 shape. `BKG-08` can recover terminal evidence through `S2S-02` and apply the same disposition as `S2S-05`. A status read never resubmits a command or extends the original hold.
