# cinema-cluster-api Specification

## Purpose
Enable Admin users to manage cinema clusters through Core ADM-01 through ADM-04 and safely archive or restore them without losing historical references under FR-11, UC-16 and BR-106.

## Requirements

### Requirement: Manage cinema clusters

Under FR-11, UC-16 and doc/business-rules.md BR-106, Core SHALL support SCR-ADM-01/02 using ADM-01–04 as defined in doc/api-design.md §§2 and 5.1.

#### Scenario: Restricted access
- **WHEN** a caller lacks valid credentials or has a non-Admin role
- **THEN** each route returns 401 or 403 respectively before disclosing resources or changing data

#### Scenario: List clusters and read details
- **WHEN** an Admin searches ADM-01 by q and status
- **THEN** Core returns a paginated result ordered by name then ID, including both statuses when omitted. ADM-03 returns the chosen cluster or 404 for a missing ID.

#### Scenario: Create and update validated clusters
- **WHEN** an Admin creates or patches a cluster
- **THEN** ADM-02 returns 201 active and ADM-04 returns 200 on valid changes. Blank trimmed fields or name/location over 150/255 characters return 422.

#### Scenario: Archive and restore with live-showtime protection
- **WHEN** an Admin archives a cluster with on_sale or started showtimes
- **THEN** ADM-04 returns 409 CATALOG_IN_USE without changing rooms. Otherwise archive and restore preserve room flags, references and history.
