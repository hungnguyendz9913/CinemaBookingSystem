# Screen Inventory and Specification — Cinema Ticket Booking System

Deliverable for [UX-02 — Screen Inventory and Specification](https://github.com/hungnguyendz9913/CinemaBookingSystem/issues/8).

## 1. Sources, scope, and conventions

**Sources:** [Software Requirements](requirement.md),
[Use Case Analysis](use-cases.md), and [Sitemap](sitemap.md).
[Actor Analysis](actor-analysis.md), [Business Rules](business-rules.md), and
[Domain Model](domain-model.md) define the permissions, policies, and information
represented by the screens.

**Related analyses:** [State Analysis](state-models.md) and
[Business Processes](business-processes.md) define the relevant behavior.
[Design System](design-system.md) supplies presentation and accessibility
conventions; [UI State Analysis](ui-states.md) defines feedback and recovery.

The inventory contains **37 unique screens**. A screen is a user-facing task
surface, not necessarily a separate route: cancellation is a dialog, and an
editor may serve both create and edit routes. IDs remain stable across route or
label changes. The Sitemap route matrix defines paths, parent entry points,
roles, and scope for every ID; this document defines the corresponding content
and interactions. No screen grants permissions beyond the upstream actor matrix.

**Required** denotes a course capability or constraint. **Proposed UX** denotes
screen grouping, field arrangement, navigation, or interaction choices made here.
**Proposed upstream** business rules and state names retain their original status.
An upstream issue being closed does not itself approve its proposed policies.
Section 10 records source limitations that affect the described screens.
This specification covers screen inventory, responsibilities, information,
actions, access, and responsive layouts. It does not select new business policies,
define API/database contracts, or complete the separate user-flow and wireframe tasks.

### 1.1 Issue dependencies and their application

| Dependency specified in issue #8 | Source sections | Application in this document |
| --- | --- | --- |
| #4 - SA-01: Use Case Analysis | [Use case catalog](use-cases.md#2-use-case-catalog-and-actors), [Supporting use case specifications](use-cases.md#6-supporting-use-case-specifications), [Requirement traceability](use-cases.md#7-requirement-and-acceptance-traceability) | Sections 4-8 translate actor goals, inputs, actions, and exceptions into screen specifications; section 9 maps FR-01 through FR-18 and [UC-01](use-cases.md#uc-01--set-up-the-system) through [UC-23](use-cases.md#uc-23--view-revenue-ticket-sales-and-occupancy-reports) to screens |
| #7 - UX-01: Information Architecture and Sitemap | [Sections and navigation rules](sitemap.md#2-sections-and-navigation-rules), [Route and access matrix](sitemap.md#4-route-and-access-matrix), [Navigation and recovery](sitemap.md#5-navigation-deep-links-and-recovery) | Every screen retains the same identifier, role/scope boundary, route context, and navigation destinations as the sitemap |

Permissions are constrained by the [actor matrix](actor-analysis.md#role-permission-matrix).
Data concepts follow the [business entities](domain-model.md#1-business-entities)
and [relationships](domain-model.md#2-entity-relationships-and-cardinalities).
Responsive and accessible behavior follows the [layout requirements](design-system.md#6-responsive-layout)
and [accessibility conventions](design-system.md#9-feedback-accessibility-and-motion).
Each screen's feedback and recovery states are connected through the
[UI state applicability matrix](ui-states.md#14-per-screen-state-applicability).

## 2. Shared information, action, and validation contracts

1. **Language and formatting:** User-facing text is Vietnamese. Dates, times,
   and VND amounts follow ARC-07 and UI-05, using `Asia/Ho_Chi_Minh` consistently.
   Technical identifiers remain English.
2. **Lists:** Collection screens display authorized, paginated results. Search
   and filter controls reflect the relevant use case. Empty results, filtered
   results, and loading failures have distinct presentations.
3. **Forms:** Fields have visible labels, required indicators where established,
   adjacent validation feedback, and preserved non-sensitive input after errors.
   The screen reports rejected input without implying that changes were saved.
4. **Actions:** Primary actions support the screen's stated goal. Secondary
   actions navigate, inspect information, or cancel unsaved edits. Irreversible
   actions identify the affected object and consequences before confirmation
   (UI-02). Access to a screen does not grant every possible action on its data.
5. **Protected information:** Screens expose only information permitted by the
   actor's role, ownership, and cinema scope. Booking-code lookup masks personal
   information as required by SEC-03/08 and BR-91.
6. **Current outcomes:** Seat availability, hold deadlines, totals, payment,
   cancellation, and check-in reflect authoritative results. Local selection,
   loading feedback, or a submitted request is not a confirmed business result.
7. **Information scope:** Displayed information follows the use cases and domain
   entities. Where the source does not enumerate editable fields or validation
   constraints, the specification identifies the information category and the
   source limitation without selecting a new field policy.

## 3. Responsive, accessibility, and state profiles

Each screen below names a layout profile. These profiles form part of its
specification; screen-specific adaptations are stated in its entry.

| Profile | 360 px | 768 px | 1280 px |
| --- | --- | --- | --- |
| Discovery | One readable content column or adaptive cards; filter sheet | Expanded filters and flexible cards | Wider card grid and visible filters |
| Form | Single-column labelled fields and full-width main action | Constrained readable form; grouped related fields | Same reading order; optional contextual summary |
| Checkout | Single column; reachable summary/actions without overlap | Summary beside content only when readable | Main task with adjacent booking summary |
| SeatMap | Labelled map viewport with internal pan/scroll; separate summary | Larger viewport with visible legend | Map and adjacent summary; no whole-page horizontal overflow |
| Detail | Stacked facts, statuses, and actions | Grouped detail panels | Detail panels with related context |
| OperationsList | Compact navigation and contained overflow where practical | Collapsible sidebar, paginated readable table | Persistent sidebar, wider filters/table |
| OperationsForm | Stacked fallback where practical | Grouped labelled fields and context | Wider working area; preserve logical keyboard order |
| OperationsDetail | Stacked fallback where practical | Readable panels and contained tables | Panels plus related operational context |
| OperationsMap | Labelled contained map fallback | Map with accessible controls and inspector | Larger map plus inspector; no pointer-only action |
| Report | Stacked metric/table fallback | Responsive charts plus data tables | Aligned metrics, charts, and tabular detail |

Full operational acceptance starts at tablet width; customer-facing screens
must be checked at all three widths, covering zoom, long Vietnamese labels, and
long error messages. Lists/maps may scroll internally; ordinary pages fit the viewport without horizontal scrolling, and no primary action is hidden behind a fixed summary.

All screens require semantic headings/landmarks, visible keyboard focus, meaningful
image alternatives, WCAG AA contrast, and text as well as color for states.
Dialogs manage/restore focus; charts have equivalent data tables; seat maps have
keyboard selection and labelled seat/type/availability information. Meaningful
changes are announced without announcing every polling event or timer second.

Every screen inherits the `COMMON` state family in UI State Analysis. The additional
families named below identify its specialized states. The per-screen applicability
matrix there distinguishes forms, lists, read-only detail, and contextual actions.

## 4. Public screens

### SCR-PUB-01 - Movie and showtime discovery

**Access:** Public, all roles.

**Route:** `/`.

**References:** FR-01, FR-02;
[UC-06](use-cases.md#uc-06--discover-movies-and-showtimes).

**Purpose:** Find a suitable movie/showtime; public access for all roles.

**Displayed information:** Movie title, poster/fallback, available showtimes, cinema,
date/time, format, and availability summary when supplied. Image dimensions remain fixed
and offscreen posters are lazy-loaded (PERF-04).

**Inputs and validation:** Search with autocomplete; cinema, date, 2D/3D/IMAX,
time-window filters; pagination. Discovery and autocomplete exclude archived
movies and venues (`BR-106`). Invalid filter/date values are rejected safely.

**Actions and navigation:** Select a suggestion/card -> SCR-PUB-02; an eligible showtime
-> SCR-BKG-01 for G/C. Filters can be cleared and result pages navigated. Operational users can
browse but are not granted checkout by doing so.

**Presentation and UI states:** Discovery; keyboard-operable autocomplete with labelled
suggestions; COMMON.

### SCR-PUB-02 - Movie details and available showtimes

**Access:** Public, all roles.

**Route:** `/movies/:movieId`.

**References:** FR-01, FR-02;
[UC-06](use-cases.md#uc-06--discover-movies-and-showtimes),
[UC-10](use-cases.md#uc-10--select-and-reserve-seats); BR-56.

**Purpose:** Inspect a movie and choose a showing; all visitors.

**Displayed information:** Movie descriptive metadata and genres, poster, available
cinema, date/time, format, and showtime choices. An archived movie has no public
detail, and only publicly visible showtimes are listed (`BR-106`).

**Inputs and validation:** Cinema/date/format/time filters within that movie's
showtimes, with server-validated values and paginated lists when needed.

**Actions and navigation:** Select an eligible showtime -> SCR-BKG-01 for G/C; return to
the preserved discovery context. An unavailable showtime is labelled and cannot be used
to bypass the booking eligibility guard.

**Presentation and UI states:** Detail with responsive showtime options; COMMON and
CHECKOUT availability feedback.

## 5. Authentication and Customer account screens

### SCR-AUTH-01 - Sign-in

**Access:** Public entry.

**Routes:** `/sign-in`, `/forgot-password`, `/reset-password`.

**References:** FR-10;
[UC-08](use-cases.md#uc-08--sign-in-maintain-a-session-and-sign-out); SEC-01, SEC-02,
SEC-03, SEC-05, SEC-06, SEC-08.

**Purpose:** Establish the provisioned account's role and session; Guest entry, then
Customer/Staff/Manager/Admin according to the server result.

**Displayed information and inputs:** Labelled email/account credential and password
form; safe error feedback and verification guidance for an unverified Customer.
Registration link is for a Customer account, not self-assigned operational roles.

**Actions and validation:** Submit credentials; server verifies identity, account
eligibility, rate limits, and role. Session establishment depends on the server result;
the sign-in form has no role-selection control.

**Navigation:** Authorized internal return destination or role landing from the Sitemap;
registration -> SCR-AUTH-02. `Quên mật khẩu` opens the reset-request form.
After a generic acceptance response, show check-email guidance without account
details. The reset route accepts the one-time proof and a new password. Expired,
replaced and used links offer a new request. Successful reset returns to sign-in
under BR-110. The signed-in shell offers current/new password change for local
accounts of any role (BR-109).

**Presentation and UI states:** Form; COMMON + AUTH.

### SCR-AUTH-02 - Customer registration

**Access:** Guest. **Route:** `/register`.

**References:** FR-10, UC-07, BR-98, SEC-04/06/08.

**Purpose and inputs.** Start Customer registration using full name and email.
The recipient sets the password when redeeming the email link. Show generic
verification instructions for new and existing emails. Field validation and
rate-limit feedback remain visible without disclosing account existence.

**Navigation and states.** Check email, request a replacement link subject to
BR-98, or return to SCR-AUTH-01. Use COMMON + AUTH.

### SCR-AUTH-03 - Email verification and activation

**Access:** Public entry scoped to email proof. **Route:** `/verify-email`.

**References:** FR-10, FR-16, UC-07, UC-21, BR-98, BR-100.

**Purpose and inputs.** A Customer or operational invitee redeems the one-time
24-hour link and sets a password. Clear the proof from the URL before submitting
it with the new password. Display a generic error for an expired, replaced or
used proof. Customer can request a replacement under BR-98. A Staff/Manager
invitee contacts Admin for resend.

**Navigation and states.** Upon success, offer SCR-AUTH-01. The account is
verified and the user signs in separately. Use COMMON + AUTH.

### SCR-ACC-01 - Customer profile

**Access:** Authenticated Customer. **Routes:** `/account/profile`, `/account/confirm-email`.

**References:** FR-10, UC-09, BR-99, BR-109, BR-111, SEC-02/03/08.

**Displayed information and inputs.** Full name and optional phone are editable.
Show current email and verification status. Eligible Customers can open a
separate `Đổi email` form for the current password and proposed address. Show
that both addresses need confirmation. After the first confirmation show what
remains. After the second, clear the private session and offer sign-in with the
new verified address. A signed-out visitor opening a confirmation link signs in
as the account holder before submitting it. Keep the proof only in SPA memory
during that sign-in. Use generic feedback for invalid or expired links.

**Navigation and states.** Link to SCR-ACC-02 and offer shell sign-out. Use
COMMON + AUTH.

### SCR-ACC-02 - Customer booking history

**Access:** Customer, authenticated.

**Route:** `/account/bookings`.

**References:** FR-10;
[UC-09](use-cases.md#uc-09--manage-own-profile-and-view-booking-history),
[UC-14](use-cases.md#uc-14--look-up-a-booking); SEC-03, SEC-08.

**Purpose:** Find an owned booking; authenticated C only.

**Displayed information and inputs:** Paginated own-booking history with movie/showtime,
seats, total, and booking status. Only the authenticated Customer's bookings appear, as
specified in UC-09.

**Actions and validation:** Open an owned row -> SCR-BKG-07; filter/page; empty history
links to discovery. No other-customer lookup through an account ID edit.

**Navigation:** Profile -> SCR-ACC-01; selected booking -> SCR-BKG-07; Back preserves
history filters and page.

**Presentation and UI states:** Detail with responsive list/cards; COMMON + BOOKING.

## 6. Booking, payment, and ticket screens

### SCR-BKG-01 - Seat selection and reservation

**Access:** Guest/Customer; accepted holds require booking authorization.

**Route:** `/showtimes/:showtimeId/seats`.

**References:** FR-03, FR-04, FR-05;
[UC-10](use-cases.md#uc-10--select-and-reserve-seats); BR-01 through BR-17, BR-56, BR-61
through BR-63, BR-85 through BR-88; State Analysis G-02, G-03, G-04.

**Purpose:** Select eligible seats for one showing and obtain an accepted hold; G/C.
Display does not itself create a hold.

**Displayed information and inputs:** Movie/cinema/room/time/format, screen orientation,
row and seat labels, Regular/VIP/Couple legend, live availability, local selection, own
accepted hold, pricing information, server deadline, and selection summary.

**Actions and validation:** Select/deselect units and request reservation. Core
validates availability, one-showtime scope, complete Couple units, isolated-seat rules,
abuse limits, showtime eligibility, and ownership. Pending/local selection is marked
separately from an accepted hold, and checkout does not proceed on cached availability.

**Navigation:** Accepted selection -> SCR-BKG-02 using Core's authorized attempt
reference; Back -> discovery/movie. Reselection after expiry starts a new attempt.
Replacement failure does not promise preservation of the previous hold.

**Presentation and UI states:** SeatMap; labelled selectable units and proposed
arrow-key/Enter/Space interaction; COMMON + SEAT + CHECKOUT.

### SCR-BKG-02 - Optional concessions

**Access:** Guest/Customer, booking context.

**Route:** `/checkout/:bookingId/concessions`.

**References:** FR-05;
[UC-11](use-cases.md#uc-11--select-concessions-and-review-booking-information); BR-21,
BR-22, BR-23, BR-84, BR-108.

**Purpose:** Add optional popcorn/drink combos to an authorized attempt; G/C.

**Displayed information and inputs:** Active combos, configured unit prices,
non-negative integer quantities, concession subtotal, seats, booking total, and hold
deadline.

**Actions and validation:** Adjust quantities or continue with no concessions. Core
validates availability, quantities, pricing, hold eligibility, and editability. If a
selected combo was archived before locking, identify it and let the customer remove
or replace it. An empty active catalog is a valid state distinct from a load error.

**Navigation:** Continue -> SCR-BKG-03; Back -> SCR-BKG-01 only while editable. Locked
contents are read-only; expired attempts offer reselection, not editing.

**Presentation and UI states:** Checkout; COMMON + CHECKOUT.

### SCR-BKG-03 - Contact information and booking review

**Access:** Guest/Customer, booking context.

**Route:** `/checkout/:bookingId/review`.

**References:** FR-05, FR-06;
[UC-11](use-cases.md#uc-11--select-concessions-and-review-booking-information); BR-20
through BR-27, BR-73, BR-74, BR-81 through BR-84, BR-108; G-05.

**Purpose:** Verify the final selection/contact information before payment; G enters
required contacts, C reviews available prefilled account information.

**Displayed information and inputs:** Movie, cinema/room, time/format, seat labels,
combo quantities, line-item prices, subtotals, total, reservation deadline, and booking
contact information. Guest enters the required contact information; Customer reviews the
available account information. The exact contact-field set is not enumerated by UC-11 or
BR-73/74.

**Actions and validation:** Review/confirm contacts and totals; Core validates the
required fields and exactly resolvable pricing. The content/price lock is explained before
the first payment attempt. Missing/ambiguous pricing blocks payment. If Core finds
an archived combo before the first lock, link back to SCR-BKG-02 and require review
of the recalculated total before initiating payment.

**Navigation:** Continue -> SCR-BKG-04 after authoritative readiness checks; Back ->
SCR-BKG-02 while editable. A form error preserves non-secret input.

**Presentation and UI states:** Checkout; COMMON + CHECKOUT.

### SCR-BKG-04 - Simulated payment

**Access:** Guest/Customer, booking context.

**Route:** `/checkout/:bookingId/payment`.

**References:** FR-07; [UC-12](use-cases.md#uc-12--pay-and-confirm-a-booking); BR-28,
BR-32, BR-35, BR-63 through BR-65, BR-77 through BR-80, BR-84; G-05, G-06.

**Purpose:** Start or inspect a simulated payment for the authorized locked booking;
G/C. This is not a real-card payment integration.

**Displayed information and inputs:** Locked content/price summary, attempt status,
server deadline, and clear simulation wording. Real card credentials are not requested.

**Actions and validation:** One identified attempt is initiated through Core while
duplicate activation is prevented; status is checked if the outcome is unknown.
A new identified attempt is available after a definitive failure or after Core
verifies that a successful payment cannot confirm the booking, provided Core
also confirms that the booking remains `pending` and eligible for payment.
The locked contents and original reservation deadline are preserved. An unknown
result alone never authorizes another attempt; repeating the same identified
request must not create another charge.

**Navigation:** Submitted/unresolved/result -> SCR-BKG-05. Back cannot unlock contents,
extend a hold, or replace an in-flight attempt with a fresh payment.

**Presentation and UI states:** Checkout; COMMON + PAYMENT + CHECKOUT.

### SCR-BKG-05 - Authoritative booking result

**Access:** Guest/Customer, booking context.

**Route:** `/checkout/:bookingId/result`.

**References:** FR-07, FR-08; [UC-12](use-cases.md#uc-12--pay-and-confirm-a-booking),
[UC-13](use-cases.md#uc-13--receive-qr-e-tickets); BR-32, BR-33, BR-66, BR-78 through
BR-80.

**Purpose:** Understand what happened after payment or page recovery; G/C with the
booking context. A client redirect is not confirmation evidence.

**Displayed information:** Current booking status, independently verified payment
outcome, issued-ticket availability, email-delivery information when exposed, and
distinct outstanding/completed compensation information. For issue #97 R2, the
authorized confirmed result displays the stored code from `BKG-04` in “Mã đặt chỗ”,
independent of ticket issuance and email delivery (BR-34, API Design §6.4).
Use the same read on reload or recheck and keep the code out of URLs. An older
confirmed response without the code shows an accessible placeholder. QR payloads
are available through the authorized ticket detail flow in SCR-BKG-07.

**Actions and validation:** Supported actions include rechecking an unknown result,
viewing confirmed tickets, returning to payment when Core verifies that a new
attempt is permitted, and reselecting after expiry. A new attempt can follow
either definitive payment failure or a verified successful payment that cannot
confirm the booking, such as a payment for the wrong amount. In both cases,
the booking must remain `pending`, the original hold and showtime must remain
eligible, and the locked contents and price remain unchanged. The unusable
payment retains its separate reversal status; a return to payment does not
imply that reversal is complete. A confirmed, expired, or cancelled booking
does not offer another payment attempt.

This recovery follows [State Analysis, boundary scenarios](state-models.md#9-boundary-and-concurrency-scenarios)
and [BP-06, payment exceptions](business-processes.md#8-bp-06--payment-booking-confirmation-and-ticket-issuance).
Payment success alone is never labelled as a confirmed booking.

**Navigation:** Authorized tickets/detail -> SCR-BKG-07; Core-authorized new attempt -> SCR-BKG-04;
new selection -> SCR-BKG-01; public lookup -> SCR-BKG-06 if proof is lost.

**Presentation and UI states:** Detail; COMMON + PAYMENT + BOOKING + CHECKOUT.

### SCR-BKG-06 - Booking-code lookup

**Access:** Guest/Customer public entry. **Route:** `/booking-lookup`.

**References:** FR-06/09, UC-14, BR-30/34/67/70/71/91, BR-102–BR-103.

**Actions.** Submit the booking code to view movie, cinema, showtime and status.
To continue to QR tickets or cancellation, request a code sent to the recorded
booking email and enter the six-digit OTP. Show safe error, expired-code and
resend feedback under BR-103. Keep booking codes and credentials out of URLs.

**Navigation and states.** Continue to SCR-BKG-07 after verification. Invalid
proof keeps the caller here with permitted feedback. Use COMMON + BOOKING.

### SCR-BKG-07 - Authorized booking and electronic tickets

**Access:** Guest/Customer, booking context.

**Route:** `/bookings/:bookingId`.

**References:** FR-08, FR-09; [UC-13](use-cases.md#uc-13--receive-qr-e-tickets),
[UC-14](use-cases.md#uc-14--look-up-a-booking); BR-24, BR-29, BR-30, BR-36 through
BR-42, BR-66, BR-91.

**Purpose:** Inspect an owned booking, an authorized checkout, or a code lookup with a current booking-scoped authorization.

**Displayed information:** Booking reference/status, movie/cinema/room/time, seats and
combos, retained prices/total, permitted masked contacts, issued QR tickets and readable
identifiers, check-in/cancellation status, and verified refund status where available.
Ticket count follows approved Couple cardinality, not a guess.

**Actions and validation:** Inspect tickets; request cancellation only when eligible ->
SCR-BKG-08; refresh authorized details. No resend button or download/export capability
is required without a defined source policy. Email failure does not invalidate issued
tickets or justify generating duplicates.

**Navigation:** Back to the originating history/lookup/result. Cancelled QR displays are
hidden or clearly invalidated so they cannot appear usable for admission.

**Presentation and UI states:** Detail; QR quiet area preserved and human-readable
alternative; COMMON + BOOKING + PAYMENT.

### SCR-BKG-08 - Whole-booking cancellation confirmation

**Access:** Guest/Customer with ownership or current code-path OTP authorization, plus cancellation eligibility.

**Route:** Confirmation dialog on SCR-BKG-07; no independent route.

**References:** FR-09; [UC-15](use-cases.md#uc-15--cancel-an-eligible-booking); BR-36
through BR-42; G-07; concurrent cancellation/check-in in State Analysis.

**Purpose:** Confirm an eligible whole-booking cancellation; G/C with resource
authorization. This contextual dialog has no independent route.

**Displayed information:** Exact booking/showtime, all seats and combos affected, ticket
invalidation, and the full simulated refund of the payment that confirmed the
booking (BR-40).

**Actions and validation:** Explicit confirmation or keeping the booking. Core rechecks
the booking authorization, confirmed booking, `on_sale`, server time before scheduled start, and no ticket already
checked in. Duplicate requests are prevented, and unknown results are reconciled.

**Navigation:** Cancel dialog -> unchanged SCR-BKG-07; accepted cancellation -> updated
SCR-BKG-07. A refund obligation is not displayed as completed until verified.

**Presentation and UI states:** Responsive modal with internal scrolling and focus
restoration; COMMON + BOOKING + PAYMENT.

## 7. Shared operational screens

### SCR-OPS-01 - Operational showtime selection

**Access:** Staff/Manager/Admin, authenticated.

**Route:** `/operations/showtimes`.

**References:** FR-14, FR-17;
[UC-19](use-cases.md#uc-19--manage-showtimes-and-their-lifecycle),
[UC-22](use-cases.md#uc-22--view-audience-lists-and-check-in-tickets); BR-43 through
BR-45, BR-51 through BR-60.

**Purpose:** Find a showtime for the permitted operational task; S/M in assigned
cluster, A system-wide. S has no management controls.

**Displayed information and inputs:** Paginated showtimes with movie, cluster/room,
scheduled time, format, lifecycle status; date/movie/room/status filters. Cluster
filtering cannot expand S/M scope; Staff receives only audience-selection information.

**Actions and navigation:** All -> SCR-OPS-03; S/M -> SCR-OPS-04; M/A create/edit ->
SCR-OPS-02. List context is preserved on return.

**Validation:** Server enforces role/scope on list and deep links; invalid filter ranges
display field errors; stale lifecycle values require refetch before action.

**Presentation and UI states:** OperationsList; COMMON + OPERATIONS.

### SCR-OPS-02 - Showtime create/edit

**Access:** Manager/Admin, authenticated.

**Route:** `/operations/showtimes/new`, `/operations/showtimes/:showtimeId/edit`.

**References:** FR-14;
[UC-19](use-cases.md#uc-19--manage-showtimes-and-their-lifecycle); BR-51 through BR-59,
BR-106–BR-107.

**Purpose:** Schedule or update a showtime; M assigned-cluster only, A system-wide.

**Displayed information and inputs:** Movie, screening room and its cinema cluster,
scheduled start time, format, and current lifecycle status when editing. These are the
scheduling inputs and context described in UC-19. Offer active movies and rooms in
active clusters. When an existing draft references an archived record, show the
reference and let the actor choose an eligible replacement.

**Actions and validation:** Save or cancel. Validate room and cluster access,
time consistency, and restrictions on changes with active reservations or
confirmed bookings (BR-59). Reject overlaps with other showtimes in the same
room (BR-57). No lifecycle dropdown bypasses guards.

**Navigation:** Save -> SCR-OPS-03; cancel -> originating list/detail. Invalid or
conflicting fields are explained while preserving safe unsaved input.

**Presentation and UI states:** OperationsForm; COMMON + OPERATIONS.

### SCR-OPS-03 - Showtime detail and lifecycle

**Access:** Staff/Manager/Admin, authenticated.

**Route:** `/operations/showtimes/:showtimeId`.

**References:** FR-14, FR-17; [UC-05](use-cases.md#uc-05--operate-a-showtime),
[UC-19](use-cases.md#uc-19--manage-showtimes-and-their-lifecycle),
[UC-22](use-cases.md#uc-22--view-audience-lists-and-check-in-tickets); BR-54 through
BR-60, BR-72; State Analysis SH transitions.

**Purpose:** Inspect an authorized showtime; M/A operate its lifecycle; S receives a
limited summary and audience entry only.

**Displayed information:** Movie/room/time/format/status; M/A may view authorized
management context and mutation eligibility. Booking details are never exposed to S
through this screen.

**Actions and validation:** M/A edit -> SCR-OPS-02; eligible open-sales/start/complete
actions have specific confirmation dialogs and server rechecks. Show the archive
conflict when the assigned movie, room or cluster prevents opening sales (`BR-106`). S/M audience ->
SCR-OPS-04. No check-in action is offered to A.

**Navigation and business constraints:** Back -> SCR-OPS-01. Reaching scheduled start
does not silently change lifecycle status; operations that require a pre-start time are
blocked even if persisted status is still `on_sale`. Completed shows do not reopen.

**Presentation and UI states:** OperationsDetail; COMMON + OPERATIONS.

### SCR-OPS-04 - Audience list and QR check-in

**Access:** Staff/Manager, authenticated.

**Route:** `/operations/showtimes/:showtimeId/check-in`.

**References:** FR-17;
[UC-22](use-cases.md#uc-22--view-audience-lists-and-check-in-tickets); BR-43 through
BR-50; G-08; SEC-03, SEC-06, SEC-08.

**Purpose:** Admit a ticket once for the selected showtime; S/M in assigned cluster. A
has no inferred admission permission.

**Displayed information and inputs:** Selected showtime identity, status and scheduled
time; the permitted audience list; ticket/seat identifiers and admission status; the
ticket QR identifier submitted for check-in. QR acquisition hardware and input
integration are outside this screen specification.

**Actions and validation:** Scan/submit; Core verifies ticket, booking, selected
showtime, cluster, unused status, and time/lifecycle eligibility. Successful admission
records the responsible user and time. Repeated/invalid scans never appear as successful
admission; scan completion must be verified after timeout.

**Navigation:** Return -> SCR-OPS-03/list; after one result, the screen explicitly
prepares for the next scan. No booking cancellation or check-in undo action is exposed.

**Presentation and UI states:** OperationsDetail; the check-in result remains clearly
labelled and accessible; COMMON + ADMISSION + OPERATIONS.

### SCR-OPS-05 - Operational booking list

**Access:** Manager/Admin, authenticated.

**Route:** `/operations/bookings`.

**References:** FR-15; [UC-20](use-cases.md#uc-20--view-and-administer-bookings); BR-75,
BR-76; SEC-03, SEC-08.

**Purpose:** Find bookings for cinema operations; M read-only in assigned cluster, A
system-wide management context. S has no access.

**Displayed information and inputs:** Paginated booking summaries with booking
reference, showtime, status, amount, and permitted contact information. Manager results
are restricted to the assigned cinema cluster; Admin has system-wide administrative
scope. Personal information is limited to the authorized operational purpose.

**Actions and validation:** Filter/page and inspect -> SCR-OPS-06. Every query and row
authorization enforces cinema scope; changing filters cannot bypass it.

**Navigation:** Sidebar and related showtime context; list filters are preserved.

**Presentation and UI states:** OperationsList; COMMON + BOOKING + OPERATIONS.

### SCR-OPS-06 - Operational booking details

**Access:** Manager/Admin, authenticated.

**Route:** `/operations/bookings/:bookingId`.

**References:** FR-15, [UC-20](use-cases.md#uc-20--view-and-administer-bookings),
BR-38–BR-42 and BR-75–BR-76/93.

**Purpose:** Inspect a booking. Admin may cancel an eligible whole booking.

**Displayed information:** Authorized booking, showtime, seats/combos, locked
amount, ticket/admission facts and separate refund status. Show the recorded
check-in time beside the ticket status in the cinema business timezone when
`OPS-08` supplies `checkedInAt` (#97 R3, API Design §5.6). Tickets with a null
timestamp show their status without an admission time.

**Actions and validation.** Manager can refresh or navigate to the related
showtime. For an eligible booking, Admin can select `Hủy toàn bộ đặt chỗ`.
The confirmation dialog requires `Lý do hủy`, lists affected seats and combos,
and states that ticket invalidation and refund processing are separate outcomes.
Core rechecks all guards. A conflict refreshes the current detail. After success,
show `Đã hủy` with `Đang hoàn tiền` or `Đã hoàn tiền` based on the verified outcome.

**Navigation:** Back -> SCR-OPS-05 with filters; appropriate showtime -> SCR-OPS-03.

**Presentation and UI states:** OperationsDetail with BOOKING-06–09 and the
separate PAYMENT refund states. Only Admin sees the cancellation controls.

### SCR-OPS-07 - Revenue, ticket sales, and occupancy reports

**Access:** Manager/Admin, authenticated.

**Route:** `/operations/reports`.

**References:** FR-18;
[UC-23](use-cases.md#uc-23--view-revenue-ticket-sales-and-occupancy-reports); BR-89,
BR-90, BR-94–BR-97, UI-04 and UI-05.

**Purpose:** Review required statistics; M assigned cluster, A system-wide.

**Displayed information and inputs:** Gross and net revenue in VND, completed and
pending refunds, net tickets sold, and physical-seat occupancy. Filter by movie,
cinema and local showtime dates. Show accessible charts and equivalent tables.
Explain that a Couple sale counts as one ticket and two seats. Display `—` for
occupancy with zero capacity and `0%` with capacity and no booked seats.

**Actions and validation:** Apply valid date ranges/filters, reset, inspect tables. M
cannot expand cluster scope through a filter or aggregate query. Export, forecasting,
and cross-cluster Manager comparisons are outside the specified scope.

**Navigation:** Operational sidebar; retain safe report filters in navigation.

**Presentation and UI states:** Report; COMMON + REPORT.

## 8. Admin configuration screens

The SCR-ADM-* screens in this section require Admin authentication and server
authorization. They use the shared COMMON and OPERATIONS state families. Cluster,
room, movie and combo lists display archive status and let Admin find archived
records. Their editors expose `Lưu trữ` and `Khôi phục` for saved records. Confirm
archiving and explain its effect on future use. Show the authoritative conflict if
an `on_sale` or `started` showtime blocks archiving a cinema cluster, room or movie
(`OPERATIONS-03`, BR-106). Archive controls do not delete records.

### SCR-ADM-01 - Cinema cluster list

**Access:** Admin, authenticated.

**Route:** `/admin/cinemas`.

**References:** FR-11; [UC-01](use-cases.md#uc-01--set-up-the-system),
[UC-16](use-cases.md#uc-16--manage-cinema-clusters-rooms-and-seat-maps); actor
administration matrix.

**Purpose and displayed information:** Find configured clusters; paginated name/location
summaries.

**Inputs and available actions:** Search/page; create or edit -> SCR-ADM-02; rooms ->
SCR-ADM-03.

**Validation and navigation:** Resolve cluster identity at the server; empty state
offers creation. Return from editors preserves list context.

**Presentation:** OperationsList

### SCR-ADM-02 - Cinema cluster editor

**Access:** Admin, authenticated.

**Route:** `/admin/cinemas/new`, `/admin/cinemas/:cinemaId/edit`.

**References:** FR-11; [UC-01](use-cases.md#uc-01--set-up-the-system),
[UC-16](use-cases.md#uc-16--manage-cinema-clusters-rooms-and-seat-maps).

**Purpose and displayed information:** Configure a cinema cluster using its name and
location, the information identified by the Domain Model. Editing displays the existing
record and its related room context.

**Inputs and available actions:** Save/cancel and archive/restore an existing cluster.
Explain that archiving also makes its rooms unavailable for scheduling while
preserving their individual archive states.

**Validation and navigation:** Invalid fields are rejected without discarding edits, and
unsaved navigation triggers a warning; save/cancel -> SCR-ADM-01; existing rooms -> SCR-ADM-03.

**Presentation:** OperationsForm

### SCR-ADM-03 - Screening-room list

**Access:** Admin, authenticated.

**Route:** `/admin/cinemas/:cinemaId/rooms`.

**References:** FR-11; [UC-01](use-cases.md#uc-01--set-up-the-system),
[UC-16](use-cases.md#uc-16--manage-cinema-clusters-rooms-and-seat-maps).

**Purpose and displayed information:** Inspect rooms under the selected cluster;
paginated room names/identifiers and layout readiness, with cluster breadcrumb.

**Inputs and available actions:** Search/page; create/edit -> SCR-ADM-04; layout ->
SCR-ADM-05.

**Validation and navigation:** A room must belong to the current cluster; invalid
parent/child combinations are rejected. Back -> SCR-ADM-01.

**Presentation:** OperationsList

### SCR-ADM-04 - Screening-room editor

**Access:** Admin, authenticated.

**Route:** `/admin/cinemas/:cinemaId/rooms/new`,
`/admin/cinemas/:cinemaId/rooms/:roomId/edit`.

**References:** FR-11; [UC-01](use-cases.md#uc-01--set-up-the-system),
[UC-16](use-cases.md#uc-16--manage-cinema-clusters-rooms-and-seat-maps); Domain Model.

**Purpose and displayed information:** Configure a screening room using its room name
and parent cinema cluster. The room layout is maintained through SCR-ADM-05, consistent
with the Domain Model relationships.

**Inputs and available actions:** Save/cancel; open the persisted room's seat-map
editor; archive/restore a saved room. Show when its parent cluster prevents
scheduling.

**Validation and navigation:** Room/cluster relationships and approved attributes are
validated. The cluster is read-only after room creation (`BR-107`).
Save/cancel -> SCR-ADM-03; layout -> SCR-ADM-05.

**Presentation:** OperationsForm

### SCR-ADM-05 - Seat-map editor

**Access:** Admin, authenticated.

**Route:** `/admin/rooms/:roomId/seat-map`.

**References:** FR-11, supporting FR-03;
[UC-16](use-cases.md#uc-16--manage-cinema-clusters-rooms-and-seat-maps); BR-01, BR-07,
BR-15, BR-87, BR-88.

**Purpose and displayed information:** Configure the room's visual map; screen
orientation, rows/labels, seats, aisles/gaps/segments, Regular/VIP/Couple types and pair
grouping.

**Inputs and available actions:** Configure seat labels, positions, types, seating
segments and Couple grouping; inspect the layout; save or discard changes. The controls
support keyboard operation under UI-04. Pointer gestures and editor implementation are
not prescribed.

**Validation:** Seat identities and positions must form a coherent room layout, with
complete Couple grouping under the source policy. The layout reflects the room and
seating-segment relationships in the Domain Model and BR-07/15/87/88. Explain before
saving that this publishes a new layout for new showtimes and existing showtimes
keep their layouts (`BR-107`).

**Navigation and presentation:** Back -> SCR-ADM-03; OperationsMap.

### SCR-ADM-06 - Genre list and entry

**Access:** Admin, authenticated.

**Route:** `/admin/genres`.

**References:** FR-12; [UC-01](use-cases.md#uc-01--set-up-the-system),
[UC-17](use-cases.md#uc-17--enter-genres-and-manage-movies).

**Purpose and displayed information:** View paginated configured genres, enter a
genre, and rename an existing genre, matching the approved genre management
scope (`BR-105`).

**Inputs and available actions:** Enter a genre name, submit the entry, rename an
existing genre via edit dialog, and view/search the paginated genre list. Invalid
or duplicate entries receive feedback from the authoritative validation result.
The name corresponds to the Genre entity in the Domain Model.

**Validation and navigation:** Genre actions are limited to listing, entry, and
renaming (`BR-105`; no delete/archive). Movie configuration and genre
assignment are reachable through the Admin sidebar.

**Presentation:** OperationsList with accessible contextual form

### SCR-ADM-07 - Movie list

**Access:** Admin, authenticated.

**Route:** `/admin/movies`.

**References:** FR-12; [UC-01](use-cases.md#uc-01--set-up-the-system),
[UC-17](use-cases.md#uc-17--enter-genres-and-manage-movies).

**Purpose and displayed information:** Find movie records; paginated titles, genres,
poster thumbnails/fallback, and relevant descriptive metadata.

**Inputs and available actions:** Search/filter/page; create/edit -> SCR-ADM-08.

**Validation and navigation:** Allowed filter/sort fields only; no matches are
distinguished from load failure, and list context is preserved on return.

**Presentation:** OperationsList

### SCR-ADM-08 - Movie editor

**Access:** Admin, authenticated.

**Route:** `/admin/movies/new`, `/admin/movies/:movieId/edit`.

**References:** FR-12; [UC-01](use-cases.md#uc-01--set-up-the-system),
[UC-17](use-cases.md#uc-17--enter-genres-and-manage-movies); SEC-04.

**Purpose and displayed information:** Configure movie title, description, and genre
associations, following the Movie and Genre concepts in the Domain Model and UC-17.
Discovery-facing information follows FR-01 and the movie-detail screen. The
poster reference follows the storage and delivery decision in
[System Architecture §9.2](system-architecture.md#92-cloud-topology-and-samesitestrict-compatibility).

**Inputs and available actions.** Edit movie information, select existing genres,
and either upload a local `JPG`, `PNG`, or `WebP` poster directly from the form
(via signed Cloudinary upload `ADM-16B` targeting preset `cinema_posters` and
folder `cinema/posters` at `800 × 1200` px, with upload progress, cancel, and
error recovery) or optionally paste/clear a Cloudinary poster URL from the team
account. The form automatically populates and previews the returned poster URL
in a fixed `2:3` slot with a placeholder when the URL is missing or fails.
Admin can archive or restore a saved movie under BR-106. Duration edits preserve
existing scheduled intervals (BR-107).

**Validation and navigation.** Invalid movie fields, genre references, or a poster
URL outside the configured HTTPS Cloudinary account prevent saving. Preserve
input for correction. If an `on_sale` or `started` showtime references the movie,
show the archive conflict and keep the movie active. Archiving preserves draft
and historical references. A draft requires an active movie before schedule
changes or opening sales (BR-106). Return -> SCR-ADM-07.

**Presentation:** OperationsForm

### SCR-ADM-09 - Ticket price-table list

**Access:** Admin, authenticated.

**Route:** `/admin/prices`.

**References:** FR-13; [UC-01](use-cases.md#uc-01--set-up-the-system),
[UC-18](use-cases.md#uc-18--configure-prices-and-concession-combos); BR-18 through
BR-24, BR-81 through BR-84.

**Purpose and displayed information:** Inspect configured prices and matching criteria
with their validity/priority information where supported by the approved pricing model.

**Inputs and available actions:** Search/filter/page; create/edit -> SCR-ADM-10.

**Validation and navigation:** Unresolved configuration conflicts are displayed clearly
without silently selecting the lowest/first matching price, and list context is preserved.

**Presentation:** OperationsList

### SCR-ADM-10 - Ticket price-table editor

**Access:** Admin, authenticated.

**Route:** `/admin/prices/new`, `/admin/prices/:priceTableId/edit`.

**References:** FR-13;
[UC-18](use-cases.md#uc-18--configure-prices-and-concession-combos); BR-20, BR-24, BR-81
through BR-84; pricing decision in section 10.

**Purpose and displayed information:** Configure VND ticket amounts and approved
applicability criteria. The set of dimensions and their precedence depend on the pricing
model.

**Inputs and available actions:** Save/cancel with labelled amounts and supported
criteria; inspect server-returned missing/ambiguous matching conflicts.

**Validation and navigation:** Validate amounts and configured criteria. Show a
pricing conflict if no table applies or if multiple tables match and configured
priority cannot select exactly one. Checkout cannot proceed to payment until
pricing resolves (BR-81 through BR-83). Price edits preserve the snapshot locked
before the first payment attempt (BR-84). Return -> SCR-ADM-09.

**Presentation:** OperationsForm

### SCR-ADM-11 - Concession combo list

**Access:** Admin, authenticated.

**Route:** `/admin/combos`.

**References:** FR-13; [UC-01](use-cases.md#uc-01--set-up-the-system),
[UC-18](use-cases.md#uc-18--configure-prices-and-concession-combos); BR-18, BR-21,
BR-22.

**Purpose and displayed information:** Find configured popcorn/drink combos; name, price
in VND, and availability information where the approved model supplies it.

**Inputs and available actions:** Search/page; create/edit -> SCR-ADM-12.

**Validation and navigation:** Empty configuration is distinguished from read failure;
historical booking prices remain unchanged by this catalog, and filters are preserved.

**Presentation:** OperationsList

### SCR-ADM-12 - Concession combo editor

**Access:** Admin, authenticated.

**Route:** `/admin/combos/new`, `/admin/combos/:comboId/edit`.

**References:** FR-13;
[UC-18](use-cases.md#uc-18--configure-prices-and-concession-combos); BR-18, BR-22,
BR-24, BR-84.

**Purpose and displayed information:** Configure a concession combo using its name and
configured VND price, as identified by the Domain Model and UC-18.

**Inputs and available actions:** Save/cancel and archive/restore a saved combo.
Explain that an archived combo is unavailable for new selections while locked
bookings keep it under BR-108.

**Validation and navigation:** Validate configured price and required fields; protect
locked/confirmed snapshots and referenced historical records. Return -> SCR-ADM-11.

**Presentation:** OperationsForm

### SCR-ADM-13 - User list

**Access:** Authenticated Admin. **Route:** `/admin/users`.

**References:** FR-16, UC-21, BR-100–BR-101, SEC-03/08.

**Purpose and actions.** Filter and page users by identity, role, assigned cluster
and account status. Open an existing account or choose `Mời nhân viên` to invite
Staff/Manager through SCR-ADM-14. Never display credential hashes or proof.

**Presentation:** OperationsList.

### SCR-ADM-14 - Account invitation and role assignment

**Access:** Authenticated Admin. **Routes:** `/admin/users/new` and `/admin/users/:userId`.

**References:** FR-16, UC-21, BR-100–BR-101, BR-106, SEC-02/03/08.

**Invite.** Enter name and email, choose Staff or Manager, and select one active
Cinema Cluster. Core validates uniqueness and role/scope. Show a pending invitation
and allow resend on the existing pending account under BR-100. The invitee sets
their password through SCR-AUTH-03.

**Edit.** Assign one allowed role and enforce one Cinema Cluster for Staff or
Manager. New assignments offer active clusters only. Customer and Admin carry
no cluster. On role/scope change, show that
existing sessions end and invalidate any pending invitation. Admin may issue a
new invitation for the current assignment.

**Navigation and states.** Return to SCR-ADM-13. Use OperationsForm plus
COMMON, OPERATIONS and AUTH.

### SCR-SYS-01 - Shared access, not-found, and route-error feedback

**Access:** Any caller; disclosure depends on authorization.

**Route:** `/forbidden`, unmatched routes, or contextual route-error boundary.

**References:** SEC-03, SEC-05, SEC-08; UI-02, UI-04.

**Purpose:** Explain a navigation failure and offer a safe next action; all callers,
with no private-resource disclosure.

**Displayed information and available actions:** Distinct authentication-required,
forbidden, missing/inaccessible resource, and service-error presentations. Available
actions offer sign-in, authorized home, Back, or safe retry according to the cause; stack
traces are never shown.

**Validation and navigation:** Inaccessible private resources use 404-style feedback
like nonexistent resources. A 403 on session endpoints is not resolved by repeated
automatic sign-in/refresh loops, and redirect loops are avoided.

**Presentation and UI states:** Detail adapted to the current shell; COMMON + AUTH.

## 9. Requirement and use case coverage

The following matrices connect screen responsibilities to the functional
requirements and mandatory workflows. They supply the screen-level relationships
for the broader requirements traceability matrix in issue #11.

| FR | Supporting use cases | Screens / actions |
| --- | --- | --- |
| FR-01 | [UC-06](use-cases.md#uc-06--discover-movies-and-showtimes) | SCR-PUB-01, SCR-PUB-02 |
| FR-02 | [UC-06](use-cases.md#uc-06--discover-movies-and-showtimes) | SCR-PUB-01, SCR-PUB-02 |
| FR-03 | [UC-10](use-cases.md#uc-10--select-and-reserve-seats) | SCR-BKG-01; seat configuration SCR-ADM-05 |
| FR-04 | [UC-10](use-cases.md#uc-10--select-and-reserve-seats), [UC-12](use-cases.md#uc-12--pay-and-confirm-a-booking) | SCR-BKG-01 through SCR-BKG-05; continuous freshness/hold feedback |
| FR-05 | [UC-10](use-cases.md#uc-10--select-and-reserve-seats), [UC-11](use-cases.md#uc-11--select-concessions-and-review-booking-information), [UC-12](use-cases.md#uc-12--pay-and-confirm-a-booking) | SCR-BKG-01 through SCR-BKG-04 |
| FR-06 | [UC-11](use-cases.md#uc-11--select-concessions-and-review-booking-information), [UC-14](use-cases.md#uc-14--look-up-a-booking) | SCR-BKG-03, SCR-BKG-06, SCR-BKG-07 |
| FR-07 | [UC-12](use-cases.md#uc-12--pay-and-confirm-a-booking) | SCR-BKG-04, SCR-BKG-05 |
| FR-08 | [UC-13](use-cases.md#uc-13--receive-qr-e-tickets) | SCR-BKG-05, SCR-BKG-07; background ticket email |
| FR-09 | [UC-14](use-cases.md#uc-14--look-up-a-booking), [UC-15](use-cases.md#uc-15--cancel-an-eligible-booking) | SCR-BKG-06, SCR-BKG-07, SCR-BKG-08 |
| FR-10 | [UC-07](use-cases.md#uc-07--register-and-verify-email), [UC-08](use-cases.md#uc-08--sign-in-maintain-a-session-and-sign-out), [UC-09](use-cases.md#uc-09--manage-own-profile-and-view-booking-history) | SCR-AUTH-01 through SCR-AUTH-03, SCR-ACC-01, SCR-ACC-02; shell sign-out |
| FR-11 | [UC-16](use-cases.md#uc-16--manage-cinema-clusters-rooms-and-seat-maps) | SCR-ADM-01 through SCR-ADM-05 |
| FR-12 | [UC-17](use-cases.md#uc-17--enter-genres-and-manage-movies) | SCR-ADM-06 through SCR-ADM-08 |
| FR-13 | [UC-18](use-cases.md#uc-18--configure-prices-and-concession-combos) | SCR-ADM-09 through SCR-ADM-12 |
| FR-14 | [UC-19](use-cases.md#uc-19--manage-showtimes-and-their-lifecycle) | SCR-OPS-01, SCR-OPS-02, SCR-OPS-03 |
| FR-15 | [UC-20](use-cases.md#uc-20--view-and-administer-bookings) | SCR-OPS-05, SCR-OPS-06; Admin-only eligible full cancellation with reason |
| FR-16 | [UC-21](use-cases.md#uc-21--manage-users-and-assigned-roles) | SCR-ADM-13/14 with Staff/Manager invitations and role/scope invalidation |
| FR-17 | [UC-22](use-cases.md#uc-22--view-audience-lists-and-check-in-tickets) | SCR-OPS-01, SCR-OPS-03, SCR-OPS-04 |
| FR-18 | [UC-23](use-cases.md#uc-23--view-revenue-ticket-sales-and-occupancy-reports) | SCR-OPS-07; approved definitions per BR-94–BR-97 |

| Mandatory workflow | Screen sequence / participation |
| --- | --- |
| [UC-01](use-cases.md#uc-01--set-up-the-system) System setup | SCR-AUTH-01 -> SCR-ADM-01/02 -> SCR-ADM-03/04/05 -> SCR-ADM-06/07/08 -> SCR-ADM-09/10/11/12 -> SCR-OPS-01/02/03 |
| [UC-02](use-cases.md#uc-02--register-and-access-a-customer-account) Customer account | SCR-AUTH-02 -> SCR-AUTH-03 -> SCR-AUTH-01 -> SCR-ACC-02; SCR-ACC-01 for permitted profile management |
| [UC-03](use-cases.md#uc-03--book-tickets-as-a-customer) Customer booking | SCR-PUB-01/02 -> SCR-BKG-01 -> SCR-BKG-02 -> SCR-BKG-03 (prefilled review) -> SCR-BKG-04/05 -> SCR-BKG-07 |
| [UC-04](use-cases.md#uc-04--book-tickets-as-a-guest) Guest booking | Same checkout sequence with Guest contact entry; later SCR-BKG-06 -> SCR-BKG-07 |
| [UC-05](use-cases.md#uc-05--operate-a-showtime) Showtime operations | M: SCR-OPS-01/02/03; G/C: checkout; S/M: SCR-OPS-04; M: start/complete through SCR-OPS-03 |

Background processing, service integration, and infrastructure have no separate
screen unless a source use case defines a user interaction. Their visible
outcomes, such as reservation expiry or email-delivery failure, appear in
[UI State Analysis](ui-states.md). API contracts, storage, retry mechanisms,
and deployment are outside the screen-inventory scope. In-scope extension
deltas from Requirements section 11 (`EXT-01`–`EXT-04`) are specified in
section 12 below without renumbering the 37 baseline `SCR-*` screens.

## 10. Upstream limitations affecting screens

The following limitations are reported by the source documents. They constrain
the level of detail available for the affected screens; they are not additional
tasks or policy proposals introduced by issue #8. Existing **Proposed** rules
retain their source classification throughout the three UX documents.

| Source limitation | Source evidence | Affected screens and treatment |
| --- | --- | --- |
| Account credential changes and recovery | BR-109–BR-111 and System Architecture §6.1 | DEC-09 defines password change/reset in the shared shell and SCR-AUTH-01, and Customer email change in SCR-ACC-01. |
| Genre-management wording differs between the requirement and actor analysis. Configuration archive behavior is approved. | [Use Cases, section 8](use-cases.md#8-upstream-gaps-and-decisions-requiring-confirmation); BR-105–BR-108 | SCR-ADM-06 covers entry and listing. Configuration editors use archive/restore and publish seat-map revisions under DEC-06. |
| Price-table criteria and precedence are not fully defined | [Business Rules, pricing](business-rules.md#4-ticket-and-concession-pricing); BR-81 through BR-84 | SCR-ADM-09/10 and SCR-BKG-03 describe configured pricing and unresolved-price feedback without choosing new pricing dimensions or a matching algorithm |
| Couple ticket cardinality is confirmed (`DEC-07`) | [Domain Model, section 6](domain-model.md#6-modeling-assumptions); [Ticket lifecycle](state-models.md#7-ticket-lifecycle) | `SCR-BKG-07` and `SCR-OPS-04` treat each Couple Seat Selection as issuing **1 Ticket (1 QR code)** for the complete pair |
| Hold replacement and booking/reservation retention remain open. Compensation recovery follows DEC-10. | [State Analysis, section 11](state-models.md#11-upstream-gaps-and-proposed-decisions); [System Architecture §5.4](system-architecture.md#54-delivery-guarantees) | SCR-BKG-01 through SCR-BKG-08 show current hold eligibility and verified financial outcomes. Manual reconciliation is available to the deployment operator through the owning service. |

These limitations are preserved rather than resolved through changes to the
upstream documents. Screen definitions remain traceable to the established
requirements, actors, use cases, and state models.

## 11. Relationships with the other UX artifacts

Each screen identifier has a corresponding entry in the
[sitemap route matrix](sitemap.md#4-route-and-access-matrix) and the
[UI state applicability matrix](ui-states.md#14-per-screen-state-applicability).
Together, these entries define where the screen is reached, who can access it,
what the user can do, and how the interface responds to each relevant outcome.

Cross-checking these screen transitions against the [User Flow artifact](user-flows.md#14-cross-check-against-screen-specification-and-ui-states) in issue
#10 is completed. This includes alternate paths for Guest authorization, payment
uncertainty, recovery after an unusable successful payment, expiry, and competing
cancellation/check-in operations. The traceability artifact in
issue #11 relates those flows to the requirements and business rules. The
wireframe artifact in issue #13 represents screen information, actions, and
states at the responsive widths specified in section 3.

## 12. In-scope extension screen deltas (`EXT-01`–`EXT-04`)

| Extension | Affected Screen(s) / Surface | UI & Interaction Delta |
| --- | --- | --- |
| `EXT-01` | `SCR-BKG-01` | Live connection status indicator (`WebSocket` active vs. reconnecting / REST polling fallback); selection & hold authority remain in Core |
| `EXT-02` | `SCR-BKG-04`, `SCR-BKG-05` | Offer simulated payment and `VNPAY Sandbox` only as configured. Explain the redirect and show pending verification on return. Disable mode changes while the current attempt outcome is unknown. |
| `EXT-03` | Storefront shell (`SCR-PUB-01`, `SCR-PUB-02`) | Vietnamese discovery assistant with published movie/showtime suggestions from Core, loading feedback and a discovery-filter fallback on unsupported questions, invalid output, timeout or quota. |
| `EXT-04` | `SCR-AUTH-01/02`, `/auth/google/callback`, `SCR-ACC-01` | Use `Tiếp tục với Google` for sign-in. Same-email collisions give safe guidance to use existing sign-in. In the authenticated profile, `Liên kết Google` requires password confirmation and explicit consent (`BR-104`). |
