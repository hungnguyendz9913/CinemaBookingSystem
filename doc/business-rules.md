# Business Rules — Cinema Ticket Booking System

Source: [Software Requirements](requirement.md).

Related document: [Actor Analysis](actor-analysis.md).

## Rule classification

- **[Required]**: Explicitly specified or directly required by the original assignment.
- **[Approved]**: A team-approved business policy or implementation rule established where the original assignment did not specify exact details.

All rules below form the active business baseline.

## 1. Seat selection and reservation

- **BR-01 [Required]:** The system shall display a visual screening-room seat map and support regular, VIP, and couple seats.

- **BR-02 [Required]:** Seat availability shall be continuously synchronized during seat selection.

- **BR-03 [Required]:** The system shall control seat reservations and prevent reservation abuse.

- **BR-04 [Approved]:** A seat shall have one of three states for a showtime: `available`, `held`, or `booked`.

- **BR-05 [Approved]:** Only available seats can be newly reserved. A seat cannot be held by multiple users or booked twice for the same showtime.

- **BR-06 [Approved]:** All seats in one booking shall belong to the same showtime.

- **BR-07 [Approved]:** Couple seats shall be reserved and booked as a complete unit.

- **BR-112 [Approved] (FR-04, SEC-06).** One booking shall hold at most 8 physical seats, for Guests and Customers, on creation and on change. A couple-seat pair counts as two seats. A rejected change shall leave the existing reservation intact.

## 2. Seat reservation expiration

- **BR-08 [Approved]:** A seat reservation shall expire 10 minutes after it is successfully created.

- **BR-09 [Approved]:** Expired reservations shall automatically release only the seats still held by those reservations. Confirmed bookings shall not be affected.

- **BR-10 [Approved]:** Refreshing the page or retrying payment shall not extend the original reservation expiration time.

- **BR-11 [Approved]:** An expired reservation cannot be used to confirm a booking. The user must select available seats again.

- **BR-12 [Approved]:** Reservation expiration shall be determined using server time. A reservation is valid only while the current server time is earlier than its expiration timestamp.

## 3. Isolated-seat restrictions

- **BR-13 [Required]:** The system shall implement isolated-seat selection rules and include corresponding unit tests.

- **BR-14 [Approved]:** An available selectable seat unit is isolated when it has no adjacent available selectable unit within the same continuous seating segment.

- **BR-15 [Approved]:** Aisles, physical gaps, and row boundaries shall separate independent seating segments.

- **BR-16 [Approved]:** An existing isolated seat may be selected if the selection does not create any new isolated seats.

- **BR-17 [Approved]:** Isolated-seat validation shall be enforced on the server before a seat reservation is accepted.

- **BR-85 [Approved]:** Booked seats and seats held by other users shall be treated as unavailable. The user's existing held seats shall be evaluated according to the requested final selection.

- **BR-86 [Approved]:** The system shall compare the seating state before and after applying the requested selection. A selection that creates a new isolated available unit shall be rejected unless the selection seats at least two people contiguously in one segment and creates exactly one isolated unit at a physical edge of that segment. The exception applies only when no available contiguous placement in that segment for the same party size and counts of Regular, VIP, and Couple units avoids creating any new isolated unit. Core evaluates both new holds and replacements against current inventory, applying BR-85 to the attempted selection and each alternative. A physical edge is the end of a segment defined by BR-15.

- **BR-87 [Approved]:** A couple-seat pair shall be treated as one selectable reservation unit. Both physical seats shall become unavailable when the unit is held or booked.

- **BR-88 [Approved]:** Seats across different seating segments shall not be considered adjacent during isolated-seat validation.

### Validation examples

| Scenario                                                                           | Expected result                                                         |
| ---------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| Selection leaves one available seat between two unavailable seats                  | Reject                                                                  |
| Four available Regular seats A1–A4, with selection A1–A3 or A2–A4                  | Allow either placement. Each leaves exactly one isolated edge unit      |
| Five available Regular seats A1–A5, with selection A2–A5                           | Allow. Either four-seat placement leaves exactly one isolated edge unit |
| Five available Regular seats A1–A5, with selection A2–A4                           | Reject. The selection isolates both edges                               |
| Five available Regular seats A1–A5, with selection A2–A3                           | Reject. A1–A2 seats the same party without creating an isolated unit    |
| Four available Regular seats A1–A4, with selection A1, A2 and A4                   | Reject. A3 is an interior gap                                           |
| Selection removes an existing isolated seat without creating a new one             | Allow                                                                   |
| Selection leaves an existing isolated seat unchanged                               | Evaluate only newly isolated units against BR-86                        |
| A seat is held by another user                                                     | Treat as unavailable                                                    |
| A seat is booked                                                                   | Treat as unavailable                                                    |
| A couple-seat pair is selected                                                     | Evaluate the complete pair as one selectable unit                       |
| Two seats are separated by an aisle                                                | Do not treat them as adjacent                                           |

