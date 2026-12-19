## ADDED Requirements

### Requirement: Edit seat maps in the Admin UI

Under FR-11, UC-16 and doc/business-rules.md BR-01/07/15/87/88/107, the web client SHALL support SCR-ADM-05 using ADM-09/10 as defined in doc/api-design.md §§2 and 5.1.

#### Scenario: Restricted access
- **WHEN** a signed-out visitor or another role opens a protected deep link
- **THEN** the shared guard requests sign-in or shows the forbidden page without exposing Admin data

#### Scenario: Load and edit a room layout
- **WHEN** Admin opens /admin/rooms/:roomId/seat-map
- **THEN** ADM-09 loads the version and slots or an empty editor. Keyboard controls support labels, placement, gaps, segments, Regular, VIP and Couple pairing with visible focus.

#### Scenario: Validate seat geometry and discard changes
- **WHEN** the draft has duplicate coordinates or an incomplete Couple pair
- **THEN** the editor identifies invalid slots and preserves edits for correction. Discard restores the last loaded layout.

#### Scenario: Publish safely and recover from conflicts
- **WHEN** Admin confirms publication after reviewing the effect on existing showtimes
- **THEN** ADM-10 sends all slots, expectedVersion and one key per intent. Retry reuses the key. Success refreshes the version. A stale 409 preserves work and offers explicit reload before resubmission. A 422 identifies invalid fields.

#### Scenario: Responsive feedback
- **WHEN** Admin uses the screen at 768 or 1280 px with a keyboard
- **THEN** Vietnamese labels and focus navigation remain usable and loading, empty, success, validation and recoverable failure states are distinguishable.
