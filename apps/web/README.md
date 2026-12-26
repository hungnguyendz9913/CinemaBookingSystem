# Web Application (`apps/web`)

Client-rendered (`CSR`) React 19 SPA for **Cinema Booking System** built with Vite 8, React Router 8 Data Router (`createBrowserRouter`), TanStack Query 5, React Hook Form + Zod 4 (`@cinema-booking-system/shared`), Tailwind CSS 4, and locally owned `shadcn/ui` primitives.

## Customer account (#37)

Customer routes include /account/profile, /account/confirm-email and /account/bookings. Confirmation links carry a single proof in the URL fragment. The SPA removes the fragment and keeps the proof only in memory through sign-in. History opens the authorized #44 owner detail route (BKG-12) and preserves filters on return. Run pnpm run test:unit here and pnpm run test:e2e at the workspace root.

## Key Architecture & Security Invariants

- **Light-mode design tokens (`doc/design-system.md`):** Surface `#F8FAFC`, card `#FFFFFF`, primary `#B91C1C`, primary hover `#991B1B`, essential control border `#64748B`, visible keyboard focus ring `#1D4ED8`, `>= 44 × 44 px` touch targets, Vietnamese copy with full diacritics (`ARC-07`).
- **Memory-only JWT & cookie refresh (`SEC-01`, `SEC-02`, `SEC-05`):**
  - Access JWTs live exclusively in React RAM (`AuthSessionContext`) — never in `localStorage`, `sessionStorage`, or URL parameters.
  - Refresh tokens are sent via `HttpOnly` `SameSite=Strict` cookies to same-origin `/api/v1/auth/*` (proxied through `apps/web/nginx.conf`).
  - Concurrent refreshes serialize via in-tab `single-flight` + cross-tab Web Locks (`navigator.locks`) and `BroadcastChannel`.
  - Logout and session revocation immediately wipe in-memory tokens and clear TanStack Query private cache.
- **BR-98 / DEC-03 Auth Flows:**
  - `/sign-in` (`SCR-AUTH-01`): role-free sign-in, open-redirect sanitizer, `AUTH-06` and `COMMON-11` feedback.
  - `/register` (`SCR-AUTH-02`): `fullName` + `email` only (no password field), generic `AUTH-02` feedback, and 60-second resend cooldown.
  - `/verify-email` (`SCR-AUTH-03`): reads `#token=` from URL fragment into RAM, immediately strips fragment from URL/history, performs zero mutations on GET, preserves token on `422` validation retry, and transitions to `AUTH-04` without auto-login.
- **Google Sign-in & Explicit Customer Linking (`EXT-04`, `BR-104`):**
  - Runtime availability probe `GET /api/v1/auth/google/config` (`OAU-00`) controls visibility of `Tiếp tục với Google` on `/sign-in` and `/register` without build-time `VITE_*` flags or secrets.
  - `/auth/google/callback` (served via `apps/web/nginx.conf` with `Cache-Control: no-store` and `Referrer-Policy: no-referrer`) immediately strips `?code`/`?state`/`?error` via `history.replaceState` before posting `OAU-03`, submits once under React 19 StrictMode after auth bootstrap settles, coordinates cross-tab sign-in via `BroadcastChannel` with empty Web Storage, and renders safe Vietnamese recovery guidance for cancellation, ineligible/email collisions, and link conflicts.
  - `/account/profile` (`SCR-ACC-01`) renders the `Tài khoản Google` status card (`Đã liên kết Google` + ICT timestamp / `Chưa liên kết Google`) and an inline current-password confirmation form (`Liên kết Google`, integrated with `COMMON-09` unsaved-edit guard and hidden when Google-only, already linked, or disabled).
- **Role-scoped shells & `SCR-SYS-01`:**
  - `PublicShell` (`360`/`768`/`1280 px`) adapts navigation for Guest (`Phim`, `Tra cứu vé`, `Đăng nhập`) vs Customer (`Phim`, `Hồ sơ`, `Lịch sử vé`, `Đăng xuất`).
  - `OpsAdminShell` (`768`/`1280 px`) scopes sidebar entries strictly to Staff (1 item), Manager (3 items), and Admin (9 items, zero check-in links).
  - `SCR-SYS-01` handles `/forbidden`, unmatched `*`, `AUTH-10` loop prevention, and route error boundaries without leaking stack traces.
- **Public Movie & Showtime Discovery (`FR-01`, `FR-02`, `UC-06`, `UF-03`, `BR-56`, `BR-99`, `BR-106`, `M-06`, `M-07`):**
  - `src/lib/public-http.js`: unauthenticated `publicRequestJson` (`credentials: "omit"`, `cache: "no-store"`, zero Bearer/refresh side effects) capturing `Retry-After` on `429`.
  - `/` (`SCR-PUB-01`, `src/pages/home-page.jsx`): URL-synced discovery homepage inside `PublicShell` featuring `DiscoverySearchAutocomplete` (`PUB-02` debounced `>= 2` chars, keyboard combobox, `COMMON-11` rate-limit alert without clearing movies), `DiscoveryFilterBar` (`Rạp`, unset `Ngày`, `Định dạng`, `DB-REV-01` `Khung giờ`, `Sắp xếp`, Mobile Filter Sheet `Dialog`), `MovieDiscoveryCard` (`2:3` lazy `PosterImage` fallback, genres, `<= 3` upcoming showtime chips `>= 44×44px`), `COMMON-02`/`04`/`05`/`06` states, and `Pagination`.
  - `/movies/:movieId` (`SCR-PUB-02`, `src/pages/movie-detail-page.jsx`): lazy-loaded movie details (`PUB-04`, XSS-safe description, `COMMON-12` for `404`), preserved Back navigation (`state.fromSearch`), and filtered `PUB-05` showtime schedule grouped by cinema-local Date (`DD/MM/YYYY`) → Cluster — Room (`Format`) with `CHECKOUT-07` disabled unavailable showtimes and view-only mode for `staff`/`manager`/`admin`.
  - `/showtimes/:showtimeId/seats` (`SCR-BKG-01` placeholder, `src/pages/seat-selection-placeholder-page.jsx`): lazy route guarded by `PublicBookingRoute` (Guest & Customer permitted, operational roles redirected to `/forbidden`) rendering the URL `showtimeId`.