## 4. Ticket and concession pricing

- **BR-18 [Required]:** Admin shall configure ticket price tables and concession combos.

- **BR-19 [Required]:** Monetary values shall be displayed in Vietnamese Dong (VND).

- **BR-20 [Required]:** The system shall calculate ticket prices using the configured pricing data.

- **BR-21 [Required]:** Guests and Customers shall be able to select available popcorn and drink combos during the booking process.

- **BR-22 [Required]:** The system shall calculate concession prices and booking amounts using the configured pricing data.

- **BR-23 [Approved]:** The server shall calculate the booking total using the following formulas:

  `Ticket Total = Sum of selected ticket prices`

  `Concession Total = Sum of (combo unit price × quantity)`

  `Booking Total = Ticket Total + Concession Total`

  Client-supplied prices and totals shall not be trusted.

- **BR-24 [Approved]:** Confirmed bookings shall retain their original price snapshot regardless of subsequent pricing changes.

- **BR-81 [Approved]:** The system shall select exactly one applicable ticket price table according to the configured pricing criteria.

- **BR-82 [Approved]:** If no applicable price table exists, the booking shall not proceed to payment.

- **BR-83 [Approved]:** If multiple price tables match and no configured priority resolves the conflict, the pricing calculation shall be rejected.

- **BR-84 [Approved]:** The final booking contents, including the selected showtime, seats, concession combos, quantities, and price snapshot, shall be locked before the first payment attempt.
  - Changes to the locked booking contents shall not be permitted after payment has been initiated.
  - Payment retries shall use the same locked booking contents and price snapshot.
  - Subsequent pricing configuration changes shall not affect the locked booking total or the confirmed booking.
  - The server shall enforce these restrictions.

### Pricing example

| Item              | Unit price (VND) | Quantity | Subtotal (VND) |
| ----------------- | ---------------: | -------: | -------------: |
| Regular ticket    |            75000 |        2 |         150000 |
| VIP ticket        |           100000 |        1 |         100000 |
| Concession combo  |            65000 |        2 |         130000 |
| **Booking total** |                  |          |     **380000** |

The prices above are illustrative test data, not prices specified by the original assignment.

## 5. Booking and payment

- **BR-25 [Required]:** Both Guest and Customer shall be able to book tickets by selecting a showtime, seats, and optional concession combos.

- **BR-26 [Required]:** Guest checkout shall not require account registration or authentication.

- **BR-27 [Required]:** Customer booking information shall be prefilled using available account information.

- **BR-28 [Required]:** Payment shall be processed through the simulated Payment Service.

- **BR-29 [Required]:** Successful bookings shall receive electronic tickets containing QR codes via email.
  - *Approved team baseline:* Each `Seat Selection` (Regular, VIP, or one paired Couple unit) issues **1 Ticket (1 QR code)**.

- **BR-30 [Required]:** Guests and Customers shall be able to look up bookings and tickets using a valid booking code, subject to authorization and data-protection requirements.

- **BR-31 [Approved]:** A booking shall have one of the following states: `pending`, `confirmed`, `expired`, or `cancelled`.

  Allowed transitions:
  - `pending` → `confirmed`
  - `pending` → `expired`
  - `confirmed` → `cancelled`

- **BR-32 [Approved]:** A pending booking shall only be confirmed when all of the following conditions are satisfied:
  - Payment has succeeded.
  - The payment is associated with the correct locked booking under BR-84.
  - The payment amount matches the locked booking total.
  - The reservation remains valid and still holds the selected seats.
  - The showtime satisfies the booking eligibility conditions in BR-56.
  - No other payment has already confirmed the booking.

  Matching the payment amount alone shall not be sufficient to confirm a booking. Payment association shall be verified by the server.

- **BR-33 [Approved]:** Confirmed booking seats shall become booked and unavailable to other users.

- **BR-34 [Approved]:** Each booking shall have a unique, unpredictable booking code.

- **BR-35 [Approved]:** Repeated requests for the same payment attempt shall not create duplicate charges, booking confirmations, or tickets. Additional successful payments shall be handled according to BR-78 and BR-79.

- **BR-73 [Required]:** Guest shall enter the required contact and booking information before proceeding to payment.

