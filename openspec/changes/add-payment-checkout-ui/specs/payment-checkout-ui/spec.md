## ADDED Requirements

### Requirement: Authorized checkout entry and recovery
Both routes SHALL read BKG-04 for the Customer owner or matching Guest checkout grant before displaying private booking data (UC-03/04/12, AD-01, `doc/sitemap.md` SCR-BKG-04/05).

#### Scenario: Review, deep link or Back
- **WHEN** an authorized user enters either route, reloads or navigates Back
- **THEN** the page restores Core's current state without starting payment, changing contents or extending the original deadline.
- **AND** an editable booking leads to review and an unresolved attempt leads to result; a locked booking without an attempt on result offers payment only when eligible.

#### Scenario: Missing access or actor change
- **WHEN** the grant expires, the booking is missing/outside scope, or the signed-in actor changes
- **THEN** stale private data disappears, an unauthorized Guest/Customer is directed to booking lookup and an operational role receives forbidden feedback without an attempt request.

### Requirement: Read-only simulated payment
SCR-BKG-04 SHALL show a read-only checkout and enable one payment action only for an eligible pending locked booking with simulated mode and a locked quote (FR-07, BR-28/63/84, BKG-04/07, CHECKOUT-05).

#### Scenario: Locked order ready
- **WHEN** Core supplies the payable booking
- **THEN** step four shows the locked VND total, status, simulation notice, showtime, seats, concessions if any, recipient and remaining time. The action says “Thanh toán” and no card details are collected.

#### Scenario: Missing price, offline or countdown reaches zero
- **WHEN** price or mode is unavailable, the browser is offline or the original deadline is reached
- **THEN** submission is disabled, the page explains how to recover and an authorized recheck uses Core time before enabling payment again.

### Requirement: One identified payment intent
The SPA SHALL submit a user-initiated BKG-07 with simulated mode and a stable Idempotency-Key per intent, and recover using BKG-04/08 (BR-35/64/65/77, `doc/api-design.md` §§2.1, 6.2).

#### Scenario: Duplicate activation or concurrent submission
- **WHEN** a user activates payment twice or Core reports PAYMENT_IN_PROGRESS
- **THEN** the page disables repeat activation, recovers the durable current attempt and displays the result route. No additional charge is requested in response to the conflict.

#### Scenario: Response lost before an attempt ID is known
- **WHEN** submission times out, including across reload, or the last read still shows an older attempt
- **THEN** show verification feedback and read Core. The newest attempt can be displayed as booking state, but its ID alone does not resolve the original intent when another tab could have submitted it.
- **AND** if the original request remains unidentified and payment is still eligible, offer “Gửi lại yêu cầu thanh toán” as an explicit action using the same actor, booking, mode and key. Core returns the recorded attempt for that key or starts its first attempt if the original submission never arrived. Do not create a new key for this action.

#### Scenario: Throttled or rejected request
- **WHEN** Core reports a retry delay, closed showtime, expired hold, unavailable mode, validation or idempotency conflict
- **THEN** show the applicable recovery, honor Retry-After when present and revalidate eligibility before offering a user action. No offline or automatic new payment is queued.

### Requirement: Authoritative result and retry
SCR-BKG-05 SHALL report Core booking status, verified attempt outcome and compensation status independently (BKG-04/08, BR-32/78–80, PAYMENT-02..12). The browser consumes the Core projection of internal `payment_attempt_result` and `payment_compensation_result` events via HTTP.

#### Scenario: Unknown, pending or succeeded awaiting confirmation
- **WHEN** the result is unavailable, a return URL claims success, or a succeeded attempt still awaits Core confirmation
- **THEN** show the last verified state and a read-only recheck, with no new charge, confirmed banner or ticket access based on the return URL or attempt alone.

#### Scenario: Definitive failure or unusable success
- **WHEN** the refreshed latest attempt failed definitively or its success was verified unusable
- **THEN** offer return to payment only for a still-pending booking that Core permits to retry; a new explicit intent keeps the same locked price, contents and deadline.

#### Scenario: Expired or cancelled booking
- **WHEN** Core reports expiry, cancellation or loss of showtime eligibility
- **THEN** show the verified booking state, suppress payment, and offer seat reselection for a bookable showtime or discovery of another showtime. Any unresolved financial outcome remains visible for recheck.

#### Scenario: Reversal or refund remains after another attempt
- **WHEN** Core lists compensations including an older attempt and the booking is later confirmed or cancelled
- **THEN** display every obligation's kind, verified amount and outstanding/completed state separately from the booking. A timeout never marks compensation completed or invalidates an established confirmation.

### Requirement: Verified booking and ticket handoff
The result shell SHALL show booking confirmation from BKG-04 and reflect the independently exposed ticket and email states (UC-12/13, BR-33/66, BOOKING-04/05, #43 boundary).

#### Scenario: Confirmed booking with issued tickets
- **WHEN** the booking is confirmed and tickets are available
- **THEN** show “Đặt vé thành công”, verified payment details, the booking summary and actions to view the ticket and discover films. Enable ticket navigation only when the authorized SCR-BKG-07 route is registered. Show a placeholder in “Mã đặt chỗ” until a contract-provided public code is available.

#### Scenario: Tickets unavailable or delivery fails
- **WHEN** a confirmed booking has no available tickets or its ticket email is queued, submitted, failed, not queued or unknown
- **THEN** distinguish issuance from delivery, disable the ticket action when tickets are unavailable and retain valid issued tickets on delivery failure. For queued email, include the recipient when supplied by the authorized response. Show the actual email status and never synthesize QR data.

### Requirement: Responsive and accessible payment journey
The two screens SHALL follow the supplied SCR-BKG-04/05 designs and `doc/design-system.md`, UI-03/04 for ready, loading, empty, verification, success, failure and recovery states.

#### Scenario: Desktop and narrow viewport
- **WHEN** a user views payment or result at 1280, 768 or 360 px
- **THEN** the desktop payment cards and centered result card adapt with no horizontal overflow, clipped amounts or hidden primary action. Mobile presents a single readable column.

#### Scenario: Keyboard and assistive technology
- **WHEN** a keyboard or screen reader user submits payment or the result changes
- **THEN** actions remain reachable with visible focus, headings and status text identify the outcome independently of color, and countdown ticks do not repeatedly interrupt announcements.