- **Admin Movie Catalog (`FR-12`, `UC-17`, `BR-105`–`BR-107`, `DEC-01`, `DEC-06`):**
  - `/admin/genres` (`SCR-ADM-06`): URL-synced genre search/pagination and inline entry form (`1–100` chars, case-insensitive `409 CONFLICT` feedback, no edit/delete per `BR-105`).
  - `/admin/movies` (`SCR-ADM-07`): URL-synced search/genre/status filters (`active`/`archived`), `2:3` lazy poster thumbnails with fallback, status badges, no Delete buttons.
  - `/admin/movies/new` & `/admin/movies/:movieId/edit` (`SCR-ADM-08`): shared Zod validation (`description` non-empty, `BR-107` duration notice, `2:3` poster preview with strict Cloudinary URL format), direct signed Cloudinary poster upload (`JPG`/`PNG`/`WebP`, `≤ 10 MB`, `ADM-16B` signature into `cinema/posters` at `800 × 1200` px with upload progress, cancellation, and error recovery while preserving manual URL editing/clearing), existing-genre multi-select, and `DEC-06` archive/restore confirmation dialog handling `409 CATALOG_IN_USE` (`OPERATIONS-03`).
- **Admin Pricing & Concession Combo Management (`FR-13`, `UC-01`, `UC-18`, `BR-18`–`BR-24`, `BR-81`–`BR-84`, `BR-106`, `BR-108`):**
  - `/admin/prices` (`SCR-ADM-09`): URL-synced price-table search/filters/pagination, `OPERATIONS-03` equal-priority conflict warnings, non-overlapping `768px` tablet table + `< 768px` mobile cards, and decoupled showtime pricing resolution preview (`OPS-01` + `ADM-17`).
  - `/admin/prices/new` & `/admin/prices/:priceTableId/edit` (`SCR-ADM-10`): shared Zod validation, `ADM-01` cluster options, VND previews, `BR-24`/`BR-84` snapshot preservation notice, `COMMON-09` unsaved navigation guard, `COMMON-13` uncertain-save reconciliation, and post-save preview.
  - `/admin/combos` (`SCR-ADM-11`): URL-synced combo search/status filter/pagination, preserved list context, create/edit navigation (`Sửa` only; archive/restore lives exclusively on `SCR-ADM-12`), `< 768px` mobile cards, and zero hard-delete controls.
  - `/admin/combos/new` & `/admin/combos/:comboId/edit` (`SCR-ADM-12`): combo editor with VND preview, optional description (`null` when blank), `BR-108` archive confirmation dialog & restore controls for saved combos, `COMMON-08` server synchronization, `COMMON-09` unsaved guard, and `COMMON-13` uncertain-mutation lock + server reconciliation.
- **Business Reports & Statistics (`FR-18`, `UC-23`, `BR-89`–`BR-90`, `BR-92`, `BR-94`–`BR-97`, `BR-106`, `DEC-08`, `UI-04`, `PERF-01`):**
  - `/operations/reports` (`SCR-OPS-07`, `src/features/reports/`): lazy-loaded operational reporting screen inside `OpsAdminShell` with a dedicated lazy-loaded Recharts chart chunk (`reports-chart.jsx`), paired with an equivalent accessible paginated data table (`UI-04`).
  - Enforces Manager single-cluster locked scope (`Theo phim`, `Theo ngày chiếu`) vs Admin system-wide filter & grouping (`Cụm rạp & phim`, `Theo phim`, `Theo cụm rạp`, `Theo ngày chiếu`), paginated `OPS-13` filter options with on-demand loading (`PERF-01`), lowercase UUID URL normalization with clearable fallback options, `COMMON-03`/`05`/`11` refreshing/stale-options and `429 Retry-After` feedback, automatic out-of-range page reconciliation, explicit `Asia/Ho_Chi_Minh` local period & `BR-94`–`BR-97` metric definitions, all 6 KPI figures (net/gross revenue, completed/pending cancellation refunds, net tickets sold, physical-seat occupancy), `REPORT-01` stale-label `aria-busy` recalculation, `REPORT-03` zero-capacity `—` vs positive-capacity `0%`, `REPORT-04` inline reversed-date validation and retryable error recovery without fabricating zeros, and automatic cache clearing on sign-out (`SEC-02`/`SEC-08`).

## Environment Variables (`ARC-06`)

Only public `VITE_*` variables are read by the browser bundle; server secrets are strictly forbidden and verified by `pnpm --filter ./apps/web run check:bundle`.

| Variable | Default | Purpose |
| --- | --- | --- |
| `VITE_API_BASE_URL` | `/api/v1` | Base path for Core API requests via same-origin proxy |
| `VITE_CLOUDINARY_CLOUD_NAME` | `local-dev-cinema` | Public Cloudinary cloud name compiled into the SPA at build time for client poster URL validation & direct upload verification (must match Core's runtime `CLOUDINARY_CLOUD_NAME`) |

## Scripts

```bash
pnpm --filter ./apps/web run lint
pnpm --filter ./apps/web run typecheck
pnpm --filter ./apps/web run test:unit
pnpm --filter ./apps/web run build
pnpm --filter ./apps/web run check:bundle
```
