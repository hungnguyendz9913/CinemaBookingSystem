# Proposal

## Why

Issue #33 (Parent epic #27) requires implementing the administrative movie catalog (`FR-12`, `UC-17`, `UC-01`, `UF-08`, `BP-01`, `BR-105`–`BR-107`, `DEC-01`, `DEC-06`) on top of the merged #20 authentication/RBAC/shell foundation (`03535c8`) and #22 API contracts (`db2a3b3`). Currently `services/core` has no `genres`, `movies`, or `movie_genres` tables or `ADM-11`–`ADM-16` endpoints, and `apps/web` only exposes placeholder routes for `/admin/genres` and `/admin/movies` without `/admin/movies/new` or `/admin/movies/:movieId/edit`.

## What Changes

- **Shared contracts, schemas, and poster validator (`packages/shared`):** Add `CATALOG_STATUSES` (`active`, `archived`), `ERROR_CODES.CATALOG_IN_USE` (`M-10`), pure Cloudinary HTTPS poster URL validation (`M-07`: `https://res.cloudinary.com/<cloudName>/image/upload/v<digits>/<public_id>[.<ext>]`, `<= 500` chars, no transformation segments, no query/fragment), and strict Zod 4 schemas for `Genre`, `AdminMovie` (`genres: Genre[]` only per `M-05`), `MovieCreate`, `MoviePatch` (`description` trimmed non-empty per `M-04`, rejecting empty PATCH), `Page<T>`, and list queries (`q`, `genreId`, `status`, `page`, `pageSize <= 100`).
- **Core configuration, migrations, seed, and `ADM-11`–`ADM-16` APIs (`services/core`):**
  - Add `CLOUDINARY_CLOUD_NAME` to `src/config/env.js` (safe dev/test default; required and rejecting dev default in `production` per `SEC-09`), `.env.example`, Compose, and CI env.
  - Add reusable `validateQuery` middleware (`422 VALIDATION_ERROR` with `details`).
  - Add Knex migration for `genres` (case-insensitive `CREATE UNIQUE INDEX uq_genres_lower_name ON genres (LOWER(name))` preserving original casing per `M-03`), `movies`, and `movie_genres` (`ON DELETE RESTRICT` on both FKs per `M-02`, `database-design.md §2.3`, `DB-REV-03`), plus idempotent demo seed `02_catalog.js` gated by `DEMO_SEED_ENABLED`, and `202612190004_create_showtimes.js` (`showtimes` per `database-design.md §§2.4, 5.1, 6.1` and baseline `DB-REV-02`, referencing `screening_rooms` and `seat_map_versions` from #32) to unblock real PostgreSQL verification (`M-01`).
  - Implement MVC layers (`routes/admin-catalog.js`, controllers, services, repositories) for `ADM-11`–`ADM-16` protected by `authenticate`, `authorize(ROLES.ADMIN)`, and `Cache-Control: no-store`.
  - Isolate live-showtime check behind `showtime-reference-repository.countLiveForMovie(trx, movieId)` inside the movie row-locked transaction (`system-architecture.md §4.3`), returning `409 CATALOG_IN_USE` when live `on_sale`/`started` showtimes exist and treating idempotent archive/restore state repeats as `200 OK` (`M-06`), verified against real PostgreSQL `showtimes` rows (`draft`/`on_sale`/`started`/`completed`, concurrent race, and `ON DELETE RESTRICT`).
  - Regenerate both `services/core/openapi.yaml` and `services/notification/openapi.yaml` because `ErrorEnvelope` (`errorCodeSchema`) is shared across both OpenAPI specs (`M-10`, `api-design.md §2.2`).
- **Admin catalog UI (`apps/web`):**
  - Add reusable `shadcn/ui` primitives (`textarea`, `dialog`, `skeleton`, `toast`/live region, `pagination`, `data-table`, `empty-state`).
  - Implement `SCR-ADM-06` (`/admin/genres`), `SCR-ADM-07` (`/admin/movies`, fixing placeholder copy from *"đang chiếu, sắp chiếu"* to `CatalogStatus` wording per `M-09`), and `SCR-ADM-08` (`/admin/movies/new`, `/admin/movies/:movieId/edit`), incorporating `DEC-06` visual deltas (`M-08`: status filter, archive/restore buttons, `COMMON-09` confirmation dialog, `OPERATIONS-03` conflict alert, `2:3` lazy poster preview with fallback).
- **End-to-end verification (`e2e`):** Add Playwright admin catalog setup journey (`e2e/tests/admin-catalog.spec.js`) at `1280` and `768 px` viewports.
- **Out of scope for this change:** Public movie discovery/autocomplete (`PUB-01`–`05`), Venue/Showtime APIs & UI (`ADM-01`–`10`, `OPS-01`–`06`), `seats`/`showtime_seats` tables, ticket pricing/combos (`ADM-17`–`24`), and building a media upload service (Cloudinary Media Library external workflow only per `system-architecture.md §9.2`).

## Capabilities

### New Capabilities
- `admin-genre-catalog`: Admin listing/search (`ADM-11`) and creation (`ADM-12`) of movie genres with case-insensitive uniqueness (`M-03`), no edit/delete operations (`BR-105`, `DEC-01`), and `SCR-ADM-06` responsive UI.
- `admin-movie-catalog`: Admin movie listing/filtering (`ADM-13`), creation (`ADM-14`), detail retrieval (`ADM-15`), partial updates/archive/restore (`ADM-16`, `BR-106`, `BR-107`, `DEC-06`), strict Cloudinary poster validation (`M-07`), and `SCR-ADM-07`/`SCR-ADM-08` UI flows.

### Modified Capabilities
- None (existing finalized specs cover auth, shells, and verification email delivery).

## Impact

- **Workspaces & files:** Updates `packages/shared`, `services/core`, `services/notification` (`openapi.yaml`), `apps/web`, `e2e`, `.env.example`, `services/docker-compose.yml`, and `.github/workflows/ci.yml`.
- **Database (`core_db`):** Adds `genres`, `movies`, `movie_genres` (with `M-02` `ON DELETE RESTRICT` and `M-03` `uq_genres_lower_name`), plus `showtimes` (with `excl_showtimes_room_overlap` and `ON DELETE RESTRICT`, building on `screening_rooms` and `seat_map_versions` from #32) following `database-design.md §§2.3–2.4, §6.1` and baseline `DB-REV-02`.
- **Upstream sync note (`AGENTS.md`):** Upstream files under `doc/` are not silently modified by this change; `doc/database-design.md` (L69 `RESTRICT` `M-02`, L681 `LOWER(name)` `M-03`, and `DB-REV-02` review confirmation for `seat_map_versions`/`showtimes`) and `doc/api-design.md` clarifications (`M-03`, `M-04`, `M-06`, `M-07`) are flagged for synchronized documentation review on merge.
- **CI coordination (`M-11`):** `openspec/changes/docker-ci` still has open verification tasks `4.3`–`4.5`; if `Required checks` are not yet enforced on `main`, the CI gate AC must be reported as blocked.
