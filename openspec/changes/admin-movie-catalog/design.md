# Design

## Context

See [proposal.md](proposal.md) for scope and upstream traceability (`FR-12`, `UC-17`, `BR-105`–`BR-107`, `DEC-01`, `DEC-06`, `ADM-11`–`ADM-16`, `SCR-ADM-06`–`SCR-ADM-08`). On `feat/admin-movie-catalog` (branched from `main` at `03535c8`), Issue #20 (PR #25) and Issue #22 (PR #26) are merged. `services/core` already provides `authenticate`, `authorize`, `validateBody`, `AppError`, `errorHandler`, `zod-to-openapi` generation, and migrations `202612170001`–`202612170004` (`roles`, `cinema_clusters`, `users`, `account_tokens`, `refresh_tokens`, `core_outbox_events`).

### Team-Confirmed Decisions (`M-01`–`M-10`) & Open Items (`M-11`)
- **M-02 (`Approved`):** `movie_genres.movie_id` and `movie_genres.genre_id` both use `ON DELETE RESTRICT` (`doc/database-design.md §2.3 L683`, `DB-REV-03`), because `BR-106` exposes no hard-delete API for movies.
- **M-03 (`Approved`):** `genres.name` enforces case-insensitive uniqueness via `CREATE UNIQUE INDEX uq_genres_lower_name ON genres (LOWER(name))` while storing/returning original trimmed casing. Flagged for upstream sync on `doc/database-design.md L681`.
- **M-04 (`Approved`):** `movies.description` validates `z.string().trim().min(1)` without an artificial `max` limit, matching PostgreSQL `TEXT NOT NULL`.
- **M-05 (`Approved`):** `AdminMovie` returns `genres: Genre[]` only (no extra `genreIds` property), matching `doc/api-design.md §5.2` and `§11.3`. `SCR-ADM-08` derives initial `genreIds` via `movie.genres.map((g) => g.id)`.
- **M-06 (`Approved`):** `PATCH /api/v1/admin/movies/{movieId}` handles repeated `{ status: "archived" }` on an already archived movie or `{ status: "active" }` on an active movie idempotently (`200 OK`).
- **M-07 (`Approved`):** Non-null `posterUrl` only accepts `https://res.cloudinary.com/<cloudName>/image/upload/v<digits>/<public_id>[.<ext>]` (`<= 500` chars, no transformation segments, no query/fragment, no credentials/port).
- **M-08 (`Approved`):** Implement `DEC-06` visual deltas (`SCR-ADM-07` status filter; `SCR-ADM-08` archive/restore controls, confirmation `Dialog`, `OPERATIONS-03` conflict `Alert`) using `shadcn/ui` without altering Figma exports.
- **M-09 (`Approved`):** Update `AdminMoviesRoute` placeholder copy from *"đang chiếu, sắp chiếu và lưu trữ"* to match `CatalogStatus` (`active`/`archived`).
- **M-10 (`Approved`):** Add `ERROR_CODES.CATALOG_IN_USE` to `packages/shared`, regenerate both `services/core/openapi.yaml` and `services/notification/openapi.yaml`, and handle `CATALOG_IN_USE` in `apps/web`.
- **M-01 (`Resolved`):** `services/core/src/db/migrations/202612190004_create_venue_layouts_and_showtimes.js` creates the minimal dependency chain (`screening_rooms`, `seat_maps`, `seat_map_versions`, `showtimes`) matching `doc/database-design.md §§2.3–2.4, §5.1, §6.1` and adopting the `DB-REV-02` baseline. `showtime-reference-repository.countLiveForMovie(trx, movieId)` queries `showtimes` directly without a `to_regclass('showtimes')` fallback, and real PostgreSQL integration tests verify `409 CATALOG_IN_USE` (`draft`/`on_sale`/`started`/`completed`, concurrent open-sales vs archive race) and `showtimes.movie_id ON DELETE RESTRICT`.
- **M-11 (`Dependency`):** OpenSpec `docker-ci` tasks `4.3`–`4.5` remain pending verification; if `Required checks` are not enforced on `main`, report the CI AC as blocked.

