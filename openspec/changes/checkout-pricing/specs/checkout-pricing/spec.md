## ADDED Requirements

### Requirement: Authorized checkout view
Core SHALL use BKG-03 and BKG-04 to return active options and the authorized booking under UC-11 and BR-108.

#### Scenario: Owner reads a booking
- **WHEN** the Customer owner or matching Guest grant reads an editable booking
- **THEN** Core returns the current deadline, units, contact and pricing eligibility and lists only active options ordered by name

#### Scenario: Foreign booking
- **WHEN** another Customer requests the booking
- **THEN** Core returns 404 without disclosing the booking

### Requirement: Versioned edits
Core SHALL validate BKG-05 against FR-05/06, BR-21–24 and BR-73/74.

#### Scenario: Optional concessions
- **WHEN** an eligible owner submits a current version and an empty selection or zero quantities
- **THEN** Core removes those concessions and returns an updated version and authoritative integer VND quote

#### Scenario: Revision conflict
- **WHEN** two edits race against the same version
- **THEN** at most one succeeds and the other receives BOOKING_VERSION_CONFLICT

### Requirement: Immutable review
Core SHALL enforce BKG-06 under G-02/03/05 and BR-81–84.

#### Scenario: Configuration changed
- **WHEN** an active combo is archived or pricing changes before confirmation
- **THEN** Core rejects the old review without locking and exposes the new review state

#### Scenario: Expiry or invalid contact
- **WHEN** the deadline is reached or required contact is invalid
- **THEN** Core rejects confirmation without extending the hold

#### Scenario: Repeated confirmation
- **WHEN** the owner repeats an accepted confirmation with the same key and inputs within the replay period
- **THEN** Core returns the original locked result and later configuration changes leave the snapshot unchanged

### Requirement: Checkout screens
The SPA SHALL implement SCR-BKG-02/03 and relevant CHECKOUT states from doc/ui-states.md.

#### Scenario: Guest reviews contact
- **WHEN** the Guest continues without combos and supplies valid contact
- **THEN** the SPA presents the repriced review before explicit confirmation and displays locked contents on reload

#### Scenario: Uncertain write
- **WHEN** delivery fails during confirmation
- **THEN** the SPA checks BKG-04 before permitting a new decision

#### Scenario: Stored selection can no longer be priced
- **WHEN** an administrative price increase makes an existing combo subtotal exceed the allowed range
- **THEN** the owner can remove the selection using the current booking version without seeing a fabricated total or locking an invalid quote

#### Scenario: Recovery and server feedback
- **WHEN** the server rejects a contact field or rate limits the request
- **THEN** the SPA preserves input, associates field errors and respects the retry delay

#### Scenario: Return from a suspended tab
- **WHEN** a user returns to an open review
- **THEN** the SPA refreshes the authorized booking and prevents editing locked contents

#### Scenario: Offline reads and stale refreshes
- **WHEN** connectivity is lost before initial checkout load or during a background refresh
- **THEN** initial load displays an explicit offline recovery view instead of hanging on loading, background refresh retains the previous summary labelled stale while disabling writes, and offline PATCH/POST attempts are rejected immediately without queuing across navigation

#### Scenario: Cross-tab version conflict with unsaved edits
- **WHEN** another session updates `bookingVersion` while local contact or concession edits are unsaved and the booking remains editable
- **THEN** the SPA refreshes authoritative server totals, preserves the user's unsaved inputs, warns about the conflict, and offers discarding local changes or saving against the latest version

#### Scenario: Shifted concession pagination
- **WHEN** concession catalog pages shift across requests and repeat an item ID
- **THEN** the SPA retries within a bounded limit, deduplicates options by ID so provisional subtotals and PATCH payloads never double-count or send duplicate combo IDs, and avoids silently dropping unseen stored combos

#### Scenario: Consistent 403 access feedback
- **WHEN** any checkout read (`GET`) or write (`PATCH`/`POST`) receives HTTP 403 (`AUTH_FORBIDDEN` or `AUTH_ORIGIN_FORBIDDEN`)
- **THEN** the SPA clears private booking cache and draft state and renders `SystemFeedbackPage` (`AUTH-09`/`AUTH-10`) rather than redirecting silently to `/booking-lookup`
