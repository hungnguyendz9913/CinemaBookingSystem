## ADDED Requirements

### Requirement: Customer-owned booking history API (`ACC-03`)
Core SHALL expose `GET /api/v1/account/bookings` exclusively to authenticated Customers with `Cache-Control: no-store`, strict owner scoping, approved filters, and deterministic pagination (`FR-10`, `UC-09`, `BR-37`, `BR-70`, `doc/api-design.md` §§2, 4.2, 11.2).

#### Scenario: List owned bookings with status and ICT date-range filters
- **WHEN** an authenticated Customer requests `GET /api/v1/account/bookings` with optional `page`, `pageSize` (1–100), `status` (`pending | confirmed | expired | cancelled`), `dateFrom` (`YYYY-MM-DD`), and `dateTo` (`YYYY-MM-DD`)
- **THEN** Core returns `200 Page<BookingHistoryItem>` with `Cache-Control: no-store` containing ONLY bookings where `bookings.user_id = req.auth.userId`, ordered by `showtimes.scheduled_start DESC, bookings.id DESC`, applying `dateFrom`/`dateTo` inclusively in `Asia/Ho_Chi_Minh`.
- **AND** each item contains `{ id, movieTitle, cinemaName, scheduledStart, seatLabels, totalVnd, status }` with `seatLabels` batch-loaded without N+1 queries and without exposing another customer's records or unapproved fields.

#### Scenario: Reject invalid filters and unauthorized roles
- **WHEN** a caller supplies reversed dates (`dateFrom > dateTo`), an invalid calendar date, an invalid status, `pageSize > 100`, or an unsupported query key (such as `userId`, `sort`, or `q`)
- **THEN** Core returns `422 VALIDATION_ERROR`.
- **AND** unauthenticated requests receive `401` and Staff/Manager/Admin receive `403 AUTH_FORBIDDEN`.

### Requirement: Customer booking history screen (`SCR-ACC-02`)
The SPA SHALL render `/account/bookings` with URL-persisted filters and pagination, responsive table/card views (`1280`/`768`/`360 px`), distinct empty/no-match/error states, and authorized detail navigation (`doc/screen-specification.md` `SCR-ACC-02`).

#### Scenario: Filter, paginate, and navigate with preserved state
- **WHEN** an authenticated Customer filters by status or date range and changes pages on `/account/bookings`
- **THEN** query parameters synchronize to the URL, out-of-range pages recover to the last valid page, empty history offers `Khám phá phim` (`/`), filtered no-match offers `Đặt lại bộ lọc`, and failed reads show `COMMON-05` retry without fabricating an empty state.
- **AND** when `bookingDetailRoute` (`SCR-BKG-07`) is registered, each row links to `/bookings/:bookingId` with history origin, the owner reads detail through `BKG-12`, and both browser Back and the history link preserve the active filters and page; when unregistered, the action remains safely disabled without creating a dead link.

#### Scenario: Return to history after verified cancellation
- **WHEN** BKG-13 confirms cancellation or BKG-12 verifies a cancelled booking after an uncertain response
- **THEN** the application SHALL invalidate the owner's cached ACC-03 pages across filters and reload the selected page on return (BOOKING-08)
- **AND** other customers' cached data SHALL NOT be used or invalidated by this operation

#### Scenario: Rate-limited history reads across navigation and filters
- **WHEN** ACC-03 returns 429 with Retry-After and the customer navigates away and back or changes history filters before the deadline
- **THEN** the application SHALL prevent duplicate ACC-03 requests until Retry-After expires or the authenticated session changes, while keeping retry feedback visible (COMMON-11)
- **AND** an older overlapping 200 or shorter 429 response SHALL NOT clear or shorten a newer active Retry-After deadline

#### Scenario: History retry becomes available
- **WHEN** the last history read failed with 429 and the longest active deadline expires or a replacement login clears it while the failed read is still displayed
- **THEN** SCR-ACC-02 SHALL replace the wait instruction with `Bạn có thể thử lại ngay.` and allow retry when no read is in flight
- **AND** a failed read SHALL NOT be presented as an empty history or no matching bookings (COMMON-04, COMMON-05)