## Goals / Non-Goals

**Goals:**
- Deliver all 6 `ADM-11`–`ADM-16` Core endpoints and 3 `SCR-ADM-06`–`SCR-ADM-08` Admin screens matching `doc/api-design.md §5.2`, `BR-105`–`BR-107`, `SEC-01`–`SEC-09`, `PERF-01`–`PERF-05`, and `UI-01`–`UI-06`.
- Maintain strict MVC separation (`doc/system-architecture.md §7.2`), single-source Zod schemas (`AD-10`), and TDD (`RED → GREEN → REFACTOR`) across all required test layers.

**Non-Goals:**
- Implementing `seats`, `showtime_seats`, Venue/Showtime APIs & UI (`ADM-01`–`10`, `OPS-01`–`06`), `PUB-01`–`05`, pricing/combos, or a custom media upload endpoint.
- Silently editing upstream `doc/` files inside this feature branch (`AGENTS.md`).

## Decisions

### 1. Shared Contracts, Pure Poster Validator & OpenAPI Parity (`AD-10`, `M-04`, `M-05`, `M-07`, `M-10`)
- `packages/shared/src/contracts/index.js` adds `CATALOG_STATUSES` and `ERROR_CODES.CATALOG_IN_USE`.
- `packages/shared/src/schemas/index.js` (plus dedicated catalog schema module re-exported cleanly) stays pure ESM depending solely on `zod`:
  - `genreSchema`, `genreCreateRequestSchema` (`trim`, `1..100`, strict), `adminGenreListQuerySchema` (`page`, `pageSize <= 100`, optional trimmed `q` `1..100`, strict).
  - `createPosterUrlSchema(cloudName)` wraps `isValidCloudinaryPosterUrl(value, cloudName)` using `new URL()` parsing (`https:`, host `res.cloudinary.com`, pathname `/<cloudName>/image/upload/v<digits>/<publicId>` with non-empty publicId, no `..`, no transformation segment before `v<digits>`, no query/hash/port/auth, length `<= 500`).
  - `adminMovieSchema` (`id`, `title`, `posterUrl`, `genres`, `description`, `durationMinutes`, `status`), `movieCreateRequestSchema(cloudName)`, `moviePatchRequestSchema(cloudName)` (rejects empty `{}` via `.refine(obj => Object.keys(obj).length > 0)`), `adminMovieListQuerySchema` (`page`, `pageSize <= 100`, `q`, `genreId`, `status`, strict).
- Because `errorEnvelopeSchema` imports `errorCodeSchema = z.enum(ERROR_CODES)`, both `services/core/openapi.yaml` and `services/notification/openapi.yaml` are regenerated and checked with `@redocly/cli lint` (`check:openapi`).