- **BR-74 [Required]:** Customer shall review and confirm booking information before proceeding to payment.

- **BR-75 [Required]:** Manager shall be able to view bookings belonging to their assigned cinema cluster.

- **BR-76 [Required]:** Admin shall be able to manage bookings across the entire system.

Manager has booking-viewing permission, not general booking-management permission.

## 6. Cancellation and refund

- **BR-36 [Required]:** Guests and Customers shall be able to cancel tickets under the applicable cancellation policy.

- **BR-37 [Required]:** Booking and ticket cancellation shall comply with authorization and ownership requirements:
  - Guest cancellation shall require a valid booking code.
  - Customer inherits the booking-code cancellation capability from Guest.
  - Customer access through an authenticated account shall be limited to their own bookings.
  - All cancellation requests shall comply with the applicable cancellation policy.

- **BR-38 [Approved]:** A confirmed booking may be cancelled only when:
  - The current server time is earlier than the scheduled showtime start time.
  - The showtime is in the `on_sale` state.
  - None of its tickets have been checked in.

- **BR-39 [Approved]:** Cancellation shall apply to the entire booking, including its tickets and concessions.

- **BR-40 [Approved]:** An eligible paid booking cancellation shall receive a full simulated refund of the payment used to confirm the booking.

- **BR-41 [Approved]:** Successful cancellation shall invalidate the associated tickets and release the booked seats.

- **BR-42 [Approved]:** A cancelled booking shall not be cancelled again or receive a duplicate refund. Concurrent cancellation requests shall produce only one successful cancellation.

- **BR-93 [Approved] (FR-15, DEC-02).** An authenticated Admin may view bookings system-wide and cancel an entire eligible booking for any cinema cluster. The Admin must confirm the cancellation and supply a reason. Core records the Admin account, reason and cancellation time as part of the same transaction as `BR-41` and the single refund obligation. The same eligibility, refund and concurrency rules in `BR-38`–`BR-42` apply.

Admin's booking mutation permission is limited to that cancellation command. Booking edits, partial cancellation, forced confirmation, restoration and independent refunds are outside this scope. Manager remains read-only within the assigned cluster. Guest and Customer self-service follows `BR-37`.

## 7. Ticket check-in

- **BR-43 [Required]:** Staff shall be able to view showtime audience lists and check in ticket holders within their assigned cinema cluster.

- **BR-44 [Required]:** Manager shall inherit Staff permissions, including viewing audience lists and checking in ticket holders within the Manager's assigned cinema cluster.

- **BR-45 [Required]:** Staff and Manager shall only access audience lists and perform check-in operations for showtimes belonging to their assigned cinema cluster.

- **BR-46 [Approved]:** Each ticket shall have a unique QR identifier that can be validated by the system.

- **BR-47 [Approved]:** Only valid tickets belonging to confirmed, non-cancelled bookings and the corresponding showtime can be checked in.

- **BR-48 [Approved]:** Each ticket may be successfully checked in only once. Concurrent check-in attempts shall not result in multiple successful check-ins.

- **BR-49 [Approved]:** Ticket check-in shall only be permitted when the showtime is in the `on_sale` state and the current server time is earlier than its scheduled start time.

- **BR-50 [Approved]:** Successful check-in shall record the check-in timestamp and the responsible Staff or Manager account.

Admin check-in and dedicated audience-list permissions are not explicitly specified by the original assignment and shall not be granted by default.

## 8. Showtime operations and reporting

- **BR-51 [Required]:** Admin shall manage showtimes across the entire system.

- **BR-52 [Required]:** Manager shall manage showtimes only within their assigned cinema cluster.

- **BR-53 [Required]:** Each showtime shall be assigned to a screening room.

- **BR-54 [Required]:** The showtime workflow shall include opening sales (`on_sale`), starting (`started`), and completing (`completed`) a showtime.

- **BR-55 [Approved]:** The showtime lifecycle shall follow:

  `draft` → `on_sale` → `started` → `completed`

- **BR-56 [Approved]:** A showtime may accept new reservations, initiate payment, or confirm pending bookings only when its status is `on_sale` and the current server time is earlier than its scheduled start time.

- **BR-57 [Approved]:** Showtimes assigned to the same screening room shall not overlap.

- **BR-58 [Required]:** Manager shall only assign screening rooms belonging to their assigned cinema cluster when creating or updating showtimes.

- **BR-59 [Approved]:** A showtime with active reservations or confirmed bookings shall not change its screening room, movie, or scheduled start time.

- **BR-60 [Approved]:** Completed showtimes shall not be reopened for booking or check-in.

### Reporting

