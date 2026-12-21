## ADDED Requirements

### Requirement: Authoritative public seat snapshot

Core SHALL implement `BKG-01` using the public-showtime boundary and return the pinned seat layout, logical units, status, `seatVersion`, server time, showtime eligibility and indicative pricing fields from `doc/api-design.md` §§4.1, 6 and 11.5 (FR-03/04, BR-01–07, BR-56, BR-87).

#### Scenario: Read a published seat layout
- **WHEN** a client reads a publicly visible showtime whose room has since published a newer layout
- **THEN** Core returns the showtime's pinned geometry and current unit states with a consistent version, groups both physical slots of each Couple unit, and discloses no hold ownership or personal data.

#### Scenario: Snapshot eligibility and pricing
- **WHEN** a visible showtime has reached the sale cutoff or indicative pricing is unresolved
- **THEN** the snapshot reports `bookable: false` at the cutoff and `prices: null` for unresolved pricing, as applicable.

#### Scenario: Reject an unavailable public target
- **WHEN** the target does not exist or is unavailable to public discovery
- **THEN** Core returns `404 RESOURCE_NOT_FOUND` without seat data.

### Requirement: Scoped booking access and repeat requests

Core SHALL authorize `BKG-02` for a Customer or Guest with the required checkout credentials and apply the approved origin, throttle, active-hold quota, and idempotency rules in API design §§2.1, 6.3 and 11.5 (BR-03/25/71, SEC-03–06, QAS-12).

#### Scenario: Bootstrap and replay a Guest hold
- **WHEN** an eligible Guest requests `BKG-01?checkout=true`, creates a hold, then retries after losing the response using the same live session and intent key with equivalent input
- **THEN** Core uses the host-only `guest_checkout` cookie, returns the original result without creating a second hold or extending its deadline, and grants booking-specific access for 30 minutes from the original hold creation. Cookie issuance and renewal follow the Core `COOKIE_SECURE` setting, which must be enabled in production.

#### Scenario: Reject foreign and invalid credentials
- **WHEN** a different Customer or Guest attempts replacement, or an invalid bearer token or operational role is supplied on a write
- **THEN** a foreign booking returns `404` and an invalid or disallowed credential is rejected without falling back to Guest or disclosing private data.

#### Scenario: Enforce repeat requests and abuse limits
- **WHEN** an authorized caller reuses a key with different input, or submits a new request over the applicable request or active-hold limit
- **THEN** Core returns `409 IDEMPOTENCY_CONFLICT` or `429 RATE_LIMIT_EXCEEDED` as applicable and creates no additional hold.

### Requirement: Transactional hold creation, replacement and expiry

Core SHALL implement `BKG-02` against the pinned showtime inventory and enforce final-selection rules, inclusive cutoff/expiry rejection, atomicity and booking versions under `doc/api-design.md` §§6.1–6.4 and 11.5 and `doc/database-design.md` §5.2 (BR-05–17, BR-56, BR-61–63, BR-80, BR-85–88).

#### Scenario: Create a valid hold under contention
- **WHEN** two authorized callers try to hold the same eligible unit at once
- **THEN** exactly one succeeds with `201` and a deadline 10 minutes after acceptance, the other receives `409 SEAT_UNAVAILABLE`, and both physical seats of a Couple unit are held together when it wins.

#### Scenario: Validate the complete selection
- **WHEN** the requested final units include a foreign or invalid unit, split a Couple pair, or create a newly isolated available unit in a segment
- **THEN** Core returns `422 INVALID_SEAT_SELECTION` without partial allocation, while a selection that creates no new isolation remains eligible under the other guards.

#### Scenario: Replace an eligible hold atomically
- **WHEN** the owner sends the full eligible final selection with the latest booking version and a new intent key
- **THEN** Core replaces the old hold with `200`, preserves the original deadline, updates the booking version, and commits the seat changes together.

#### Scenario: Recover from failed replacement
- **WHEN** the replacement loses a claim or uses a stale version
- **THEN** Core rejects the write with `409`, preserves the prior hold while eligible, and the SPA refreshes `BKG-01` and authorized `BKG-04` before displaying ownership or accepting a new selection.

#### Scenario: Reject an expired, closed or locked attempt
- **WHEN** the server reaches the hold deadline or showtime start, the showtime closes sales, or the booking has been locked
- **THEN** Core rejects the ineligible write with the applicable `HOLD_EXPIRED`, `SHOWTIME_CLOSED` or `CHECKOUT_LOCKED` error. Expiry releases only seats owned by the expired hold and leaves confirmed or newly claimed seats intact.

### Requirement: Versioned seat synchronization and recovery

Core and the SPA SHALL use `/ws`, `subscribe`, `subscribed`, `unsubscribe` and `seatAvailabilityChanged` with `BKG-01` recovery per API design §§6.5 and 11.8 (BR-02, EXT-01, AD-05, QAS-03).

#### Scenario: Apply a committed seat change
- **WHEN** a client subscribes to a public showtime and a transaction commits an availability change
- **THEN** Core acknowledges the subscription before the initial snapshot and sends the showtime's versioned delta only to its subscribers, targeting delivery within one second. Rolled-back changes emit no delta.

#### Scenario: Recover after disconnect, gap or invalidation
- **WHEN** the feed disconnects, a version gap is detected, or `RESYNC_REQUIRED` is received
- **THEN** the SPA refreshes `BKG-01`, discards invalidated layout state, ignores duplicate or older deltas, and re-establishes the subscription and snapshot. During an outage, visible clients poll without overlapping requests at most five seconds apart and refresh on focus.

#### Scenario: Protect the public feed
- **WHEN** the origin is untrusted, the message is malformed, or a client tries to subscribe to a private or missing showtime
- **THEN** Core rejects the upgrade or returns the approved error without disclosing layout or availability. Subscriptions close when their showtime leaves public visibility.

### Requirement: Accessible seat selection and authorized handoff

The SPA SHALL provide `SCR-BKG-01` at `/showtimes/:showtimeId/seats` for Guests and Customers and recover using `BKG-01`, `BKG-02` and authorized `BKG-04` under `doc/screen-specification.md`, `doc/ui-states.md` §§6–7 and API design §§6 and 9 (FR-03–05, UC-10, UF-04/05).

#### Scenario: Select and reserve with accessible feedback
- **WHEN** a Guest or Customer opens the screen and selects available units on desktop or mobile
- **THEN** the labelled map distinguishes Regular, VIP and Couple, selection, availability and accepted ownership without relying on color alone, supports keyboard operation, and displays a server-based countdown only after an eligible hold is verified.

#### Scenario: Continue with an eligible hold
- **WHEN** Core confirms the hold and its booking is eligible to continue
- **THEN** the SPA opens the authorized concessions route for the booking. Pending, unverified or expired selection cannot proceed.

#### Scenario: Reload or go back to an existing booking
- **WHEN** the screen is opened with a prior booking reference and the current browser reloads or returns to seats
- **THEN** the SPA overlays held units only after `BKG-04` verifies eligible ownership for the same showtime, retains the server deadline, and provides safe recovery if context is missing, expired or inaccessible.
