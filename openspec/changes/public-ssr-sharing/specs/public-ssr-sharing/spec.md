# Spec Delta

## Purpose

Provides stateless, read-only Server-Side Rendered (SSR) public sharing HTML pages (`/share/movies/:id` and `/share/showtimes/:id`) served directly by `Core` using a shared EJS layout, strict public DTO allowlist, HTML escaping, route-specific Open Graph and canonical metadata, public visibility enforcement, and deep links into the React CSR SPA per `ARC-01`, `ARC-07`, `SEC-04`, `SEC-08`, `BR-56`, `BR-106`, `AD-09`, and `doc/system-architecture.md §§3.3, 10.2`.

## ADDED Requirements

### Requirement: Public movie sharing page renders via SSR with Open Graph metadata and CSR deep link
Per `ARC-01`, `ARC-07`, `BR-106`, `AD-09`, and `doc/system-architecture.md §3.3`, `Core` SHALL expose `GET /share/movies/:id` returning `200 OK` with `Content-Type: text/html; charset=utf-8` for active (`is_active = true`) movies, rendering poster (or accessible fallback), title, description, genres, duration, route-specific Open Graph tags, canonical URL, and a deep link to `/movies/:id` in the React CSR SPA without requiring client-side JavaScript.

#### Scenario: Active movie renders complete read-only SSR HTML without client-side JavaScript
- **WHEN** a browser with JavaScript disabled or a social media crawler requests `GET /share/movies/:id` for an active movie
- **THEN** `Core` returns `200 OK` with `Content-Type: text/html; charset=utf-8`, `Cache-Control: public, max-age=60, stale-while-revalidate=300`, zero `<script>` tags, the movie title, poster (or accessible fallback when absent), description, genres, duration, and a CTA link pointing to `/movies/:id`

#### Scenario: Active movie emits route-specific Open Graph and canonical metadata
- **WHEN** a social media crawler requests `GET /share/movies/:id` for an active movie
- **THEN** the HTML `<head>` includes `<link rel="canonical" href="<APP_ORIGIN>/share/movies/<id>">`, `og:type`, `og:title`, `og:description`, `og:url` matching the canonical URL, `og:locale` set to `vi_VN`, and `og:image` only when the movie has a valid `https:` poster URL

### Requirement: Public showtime sharing page renders via SSR with Vietnam-local schedule, Open Graph metadata, and eligibility-aware CSR deep link
Per `ARC-01`, `ARC-07`, `BR-56`, `BR-106`, `AD-09`, `SCR-PUB-02`, and `doc/system-architecture.md §3.3`, `Core` SHALL expose `GET /share/showtimes/:id` returning `200 OK` HTML (`text/html; charset=utf-8`) for publicly visible showtimes, rendering movie title/poster, public cinema and room, `Asia/Ho_Chi_Minh` date/time, format, route-specific Open Graph and canonical tags, and eligibility-aware CSR deep links without client-side JavaScript.

#### Scenario: Bookable public showtime links directly to CSR seat selection and movie detail
- **WHEN** a visitor or crawler requests `GET /share/showtimes/:id` for a publicly visible showtime whose status is `on_sale` and `scheduled_start > clock_timestamp()`
- **THEN** `Core` returns `200 OK` HTML with `Cache-Control: public, max-age=60, stale-while-revalidate=300`, zero `<script>` tags, movie title/poster, public cinema cluster and room name, date/time formatted in `Asia/Ho_Chi_Minh`, uppercase format (`2D`/`3D`/`IMAX`), route-specific `og:*` and canonical tags pointing to `<APP_ORIGIN>/share/showtimes/<id>`, a primary CTA linking to `/showtimes/:id/seats`, and a secondary link to `/movies/:movieId`

#### Scenario: Non-bookable visible showtime displays unavailable status and links only to movie detail
- **WHEN** a visitor or crawler requests `GET /share/showtimes/:id` for a publicly visible showtime that is `started`, `completed`, or `on_sale` past `scheduled_start`
- **THEN** `Core` returns `200 OK` HTML clearly labelling the showtime as unavailable for booking and providing a link to `/movies/:movieId` without rendering a direct booking CTA to `/showtimes/:id/seats`

### Requirement: Missing, malformed, or non-public movies and showtimes return 404 HTML
Per `BR-56`, `BR-106`, `SEC-04`, and `SEC-08`, `Core` SHALL return HTTP `404 Not Found` with `Content-Type: text/html; charset=utf-8` and `Cache-Control: no-store` for invalid UUIDs, unknown IDs, archived movies, `draft` showtimes, showtimes belonging to inactive movies/rooms/clusters, or unknown subpaths under `/share/*`.

#### Scenario: Archived movie, draft showtime, inactive venue showtime, or missing/malformed ID returns 404 HTML
- **WHEN** a caller requests `GET /share/movies/:id` for a malformed ID, missing UUID, or archived movie (`is_active = false`), or requests `GET /share/showtimes/:id` for a malformed ID, missing UUID, `draft` showtime, or showtime tied to an archived movie, inactive room, or inactive cinema cluster
- **THEN** `Core` returns `404 Not Found` with `Content-Type: text/html; charset=utf-8`, `Cache-Control: no-store`, a read-only Vietnamese not-found page linking back to `/`, and no internal status or database details

### Requirement: SSR sharing routes enforce XSS escaping, strict public DTO allowlisting, statelessness, and strict CSP
Per `SEC-04`, `SEC-08`, and `doc/system-architecture.md §§3.3, 8.2`, `Core` SHALL validate route parameters, pass data through a strict public DTO allowlist before rendering, HTML-escape all dynamic catalog values in body and attribute contexts, ignore authentication cookies and `Authorization` headers, and emit a `Content-Security-Policy` blocking script execution on `/share/*`.

#### Scenario: Untrusted HTML or script payloads in catalog fields are safely escaped
- **WHEN** a published movie or showtime contains `<script>alert(1)</script>` or attribute-breaking payloads such as `"><img src=x onerror=alert(1)>` in title, description, genre, cinema name, or room name
- **THEN** `Core` escapes all dynamic values in both the HTML body and `<meta content="...">` attributes, emits zero raw `<script>` tags or unescaped event handlers, and includes `Content-Security-Policy` with `script-src 'none'`

#### Scenario: Authenticated headers or cookies never leak private, personal, or booking data into SSR HTML
- **WHEN** a caller requests `GET /share/movies/:id` or `GET /share/showtimes/:id` while sending `Cookie` or `Authorization: Bearer ...` headers, and bookings, seat holds, or user accounts exist in the database
- **THEN** `Core` renders the exact same allowlisted public catalog HTML without reading session credentials and without exposing any PII, booking codes, ticket records, seat holds, or internal flags
