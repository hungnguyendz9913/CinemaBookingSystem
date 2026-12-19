# Spec Delta

## Purpose

Provides Admin-only movie catalog management APIs (`ADM-13`–`ADM-16`) and screens (`SCR-ADM-07` at `/admin/movies` and `SCR-ADM-08` at `/admin/movies/new`, `/admin/movies/:movieId/edit`) under `FR-12`, `UC-17`, `BR-106`, `BR-107`, and `DEC-06`.

## ADDED Requirements

### Requirement: Admin can list, search, and filter movies (`ADM-13`)
Per `FR-12`, `UC-17`, `BR-106`, `PERF-01`, `SEC-04`, `SEC-06`, `SEC-08`, and `doc/api-design.md §§5.1–5.2` (`ADM-13`), Core SHALL expose `GET /api/v1/admin/movies` returning `Cache-Control: no-store` and `200 Page<AdminMovie>` with batched genres (zero N+1), sorted by `title ASC, id ASC` (or relevance-ranked accent-insensitive FTS/substring when `q` is given), supporting `q`, `genreId`, and `status` (`422` on invalid bounds/params).

#### Scenario: Filtering, searching, and pagination return ranked or deterministic sorted movies without N+1 queries
- **WHEN** an authenticated `admin` requests `GET /api/v1/admin/movies` with combinations of `q` (including accent-folded Vietnamese tokens), `genreId`, `status`, `page`, and `pageSize`
- **THEN** Core returns `200 OK` with matching `AdminMovie` items ordered by relevance when `q` is present or `title ASC, id ASC` when `q` is omitted, expanded `genres` arrays, and both `active`/`archived` records when `status` is omitted

#### Scenario: Unsupported filter, invalid UUID, or invalid sort fails with 422
- **WHEN** an authenticated `admin` passes a non-UUID `genreId`, `status=deleted`, `sort=title`, or `pageSize=101`
- **THEN** Core returns `422 VALIDATION_ERROR`

### Requirement: Admin can create and read movies with strict validation (`ADM-14`, `ADM-15`)
Per `FR-12`, `UC-17`, `BR-105`–`BR-107`, `SEC-04`, `SEC-08`, `doc/api-design.md §5.2`, `doc/system-architecture.md §9.2`, and `M-04`/`M-05`/`M-07`, Core SHALL expose `POST /api/v1/admin/movies` (`201`, `status: "active"`) and `GET /api/v1/admin/movies/{movieId}` (`200 AdminMovie` without `genreIds`, or `404`). Inputs MUST validate trimmed `title` (`1`–`255`), non-empty trimmed `description`, int32 `durationMinutes > 0`, unique existing `genreIds`, and strict Cloudinary `posterUrl`.

#### Scenario: Creating a movie with valid metadata, genreIds, and poster URL succeeds
- **WHEN** an authenticated `admin` posts valid `MovieCreate` (including `genreIds: []` or existing genre UUIDs, and either `null`, omitted, or an approved Cloudinary URL)
- **THEN** Core creates the movie (`is_active = TRUE`) and `movie_genres` rows transactionally and returns `201 AdminMovie`

#### Scenario: Invalid movie fields, nonexistent/duplicate genreIds, or unapproved poster URLs fail with 422
- **WHEN** an authenticated `admin` submits empty/`> 255` `title`, whitespace-only `description`, `durationMinutes <= 0` or `> 2147483647` or non-integer, duplicate/missing `genreIds`, unknown JSON fields, or a poster URL using `http://`, another host/cloud name, transformation segments, missing `v<digits>`, query/fragment, or `> 500` chars
- **THEN** Core rejects the request with `422 VALIDATION_ERROR` and field `details`

#### Scenario: Reading movie detail returns archived or active records and 404 when absent
- **WHEN** an authenticated `admin` requests `GET /api/v1/admin/movies/{movieId}` for an active, archived, or nonexistent movie
- **THEN** Core returns `200 AdminMovie` (including `genres[]` and `status`, without `genreIds`) for existing records and `404 RESOURCE_NOT_FOUND` for missing records

### Requirement: Admin can update, archive, and restore movies while preserving historical references (`ADM-16`)
Per `FR-12`, `UC-17`, `BR-106`–`107`, `DEC-06`, `doc/api-design.md §5.2`, `doc/system-architecture.md §4.3`, and `M-02`/`M-06`/`M-10`, Core SHALL expose `PATCH /api/v1/admin/movies/{movieId}` rejecting `{}` (`422`), preserving omitted fields, clearing `posterUrl` on `null`, replacing `movie_genres` atomically, enforcing `ON DELETE RESTRICT`, locking the movie row before live-showtime checks (`409 CATALOG_IN_USE`), and treating repeated states as `200`.

#### Scenario: Partial movie patch updates provided fields, clears posterUrl, and replaces genres
- **WHEN** an authenticated `admin` sends `PATCH /api/v1/admin/movies/{movieId}` with `{ "posterUrl": null }` or updated `durationMinutes`/`genreIds`
- **THEN** omitted fields remain unchanged, `posterUrl` becomes `null`, `movie_genres` matches the new `genreIds`, and Core returns `200 AdminMovie`

