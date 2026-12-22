# Spec Delta

## Purpose

Refines public movie and showtime discovery behavior (`PUB-01`, `PUB-02`, `PUB-05`, `SCR-PUB-01`, `SCR-PUB-02`) to exclude past-calendar-day showtimes (`Asia/Ho_Chi_Minh`) when the `date` filter is omitted, preserve same-day non-bookable (`CHECKOUT-07`, `BR-56`) and explicit `date` query semantics, enforce today's `Asia/Ho_Chi_Minh` minimum date in the discovery date picker, and align `MovieDiscoveryCard` chip border tokens with the design system (`doc/design-system.md §3.1`).

## ADDED Requirements

### Requirement: Default public showtime schedule and filtered discovery checks exclude past calendar days in Asia/Ho_Chi_Minh (`PUB-01`, `PUB-02`, `PUB-05`)
Per `FR-01`, `FR-02`, `UC-06`, `BR-55`, `BR-56`, `BR-106`, `doc/api-design.md §§5.3, 11.1` (`PUB-01`, `PUB-02`, `PUB-05`, `DB-REV-01`), and `M-01`/`M-02`/`M-08`, when `date` is omitted, Core SHALL restrict `GET /api/v1/showtimes` and filtered `GET /api/v1/movies` / `GET /api/v1/movies/suggestions` showtime checks to `scheduled_start >= 00:00:00` today in `Asia/Ho_Chi_Minh` (via `clock_timestamp()`).

#### Scenario: Default PUB-05 omits prior calendar-day showtimes while retaining same-day non-bookable showtimes
- **WHEN** a caller requests `GET /api/v1/showtimes` without `date` (with or without `movieId`, `cinemaClusterId`, `format`, or `timeSlot`) and the database contains showtimes before `00:00:00` today (`Asia/Ho_Chi_Minh`, e.g., `23:59` yesterday ICT) alongside same-day (`>= 00:00:00` today ICT) `on_sale` past-cutoff, `started`, `completed`, and upcoming `on_sale` showtimes
- **THEN** Core excludes all showtimes before `00:00:00` today (`Asia/Ho_Chi_Minh`), returns `200 OK` (`Cache-Control: no-store`) ordered by `scheduledStart ASC, id ASC`, retains same-day `on_sale` past-cutoff, `started`, and `completed` showtimes with `bookable: false` (`BR-56`), and sets `bookable: true` only for `on_sale` showtimes strictly after `clock_timestamp()`

#### Scenario: Filtered PUB-01 and PUB-02 without date exclude movies whose matching showtimes all occurred on prior calendar days
- **WHEN** a caller requests `GET /api/v1/movies` (`PUB-01`) or `GET /api/v1/movies/suggestions` (`PUB-02`) with at least one showtime filter (`cinemaClusterId`, `format`, or `timeSlot`) and without `date`
- **THEN** Core matches a movie only if it has at least one publicly visible non-archived showtime satisfying all supplied filters on the same showing with `scheduled_start >= 00:00:00` today (`Asia/Ho_Chi_Minh`), whereas unfiltered `GET /api/v1/movies` (no showtime filters supplied) continues returning active movies without upcoming showtimes with `upcomingShowtimes: []` ordered after movies with upcoming showtimes (`M-01`)

#### Scenario: Explicit date queries and single-showtime public lookups preserve established contracts
- **WHEN** a caller supplies an explicit valid `date=YYYY-MM-DD` to `PUB-01`, `PUB-02`, or `PUB-05`, or supplies an invalid calendar date such as `2026-02-30`
- **THEN** Core continues evaluating explicit `date` against its `[00:00, 24:00)` `Asia/Ho_Chi_Minh` bounds (and `M-02` split windows when combined with `timeSlot=late`), continues rejecting malformed/non-calendar dates with `422 VALIDATION_ERROR`, and keeps any single-showtime lookup free of the default lower-date-bound restriction

### Requirement: Discovery storefront cards and date filters enforce design-system border tokens and Asia/Ho_Chi_Minh min today (`SCR-PUB-01`, `SCR-PUB-02`)
Per `FR-01`, `FR-02`, `UC-06`, `ARC-07`, `BR-56`, `doc/design-system.md §3.1`, `doc/screen-specification.md` (`SCR-PUB-01`, `SCR-PUB-02`), and `M-06`, `MovieDiscoveryCard` SHALL use `--border`, and `DiscoveryFilterBar` date inputs across `SCR-PUB-01`/`SCR-PUB-02` SHALL set `min` to today (`YYYY-MM-DD`, `Asia/Ho_Chi_Minh`) while preserving `422` validation and `CHECKOUT-07`.

#### Scenario: MovieDiscoveryCard uses defined --border token and DiscoveryFilterBar enforces Asia/Ho_Chi_Minh min today
- **WHEN** `MovieDiscoveryCard` renders bookable showtime chips on `SCR-PUB-01` and `DiscoveryFilterBar` renders `<input type="date">` in desktop inline controls or Mobile Filter Sheet on `SCR-PUB-01` or `SCR-PUB-02`
- **THEN** bookable showtime chips apply `border-[var(--border)]` (never undefined `--border-strong`), and every `<input type="date">` sets `min` equal to today's `YYYY-MM-DD` calendar date in `Asia/Ho_Chi_Minh` regardless of client OS timezone

#### Scenario: SCR-PUB-02 displays today's non-bookable and upcoming bookable showtimes without past-day entries while preserving URL 422 recovery
- **WHEN** a visitor opens `/movies/:movieId` (`SCR-PUB-02`) with no `date` filter or navigates manually with an invalid URL query parameter such as `?date=2026-02-30`
- **THEN** `SCR-PUB-02` excludes past-day showtimes, renders today's `bookable: false` showtimes as disabled `Ngừng mở bán` controls (`CHECKOUT-07`) alongside upcoming `bookable: true` booking links (`Đặt vé`), and continues surfacing `COMMON-06` validation feedback with `Xóa bộ lọc` recovery when the API returns `422 VALIDATION_ERROR`
