## ADDED Requirements

### Requirement: Manage screening rooms

Under FR-11, UC-16 and doc/business-rules.md BR-106/107, Core SHALL support SCR-ADM-03/04 using ADM-05–08 as defined in doc/api-design.md §§2 and 5.1.

#### Scenario: Restricted access
- **WHEN** a caller lacks valid credentials or has a non-Admin role
- **THEN** each route returns 401 or 403 respectively before disclosing resources or changing data

#### Scenario: Read rooms in the correct cluster
- **WHEN** an Admin lists a cluster's rooms or opens a room
- **THEN** ADM-05 filters by q/status and paginates only that cluster. ADM-07 returns the stored parent, currentLayoutVersion and schedulable. Missing resources return 404.

#### Scenario: Enforce name uniqueness and fixed parentage
- **WHEN** an Admin creates or renames a room
- **THEN** ADM-06 returns 201 with a null initial layout and ADM-08 returns 200 for edits. Duplicate names within one cluster return 409 even on concurrent writes. Other clusters can reuse names. Blank names, names over 100 characters and parent changes return 422.

#### Scenario: Preserve room status and history when archiving
- **WHEN** an Admin archives or restores a room
- **THEN** on_sale or started references block archive with 409 CATALOG_IN_USE. Otherwise preserve history. Restoring under an archived cluster leaves schedulable false.
