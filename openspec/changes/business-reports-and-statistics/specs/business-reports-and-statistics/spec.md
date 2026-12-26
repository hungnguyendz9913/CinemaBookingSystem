## ADDED Requirements

### Requirement: Authorized scoped reporting API (OPS-12, OPS-13)
Core SHALL expose `GET /api/v1/operations/reports` (`OPS-12`) and `GET /api/v1/operations/reports/options` (`OPS-13`) restricted to authenticated Manager and Admin callers with `Cache-Control: no-store` under `FR-18`, `UC-23`, `BR-89`–`BR-90`, `BR-92`, `SEC-03`, and `doc/system-architecture.md §6.5`.

#### Scenario: Unauthenticated or disallowed role
- **WHEN** a Guest, Customer, or Staff caller requests `OPS-12` or `OPS-13`
- **THEN** Core returns `401` for missing/invalid credentials or `403 AUTH_FORBIDDEN` for Customer and Staff without reading report rows

#### Scenario: Manager out-of-scope cinema filter
- **WHEN** an authenticated Manager requests `OPS-12` or `OPS-13` with a `cinemaId` belonging to another cinema cluster
- **THEN** Core returns `404 RESOURCE_NOT_FOUND` without disclosing the existence or metrics of the foreign cluster (`BR-92`, `AVS-07`)

#### Scenario: Manager scoped query and Admin system-wide query
- **WHEN** a Manager omits `cinemaId` (or supplies their own assigned cluster ID)
- **THEN** Core restricts every aggregate and filter option to the Manager's server-assigned cluster before grouping, whereas an Admin may query across all clusters or filter to a specific `cinemaId`

#### Scenario: Strict filter and pagination validation
- **WHEN** a caller supplies missing dates, malformed calendar dates (e.g., `2026-02-30`), `dateTo < dateFrom`, unknown query keys, invalid `groupBy`, or `pageSize > 100`
- **THEN** Core rejects the request with `422 VALIDATION_ERROR` and field-level `details`

### Requirement: Approved revenue, refund, ticket, and physical-seat occupancy formulas (BR-94–BR-97)
Core SHALL calculate `OPS-12` totals and breakdowns in a single consistent `core_db` snapshot using `BR-94`–`BR-97`, `BR-106`, and `DEC-08`.

#### Scenario: Inclusive Asia/Ho_Chi_Minh local showtime date boundaries and status inclusion
- **WHEN** showtimes occur near local midnight in `Asia/Ho_Chi_Minh` (`23:30+07` and `00:30+07`) across `draft`, `on_sale`, `started`, and `completed` statuses
- **THEN** Core includes `on_sale`, `started`, and `completed` showtimes inside `[dateFrom 00:00+07, (dateTo + 1 day) 00:00+07)` (including archived movie/room/cluster references) and excludes `draft` showtimes and showtimes outside the half-open window

#### Scenario: Gross revenue, net revenue, completed/pending cancellation refunds, and reversal exclusion
- **WHEN** scoped showtimes contain confirmed bookings (tickets + concessions), cancelled bookings with `refund_status = 'completed'`, cancelled bookings with `refund_status = 'required'`, and expired/pending bookings with reversed unused payments
- **THEN** Core includes all ever-confirmed locked totals in `grossRevenueVnd`, subtracts only verified completed cancellation refunds from `netRevenueVnd`, reports pending cancellation refunds separately in `pendingRefundsVnd`, and excludes unused-payment reversals from gross revenue, net revenue, and refund totals

#### Scenario: Couple seat cardinality and weighted physical-seat occupancy
- **WHEN** scoped showtimes contain Regular, VIP, and Couple bookings, active holds, cancelled bookings, and rooms with varying capacities
- **THEN** Core counts each Couple sale as `1` ticket in `netTicketsSold` (`valid` or `checked_in` only; `cancelled` = `0`) and `2` physical seats in `bookedPhysicalSeats`, counts held seats only in `sellablePhysicalSeats`, sums booked and sellable seats across showtimes before dividing, and rounds `occupancyPercent` to at most two decimal places