#### Scenario: Idempotent archive or restore returns 200 OK
- **WHEN** an authenticated `admin` patches `{ "status": "archived" }` on an already archived movie or `{ "status": "active" }` on an already active movie
- **THEN** Core returns `200 AdminMovie` with the unchanged status without raising `409 CATALOG_IN_USE`

#### Scenario: Archiving a movie with live showtimes fails with 409 CATALOG_IN_USE while draft or completed allow archiving
- **WHEN** an authenticated `admin` patches `{ "status": "archived" }` on an active movie referenced by an `on_sale` or `started` showtime, OR on an active movie referenced only by `draft` or `completed` showtimes
- **THEN** `on_sale`/`started` references fail with `409 CATALOG_IN_USE` and leave `movies.is_active = TRUE` (including under concurrent `open_sales` vs `archive` lock serialization), while `draft`/`completed`-only references archive to `200 AdminMovie` (`status: "archived"`) without deleting showtimes

#### Scenario: Historical references and ON DELETE RESTRICT are preserved
- **WHEN** a movie is archived or a direct database delete is attempted on `movies` or `genres` referenced by `movie_genres` or `showtimes`
- **THEN** archiving keeps `movies`, `movie_genres`, and `showtimes` rows readable via Admin APIs, and database FK constraints (`fk_movie_genres_movie`, `fk_movie_genres_genre`, and `showtimes.movie_id` FK) block row deletion (`ON DELETE RESTRICT`)

### Requirement: Movie endpoints enforce Admin-only authorization (`SEC-03`)
Per `SEC-03`, `BR-70`, and `doc/api-design.md §2.1`, Core SHALL require a valid access token and `admin` role on `ADM-13`–`ADM-16`.

#### Scenario: Unauthenticated or non-admin callers are denied on all movie admin routes
- **WHEN** an unauthenticated caller or an authenticated `customer`, `staff`, or `manager` calls `ADM-13`, `ADM-14`, `ADM-15`, or `ADM-16`
- **THEN** unauthenticated callers receive `401 AUTH_UNAUTHORIZED` and non-admin callers receive `403 AUTH_FORBIDDEN`

### Requirement: SCR-ADM-07 and SCR-ADM-08 provide movie catalog list, editor, poster preview, and DEC-06 archive controls
Per `FR-12`, `UC-17`, `BR-105`–`107`, `DEC-06`, `PERF-03`–`04`, `UI-01`–`06`, `doc/screen-specification.md`, `doc/sitemap.md §4`, `doc/ui-states.md`, `doc/ui-prototype.md`, and `M-04`/`M-05`/`M-07`–`M-10`, `apps/web` SHALL render `SCR-ADM-07` (`/admin/movies`, `CatalogStatus` wording, status filter, no Delete button) and `SCR-ADM-08` (`/admin/movies/new`, `/admin/movies/:movieId/edit`) inside `OpsAdminShell` as lazy chunks (`<= 250 KB` gzip initial bundle).

#### Scenario: SCR-ADM-07 lists movies with 10-item URL-synced search/filters, suggestions, 2:3 lazy posters, and state differentiation
- **WHEN** an Admin views `/admin/movies`
- **THEN** `DataTable` renders `2:3` `loading="lazy"` poster thumbnails with fallback placeholders, separate title and badge-based genre columns, duration, text+color status badges, `10`-item URL-synced `q`/`genreId`/`status`/`page` controls, icon-only search trigger with `3` debounced title suggestions, and distinct loading, initial-empty, filtered no-match (`COMMON-04`), and retryable error (`COMMON-05`) states

#### Scenario: SCR-ADM-08 validates inputs, previews 2:3 posters, maps 422 errors, and handles unsaved/timeout states
- **WHEN** an Admin creates or edits a movie in `SCR-ADM-08`
- **THEN** edit mode prefills `genreIds` from `movie.genres.map((g) => g.id)` (`M-05`), `MovieForm` enforces shared Zod rules (including non-empty trimmed `description` `M-04` and strict Cloudinary URL `M-07`), `PosterPreview` displays a `2:3` image or fallback placeholder on empty/`onError`, server `422` `details` map to fields while preserving inputs (`COMMON-06`), dirty navigation prompts confirmation (`COMMON-09`), unknown outcomes enter `COMMON-13` without blind retry, missing IDs render `COMMON-12`, and a `BR-107` duration notice is shown

#### Scenario: SCR-ADM-08 archive/restore flow confirms intent and surfaces 409 CATALOG_IN_USE
- **WHEN** an Admin clicks Lưu trữ or Khôi phục in edit mode
- **THEN** a confirmation `Dialog` (`COMMON-09`) explains catalog impact before calling `PATCH`, canceling triggers no mutation, `409 CATALOG_IN_USE` displays a Vietnamese `OPERATIONS-03` conflict `Alert` and refetches while keeping the movie `active`, and success updates the badge and refreshes list/detail caches