### 2. Core Env, `validateQuery`, Migrations & Seed (`SEC-04`, `SEC-09`, `OPS-04`, `M-02`, `M-03`)
- **`CLOUDINARY_CLOUD_NAME` (`env.js`):** Uses a non-production default (e.g., `"cinema-demo"`) when `NODE_ENV !== "production"` so existing `#20` tests calling `parseEnv({...})` do not break; in `NODE_ENV === "production"`, requires an explicit non-default `CLOUDINARY_CLOUD_NAME`. Also added to `.env.example`, `services/docker-compose.yml`, `.github/workflows/ci.yml`, and `VITE_CLOUDINARY_CLOUD_NAME` for `apps/web`.
- **`validateQuery(schema)` (`src/middlewares/validate.js`):** Parses `req.query` using `schema.safeParse`, attaches `req.validatedQuery`, and forwards Zod errors as `422 VALIDATION_ERROR` with `details` (`{ field, message }[]`).
- **Migrations (`202612190001_create_genres_and_movies.js`, `202612190004_create_venue_layouts_and_showtimes.js`):**
  - `genres`: `id UUID PRIMARY KEY DEFAULT gen_random_uuid()`, `name VARCHAR(100) NOT NULL`, `created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`, plus `CREATE UNIQUE INDEX uq_genres_lower_name ON genres (LOWER(name))`.
  - `movies`: `id UUID PRIMARY KEY DEFAULT gen_random_uuid()`, `title VARCHAR(255) NOT NULL`, `description TEXT NOT NULL`, `duration_minutes INTEGER NOT NULL CONSTRAINT chk_movies_duration_positive CHECK (duration_minutes > 0)`, `poster_url VARCHAR(500) NULL`, `is_active BOOLEAN NOT NULL DEFAULT TRUE`, `created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`, `updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`, plus `idx_movies_title_id (title, id)` and `idx_movies_active_title_id (is_active, title, id)`.
  - `movie_genres`: `(movie_id, genre_id)` composite PK, `fk_movie_genres_movie` (`ON DELETE RESTRICT`), `fk_movie_genres_genre` (`ON DELETE RESTRICT`), plus `idx_movie_genres_genre_movie (genre_id, movie_id)`.
  - `202612190004_create_venue_layouts_and_showtimes.js` (`M-01`, `DB-REV-02` baseline; relies on `btree_gist` provisioned in `docker/postgres/init.sql`):
    - `screening_rooms`: `id UUID PRIMARY KEY DEFAULT gen_random_uuid()`, `cinema_cluster_id UUID NOT NULL REFERENCES cinema_clusters(id) ON DELETE RESTRICT`, `name VARCHAR(100) NOT NULL`, `is_active BOOLEAN NOT NULL DEFAULT TRUE`, `created_at`, `updated_at`, `CONSTRAINT uq_screening_rooms_cluster_name UNIQUE (cinema_cluster_id, name)`.
    - `seat_maps`: `id UUID PRIMARY KEY DEFAULT gen_random_uuid()`, `screening_room_id UUID NOT NULL UNIQUE REFERENCES screening_rooms(id) ON DELETE RESTRICT`, `created_at`, `updated_at`.
    - `seat_map_versions`: `id UUID PRIMARY KEY DEFAULT gen_random_uuid()`, `seat_map_id UUID NOT NULL REFERENCES seat_maps(id) ON DELETE RESTRICT`, `version_number INTEGER NOT NULL CONSTRAINT chk_seat_map_versions_number CHECK (version_number >= 1)`, `is_current BOOLEAN NOT NULL DEFAULT FALSE`, `created_by UUID NULL REFERENCES users(id) ON DELETE RESTRICT`, `created_at`, `CONSTRAINT uq_seat_map_versions_number UNIQUE (seat_map_id, version_number)`, plus partial unique index `uq_seat_map_current_version ON seat_map_versions (seat_map_id) WHERE is_current = TRUE`.
    - `showtimes`: `id UUID PRIMARY KEY DEFAULT gen_random_uuid()`, `movie_id UUID NOT NULL REFERENCES movies(id) ON DELETE RESTRICT`, `screening_room_id UUID NOT NULL REFERENCES screening_rooms(id) ON DELETE RESTRICT`, `seat_map_version_id UUID NOT NULL REFERENCES seat_map_versions(id) ON DELETE RESTRICT`, `format VARCHAR(10) NOT NULL CONSTRAINT chk_showtimes_format CHECK (format IN ('2d','3d','imax'))`, `scheduled_start TIMESTAMPTZ NOT NULL`, `seat_version BIGINT NOT NULL DEFAULT 0 CONSTRAINT chk_showtimes_seat_version CHECK (seat_version >= 0)`, `scheduled_end TIMESTAMPTZ NOT NULL CONSTRAINT chk_showtimes_end_after_start CHECK (scheduled_end > scheduled_start)`, `status VARCHAR(20) NOT NULL DEFAULT 'draft' CONSTRAINT chk_showtimes_status CHECK (status IN ('draft','on_sale','started','completed'))`, `created_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT`, `created_at`, `updated_at`, exclusion constraint `excl_showtimes_room_overlap EXCLUDE USING gist (screening_room_id WITH =, tstzrange(scheduled_start, scheduled_end, '[)') WITH &&)`, and indexes `idx_showtimes_movie_start`, `idx_showtimes_room_start`, `idx_showtimes_status_start`, `idx_showtimes_layout_version` (`§5.1`).
  - `down(knex)` drops `movie_genres`, `movies`, then `genres` in `202612190001`, and drops `showtimes`, `seat_map_versions`, `seat_maps`, then `screening_rooms` in `202612190004`.