- **BR-89 [Required]:** Manager shall be able to view revenue, ticket sales, and occupancy reports by movie, cinema, and time period, restricted to data belonging to their assigned cinema cluster.

- **BR-90 [Required]:** Admin shall be able to view system-wide revenue, ticket sales, and occupancy reports by movie, cinema, and time period.

Report filters and aggregations shall enforce cinema-level access restrictions before reading the source data.

- **BR-94 [Approved] (FR-18, DEC-08).** Reports group and filter by movie, cinema and scheduled showtime start in `Asia/Ho_Chi_Minh`. The cinema dimension uses the `Cinema Cluster` of the showtime's `Screening Room`. A date range includes both selected calendar dates. Core uses a half-open interval from local midnight on the first date to local midnight after the last date. Include `on_sale`, `started` and `completed` showtimes. Results reflect the current data for those showtimes, including later settlements.
- **BR-95 [Approved].** Gross revenue is the sum of locked totals in VND, including tickets and concessions, for bookings ever confirmed in the selected showtimes. A later cancellation keeps the booking in gross revenue. Net revenue is gross revenue minus verified completed cancellation refunds for those bookings. Show the VND amount still awaiting a cancellation refund separately. Attribute each refund to its original showtime and count it once. Reversals of unused payments are outside gross revenue, refunds and net revenue.
- **BR-96 [Approved].** Net tickets sold is the count of issued Tickets in `valid` or `checked_in` state for the selected showtimes. Each Couple Seat Selection counts as one Ticket. Cancelled Tickets count as zero.
- **BR-97 [Approved].** Occupancy is `100 × total booked physical seats ÷ total sellable physical seats`. Count `booked` showtime-seat rows in the numerator and all sellable seat rows instantiated for the included showtimes in the denominator. A sold Couple pair counts as two seats. Held seats count only toward capacity. A cancelled sale leaves the numerator when the seats are released. Aggregate seat counts before dividing across showtimes. Round the displayed percentage to at most two decimal places after calculating the ratio. With zero capacity, occupancy is unavailable. With positive capacity and no bookings, occupancy is `0%`.

## 9. Exceptional business scenarios

| ID    | Classification | Scenario                                                                                                                                                                                                                  | Expected behavior                                                                                                                                                                                                                                                                                               |
| ----- | -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| BR-61 | Approved       | Multiple users attempt to reserve the same seat                                                                                                                                                                           | Only one reservation succeeds. Other users receive updated seat availability.                                                                                                                                                                                                                                   |
| BR-62 | Approved       | Selected seats become unavailable before reservation confirmation                                                                                                                                                         | Reject the affected reservation and request seat reselection.                                                                                                                                                                                                                                                   |
| BR-63 | Approved       | Reservation expires during payment                                                                                                                                                                                        | Do not confirm the pending booking. Expire the booking, release its held seats, and apply BR-78 if payment succeeds afterward.                                                                                                                                                                                  |
| BR-64 | Approved       | Payment fails                                                                                                                                                                                                             | Do not confirm the booking or issue tickets. Allow payment retry only while the reservation remains valid and BR-56 is satisfied.                                                                                                                                                                               |
| BR-65 | Approved       | Duplicate payment notification                                                                                                                                                                                            | Process repeated notifications idempotently according to the unique payment identifier and BR-79.                                                                                                                                                                                                               |
| BR-66 | Approved       | QR ticket email delivery fails                                                                                                                                                                                            | Preserve the confirmed booking and its tickets. Allow email delivery to be retried without issuing duplicate tickets.                                                                                                                                                                                           |
| BR-67 | Required       | Invalid booking code or unauthorized booking lookup                                                                                                                                                                       | Reject the request without exposing private booking information.                                                                                                                                                                                                                                                |
| BR-68 | Approved       | Invalid, cancelled, wrong-showtime, or previously used QR ticket                                                                                                                                                          | Reject check-in without changing the ticket state.                                                                                                                                                                                                                                                              |
| BR-69 | Required       | Staff or Manager accesses another cinema cluster's operational resources                                                                                                                                                  | Reject unauthorized access through server-side role and cinema-scope checks.                                                                                                                                                                                                                                    |
| BR-70 | Required       | A user attempts to access another user's private booking or ticket without authorization                                                                                                                                  | Return HTTP 404 without exposing unauthorized information.                                                                                                                                                                                                                                                      |
| BR-71 | Required       | Excessive requests to sensitive endpoints                                                                                                                                                                                 | Apply rate limiting to login, forgot-password, booking lookup, seat reservation, and ticket check-in endpoints.                                                                                                                                                                                                 |
| BR-72 | Approved       | A showtime reaches its scheduled start time or transitions to `started` while a booking is pending                                                                                                                        | Expire the pending booking, release its held seats, and prevent booking confirmation. Apply BR-78 if payment succeeds afterward.                                                                                                                                                                                |
| BR-77 | Approved       | Payment succeeds concurrently with reservation expiration or showtime start                                                                                                                                               | Apply the serialized validation rules in BR-80.                                                                                                                                                                                                                                                                 |
| BR-78 | Approved       | A successful payment cannot be used to confirm its booking because the reservation has expired, the showtime is no longer eligible, the payment amount is incorrect, or another payment has already confirmed the booking | Reverse the unused successful payment exactly once. Do not issue tickets for an unconfirmed booking or modify an already confirmed booking.                                                                                                                                                                     |
| BR-79 | Approved       | Repeated callbacks or multiple successful payments for the same booking                                                                                                                                                   | Process each payment identifier idempotently. Repeated callbacks shall not duplicate effects. Additional successful payments shall be evaluated independently and reversed under BR-78 without affecting the original confirmed booking or its tickets.                                                         |
| BR-80 | Approved       | Booking confirmation, reservation expiration, and showtime state changes occur concurrently                                                                                                                               | Serialize conflicting Core Service state changes. Confirm a pending booking only when BR-32 is satisfied at commit time. If the reservation has expired or BR-56 is no longer satisfied, expire the pending booking and release its held seats. Handle unused successful payments according to BR-78 and BR-79. |
| BR-92 | Approved       | An individual operational resource belongs to a cinema cluster outside the caller's permitted scope                                                                                                                       | Return HTTP 404 without disclosing the existence of that resource.                                                                                                                                                                                                                                              |

