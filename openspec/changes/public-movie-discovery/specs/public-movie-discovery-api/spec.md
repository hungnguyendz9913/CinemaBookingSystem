# Spec Delta

## Purpose

Provides public unauthenticated movie and showtime discovery REST APIs (`PUB-01`–`PUB-05`) under `/api/v1` supporting search, autocomplete, combined showtime filtering, active cinema cluster options, movie details, and showtime availability per `FR-01`, `FR-02`, `UC-06`, `BR-55`, `BR-56`, `BR-99`, `BR-106`, and `doc/api-design.md §4.1`.

## ADDED Requirements

### Requirement: Public visitors can browse, search, and filter movies (`PUB-01`)
Per `FR-01`, `FR-02`, `UC-06`, `BR-56`, `BR-106`, `PERF-01`, `doc/api-design.md §§2, 4.1, 5.3` (`PUB-01`), and `M-01`/`M-02`/`M-05`/`M-08`, Core SHALL expose `GET /api/v1/movies` returning `Cache-Control: no-store` and `200 Page<DiscoveryMovie>` for active movies, supporting pagination (`pageSize <= 100`), trimmed `q` (`1–100`), combined showtime filters on the same showing, `sort` (`nextShowtime` default or `title`), and up to `3` upcoming `on_sale` showtimes per movie.

#### Scenario: Default listing returns active movies with at most three upcoming showtimes and stable ordering
- **WHEN** any caller (unauthenticated Guest or any authenticated role) requests `GET /api/v1/movies` with default parameters or explicit `sort=nextShowtime` or `sort=title`
- **THEN** Core returns `200 OK` with `Cache-Control: no-store`, excludes archived movies/rooms/clusters and `draft` showtimes, caps `upcomingShowtimes` at 3 items ordered `scheduledStart ASC, id ASC`, and under `sort=nextShowtime` orders movies with upcoming showtimes first followed by active movies with `upcomingShowtimes: []` using `id ASC` as tie-breaker

#### Scenario: Combined showtime filters match only when a single publicly visible showtime satisfies all criteria
- **WHEN** a caller filters `GET /api/v1/movies` by combinations of `cinemaClusterId`, `date`, `format` (`2d`/`3d`/`imax`), and `timeSlot` (`morning`/`afternoon`/`evening`/`late`, including `date=YYYY-MM-DD&timeSlot=late` matching `[00:00, 05:00)` and `[22:00, 24:00)` on that calendar date in `Asia/Ho_Chi_Minh`)
- **THEN** Core returns only active movies that have at least one publicly visible non-archived showtime satisfying all provided filters on the same showing, and embeds only matching upcoming showtimes in `upcomingShowtimes`

#### Scenario: Vietnamese search query and empty-result queries follow contract bounds
- **WHEN** a caller searches `GET /api/v1/movies?q=...` with trimmed accented or unaccented Vietnamese text or queries filters that match zero movies
- **THEN** Core returns `200 OK` with matching movies (or `{ items: [], page, pageSize, totalItems: 0 }` when none match) without N+1 queries or SQL errors

#### Scenario: Unsupported filters, invalid sort, malformed dates, or oversized pageSize fail with 422
- **WHEN** a caller passes `pageSize > 100`, an unknown query key, an invalid `sort`, an invalid `format` or `timeSlot`, a non-UUID `cinemaClusterId`, an invalid calendar `date` (e.g. `2026-02-30`), or `q` outside `1–100` trimmed characters
- **THEN** Core rejects the request with `422 VALIDATION_ERROR` and `details`

### Requirement: Public visitors can fetch bounded, rate-limited search suggestions (`PUB-02`)
Per `FR-01`, `FR-02`, `UC-06`, `BR-106`, `SEC-06`, `doc/api-design.md §§2.1, 4.1` (`PUB-02`), and `M-01`/`M-03`/`M-04`/`M-05`/`M-08`, Core SHALL expose `GET /api/v1/movies/suggestions` returning `Cache-Control: no-store` and `200 { items: Suggestion[] }` for trimmed `q` (`2–100`), `limit` (`1–10`, default `8`), and optional showtime filters, prioritizing `movie` over upcoming `showtime` suggestions with dedicated IP rate limiting (`429`).

#### Scenario: Autocomplete returns prioritized movie suggestions followed by matching upcoming showtime suggestions
- **WHEN** a caller requests `GET /api/v1/movies/suggestions?q=...` with valid `q` (`2–100` trimmed characters) and optional `limit` (`1–10`) and filters
- **THEN** Core returns `200 OK` with `Cache-Control: no-store` containing up to `limit` `Suggestion` items (`kind: "movie"` prioritized before `kind: "showtime"` with full `ShowtimeCard`), excluding archived entities and `draft`/past showtimes

#### Scenario: Short queries, overlong queries, or out-of-range limits fail with 422
- **WHEN** a caller requests `GET /api/v1/movies/suggestions` with missing `q`, trimmed `q` shorter than `2` characters or longer than `100` characters, unknown query parameters, or `limit` outside `1–10`
- **THEN** Core rejects the request with `422 VALIDATION_ERROR`

#### Scenario: Exceeding autocomplete rate limit returns 429 with Retry-After
- **WHEN** requests from the same IP exceed `RATE_LIMIT_SUGGESTIONS_MAX` within the rate-limit window on `GET /api/v1/movies/suggestions`
- **THEN** Core returns `429 RATE_LIMIT_EXCEEDED` with a numeric `Retry-After` response header and standard `ErrorEnvelope`