- **Seed (`02_catalog.js`):** Idempotent seed inserting sample genres and movies (with null and valid Cloudinary poster URLs) gated by `DEMO_SEED_ENABLED=true`. Leaves `showtimes` unseeded so existing catalog integration tests can clean `movies` without FK friction.

### 3. Core MVC Pipeline, N+1 Prevention & Lock Ordering (`§4.3`, `§7.2`, `PERF-01`, `M-01`, `M-06`)
- **Routes (`src/routes/admin-catalog.js`):** Mounted in `app.js` under `/api/v1/admin` with `Cache-Control: no-store`, `authenticate`, `authorize(ROLES.ADMIN)`. Param `movieId` validated as UUID (`422 VALIDATION_ERROR` if malformed).
- **N+1 prevention (`PERF-01`):** `movie-repository.list` queries the paginated `movies` rows (`title ASC, id ASC`, escaping `ILIKE` `%`/`_`/`\` wildcards and filtering `genreId` via `EXISTS`) and fetches all matching `movie_genres` joined with `genres` in a single `WHERE mg.movie_id IN (...)` query ordered by `genres.name ASC, genres.id ASC`.
- **Archive/Restore & Lock Order (`§4.3`, `M-01`, `M-06`):**
  - `movie-service.patchMovie` runs inside `db.transaction`. When `status` is provided:
    - If target status matches current `is_active` (`archived` on archived or `active` on active), return `200 OK` idempotently (updating any other patched fields, skipping live-showtime blocking check per `M-06`).
    - When transitioning `active -> archived`: acquire row lock on `movies` (`SELECT ... FOR UPDATE`) **before** invoking `showtimeReferenceRepository.countLiveForMovie(trx, movieId)` (direct `showtimes` query on `status IN ('on_sale', 'started')` with no `to_regclass` fallback). If count `> 0`, throw `AppError(409, ERROR_CODES.CATALOG_IN_USE)`.
  - Editing `durationMinutes` updates only `movies.duration_minutes` (`BR-107`).
  - **DTO allowlist (`SEC-08`):** `toGenreDto` returns `{ id, name }`; `toAdminMovieDto` returns `{ id, title, posterUrl, genres, description, durationMinutes, status }`.

### 4. Frontend UI Architecture & Visual Delta (`§7.3`, `PERF-03`, `PERF-04`, `M-08`, `M-09`)
- **Shared primitives (`apps/web/src/components/ui/`):** Copy/adapt `shadcn/ui` Tailwind 4 components (`textarea.jsx`, `dialog.jsx`, `skeleton.jsx`, `toast.jsx`, `pagination.jsx`, `data-table.jsx`, `empty-state.jsx`) preserving `#1D4ED8` focus rings, `>= 44 px` touch targets, and keyboard/focus restoration.
- **Data fetching & URL state:** `features/admin-catalog/api.js` wraps `authorizedRequest` from `AuthSessionContext`; TanStack Query 5 hooks (`useGenres`, `useCreateGenre`, `useAdminMovies`, `useAdminMovie`, `useCreateMovie`, `useUpdateMovie`, `useGenreOptions`) keep list filter/pagination state in URL search params (`SCR-ADM-06`/`07`) so navigating to `SCR-ADM-08` and back preserves context.
- **Lazy chunks (`PERF-03`):** `SCR-ADM-06`, `SCR-ADM-07`, and `SCR-ADM-08` live behind lazy route chunks in `src/routes/chunks/admin-routes.jsx` and `src/routes/router.jsx` (adding `movies/new` and `movies/:movieId/edit` under `/admin`), keeping initial JS bundle `<= 250 KB` gzip.
- **Poster preview (`PERF-04`):** Fixed `aspect-[2/3]` container (`loading="lazy"`, `alt`, fallback placeholder on empty/`onError`).

## Test Strategy & QA Gate Mapping (`requirement.md §§5–7`, `system-architecture.md §10.3`)

| Layer | Isolation & Tooling | Covered Scenarios & Verification |
| --- | --- | --- |
| **Unit (`Vitest`)** | Zero DB/network; `packages/shared`, `services/core`, `apps/web` | Shared catalog/query schemas, `CATALOG_IN_USE`, `isValidCloudinaryPosterUrl` (`>= 8` cases), `genre-service` normalization/conflict mapping (`>= 8` cases), `movie-service` pure rules (`genreIds`, `status`, patch merge, `409 CATALOG_IN_USE` via stub port, idempotent archive/restore, DTO allowlist, `>= 8` cases). |
| **Component (`Vitest + RTL`)** | Mocked API/router in `apps/web` | `GenreForm`, `GenreList`, `MovieForm`, `PosterPreview`, `ArchiveDialog`/flow (`409` `OPERATIONS-03`), `MovieList` (`loading`, initial empty vs filtered no-match, error retry, URL params), keyboard/a11y assertions. |
| **Integration (`Vitest + Supertest`)** | `node scripts/isolated.js integration core` against isolated `core_db` test DB | Migrations (`uq_genres_lower_name`, `ON DELETE RESTRICT` across `movie_genres` & `showtimes.movie_id`, `uq_seat_map_current_version`, `excl_showtimes_room_overlap`, rollback `down`), idempotent seed `02_catalog.js`, `ADM-11`–`ADM-16` success & `400`/`401`/`403`/`404`/`409`/`413`/`422` errors, real PostgreSQL `409 CATALOG_IN_USE` (`on_sale`/`started` blocked, `draft`/`completed` allowed, concurrent `open_sales` vs `archive` race with `FOR UPDATE`), concurrent `ADM-12` duplicate race, `Cache-Control: no-store`, XSS storage safety, Core `QA-06` (`>= 60%` lines, branches, functions, statements). |
| **End-to-End (`Playwright`)** | `e2e/tests/admin-catalog.spec.js` on Compose (`web`, `core`, `notification`, `postgres`, `mailpit`) | Admin login → `SCR-ADM-06` create & duplicate error → `SCR-ADM-08` create with genre & poster → `SCR-ADM-07` filter/search → edit → archive → filter `archived` → restore; Customer `/admin/movies` denied (`SCR-SYS-01`); `1280` & `768 px` viewports. |
| **Contract, Bundle & Lint** | Workspace CLI scripts | `check:openapi` (`@redocly/cli lint` on both Core & Notification), `apps/web` `check:bundle` (`<= 250 KB` gzip, `0` secrets), `lint`, `typecheck`, `audit:ci`. |
| **Omitted / Blocked** | `M-11`, `autocannon` | **Blocked (`M-11`):** PR CI gate enforcement depends on #21 `docker-ci` `4.3`–`4.5`. `autocannon` (`EXT-05`) applies to discovery/seat endpoints outside #33. |

## Migration Plan

1. Add `services/core/src/db/migrations/202612190001_create_genres_and_movies.js` creating `genres` (with `uq_genres_lower_name`), `movies`, and `movie_genres` (`ON DELETE RESTRICT`).
2. Add `services/core/src/db/migrations/202612190004_create_venue_layouts_and_showtimes.js` creating `screening_rooms`, `seat_maps`, `seat_map_versions` (`uq_seat_map_current_version`), and `showtimes` (`excl_showtimes_room_overlap` + `§5.1` indexes).
3. Add `services/core/src/db/seeds/02_catalog.js` with idempotent sample genres and movies gated by `DEMO_SEED_ENABLED=true`.
4. Update `.env.example`, `services/docker-compose.yml`, and `.github/workflows/ci.yml` for `CLOUDINARY_CLOUD_NAME` and `VITE_CLOUDINARY_CLOUD_NAME`.
5. Rollback locally/in tests via `knex migrate:rollback` (`202612190004` `down` drops `showtimes`, `seat_map_versions`, `seat_maps`, `screening_rooms`; `202612190001` `down` drops `movie_genres`, `movies`, `genres`).