### 9.1 Payment consistency

- A booking shall be confirmed using at most one successful payment.
- A repeated callback for the payment that confirmed a booking shall not reverse that payment or modify the booking.
- Any additional successful payment shall be evaluated independently under BR-78.
- Payment processing and reversal shall be idempotent per unique payment identifier.
- No tickets shall be issued for expired or unconfirmed bookings.
- Conflicting booking and reservation state changes shall be resolved within the Core Service.
- Payment reversals shall be performed through the simulated Payment Service without directly modifying its database from another service.

### Payment validation examples

| Scenario                                                                                          | Expected result                                                                                                                             |
| ------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| Payment A succeeds while all booking conditions remain valid                                      | Confirm the booking and issue tickets                                                                                                       |
| Payment A callback is repeated                                                                    | No duplicate confirmation or tickets                                                                                                        |
| Payment A callback arrives after the showtime starts, but Payment A already confirmed the booking | Preserve the confirmed booking and do not reverse Payment A                                                                                 |
| Payment B succeeds after Payment A has confirmed the same booking                                 | Reverse Payment B once and preserve Payment A, the booking, and its tickets                                                                 |
| Payment B callback is repeated                                                                    | Do not reverse Payment B again                                                                                                              |
| Payment succeeds after reservation expiration                                                     | Keep the booking expired, issue no tickets, and reverse the unused payment once                                                             |
| Payment succeeds after the scheduled showtime start time                                          | Do not confirm the pending booking; reverse the unused payment once                                                                         |
| Showtime transitions to `started` before payment confirmation                                     | Do not confirm the pending booking; reverse the unused payment once                                                                         |
| Payment amount differs from the locked booking total                                              | Do not confirm the booking; reverse the incorrect successful payment once                                                                   |
| A user attempts to change seats or concession quantities after payment has been initiated         | Reject the modification and preserve the locked booking contents and price snapshot under BR-84                                             |
| A payment belongs to another booking with the same total amount                                   | Reject its use for the current booking. Do not confirm the current booking or alter the payment's legitimate associated booking under BR-32 |

### 9.2 Showtime time boundaries

Booking, payment confirmation, cancellation, and check-in shall use server time and the scheduled showtime start timestamp.

The `on_sale` status alone shall not be sufficient after the scheduled start time.

| Scenario                                            | Booking / payment confirmation       | Cancellation        | Check-in            |
| --------------------------------------------------- | ------------------------------------ | ------------------- | ------------------- |
| Before scheduled start, status is `on_sale`         | Allowed if other rules are satisfied | Allowed if eligible | Allowed if eligible |
| Exactly at the scheduled start, status is `on_sale` | Denied                               | Denied              | Denied              |
| After scheduled start, status is still `on_sale`    | Denied                               | Denied              | Denied              |
| Before scheduled start, status is already `started` | Denied                               | Denied              | Denied              |
| Status is `completed`                               | Denied                               | Denied              | Denied              |

