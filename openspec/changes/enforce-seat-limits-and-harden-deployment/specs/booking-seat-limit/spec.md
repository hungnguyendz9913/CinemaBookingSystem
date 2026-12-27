## ADDED Requirements

### Requirement: Physical seat maximum per booking

Core SHALL reject a `BKG-02` creation or replacement whose final selection covers more than 8 physical seats, counting a Couple unit as two, for Guests and Customers (FR-04, BR-87, BR-112, SEC-06, API design §6.3).

#### Scenario: Selection within the limit
- **WHEN** a Guest or Customer requests up to 8 physical seats in any mix of seat types that meets the other hold rules
- **THEN** Core accepts the hold.

#### Scenario: Selection above the limit
- **WHEN** a request covers 9 or more physical seats, including 8 units where one is a Couple
- **THEN** Core returns `422 INVALID_SEAT_SELECTION` and creates no booking or hold.

#### Scenario: Rejected replacement
- **WHEN** a replacement exceeds the limit
- **THEN** the previous hold, seats, booking version and expiry remain unchanged.

### Requirement: Seat limit feedback

The seat selection screen SHALL show the physical seat count and SHALL prevent submission above the shared limit (SCR-BKG-01).

#### Scenario: Ninth seat selected
- **WHEN** a user selects more than 8 physical seats
- **THEN** the screen explains the limit and disables submission until the selection is reduced.
