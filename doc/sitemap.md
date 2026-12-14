# Information Architecture and Sitemap — Cinema Ticket Booking System

Deliverable for [UX-01 — Information Architecture and Sitemap](https://github.com/hungnguyendz9913/CinemaBookingSystem/issues/7).

## 1. Sources, scope, and decision status

**Sources:** [Software Requirements](requirement.md),
[Actor Analysis](actor-analysis.md), and [Use Case Analysis](use-cases.md).
The requirements establish FR-01 through FR-18, the five mandatory workflows,
and the language, security, and usability constraints in ARC-07, SEC-03/08,
and UI-01 through UI-06.

**Related analyses:** [Business Rules](business-rules.md),
[State Analysis](state-models.md), [Business Process Analysis](business-processes.md),
[Design System](design-system.md).

The information architecture organizes application functions into navigation
sections, page hierarchies, and access boundaries. Routes, screen grouping, and
landing destinations are **Proposed UX decisions** derived from the upstream
requirements. Permissions and the approval status of upstream business policies
remain those defined by their source documents. The shared `SCR-*` identifiers
are defined in [Screen Specification](screen-specification.md) and referenced by
[UI State Analysis](ui-states.md).

### 1.1 Issue dependencies and their application

| Dependency specified in issue #7 | Source sections | Application in this document |
| --- | --- | --- |
| #1 - BA-01: Actor Analysis | [Actor relationships](actor-analysis.md#actor-relationships), [Role-Permission Matrix](actor-analysis.md#role-permission-matrix), [Cinema-level access restrictions](actor-analysis.md#cinema-level-access-restrictions) | Section 2 separates the five role contexts; section 4 assigns page access and resource scope; section 5 defines denied-access recovery |
| #4 - SA-01: Use Case Analysis | [Use case catalog](use-cases.md#2-use-case-catalog-and-actors), [Mandatory workflows](use-cases.md#5-five-mandatory-business-workflows), [Supporting use cases](use-cases.md#6-supporting-use-case-specifications) | Sections 3 and 4 place each user-facing capability in the page hierarchy; section 7 maps navigation coverage to requirements and the five workflows |

The route matrix is expanded into screen responsibilities in
[Screen Specification sections 4-8](screen-specification.md#4-public-screens).
Navigation failures and recovery outcomes are detailed in
[UI State Analysis](ui-states.md#14-per-screen-state-applicability).

Route identifiers are English. Visible navigation follows the Vietnamese UI
requirement in ARC-07. The proposed page hierarchy describes access and navigation;
router configuration, session transport, and service interfaces are outside
the information-architecture scope.

## 2. Sections and navigation rules

| Section | Audience | Primary destinations | Navigation shell |
| --- | --- | --- | --- |
| Public discovery | All visitors | Movies/showtimes, movie details, booking-code lookup, sign-in, registration | Public header, search, responsive filter sheet |
| Customer account | Authenticated Customer | Profile, own booking history, owned booking details, sign-out | Account navigation within the public shell |
| Checkout | Guest or Customer with an authorized booking attempt | Seats, optional concessions, contact/review, simulated payment, result | Contextual progress navigation and persistent booking summary |
| Staff operations | Authenticated Staff in one assigned cluster | Showtime selection, audience list, QR check-in | Operational sidebar with only permitted entries |
| Manager operations | Authenticated Manager in one assigned cluster | Showtimes, booking viewing, reports, audience/check-in | Operational sidebar; inherits Staff capabilities within that cluster |
| Admin administration | Authenticated Admin, system-wide administrative scope | Cinemas/rooms/seats, genres/movies, prices/combos, showtimes, bookings, users/roles, reports | Administrative sidebar plus shared operational screens |

- A Customer inherits Guest capabilities. Guest checkout never requires account
  creation. Signing in as Staff, Manager, or Admin does not grant Customer booking
  permissions; those users may sign out to use the unauthenticated Guest path.
- Admin does not inherit Staff check-in permissions. No check-in entry is shown
  for Admin, and its API authorization remains independently enforced.
- Staff may discover an assigned-cluster showtime to open its audience/check-in
  view. This grants no showtime mutation, booking administration, or report access.
- Sign-in returns the user to a destination permitted for the authenticated role.
  Customer account pages, Staff/Manager operational pages, and Admin configuration
  pages remain distinct navigation contexts. A saved destination is accessible
  only when its role and resource conditions hold.
- Unavailable navigation entries are hidden, while role, cinema scope, and
  resource ownership are enforced at the server on every request. A URL or hidden button is
  not an authorization mechanism.
- Sign-out is an action available in each authenticated shell, not a separate
  screen. Private UI and cache data are cleared when the session ends or the user changes.

## 3. Sitemap

The diagram groups related screens; the route matrix is the authoritative
inventory. Edges show navigation relationships, not automatic authorization or
business transitions.

```mermaid
flowchart TD
    ROOT["Application"] --> PUBLIC["Public discovery"]
    PUBLIC --> DISC["SCR-PUB-01 Discovery"]
    DISC --> MOVIE["SCR-PUB-02 Movie details"]
    PUBLIC --> AUTH["SCR-AUTH-01 Sign-in"]
    PUBLIC --> REG["SCR-AUTH-02 Registration"]
    REG --> VERIFY["SCR-AUTH-03 Email verification"]
    PUBLIC --> LOOKUP["SCR-BKG-06 Booking-code lookup"]
    DISC --> SEATS["SCR-BKG-01 Seats"]
    MOVIE --> SEATS
    SEATS --> COMBOS["SCR-BKG-02 Concessions"]
    COMBOS --> REVIEW["SCR-BKG-03 Contact and review"]
    REVIEW --> PAYMENT["SCR-BKG-04 Simulated payment"]
    PAYMENT --> RESULT["SCR-BKG-05 Booking result"]
    RESULT -->|Core permits a new attempt| PAYMENT
    RESULT --> DETAIL["SCR-BKG-07 Authorized booking and tickets"]
    LOOKUP --> DETAIL
    DETAIL --> CANCEL["SCR-BKG-08 Cancellation confirmation"]
    ROOT --> ACCOUNT["Customer account"]
    ACCOUNT --> PROFILE["SCR-ACC-01 Profile"]
    ACCOUNT --> HISTORY["SCR-ACC-02 Booking history"]
    HISTORY --> DETAIL
    ROOT --> OPS["Role-scoped operations"]
    OPS --> SHOWS["SCR-OPS-01 Showtime selection"]
    SHOWS --> SHOWDETAIL["SCR-OPS-03 Showtime details"]
    SHOWS --> SHOWEDIT["SCR-OPS-02 Showtime editor: Admin / Manager"]
    SHOWDETAIL --> ADMISSION["SCR-OPS-04 Audience and check-in: Staff / Manager"]
    SHOWS --> ADMISSION
    SHOWDETAIL --> SHOWEDIT
    OPS --> BOOKINGS["SCR-OPS-05 Booking list: Admin / Manager"]
    BOOKINGS --> BOOKDETAIL["SCR-OPS-06 Operational booking details"]
    OPS --> REPORTS["SCR-OPS-07 Reports: Admin / Manager"]
    ROOT --> ADMIN["Admin configuration"]
    ADMIN --> CINEMAS["SCR-ADM-01/02 Cinema list and editor"]
    CINEMAS --> ROOMS["SCR-ADM-03/04 Room list and editor"]
    ROOMS --> MAP["SCR-ADM-05 Seat-map editor"]
    ADMIN --> GENRES["SCR-ADM-06 Genre entry"]
    ADMIN --> MOVIES["SCR-ADM-07/08 Movie list and editor"]
    ADMIN --> PRICES["SCR-ADM-09/10 Price list and editor"]
    ADMIN --> COMBOADMIN["SCR-ADM-11/12 Combo list and editor"]
    ADMIN --> USERS["SCR-ADM-13/14 User list and role editor"]
    ROOT --> FALLBACK["SCR-SYS-01 Access / not-found / route-error feedback"]
```

## 4. Route and access matrix

`G` = Guest, `C` = Customer, `S` = Staff, `M` = Manager, `A` = Admin.
`Public` means no sign-in is required, not that sensitive data is public.
`Booking context` means verified ownership or validated Guest/booking-code
authorization as applicable. Booking identifiers below are opaque resource
identifiers, not authorization evidence. Booking-code validation and protected
disclosure follow UC-14 and SEC-03/08; the route map does not define how that
authorization is transported or stored.

| Screen ID | Proposed route / presentation | Actors and protection | Scope / entry |
| --- | --- | --- | --- |
| SCR-PUB-01 | `/` | Public, all roles | Published discovery data; header/home |
| SCR-PUB-02 | `/movies/:movieId` | Public, all roles | Published movie and showtimes; search/card |
| SCR-AUTH-01 | `/sign-in` | Public entry | Account sign-in; header/protected navigation |
| SCR-AUTH-02 | `/register` | G | Customer registration; header/sign-in |
| SCR-AUTH-03 | `/verify-email` | Public entry with verification proof | Verify only the account linked to valid proof; email/registration status |
| SCR-ACC-01 | `/account/profile` | C, authenticated | Own profile; account navigation |
| SCR-ACC-02 | `/account/bookings` | C, authenticated | Own paginated history; account navigation |
| SCR-BKG-01 | `/showtimes/:showtimeId/seats` | G/C; accepted holds require booking authorization | One eligible showtime; discovery/details |
| SCR-BKG-02 | `/checkout/:bookingId/concessions` | G/C, booking context | Own eligible attempt; accepted seat selection |
| SCR-BKG-03 | `/checkout/:bookingId/review` | G/C, booking context | Own attempt; concessions/back from payment before lock |
| SCR-BKG-04 | `/checkout/:bookingId/payment` | G/C, booking context | Ready/locked booking; review, or result after Core authorizes a new attempt |
| SCR-BKG-05 | `/checkout/:bookingId/result` | G/C, booking context | Authoritative outcome, including unresolved/expired; payment/reload |
| SCR-BKG-06 | `/booking-lookup` | G/C action; public entry | Submit code for server validation; header |
| SCR-BKG-07 | `/bookings/:bookingId` | G/C, booking context | Authorized detail/tickets; history, lookup, result |
| SCR-BKG-08 | Confirmation dialog on SCR-BKG-07; no independent route | G/C, booking context plus cancellation eligibility | Whole-booking cancellation; detail action |
| SCR-OPS-01 | `/operations/showtimes` | S/M/A, authenticated | S/M assigned cluster; A system-wide; sidebar |
| SCR-OPS-02 | `/operations/showtimes/new`, `/operations/showtimes/:showtimeId/edit` | M/A, authenticated | M assigned cluster; A system-wide; list/detail |
| SCR-OPS-03 | `/operations/showtimes/:showtimeId` | S/M/A, authenticated | S audience-entry summary only; M/A permitted lifecycle actions; list |
| SCR-OPS-04 | `/operations/showtimes/:showtimeId/check-in` | S/M, authenticated | Assigned cluster and selected showtime; list/detail |
| SCR-OPS-05 | `/operations/bookings` | M/A, authenticated | M assigned cluster, read-only; A system-wide; sidebar |
| SCR-OPS-06 | `/operations/bookings/:bookingId` | M/A, authenticated | M cluster read-only; A system-wide and eligible whole cancellation with reason (`BR-93`); booking row |
| SCR-OPS-07 | `/operations/reports` | M/A, authenticated | M assigned cluster; A system-wide; sidebar |
| SCR-ADM-01 | `/admin/cinemas` | A, authenticated | Cinema cluster list; sidebar |
| SCR-ADM-02 | `/admin/cinemas/new`, `/admin/cinemas/:cinemaId/edit` | A, authenticated | Cluster configuration; list |
| SCR-ADM-03 | `/admin/cinemas/:cinemaId/rooms` | A, authenticated | Rooms in selected cluster; cluster row |
| SCR-ADM-04 | `/admin/cinemas/:cinemaId/rooms/new`, `/admin/cinemas/:cinemaId/rooms/:roomId/edit` | A, authenticated | Room belongs to selected cluster; room list |
| SCR-ADM-05 | `/admin/rooms/:roomId/seat-map` | A, authenticated | Room layout; room list/editor |
| SCR-ADM-06 | `/admin/genres` | A, authenticated | Genre list and contextual entry form; sidebar |
| SCR-ADM-07 | `/admin/movies` | A, authenticated | Movie list; sidebar |
| SCR-ADM-08 | `/admin/movies/new`, `/admin/movies/:movieId/edit` | A, authenticated | Movie configuration; list |
| SCR-ADM-09 | `/admin/prices` | A, authenticated | Price-table list; sidebar |
| SCR-ADM-10 | `/admin/prices/new`, `/admin/prices/:priceTableId/edit` | A, authenticated | Pricing configuration; list |
| SCR-ADM-11 | `/admin/combos` | A, authenticated | Concession list; sidebar |
| SCR-ADM-12 | `/admin/combos/new`, `/admin/combos/:comboId/edit` | A, authenticated | Concession configuration; list |
| SCR-ADM-13 | `/admin/users` | A, authenticated | User list; sidebar |
| SCR-ADM-14 | `/admin/users/:userId` | A, authenticated | Permitted account/role/cluster management; user row |
| SCR-SYS-01 | `/forbidden`, unmatched routes, or contextual route-error boundary | Any caller; disclosure depends on authorization | Safe navigation recovery; denied/missing/failed route |

Authentication pages redirect an already authenticated caller to an authorized
destination instead of silently changing roles. The lookup entry can be visible
in the public shell to all visitors; operational roles must use their own scoped
booking views or sign out before using Guest lookup.

## 5. Navigation, deep links, and recovery

1. Public discovery retains search, cinema/date/format/time filters, and list
   position when the user returns from movie details. Navigation labels and
   search context contain no private booking or contact information.
2. Checkout steps require server-verified prerequisites on direct entry and reload.
   Re-entering a URL cannot create a hold, advance a payment, extend a deadline,
   or bypass contact review. Routes with a booking ID are reached only after Core
   returns the authorized booking context. Its creation and persistence are not
   prescribed by the navigation model.
3. Before the first payment attempt, Back may reach an editable step subject to
   server validation. After contents are locked, prior steps show read-only
   information and recovery links rather than an editable cart. An expired attempt
   leads to result/reselection; it is never revived by navigating backwards.
4. An authorized internal return destination is preserved for sign-in. Guest checkout
   remains usable without sign-in, and no Guest-to-Customer booking transfer is
   assumed. On reload, authorization is restored from the approved session/proof
   mechanism or the flow returns to lookup; an opaque ID alone is insufficient.
5. A missing session leads to sign-in when authentication is required. A known
   role without permission receives safe forbidden feedback. An inaccessible
   private resource uses the same not-found presentation as a missing resource
   under SEC-03, with no leaked owner, cinema, or booking data.
6. Administration breadcrumbs preserve cluster/room and list-filter context.
   Cancel in an editor returns without saving. Unsaved edits prompt before
   navigation where appropriate; no prompt promises to pause a reservation timer.
7. Global error recovery retains only safe input and filters. Payment recovery
   checks the current outcome before offering a new payment. The result page can
   return to payment after definitive failure or verified unusable success only
   when Core confirms a pending booking eligible for a new attempt. The locked
   contents, original hold deadline, and separate reversal outcome are preserved.
   State-specific actions and feedback are defined in
   [UI State Analysis](ui-states.md#8-payment-attempts-uncertainty-and-compensation).

## 6. Responsive and accessible navigation

- At 360 px, public navigation is compact; discovery filters use a labelled
  sheet, checkout is single-column, and summaries/actions remain reachable.
- At 768 px, operational navigation is collapsible and tables/maps use labelled
  internal scroll areas. At 1280 px, a persistent sidebar and wider content area
  are appropriate. These layouts preserve essential information and actions.
- The navigation shell provides landmarks, a skip link, active-location text,
  logical headings, breadcrumbs, visible focus, and keyboard-operable menus. On
  navigation, focus moves to the page heading; dialogs instead manage and restore
  their own focus.
- Meaningful route, loading, and error changes are announced without repeatedly
  announcing countdown ticks or every seat refresh. Status and interactive cues
  do not rely on color or hover alone.

## 7. Requirement and workflow coverage

| Requirement group | Reachable destinations |
| --- | --- |
| FR-01, FR-02 | SCR-PUB-01, SCR-PUB-02 |
| FR-03, FR-04 | SCR-BKG-01; configuration through SCR-ADM-05 |
| FR-05, FR-06 | SCR-BKG-01 through SCR-BKG-03; SCR-BKG-06 |
| FR-07, FR-08 | SCR-BKG-04, SCR-BKG-05, SCR-BKG-07 |
| FR-09 | SCR-BKG-06, SCR-BKG-07, SCR-BKG-08 |
| FR-10 | SCR-AUTH-01 through SCR-AUTH-03, SCR-ACC-01, SCR-ACC-02; shell sign-out |
| FR-11 | SCR-ADM-01 through SCR-ADM-05 |
| FR-12 | SCR-ADM-06 through SCR-ADM-08 |
| FR-13 | SCR-ADM-09 through SCR-ADM-12 |
| FR-14 | SCR-OPS-01, SCR-OPS-02, SCR-OPS-03 |
| FR-15 | SCR-OPS-05, SCR-OPS-06; scoped viewing and Admin-only eligible full cancellation |
| FR-16 | SCR-ADM-13, SCR-ADM-14 |
| FR-17 | SCR-OPS-01, SCR-OPS-03, SCR-OPS-04 |
| FR-18 | SCR-OPS-07; scoped statistics with local showtime dates (`BR-94`–`BR-97`) |

[UC-01](use-cases.md#uc-01--set-up-the-system) uses the Admin configuration screens and showtime management. [UC-02](use-cases.md#uc-02--register-and-access-a-customer-account) uses
registration, verification, sign-in, and booking history. [UC-03](use-cases.md#uc-03--book-tickets-as-a-customer)/[UC-04](use-cases.md#uc-04--book-tickets-as-a-guest) use discovery
and checkout, with Customer review versus Guest contact entry. [UC-05](use-cases.md#uc-05--operate-a-showtime) uses Manager
showtime controls and Staff/Manager audience/check-in. Their individual supporting
use cases are mapped in Screen Specification.

The navigation model supplies the page relationships used by the
[screen inventory](screen-specification.md#9-requirement-and-use-case-coverage)
and [screen-state matrix](ui-states.md#14-per-screen-state-applicability).
User flows (#10), the requirements traceability matrix (#11), and wireframes
(#13) are separate artifacts that elaborate these relationships.

## 8. Upstream scope limitations

The [limitations affecting screen behavior](screen-specification.md#10-upstream-limitations-affecting-screens)
identify details left unspecified by the source analyses. These include
account recovery, booking-code proof, administrative booking commands, and
configuration changes affecting existing records. The sitemap retains the
required destinations without adding pages or actions for those unspecified
policies. Their presence in the source limitations does not add a decision-making
task to issue #7.

## 9. In-scope extension routes & navigation additions (`EXT-01`–`EXT-04`)

Following the team decision to implement all optional extensions (`EXT-01`–`EXT-05`), the baseline 37-screen sitemap is extended as follows (pending wireframe/prototype delta updates):

| Extension | Route / Navigation Addition | Actors & Protection | Behavioral Notes |
| --- | --- | --- | --- |
| `EXT-01` | No new route; live WebSocket subscription on `SCR-BKG-01` (`/showtimes/:showtimeId/seats`) | `G`/`C` | Real-time seat-state updates with automatic fallback to bounded REST polling |
| `EXT-02` | Gateway handoff from `SCR-BKG-04` (`/checkout/:bookingId/payment`) and return redirect into `SCR-BKG-05` (`/checkout/:bookingId/result`) | `G`/`C`, booking context | Browser redirect never confirms a booking; `SCR-BKG-05` polls/reads Core until Payment Service verifies gateway IPN |
| `EXT-03` | Contextual Storefront **LLM Virtual Assistant Drawer** (overlay inside the Public/Customer shell; no standalone operational route) | Public / all roles | Grounded strictly in public movie/showtime catalog data; never exposes private bookings, PII, or admin data |
| `EXT-04` | `/auth/google/callback` callback route + `"Tiếp tục với Google"` entry on `SCR-AUTH-01` (`/sign-in`) and `SCR-AUTH-02` (`/register`) | `G` (becoming `C`) | Validates OAuth `state`/`nonce` and verified email claim; redirects authenticated Customer to permitted destination |