Concurrent cancellation and check-in operations shall be serialized so that a cancelled ticket cannot be checked in and a checked-in ticket cannot be cancelled under the proposed policy.

The time-boundary and concurrency policies are team-approved decisions.

### 9.3 Data protection

- **BR-91 [Required]:** Booking lookup responses shall expose only authorized information and shall mask personal information as required by the security requirements.

Booking-code validation, account ownership, role authorization, and cinema-level access restrictions shall be enforced on the server.

The HTTP 404 policy in BR-92 is a team-approved decision consistent with the Actor Analysis. The original assignment explicitly requires HTTP 404 for unauthorized access to another user's resources under BR-70.

## 10. Account provisioning, email verification, and booking-code access

- **BR-98 [Approved] (FR-10, DEC-03).** Local self-registration creates an unverified Customer account. Send a single-use email link valid for **24 hours** from issuance. The email recipient redeems the link and sets the account password in the same step. Enable password sign-in only after successful verification. Verification does not sign the user in. Resend may issue a replacement after **60 seconds**, at most **5 per rolling hour** per normalized email and subject to IP limits. Successful replacement invalidates the previous unused link. Expired, replaced, or used proof cannot change account state. Use generic responses for registration and resend so a caller cannot distinguish an existing email from an unknown one.
- **BR-99 [Approved] (FR-10, DEC-03).** Customer can edit their own full name and optional phone number. The profile edit form displays email and verification status. Credential actions use the separate workflows in BR-109–BR-111. Guest checkout never requires an account or prior email verification.
- **BR-100 [Approved] (FR-16, DEC-04).** Core's operator bootstraps the first Admin on the deployment host. An initial pending Admin may have their activation link reissued through the same operator workflow. Demo identities are created from fixtures in local/test only. An authenticated Admin invites new Staff/Manager accounts by email, assigns exactly one role and the required single Cinema Cluster, and may resend an unaccepted invitation. The recipient verifies email and sets their own password through a one-time 24-hour link. The invitation resend and expiry rules in BR-98 apply. Core rejects duplicate accounts. Public registration provisions Customer only.
- **BR-101 [Approved] (FR-16, DEC-04).** A role or cluster change revokes every refresh family and immediately invalidates old access tokens. Core rechecks the current role and cluster on each protected request. The user's next sign-in uses the new access scope. Invalidate a pending invitation on role or cluster change and issue a new one with the current assignment. Core preserves SEC-02 session revocation for logout, account lock and password change.
- **BR-102 [Approved] (FR-06/09, DEC-05).** A valid booking code submitted to Core permits a limited summary of movie, cinema, showtime and booking status. To view QR tickets or cancel through the code path, the caller must verify a one-time code sent only to the booking's recorded email. Customer access through an authenticated owned booking uses the ownership check. The authorized checkout flow and delivery of confirmed tickets by email continue under BR-29.
- **BR-103 [Approved] (FR-06/09, DEC-05).** A booking OTP has six cryptographically random digits and expires **10 minutes** after issuance. Allow **5 failed attempts per booking in a rolling 10-minute window**, including across replacements, with additional IP limits. Allow replacement after **60 seconds** and up to **5 sends per booking per rolling hour**. Replacement invalidates the previous unused code. Verification consumes the code and issues a separate **10-minute authorization scoped to that booking**. Core still checks the booking and ticket state at disclosure and rechecks BR-38–BR-42 when cancelling. Invalid codes or proofs expose no private data. Booking codes, OTPs and authorization credentials stay out of URLs, logs and analytics.

- **BR-104 [Approved] (EXT-04).** Google sign-in applies to Customer accounts.
  Core identifies a Google identity by provider and `sub`. A matching email
  never adds a link. A verified Customer signs in with the existing password,
  confirms that password again in their profile, then explicitly links one Google
  identity with the same verified email. Core rechecks the active session and
  current role before saving. Reject an identity already linked to another account.
  Keep unverified or operational accounts on their existing activation/sign-in paths.
  If no account exists, Google sign-in may create a Customer when Google is
  authoritative for the verified address (Gmail or a managed Google Workspace
  account). Other addresses go through `BR-98` first and can be linked afterwards.

## 11. Catalog and cinema configuration

- **BR-105 [Approved] (FR-12, DEC-01).** Admin can list, add, and rename genres
  (using normalized output formatting and case-insensitive uniqueness). Core
  offers no genre archive or delete operation. Admin can change a movie's genre
  assignments using existing genres. This is the project scope for the broader
  “manage genres” wording in FR-12.