#### Scenario: Zero capacity versus zero bookings with positive capacity
- **WHEN** no qualifying showtimes exist (or total `sellablePhysicalSeats` is `0`)
- **THEN** Core returns `occupancyPercent: null`, whereas when `sellablePhysicalSeats > 0` and `bookedPhysicalSeats === 0`, Core returns `occupancyPercent: 0`

### Requirement: Reporting screen SCR-OPS-07 with Recharts, accessible tables, and REPORT-01..04 states
The SPA SHALL render `SCR-OPS-07` at `/operations/reports` inside `OpsAdminShell` with a lazy-loaded Recharts chunk, equivalent accessible tables, Figma + `DEC-08` alignment, and all `REPORT-01`–`REPORT-04` states.

#### Scenario: Role-specific filters, scope banner, and metric definitions
- **WHEN** a Manager or Admin opens `/operations/reports`
- **THEN** Manager sees their assigned cluster name in the heading and a locked read-only cluster control without cross-cluster comparisons, Admin sees an enabled cluster selector and system-wide breakdowns, and both see the applied local showtime date period and explicit `BR-94`–`BR-97` definitions (including 1 Couple = 1 ticket and 2 physical seats)

#### Scenario: REPORT-01 recalculation, REPORT-03 empty/zero distinction, and REPORT-04 error recovery
- **WHEN** filters are recalculated (`REPORT-01`), return zero capacity (`REPORT-03`), return zero sales with positive capacity (`REPORT-03`), fail date validation (`REPORT-04`), or fail network/API reads (`REPORT-04`)
- **THEN** recalculation keeps previous figures paired strictly with their previous filter labels under `aria-busy`, zero capacity displays `—` with an empty state and reset action, positive capacity with zero bookings displays `0%`, invalid date ranges show inline field errors without submitting, and API errors show a retryable error alert without fabricating zeros

#### Scenario: Private cache clearing on sign-out and responsive accessible presentation
- **WHEN** an operator navigates `/operations/reports` at `1280px` or `768px` (or compact `360px`), uses keyboard navigation, or signs out
- **THEN** charts are paired with equivalent accessible data tables (`UI-04`), horizontal scrolling stays contained within table regions, the initial SPA bundle remains `<= 250 KB` gzip, and signing out clears cached report queries (`SEC-02`/`SEC-08`)

#### Scenario: Retry deadlines and keyboard access
- **WHEN** a report or filter request receives 429 with Retry-After
- **THEN** changing filters, grouping or pagination cannot repeat that read before its deadline, and expired guidance is replaced when retry becomes available

#### Scenario: Private errors before authentication
- **WHEN** the global limiter rejects a report request
- **THEN** the response includes Cache-Control: no-store and Retry-After in seconds

#### Scenario: Choose a grouping without a pointer
- **WHEN** the operator uses Left, Right, Home or End on the grouping tabs
- **THEN** focus and selection move together, wrapping at the ends

#### Scenario: Paginated OPS-13 filter options and PERF-06 sample-data budgets
- **WHEN** a Manager or Admin requests `OPS-13` with default or explicit `page` and `pageSize` (`1`–`100`) or requests `OPS-12` on seeded sample data
- **THEN** Core returns paginated `cinemas` and `movies` pages with independent `totalItems` (`PERF-01`), rejects out-of-bounds pagination with `422 VALIDATION_ERROR`, and serves both `OPS-12` and `OPS-13` HTTP responses under `200 ms` on sample data (`PERF-06`)

#### Scenario: Filter selection visibility, stale refresh labelling, and out-of-range page reconciliation
- **WHEN** the reporting screen opens with an uppercase UUID or unpaged/failed `OPS-13` filter selection, refreshes cached `OPS-13` options and fails on any cached page (`1..k`) even if a subsequent uncached page later loads, reloads fresh options after cache eviction, or receives an out-of-range breakdown page after results shrink
- **THEN** the screen normalizes UUID filter IDs and renders a clearable fallback option instead of showing "Tất cả phim" / "Tất cả cụm rạp", labels background option refreshes (`COMMON-03`), retains the stale-options warning across subsequent page loads and interrupted retries until a full refresh replaces the cached list while clearing orphaned notices once evicted cache reloads fresh (`COMMON-05`), loads additional option pages on demand without losing earlier choices, and reconciles out-of-range report pages back to the last valid page without rendering an inverted range
