## ADDED Requirements

### Requirement: Manage venues in the Admin UI

Under FR-11, UC-16 and doc/business-rules.md BR-106/107, the web client SHALL support SCR-ADM-01–04 using ADM-01–08 as defined in doc/api-design.md §§2 and 5.1.

#### Scenario: Restricted access
- **WHEN** a signed-out visitor or another role opens a protected deep link
- **THEN** the shared guard requests sign-in or shows the forbidden page without exposing Admin data

#### Scenario: Browse and maintain clusters
- **WHEN** Admin searches, filters or pages /admin/cinemas and opens the new or edit form
- **THEN** SCR-ADM-01/02 use ADM-01–04, validate name and location, display feedback and restore list context after save or cancel.

#### Scenario: Browse and maintain rooms
- **WHEN** Admin opens a cinema's rooms and edits or creates a room
- **THEN** SCR-ADM-03/04 use ADM-03 and ADM-05–08, show parent and layout readiness, prevent parent changes and mismatched URLs, and link saved rooms to SCR-ADM-05.

#### Scenario: Handle archive conflicts and navigation safely
- **WHEN** an archive conflicts with a live showtime or a room name conflicts
- **THEN** the editor preserves input and explains the conflict. Successful archive and restore refresh status. Leaving dirty forms prompts for confirmation.

#### Scenario: Responsive feedback
- **WHEN** Admin uses the screen at 768 or 1280 px with a keyboard
- **THEN** Vietnamese labels and focus navigation remain usable and loading, empty, success, validation and recoverable failure states are distinguishable.