- **BR-106 [Approved] (FR-11–FR-13, DEC-06).** Admin can archive and restore
  cinema clusters, rooms, movies and concession combos. Archiving retains the
  row, its references and the existing scope of historical reads. The Admin
  API exposes no hard-delete operation for these records or published seat
  maps. Core rejects archiving a cluster, room or movie referenced by an
  `on_sale` or `started` showtime, regardless of scheduled start time. A
  `draft` showtime retains its references; new scheduling, schedule changes and
  opening sales require an active movie, room and parent cluster. Archiving a
  cluster makes its rooms unavailable for scheduling without changing their
  individual status. Public discovery excludes archived movies and venues.
  New Staff/Manager assignments require an active cluster;
  existing assignments and report access retain their current scope.
- **BR-107 [Approved] (FR-11, FR-14, DEC-06).** A room keeps its parent cluster.
  Publishing a seat-map change creates a new layout version for new showtimes
  in that room. Existing showtimes, including drafts, keep their layout when a
  new version is published. A published layout's seats, labels and Couple
  pairings cannot be changed in place. A movie duration edit does not change
  existing scheduled intervals.
- **BR-108 [Approved] (FR-05, FR-13, DEC-06).** Only active concession combos
  can be added to or included in a first-time booking lock. If a combo becomes
  inactive before the lock, Core asks the customer to remove or replace it and
  recalculates the review total before payment. A locked booking can continue
  under BR-84 with its original contents and prices. Configuration changes
  preserve confirmed bookings, tickets, refunds and reporting evidence.

## 12. Password and email changes

- **BR-109 [Approved] (FR-10, SEC-02, DEC-09).** A signed-in Customer, Staff,
  Manager or Admin with a local password can change it by entering their
  current password and a new password. Core uses the same validation and
  password hashing as activation. Successful change revokes all refresh
  families, increments the session version, invalidates outstanding reset and
  email-change proofs, and queues an alert to the verified address. The user
  signs in again. Apply the credential rate limits to reauthentication.
- **BR-110 [Approved] (FR-10, SEC-02, SEC-06, DEC-09).** The public reset form
  returns the same acceptance status and message for all syntactically valid,
  allowed requests. Core sends a reset link only to the current verified address of
  an active, unlocked Customer, Staff or Manager with a local password.
  Administrator reset starts through the authorized deployment operator and
  uses the same verified-mailbox redemption. Google-only Customers recover
  access through Google. Issue a single-use proof from **32 cryptographically
  random bytes**, valid for **30 minutes**.
  Allow a replacement after **60 seconds**, with at most **5 requests per
  normalized address per rolling hour** and **20 per IP per rolling hour**.
  Address limits also apply to an Admin reset initiated by the operator.
  Replacement invalidates the previous proof. Consume it and set the password
  in one transaction, checking current email, role, lock status and session
  version. Apply BR-109 revocation and alert rules. An invalid request or proof
  leaves the account unchanged.
- **BR-111 [Approved] (FR-10, SEC-02, DEC-09).** A signed-in Customer with a
  local password re-enters it to request a change to an unused email. Core
  sends independent single-use confirmations to the current and proposed
  addresses, each using the proof format and **30-minute** lifetime in BR-110.
  The same Customer must be signed in
  to confirm each link. Allow one pending change per account, with the **60-second
  cooldown and 5 requests per account per rolling hour**. Replacing it invalidates
  both old links. Until both new links are confirmed, the current email remains
  the sign-in and recovery address. On the second confirmation, Core rechecks
  uniqueness, account eligibility and session version, saves the new verified
  address and applies BR-109 revocation. Notify both addresses of completion.
  Existing bookings keep their contact snapshots, and Google links keep their
  provider `sub`. Google-only and operational accounts keep their current Core
  email under this workflow.

Design references for recovery and verified mailbox changes are the [OWASP
Forgot Password Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Forgot_Password_Cheat_Sheet.html)
and the [OWASP Email Validation and Verification Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Email_Validation_and_Verification_Cheat_Sheet.html).

## Requirement traceability

