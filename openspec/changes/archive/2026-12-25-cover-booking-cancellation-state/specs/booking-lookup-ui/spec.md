## MODIFIED Requirements

### Requirement: Keep cancellation, invalidated tickets and verified refund distinct

The web app SHALL present authoritative cancellation and simulated refund outcomes under `BOOKING-08`, `PAYMENT-09/10/11`, BR-39–42, PC-02/04 and API Design §6.6.

#### Scenario: Cancellation succeeds before refund completion
- **WHEN** the authorized command or read confirms cancellation with a refund in `required`
- **THEN** detail shows the booking as cancelled, keeps permitted readable ticket identifiers and retained totals, removes all usable QR and repeat cancellation actions, and shows the full simulated refund amount as awaiting verification

#### Scenario: A refresh confirms the refund or remains uncertain
- **WHEN** an authorized refresh or replay reports `completed`, or a refund status check instead times out or stays unresolved
- **THEN** the browser shows completed refund only when Core reports verified completion, and retains outstanding status or safe check-again feedback for an unresolved outcome
- **AND** earlier requests cannot overwrite committed cancellation or restore invalidated tickets

#### Scenario: Read the simulated refund badge
- **WHEN** an authorized detail displays a cancelled booking with a verified `required` or `completed` refund state
- **THEN** the separate refund panel shows a warning or success badge respectively, with explicit status text and the retained total under UI-04 and Design System §7.1
- **AND** the status region announces updates, the text and amount stay readable at supported widths, and a booking with refund state `none` has no refund badge

#### Scenario: Receive an unusable cancellation receipt
- **WHEN** an apparent BKG-13 success references a different booking or fails the approved cancellation receipt schema
- **THEN** SCR-BKG-07 leaves the receipt unverified and reads authorized detail through BKG-12 before treating cancellation or refund as confirmed by that attempt

#### Scenario: Receive older detail after verified cancellation
- **WHEN** the same authorized view already shows a verified cancellation and an earlier BKG-12 projection shows a confirmed booking or an older refund state
- **THEN** SCR-BKG-07 keeps cancellation terminal, preserves the furthest verified refund state, and keeps previously invalidated ticket QR unusable
