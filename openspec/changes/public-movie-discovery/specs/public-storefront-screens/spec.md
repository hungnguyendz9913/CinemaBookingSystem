# Spec Delta

## Purpose

Provides the public movie and showtime discovery storefront screens `SCR-PUB-01` (`/`) and `SCR-PUB-02` (`/movies/:movieId`) plus the `SCR-BKG-01` seat-selection entry route (`/showtimes/:showtimeId/seats`) with search autocomplete, combined filters, responsive UI states, accessibility, and operational-role view-only boundaries per `FR-01`, `FR-02`, `UC-06`, `UF-03`, `BR-56`, `BR-99`, `BR-106`, `doc/screen-specification.md`, `doc/sitemap.md`, and `doc/ui-states.md §14`.

## ADDED Requirements

### Requirement: Visitors can browse, search, filter, sort, and paginate movies on `SCR-PUB-01` (`/`)
Per `FR-01`, `FR-02`, `UC-06`, `UF-03`, `PERF-03`, `PERF-04`, `doc/screen-specification.md` (`SCR-PUB-01`), `doc/ui-states.md §14`, and `M-06`, `SCR-PUB-01` at `/` SHALL render inside `PublicShell` with `PUB-02` autocomplete, URL-synced filters (`cinemaClusterId`, `date`, `format`, `timeSlot`), `sort` selector, pagination (`PUB-01`), and `MovieDiscoveryCard` items with `2:3` lazy fallback posters, genres, and `<= 3` showtime chips (without `durationMinutes`).

#### Scenario: Movie discovery cards render 2:3 lazy posters with fallback and upcoming showtime previews
- **WHEN** `SCR-PUB-01` loads `DiscoveryMovie` items from `PUB-01`
- **THEN** each card renders a `2:3` poster (`loading="lazy"`) with a placeholder fallback when `posterUrl` is `null` or fails to load, displays title, genres (omitting `durationMinutes` and standalone movie-level format pills), and up to 3 upcoming showtime chips (`>= 44×44px`, showing time and format, or a clear empty-schedule note when none exist), and navigates to `/movies/:movieId` preserving `SCR-PUB-01` query string for Back navigation

#### Scenario: Autocomplete queries PUB-02 after >= 2 characters, groups movie suggestions cleanly, supports keyboard navigation, and handles 429 gracefully
- **WHEN** a visitor types into the search combobox (`< 2` vs `>= 2` trimmed characters), navigates suggestions with `ArrowDown`/`ArrowUp`/`Enter`/`Escape`, or triggers `429 RATE_LIMIT_EXCEEDED`
- **THEN** queries shorter than `2` trimmed characters do not call `PUB-02` (while explicit search submission supports `1–100` char `q` on `PUB-01`), valid queries group and deduplicate `PUB-02` responses by `movieId` into movie-focused options (`Phim` badge plus optional matching cinema/time subtext), keyboard or pointer selection navigates to `/movies/:movieId` (`SCR-PUB-02`, preserving `SCR-PUB-01` query string), and `429` shows `COMMON-11` temporary rate-limit feedback with `Retry-After` without clearing the movie list

#### Scenario: Combined filters, sorting, pagination, Mobile Filter Sheet, and COMMON UI states work across viewports
- **WHEN** a visitor updates filters/sort/page (inline on `768px`/`1280px` or via Mobile Filter Sheet `Dialog` at `360px`), encounters empty catalog vs no filter match, experiences a load error, or passes invalid query parameters
- **THEN** initial entry leaves all filters unset (no pre-locked date/timeSlot), time-slot options follow `DB-REV-01` (`05:00–12:00`, `12:00–17:00`, `17:00–22:00`, `22:00–05:00`), URL search parameters stay synchronized (resetting `page=1` on filter/sort/search changes), `COMMON-02` skeletons display while loading, `COMMON-04` distinguishes empty catalog from filter no-match with a `Xóa bộ lọc` recovery action, `COMMON-05` provides `Thử tải lại`, `COMMON-06` reports invalid filter values, and layouts fit `360px`, `768px`, and `1280px` without horizontal overflow

