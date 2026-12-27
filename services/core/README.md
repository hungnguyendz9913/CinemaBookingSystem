# Core Service (`services/core`)

Primary public backend service for authentication, session lifecycle, RBAC/single-cluster authorization, and transactional outbox relay in the Cinema Booking System (`AD-01`, `AD-03`, `AD-04`, `AD-06`, `AD-07`, `OPS-03`).

## Responsibilities

- **Customer account (#37)** — Authenticated Customer only, private responses with `Cache-Control: no-store`.
  - `GET/PATCH /api/v1/account/profile` reads and edits the account name and optional phone. Historical contact snapshots are unchanged.
  - `GET /api/v1/account/bookings` returns owned bookings with status, date range and pagination.
  - `POST /api/v1/account/email-changes` verifies the current password and queues two independent links. `POST /api/v1/account/email-changes/confirm` accepts one proof per mailbox. Completion revokes sessions and other credential proofs atomically and queues notices through the shared #43 worker.
  - With `DEMO_SEED_ENABLED=true` outside production, the history seed creates one valid and one cancelled ticket. Reruns fill missing demo tickets without replacing existing QR tokens or sending mail.
  - The last demo seed fills missing seats for upcoming demo showtimes from their pinned layouts. Reruns keep held and booked seats and administrator edits to seeded cinemas and rooms.
  - Migration 202612250002 adds `email_change_requests` after booking cancellation replays. Core scrubs expired requests every minute and retains closed metadata for 24 hours. Run `pnpm run test:integration core` at the repository root for rollback, seed and account tests.
- **Public Auth API (`/api/v1/auth/*`):**
  - `POST /api/v1/auth/register` — Guest-to-Customer registration without password (`DEC-03`, `BR-98`), non-enumerating `202` guidance, shared HMAC email cooldown (`60s`) & hourly (`5/h`) rate limits plus durable PostgreSQL `account_tokens.created_at` guard.
  - `POST /api/v1/auth/resend-verification` — Replaces unused 24-hour verification proof and atomically cancels/scrubs prior pending outbox jobs (`status = 'failed_terminal'`, `last_error = 'superseded'`).
  - `POST /api/v1/auth/verify-email` — Atomically validates and consumes single-use verification proof, enforces `8–72` UTF-8 byte password rules without matching email/fullName, and activates account without auto-login.
  - `POST /api/v1/auth/login` — Timing-consistent `bcrypt` verification (dummy hash parity), locked account disclosure (`403 AUTH_ACCOUNT_LOCKED`) strictly after password match, `15m` HS256 access JWT + allowlisted `user` DTO, and single-use `HttpOnly` `SameSite=Strict` `Path=/api/v1/auth` `refresh_token` cookie.
  - `POST /api/v1/auth/refresh` — Enforces `Origin` (or `Referer` only when `Origin` is absent, `403 AUTH_ORIGIN_FORBIDDEN`), validates live account status (`BR-101`), and performs atomic single-use conditional `UPDATE` rotation with zero server-side grace window; replaying rotated/revoked tokens revokes the entire `family_id` (`401 AUTH_TOKEN_REUSED`).
  - `POST /api/v1/auth/logout` — Enforces `Origin`/`Referer` allowlist, revokes active tokens in the cookie's `family_id` (`revoked_reason = 'logout'`), clears `refresh_token` (`Max-Age=0`), and returns `204 No Content`.
- **Customer Google OAuth Sign-in & Explicit Linking (`/api/v1/auth/google/*`, `OAU-00`–`OAU-03`, `EXT-04`, `BR-104`):**
  - `GET /api/v1/auth/google/config` (`OAU-00`) — Runtime availability probe (`{ enabled: boolean }`, `Cache-Control: no-store`, zero secrets).
  - `POST /api/v1/auth/google/start` (`OAU-01`) — Generates PKCE `S256` verifier (encrypted with AES-256-GCM under `OAUTH_FLOW_ENCRYPTION_KEY`), deterministic HMAC `nonce`, browser-bound `HttpOnly; SameSite=Lax; Path=/api/v1/auth/google` `google_oauth_flow` cookie, and 10-minute `oauth_flows` record.
  - `POST /api/v1/auth/google/link/start` (`OAU-02`) — Verified local Customer only; confirms `currentPassword`, binds flow to `target_user_id`, `session_version`, and live same-origin `refresh_family_id`.
  - `POST /api/v1/auth/google/callback` (`OAU-03`) — Atomically claims and scrubs `oauth_flows` before outbound exchange via `openid-client` v6 (with JWKS non-repudiation checks, `iss`/`aud`/`exp`/`nonce`, strict boolean `email_verified === true`), enforces `BR-104` email-authority/non-auto-linking/unique-slot rules, and reuses `issueSessionForUser` for sign-in or preserves live sessions and bookings on linking.
  - Migration `202612260002_create_oauth_tables.js` adds `oauth_identities` and `oauth_flows`; `proof-cleanup-worker.js` scrubs expired PKCE ciphertexts and deletes rows aged `> 24h`.
  - `ACC-01`/`ACC-02` expose additive `googleAccount: { linked, linkedAt, canLink }` without exposing `provider_subject`.
- **Reusable Authorization Guards (`src/middlewares/auth.js`):**
  - `createAuthenticate` — Verifies HS256 JWT (`iss`, `aud`, `exp`, alg allowlist) + live PK `users` lookup (`session_version`, `is_locked`, `email_verified_at`).
  - `authorize(...roles)` — Role allowlist guard (`403 AUTH_FORBIDDEN`).
  - `scopeToCinema` / `getScopedClusterFilter` / `assertClusterAccess` — Server-derived cluster isolation for `staff`/`manager` returning `404 RESOURCE_NOT_FOUND` on foreign clusters (`BR-92`).
- **Transactional Outbox Relay (`src/workers/outbox-worker.js`):**
  - Claims `core_outbox_events` with `FOR UPDATE SKIP LOCKED` + `60s` lease, decrypts AES-256-GCM payload, signs `Ed25519` S2S JWT (`exp <= 60s`) + `X-API-Key`, retries up to `6` attempts within `sendBefore` (`DEC-10`), relays approved notification templates (`email_verification`, `operational_invitation`, `booking_lookup_otp`, `ticket_e_tickets`, `email_change_confirmation`, `credential_change_notice`), and scrubs sensitive payload on terminal outcomes.
- **Electronic Ticket Issuance & Post-Commit `S2S-07` Projection (`src/services/ticket-issuance.js`, `src/services/notification-client.js`, `src/services/checkout.js`, `FR-08`, `BR-46`, `DEC-07`, `DEC-10`):**
  - Atomically issues one `valid` ticket with a unique opaque `tkt_<base64url>` QR token per active `SeatSelection` (1 QR per Couple pair) inside booking confirmation and inserts one encrypted `ticket_e_tickets.requested` outbox row in the same transaction.
  - `BKG-04` (`GET /api/v1/bookings/:bookingId`) projects authoritative `tickets: { available, count, emailStatus }` without exposing QR payloads or booking codes, executing at most one post-commit `S2S-07` (`GET /api/v1/internal/notifications/jobs/:deliveryId`, `notification:read` scope, `5s` timeout) when the outbox row is `delivered` and degrading errors safely to `emailStatus: "unknown"`.
- **Admin Movie Catalog API (`/api/v1/admin/*`, `ADM-11`–`ADM-16B`, `BR-105`–`BR-107`):**
  - `GET /api/v1/admin/genres` — Admin-only paginated genre list (`name ASC, id ASC`) with escaped case-insensitive `q` filter and `Cache-Control: no-store`.
  - `POST /api/v1/admin/genres` — Admin-only genre creation preserving trimmed display casing while enforcing case-insensitive uniqueness (`uq_genres_lower_name`, `409 CONFLICT`).
  - `GET /api/v1/admin/movies` — Admin-only paginated movie list (`title ASC, id ASC`) with `q`, `genreId`, `status` filters and batched genre loading (`PERF-01`).
  - `POST /api/v1/admin/movies` — Admin-only movie creation validating `description` (`trim().min(1)`), positive int32 duration, unique existing `genreIds`, and versioned HTTPS Cloudinary `posterUrl` (`CLOUDINARY_CLOUD_NAME`, no transformation segments).
  - `GET /api/v1/admin/movies/:movieId` — Admin-only movie detail for active or archived movies (`404 RESOURCE_NOT_FOUND` when absent).
  - `PATCH /api/v1/admin/movies/:movieId` — Admin-only partial updates, `posterUrl: null` clearing, `genreIds` replacement, idempotent repeated archive/restore (`200 OK`), and `409 CATALOG_IN_USE` guard against live `on_sale`/`started` rows in `showtimes` (allowing `draft`/`completed`-only movies to archive).
  - `POST /api/v1/admin/movies/poster-upload-signature` (`ADM-16B`) — Admin-only signed Cloudinary upload payload issuer (`uploadPreset=cinema_posters`, `folder=cinema/posters`, `allowedFormats=["jpg","png","webp"]`) with `Cache-Control: no-store`, per-user rate limiting (`RATE_LIMIT_POSTER_UPLOAD_USER_MAX`), `503` when credentials are unset, and strict server-side `CLOUDINARY_API_SECRET` isolation.
- **Admin Pricing & Concession Combo API (`/api/v1/admin/*`, `ADM-17`–`ADM-24`, `BR-18`–`BR-24`, `BR-81`–`BR-84`, `BR-106`, `BR-108`):**
  - `GET/POST/GET/:id/PATCH/:id /api/v1/admin/price-tables` — Admin-only ticket price-table configuration with `DB-REV-01` applicability criteria, integer VND seat prices (`regular`/`vip`/`couple` per pair), equal-priority conflict warnings (`conflictingTableIds`), and server-authoritative `previewShowtimeId` resolution (`resolved`/`no_match`/`ambiguous`) over all active tables.
  - `GET/POST/GET/:id/PATCH/:id /api/v1/admin/concession-combos` — Admin-only concession combo catalog supporting create, edit, archive, and restore without hard deletion while preserving historical locked/confirmed booking snapshots.
  - Reusable `pricing-engine.js` & `quoteBookingPricing()` for downstream booking/checkout pricing (`#41`).
- **Operational Business Reports & Statistics API (`/api/v1/operations/reports*`, `OPS-12`, `OPS-13`, `BR-89`–`BR-90`, `BR-92`, `BR-94`–`BR-97`, `BR-106`, `AVS-07`):**
  - `GET /api/v1/operations/reports` — Manager-scoped and Admin system-wide reporting snapshot executed inside a single `REPEATABLE READ READ ONLY` transaction with `Cache-Control: no-store`. Enforces `404 RESOURCE_NOT_FOUND` when a Manager requests a foreign `cinemaId`, aggregates `on_sale`/`started`/`completed` showtimes inside inclusive `Asia/Ho_Chi_Minh` local date boundaries (retaining archived movies/rooms/clusters), computes gross/net VND revenue, completed & pending cancellation refunds while excluding unused-payment reversals, counts net tickets (`valid`/`checked_in`, 1 Couple = 1 ticket), and computes weighted physical-seat occupancy (1 Couple = 2 physical seats, `null` at zero capacity, `0` at positive capacity with zero bookings) across `movie`, `cinema`, `date`, and `cinema_movie` groupings.
  - `GET /api/v1/operations/reports/options` — Paginated (`page`/`pageSize` up to `100`, `PERF-01`) role-scoped cinema cluster and movie filter options (Manager receives only their assigned cluster and movies with qualifying `on_sale`/`started`/`completed` showtimes in that cluster; optional Admin `cinemaId` narrows movie options to that cluster; retains archived historical records under `BR-106`).
  - Supported by partial reporting indexes (`202612260003_add_reporting_indexes.js`) and idempotent multi-cluster demo seed (`05_demo_reporting_data.js`, gated by `DEMO_SEED_ENABLED=true` outside production). The history seed also fills missing confirming attempts for matching demo bookings so completed refunds are deducted once.
- **Public Movie & Showtime Discovery API (`/api/v1/movies*`, `/api/v1/cinema-clusters`, `/api/v1/showtimes`, `PUB-01`–`PUB-05`, `BR-56`, `BR-99`, `BR-106`, `M-01`–`M-08`):**
  - `GET /api/v1/movies` — Public unauthenticated movie listing excluding archived/draft rows, with accented/unaccented Vietnamese search (`q` via normalized `search_text` + GIN FTS/trigram), single-showing combined showtime filters (`cinemaClusterId`, `date`, `format`, `timeSlot` including `Asia/Ho_Chi_Minh` `late` split window), `sort` (`nextShowtime` default or `title`), up to 3 `upcomingShowtimes` per movie, and `Cache-Control: no-store`.
  - `GET /api/v1/movies/suggestions` — Public autocomplete (`q` `2–100` trimmed chars, `limit` `1–10` default `8`, active showtime filters) returning prioritized `movie` items before upcoming `on_sale` `showtime` items, guarded by dedicated `suggestionsIpLimiter` (`RATE_LIMIT_SUGGESTIONS_MAX`, `429 RATE_LIMIT_EXCEEDED` + `Retry-After`).
  - `GET /api/v1/cinema-clusters` — Public active cinema cluster options (`{ id, name }` allowlist only) sorted by `name ASC, id ASC` with `%`/`_`-escaped `q` filtering.
  - `GET /api/v1/movies/:movieId` — Public active movie detail (`MovieDetail` allowlist without `status`/`isActive`, `404 RESOURCE_NOT_FOUND` for archived or nonexistent records).
  - `GET /api/v1/showtimes` — Publicly visible showtimes sorted `scheduledStart ASC, id ASC`, excluding `draft` and archived movies/rooms/clusters while computing `bookable = (status = 'on_sale' AND clock_timestamp() < scheduled_start)` in PostgreSQL (`AD-02`).
- **Operational Audience List & QR Check-in API (`OPS-10`, `OPS-11`, `FR-17`, `UC-22`, `BR-43`–`BR-50`, `BR-68`, `BR-71`, `BR-92`, `DEC-07`):**
  - `GET /api/v1/operations/showtimes/:showtimeId/audience` (`OPS-10`) — Staff/Manager cluster-scoped paginated audience list (`Cache-Control: no-store`, masked contact DTO, Couple 1-row projection, zero `qr_token` exposure, accessible outside the check-in time window).
  - `POST /api/v1/operations/showtimes/:showtimeId/check-in` (`OPS-11`) — Rate-limited (`RATE_LIMIT_CHECKIN_IP_MAX`, `RATE_LIMIT_CHECKIN_USER_MAX`), idempotent (`Idempotency-Key` + `check_in_replays`), atomic one-time QR admission using `users` `forShare()` (`BR-101`) and canonical `showtimes -> bookings -> tickets` lock order serialized with self-service/Admin cancellations (`BR-48`, `BR-80`, `G-08`).
- **Database Tables (`core_db`):** `roles`, `cinema_clusters`, `users`, `oauth_identities`, `oauth_flows`, `account_tokens`, `email_change_requests`, `refresh_tokens`, `core_outbox_events`, `core_inbox_events`, `screening_rooms`, `seat_maps`, `seat_map_versions`, `seats`, `seat_map_publication_replays`, `genres`, `movies`, `movie_genres` (`ON DELETE RESTRICT` on both FKs), `showtimes` (`excl_showtimes_room_overlap` + `ON DELETE RESTRICT`), `showtime_seats`, `seat_reservations`, `seat_reservation_items`, `seat_selections`, `seat_selection_items`, `bookings`, `booking_payments`, `booking_payment_replays`, `payment_result_conflicts`, `checkout_confirmations`, `concession_selections`, `tickets` (`uq_tickets_qr`, `uq_tickets_selection`), `check_ins` (`uq_check_ins_ticket`), `check_in_replays`, `price_tables`, `holiday_dates`, `concession_combos`.
- **OpenAPI 3.1 Contract & Docs:** Serves `/openapi.json` and Swagger UI at `/docs`, compared with the committed `openapi.yaml`, which Redocly CLI also validates (`check:openapi`).

## Environment Variables

Validated fail-fast on startup in `src/config/env.js`:

| Variable | Description |
| --- | --- |
| `NODE_ENV` | `development`, `test`, or `production` |
| `PORT` | HTTP listen port (default `4000`) |
| `CORE_DATABASE_URL` | PostgreSQL connection URL for `core_db` |
| `APP_ORIGIN` | Public SPA origin for verification links |
| `CORS_ALLOWED_ORIGINS` | Comma-separated explicit trusted origins (wildcard forbidden) |
| `TRUST_PROXY_HOPS` | Express `trust proxy` hop count (default `1`). Must equal the number of proxies between the client and Core. See `doc/deployment-azure.md`, "Proxy chain and browser protection" |
| `COOKIE_SECURE` | Sets `Secure` attribute on `refresh_token` cookie (required `true` in production) |
| `DEMO_SEED_ENABLED` | Enables local/test demo clusters & accounts in `db:seed` (required `false` in production) |
| `JWT_ISSUER`, `JWT_AUDIENCE`, `JWT_ACCESS_TTL_SECONDS`, `JWT_ACCESS_SECRET` | HS256 access token signing configuration (`>= 32` byte secret) |
| `REFRESH_TOKEN_PEPPER` | Distinct `>= 32` byte HMAC pepper for `refresh_tokens.token_hash` |
| `RATE_LIMIT_HMAC_KEY` | Distinct `>= 32` byte HMAC key for email rate-limit buckets |
| `RATE_LIMIT_SUGGESTIONS_MAX` | Per-IP 60s autocomplete rate-limit ceiling for `PUB-02` (default `30`) |
| `RATE_LIMIT_CHECKIN_IP_MAX`, `RATE_LIMIT_CHECKIN_USER_MAX` | Per-IP (default `60`) and per-operator (default `40`) 60s rate-limit ceilings for `OPS-11` check-in |
| `OUTBOX_ENCRYPTION_KEY` | Distinct 256-bit hex AES-GCM key (`<keyId>:<64-hex>`) for `core_outbox_events` |
| `S2S_ED25519_KEY_ID`, `S2S_ED25519_PRIVATE_KEY` | Core S2S Ed25519 signing identity |
| `NOTIFICATION_SERVICE_URL`, `NOTIFICATION_S2S_API_KEY` | Internal Notification service base URL and shared API key |
| `CLOUDINARY_CLOUD_NAME` | Configured Cloudinary cloud name for Admin movie poster URL validation (defaults to `local-dev-cinema` outside production; must match `VITE_CLOUDINARY_CLOUD_NAME`) |
| `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET` | Paired server-only Cloudinary credentials used by `ADM-16B` to sign direct poster uploads (`CLOUDINARY_API_SECRET` must never be exposed to clients; production rejects `local-dev-*` placeholders) |
| `CLOUDINARY_POSTER_UPLOAD_PRESET`, `CLOUDINARY_POSTER_FOLDER` | Signed Cloudinary upload preset (default `cinema_posters`) and target folder (default `cinema/posters`) |
| `RATE_LIMIT_POSTER_UPLOAD_USER_MAX` | Per-user 60s signature issuance cap for `ADM-16B` (default `30`) |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_CALLBACK_URL`, `OAUTH_FLOW_ENCRYPTION_KEY` | Optional all-or-nothing Google OIDC credentials and distinct 256-bit AES-GCM key (`<keyId>:<64-hex>`) for `EXT-04`; `GOOGLE_CALLBACK_URL` must match an allowlisted origin and `/auth/google/callback` |
| `GOOGLE_OIDC_ISSUER`, `GOOGLE_OIDC_TIMEOUT_MS` | OIDC discovery issuer (locked to `https://accounts.google.com` in production; `http://` stub allowed only outside production) and outbound timeout in ms (default `5000`) |
| `RATE_LIMIT_OAUTH_START_IP_MAX`, `RATE_LIMIT_OAUTH_CALLBACK_IP_MAX` | Per-IP 60s rate-limit ceilings for `OAU-01`/`OAU-02` (default `20`) and `OAU-03` (default `30`) |

## Scripts

```bash
pnpm --filter ./services/core run lint
pnpm --filter ./services/core run typecheck
pnpm --filter ./services/core run test:unit
pnpm --filter ./services/core run openapi:generate
pnpm --filter ./services/core run check:openapi
node scripts/isolated.js integration core
node scripts/isolated.js coverage core
```