| Requirement                                            | Related business rules                                                          |
| ------------------------------------------------------ | ------------------------------------------------------------------------------- |
| FR-03: Seat map and seat types                         | BR-01, BR-07                                                                    |
| FR-04: Seat synchronization and reservation control    | BR-02–BR-12, BR-61–BR-63, BR-112                                                |
| FR-05: Booking workflow                                | BR-01, BR-21–BR-23, BR-25, BR-32, BR-73–BR-74, BR-84, BR-108                    |
| FR-06: Guest checkout | BR-25–BR-26, BR-30, BR-73, BR-99, BR-102–BR-103 |
| FR-07: Simulated payment                               | BR-28, BR-32, BR-35, BR-63–BR-65, BR-77–BR-80, BR-84                            |
| FR-08: QR electronic tickets                           | BR-29, BR-46, BR-66                                                             |
| FR-09: Booking lookup and cancellation | BR-30, BR-34, BR-36–BR-42, BR-67, BR-70, BR-91, BR-102–BR-103 |
| FR-10: Customer account and profile | BR-27, BR-37, BR-74, BR-98–BR-99, BR-101, BR-109–BR-111 |
| FR-11: Cinema configuration | BR-01, BR-106–BR-107 |
| FR-12: Genre entry and movie management | BR-105–BR-107 |
| FR-13: Ticket prices and concession combos             | BR-18–BR-24, BR-81–BR-84, BR-106, BR-108 |
| FR-14: Showtime management                             | BR-51–BR-60, BR-72, BR-106–BR-107                                                |
| FR-15: Booking management | BR-38–BR-42, BR-75–BR-76, BR-93 |
| FR-17: Ticket check-in and audience lists              | BR-43–BR-50, BR-68                                                              |
| FR-16: Operational account management | BR-100–BR-101, BR-106 |
| FR-18: Statistics and reporting | BR-89–BR-90, BR-94–BR-97 |
| EXT-04: Google account sign-in and linking | BR-98, BR-101, BR-104 |
| ARC-04: Service data ownership                         | BR-78–BR-80, Section 9.1                                                        |
| ARC-07: Currency display                               | BR-19                                                                           |
| SEC-03: Authorization and IDOR                         | BR-37, BR-45, BR-52, BR-58, BR-67, BR-69–BR-70, BR-75–BR-76, BR-89–BR-90, BR-92–BR-93 |
| SEC-02: Account sessions | BR-101, BR-109–BR-111 |
| SEC-06: DoS and rate limiting | BR-03, BR-71, BR-98, BR-103, BR-110, BR-112 |
| SEC-08: Personal information protection | BR-30, BR-67, BR-70, BR-91, BR-98, BR-102–BR-103 |
| QA-01: Unit testing of isolated-seat rules and pricing | BR-13–BR-17, BR-20–BR-24, BR-81–BR-88                                           |

This traceability table covers requirements relevant to the business-rule scope of this document. Team-approved rules support implementation and testing but are not additional lecturer-defined requirements.

## Team-approved business policies and remaining open items

The original assignment specifies mandatory business capabilities but did not define all detailed business policies and algorithms.

The team has confirmed and approved the following baseline policies:

| Area                     | Approved baseline decisions                                                                                                                                                                                                               |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Seat reservation         | Reservation duration of 10 minutes, seat states (`available`/`held`/`booked`), expiration, and seat-release behavior                                                                                                                      |
| Isolated seats           | Isolated-seat definition, seating segments, held-seat treatment, and couple-seat representation                                                                                                                                           |
| Pricing                  | Price calculation formula, price-table selection criteria, conflict handling, and price-lock point                                                                                                                                        |
| Booking and payment      | Booking states, locking booking contents before payment, prohibiting modifications after payment initiation, payment-to-booking association, payment retries, unique payment identification, idempotency, and additional payment handling |
| Couple ticket cardinality| 1 `Ticket` (1 QR identifier) issued per Couple Seat Selection (covering the complete two-seat pair)                                                                                                                                       |
| Cancellation and refunds | Full cancellation, full refund of the confirming payment, ticket invalidation, and Admin eligibility and audit under BR-93 |
| Ticket check-in          | QR validation, duplicate check-in prevention, and the permitted check-in time window                                                                                                                                                      |
| Showtime operations      | The `draft` state, scheduling conflicts, modification restrictions, and scheduled-start cutoff                                                                                                                                            |
| Exceptional scenarios    | Concurrent state changes, late payment reversal, notification retry, and duplicate-effect prevention                                                                                                                                      |
| Access response policy   | HTTP 404 for individual resources outside the assigned cinema cluster                                                                                                                                                                     |
| Reporting | Showtime-date basis, gross and net revenue, pending refunds, net ticket count, and physical-seat occupancy under BR-94–BR-97 |
| Accounts and booking-code access | Staff/Manager invitation, first Admin bootstrap, email-link lifecycle, session invalidation, and OTP for QR disclosure or cancellation under BR-98–BR-103 |

See [System Architecture §12.2](system-architecture.md#122-unresolved-decisions-and-consistency-findings) for pending implementation and policy decisions.