### Requirement: Visitors can inspect movie details and filter showtimes on `SCR-PUB-02` (`/movies/:movieId`)
Per `FR-01`, `FR-02`, `UC-06`, `BR-56`, `BR-106`, `SEC-04`, `doc/screen-specification.md` (`SCR-PUB-02`), `doc/sitemap.md`, `doc/ui-states.md §14`, and `M-06`, `SCR-PUB-02` at `/movies/:movieId` SHALL render `MovieDetail` (`PUB-04`) safely, all `4` showtime filters on Desktop/Tablet (Filter Sheet on Mobile), paginated showtimes (`PUB-05`), `CHECKOUT-07` disabled unavailable showtimes, `COMMON-12` for `404`, and Back navigation preserving `SCR-PUB-01` filters.

#### Scenario: Active movie detail and filtered showtimes render safely with Back filter preservation
- **WHEN** a visitor navigates from `SCR-PUB-01` (with active search/filter query params) to `/movies/:movieId`, optionally toggles long movie descriptions, filters or paginates showtimes by cinema, date, format, time slot, or page, or reloads `/movies/:movieId`
- **THEN** `SCR-PUB-02` renders movie title, `2:3` poster/fallback, genres, `durationMinutes`, and XSS-escaped `description` (collapsing long descriptions over `280` chars or `4` lines behind an accessible `Xem thêm` / `Thu gọn` toggle, without uncontracted release-date or age-rating placeholders), groups `PUB-05` showtimes by cinema-local Date (`DD/MM/YYYY`) and Cinema Cluster — Room (`Format`) with pagination and filter clearing, preserves the `SCR-PUB-01` query string across `SCR-PUB-02` filter interactions and tab reloads (`location.state` + `sessionStorage` fallback), and clicking `Quay lại danh sách` returns to `/` with the previous `SCR-PUB-01` query string intact

#### Scenario: Missing or archived movie displays COMMON-12 and non-bookable showtimes display CHECKOUT-07
- **WHEN** `/movies/:movieId` receives `404 RESOURCE_NOT_FOUND` or loads showtimes with `bookable: false`
- **THEN** `404` renders the `COMMON-12` recovery state with a link back to `/`, and `bookable: false` showtimes render as disabled non-navigable controls labeled clearly (`Quá giờ` / `Ngừng mở bán`) per `CHECKOUT-07`

### Requirement: Seat-selection navigation respects showtime identifier and operational role boundaries (`UF-03`, `M-07`)
Per `UF-03`, `BR-99`, `doc/screen-specification.md` (`SCR-PUB-01`, `SCR-PUB-02`, `SCR-BKG-01`), `doc/sitemap.md §2`, and `M-07`, selecting a `bookable: true` showtime SHALL navigate Guest and Customer users to `/showtimes/:showtimeId/seats` (`SCR-BKG-01` placeholder showing `showtimeId`), while `staff`, `manager`, and `admin` users SHALL see a read-only banner without active seat-booking CTAs.

#### Scenario: Guest or Customer navigates to seat selection while operational roles stay read-only
- **WHEN** a Guest or Customer clicks a `bookable: true` showtime on `SCR-PUB-01` or `SCR-PUB-02` versus when an authenticated `staff`, `manager`, or `admin` views those screens
- **THEN** Guest and Customer navigate to `/showtimes/:showtimeId/seats` with the exact `showtimeId` (and operational roles attempting direct navigation to `/showtimes/:showtimeId/seats` are blocked by the route guard), while on `SCR-PUB-01`/`SCR-PUB-02` operational roles see the read-only banner, view-only card CTA wording (`Xem chi tiết`, no booking wording), and no active booking CTA