### Requirement: Public visitors can list active cinema clusters for discovery filters (`PUB-03`)
Per `FR-02`, `UC-06`, `BR-106`, `SEC-08`, `doc/api-design.md §§4.1, 11.1` (`PUB-03`), and `M-05`/`M-08`, Core SHALL expose `GET /api/v1/cinema-clusters` returning `200 Page<CinemaOption>` (`{ id, name }` only) for active clusters sorted by `name ASC, id ASC`, supporting optional trimmed `q` (`1–100`, wildcard-escaped `ILIKE`) and pagination (`pageSize <= 100`).

#### Scenario: Active cinema clusters are listed in name order using allowlisted DTOs
- **WHEN** a caller requests `GET /api/v1/cinema-clusters` with optional `q`, `page`, and `pageSize`
- **THEN** Core returns `200 OK` with `Cache-Control: no-store`, includes only `is_active = true` clusters ordered by `name ASC, id ASC`, escapes `%`/`_` wildcards in `q`, and returns only `{ id, name }` fields per `CinemaOption`

#### Scenario: Invalid cinema cluster filter or pagination query fails with 422
- **WHEN** a caller passes `pageSize > 100`, empty/overlong `q`, or an unsupported query field to `GET /api/v1/cinema-clusters`
- **THEN** Core returns `422 VALIDATION_ERROR`

### Requirement: Public visitors can view active movie details (`PUB-04`)
Per `FR-01`, `UC-06`, `BR-106`, `SEC-08`, `doc/api-design.md §§4.1, 11.1` (`PUB-04`), and `M-08`, Core SHALL expose `GET /api/v1/movies/{movieId}` returning `200 MovieDetail` (`id`, `title`, `posterUrl`, `genres`, `description`, `durationMinutes`) for active movies, `404 RESOURCE_NOT_FOUND` for missing or archived movies, and `422 VALIDATION_ERROR` for malformed `movieId` UUIDs.

#### Scenario: Active movie returns allowlisted MovieDetail without private catalog metadata
- **WHEN** a caller requests `GET /api/v1/movies/{movieId}` for an active movie
- **THEN** Core returns `200 OK` with `Cache-Control: no-store` and `MovieDetail` containing `id`, `title`, `posterUrl`, `genres`, `description`, and `durationMinutes` without internal flags such as `status` or `isActive`

#### Scenario: Archived or nonexistent movie returns 404 and malformed UUID returns 422
- **WHEN** a caller requests `GET /api/v1/movies/{movieId}` for an archived movie ID, a nonexistent UUID, or a non-UUID `movieId`
- **THEN** Core returns `404 RESOURCE_NOT_FOUND` for archived or nonexistent records and `422 VALIDATION_ERROR` for malformed UUIDs

### Requirement: Public visitors can list and filter publicly visible showtimes (`PUB-05`)
Per `FR-01`, `FR-02`, `UC-06`, `BR-55`, `BR-56`, `BR-106`, `doc/api-design.md §§4.1, 5.3` (`PUB-05`), and `M-01`/`M-02`/`M-08`, Core SHALL expose `GET /api/v1/showtimes` returning `Cache-Control: no-store` and `200 Page<ShowtimeCard>` sorted `scheduledStart ASC, id ASC`, supporting `movieId`, `cinemaClusterId`, `date`, `format`, `timeSlot`, and pagination, excluding `draft` and archived rows while setting `bookable = (status = 'on_sale' AND clock_timestamp() < scheduled_start)`.

#### Scenario: Showtime listing filters accurately and enforces BR-56 bookable cutoff and BR-106 visibility
- **WHEN** a caller queries `GET /api/v1/showtimes` with any combination of `movieId`, `cinemaClusterId`, `date`, `format`, `timeSlot` (including `late` `[00:00, 05:00) ∪ [22:00, 24:00)` in `Asia/Ho_Chi_Minh`), `page`, and `pageSize`
- **THEN** Core returns `200 OK` ordered `scheduledStart ASC, id ASC`, excludes `draft` showtimes and any showtime linked to an archived movie, room, or cluster, sets `bookable: true` only for `on_sale` showtimes strictly before `scheduled_start`, and sets `bookable: false` for `on_sale` at/after `scheduled_start`, `started`, and `completed` showtimes

#### Scenario: Invalid showtime query parameters fail with 422
- **WHEN** a caller supplies a non-UUID `movieId` or `cinemaClusterId`, invalid `date`/`format`/`timeSlot`, `sort`, `pageSize > 100`, or unknown query parameter on `GET /api/v1/showtimes`
- **THEN** Core returns `422 VALIDATION_ERROR`

### Requirement: Public discovery endpoints allow anonymous and authenticated callers safely (`BR-99`, `SEC-04`, `SEC-08`)
Per `BR-99`, `SEC-04`, `SEC-08`, and `doc/api-design.md §2.1`, all `PUB-01`–`PUB-05` endpoints SHALL allow unauthenticated Guests and all authenticated roles without requiring credentials, SHALL never expose private booking/hold/account fields or SQL/stack internals, and SHALL neutralize SQL injection in `q` and `sort`.

#### Scenario: Guest and all authenticated roles access PUB-01..PUB-05 without injection or private data exposure
- **WHEN** an anonymous caller or an authenticated `customer`, `staff`, `manager`, or `admin` calls `PUB-01`–`PUB-05` (including SQL-like payloads in `q`)
- **THEN** Core returns valid public responses (or `422` for disallowed `sort` values) with allowlisted DTO fields only and zero database/stack error leakage
