# Spec Delta

## Purpose

Provides Admin-only movie genre listing, search, and creation (`ADM-11`, `ADM-12`) along with `SCR-ADM-06` (`/admin/genres`) under `FR-12`, `UC-17`, `BR-105`, and `DEC-01`.

## ADDED Requirements

### Requirement: Admin can list and search configured genres (`ADM-11`)
Per `FR-12`, `UC-17`, `BR-105`, `DEC-01`, `SEC-04`, `SEC-06`, `SEC-08`, `PERF-01`, and `doc/api-design.md §§5.1–5.2` (`ADM-11`), Core SHALL expose `GET /api/v1/admin/genres` returning `Cache-Control: no-store` and `200 Page<Genre>` (`{ id, name }`). Results sort by `name ASC, id ASC` when `q` is omitted, or match accent-insensitively via FTS/substring ranked by relevance when `q` is present, with `pageSize <= 100`.

#### Scenario: Listing and searching genres returns sorted or ranked allowlisted pages
- **WHEN** an authenticated `admin` calls `GET /api/v1/admin/genres?q=hanh%20dong` or `GET /api/v1/admin/genres?q=dra`
- **THEN** Core returns `200 OK` with `Cache-Control: no-store`, matching `Genre` items (`{ id, name }`) matched accent- and case-insensitively and ordered by relevance (`name ASC, id ASC` tie-breaker), or an empty `items` array when none match

#### Scenario: Invalid genre query parameters fail with 422
- **WHEN** an authenticated `admin` passes `pageSize=101`, an empty/whitespace-only or `> 100` character `q`, or an unknown query parameter
- **THEN** Core rejects the request with `422 VALIDATION_ERROR` and field `details`

### Requirement: Admin can create genres with output normalization and case-insensitive uniqueness (`ADM-12`)
Per `FR-12`, `UC-17`, `BR-105`, `DEC-01`, `SEC-04`, `SEC-06`, `SEC-08`, `doc/api-design.md §5.2` (`ADM-12`), and updated `M-03`, Core SHALL expose `POST /api/v1/admin/genres` rejecting unknown fields, non-JSON `Content-Type` (`400`), oversized bodies (`413`), and symbols-only names (`422`). Core MUST normalize `name` (NFC, space/punctuation cleanup, Vietnamese Sentence case preserving acronyms), enforce `uq_genres_lower_name`, and return `201` or `409`.

#### Scenario: Creating a valid genre persists normalized output
- **WHEN** an authenticated `admin` sends `POST /api/v1/admin/genres` with `{ "name": " , khoa   học VIỄN TƯỞNG - " }` or `{ "name": "  Sci-Fi  " }`
- **THEN** Core returns `201 Created` with `Cache-Control: no-store` and normalized `{ "id": "<uuid>", "name": "Khoa học viễn tưởng" }` or `{ "id": "<uuid>", "name": "Sci-Fi" }`

#### Scenario: Duplicate genre name fails with 409 including case differences and races
- **WHEN** an authenticated `admin` submits `"drama"` after `"Drama"` exists, or two concurrent requests create `"Drama"` simultaneously
- **THEN** exactly one creation succeeds (`201`) and the duplicate/competing request fails with `409 CONFLICT`

#### Scenario: Invalid genre payload or XSS string is validated safely
- **WHEN** an authenticated `admin` submits an empty/whitespace-only name, a name exceeding `100` characters, or an unknown field, OR submits `<script>alert(1)</script>` as a valid-length string
- **THEN** invalid shapes return `422 VALIDATION_ERROR`, while valid-length strings are stored literally without HTML/script execution (`SEC-04`)

### Requirement: Genre endpoints enforce Admin-only authorization (`SEC-03`)
Per `SEC-03`, `BR-70`, `doc/api-design.md §2.1`, and `doc/system-architecture.md §8.4`, Core SHALL require a valid access token and `admin` role on `ADM-11` and `ADM-12`.

#### Scenario: Unauthenticated or non-admin callers are denied
- **WHEN** an unauthenticated caller or an authenticated `customer`, `staff`, or `manager` calls `GET /api/v1/admin/genres` or `POST /api/v1/admin/genres`
- **THEN** unauthenticated callers receive `401 AUTH_UNAUTHORIZED` and non-admin callers receive `403 AUTH_FORBIDDEN`

### Requirement: SCR-ADM-06 provides accessible Vietnamese genre list and entry UI
Per `FR-12`, `UC-17`, `BR-105`, `UI-01`–`UI-06`, `doc/screen-specification.md` (`SCR-ADM-06`), `doc/sitemap.md §4`, `doc/ui-states.md`, and `doc/wireframes.md` (`adm-06-genres.svg`), `apps/web` SHALL render `SCR-ADM-06` at `/admin/genres` inside `OpsAdminShell` with `10`-item URL-synced pagination, `3` search suggestions, normalized-output preview, `409`/`422` field errors, empty/error states, `360`/`768`/`1280 px` layouts, and no edit/delete controls.

#### Scenario: GenreForm validates locally, previews normalized output, maps 409/422 server errors, and resets on success
- **WHEN** an Admin types unnormalized text or submits invalid empty/symbols-only/`> 100` input, encounters a `409 CONFLICT` duplicate response, or submits a new valid genre
- **THEN** a live preview shows the normalized output when changed, client validation blocks invalid submits before network calls, server `409`/`422` feedback renders adjacent to the `name` input while disabling duplicate clicks during submission, and successful creation resets the form, shows Vietnamese confirmation, and refreshes the list

#### Scenario: GenreList distinguishes loading, empty, filtered no-match, and load failure states
- **WHEN** `SCR-ADM-06` is loading, has zero total genres, has zero matches for `q`, or fails to fetch
- **THEN** it displays a skeleton while loading, distinct guidance for initial empty vs filtered no-match (`COMMON-04`), and a persistent error state with Retry action on failure (`COMMON-05`)
