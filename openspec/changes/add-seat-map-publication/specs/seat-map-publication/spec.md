## ADDED Requirements

### Requirement: Publish immutable seat maps

Under FR-11, UC-16 and doc/business-rules.md BR-01/07/15/87/88/107, Core SHALL support SCR-ADM-05 using ADM-09/10 as defined in doc/api-design.md §§2 and 5.1.

#### Scenario: Restricted access
- **WHEN** a caller lacks valid credentials or has a non-Admin role
- **THEN** each route returns 401 or 403 respectively before disclosing resources or changing data

#### Scenario: Read the current layout and handle first publication
- **WHEN** an Admin reads ADM-09
- **THEN** a missing room returns 404. An existing room without a layout returns 200 with null currentVersion and empty seats. First publication with null expectedVersion returns 201 and becomes readable.

#### Scenario: Validate geometry and Couple groups
- **WHEN** ADM-10 receives an empty map, duplicate labels or positions, negative coordinates, gaps in segment order or invalid Couple groups
- **THEN** Core returns 422 without publishing. Valid Regular and VIP slots have null coupleGroup and each Couple has exactly two adjacent slots in the same row and segment.

#### Scenario: Publish atomically with version and replay checks
- **WHEN** two valid ADM-10 requests with different keys compete for the same expectedVersion
- **THEN** one returns 201 and one returns 409 LAYOUT_VERSION_CONFLICT. Old versions and showtime pins survive. Identical replay returns the original result, changed input under that key returns 409 IDEMPOTENCY_CONFLICT and missing keys return 400.
