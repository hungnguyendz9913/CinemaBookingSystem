# Proposal

## Why

Administrators currently have to upload movie poster images to Cloudinary Media Library separately and manually paste the resulting HTTPS URL into `SCR-ADM-08` (`FR-12`, `UC-17`, Issue #83 — follow-up to #33 / PR #51). Supporting direct signed uploads from the movie creation and editing screens removes this manual workflow while keeping Cloudinary API secrets strictly on the backend (`ARC-06`, `SEC-09`) and preserving the existing versioned Cloudinary poster URL validation and catalog rules (`BR-105`–`BR-107`).

## What Changes

- **Backend signed upload contract (`ADM-16B` in `services/core`):**
  - Add `POST /api/v1/admin/movies/poster-upload-signature` (`ADM-16B`) restricted to authenticated Admin users (`SEC-03`), protected by `Cache-Control: no-store` and per-user rate limiting.
  - Validate and pair server-only Cloudinary credentials (`CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`) and upload configuration (`CLOUDINARY_POSTER_UPLOAD_PRESET=cinema_posters`, `CLOUDINARY_POSTER_FOLDER=cinema/posters`) in `services/core/src/config/env.js`.
  - Generate SHA-1 signed upload parameters (`upload_preset=cinema_posters`, `folder=cinema/posters`, `allowed_formats=jpg,png,webp`, `timestamp`) using Node's `node:crypto` without ever exposing `CLOUDINARY_API_SECRET` to clients or logs.
  - Return `503` when upload credentials are not configured on Core.
- **Shared validation & contract schemas (`packages/shared`):**
  - Add poster upload file validation (`validatePosterUploadFile` for `JPG`, `PNG`, `WebP`, non-empty, `≤ 10 MB`) and `posterUploadSignatureResponseSchema`.
  - Preserve `isValidCloudinaryPosterUrl` and `createMovieCreateRequestSchema` / `createMoviePatchRequestSchema` unchanged.
- **Admin movie editor upload UX (`SCR-ADM-08` in `apps/web`):**
  - Add direct local image file selection and signed upload controls to `MovieForm` (both create `/admin/movies/new` and edit `/admin/movies/:movieId/edit`).
  - Display real-time upload progress (`XMLHttpRequest`), support cancellation, validate files client-side before requesting signatures, handle signature/upload failures without losing form data or existing `posterUrl`, and auto-populate + preview the returned Cloudinary `secure_url` in the `2:3` preview slot.
  - Retain optional manual Cloudinary URL editing and clearing (`posterUrl: null`).
- **Contract, infra & documentation alignment:**
  - Document `ADM-16B` in `doc/api-design.md` (§5.2 and `SCR-ADM-08` mapping) and `services/core/openapi.yaml`.
  - Add `CLOUDINARY_API_SECRET` to `apps/web/scripts/check-bundle.js` secret scan patterns and wire server-only env vars into `.env.example`, `services/docker-compose.yml`, and `scripts/isolated.js`.
  - Synchronize `doc/system-architecture.md` (§9.2–§9.3) and `doc/screen-specification.md` (`SCR-ADM-08`).

## Capabilities

### New Capabilities

- `admin-movie-poster-upload-api`: Admin-only signed Cloudinary upload signature issuance (`ADM-16B`) in `services/core` enforcing preset `cinema_posters`, folder `cinema/posters`, allowed formats (`jpg`, `png`, `webp`), server-side secret isolation, and rate limiting.
- `admin-movie-poster-upload-ui`: Direct movie poster file upload workflow on `SCR-ADM-08` in `apps/web` supporting `JPG`/`PNG`/`WebP` validation, real-time progress, cancellation, error recovery, and automatic `posterUrl` population and `2:3` preview while preserving manual URL management.

### Modified Capabilities

<!-- None: no existing capability under openspec/specs/ is modified by this change. -->

## Impact

- **Upstream docs:** `doc/api-design.md` (§5.2, §3 mapping), `doc/system-architecture.md` (§9.2–§9.3), `doc/screen-specification.md` (`SCR-ADM-08`).
- **Shared package:** `packages/shared/src/schemas/catalog.js` and unit tests.
- **Core service (`services/core`):** `src/config/env.js`, `src/services/poster-upload-service.js`, `src/controllers/admin-catalog-controller.js`, `src/routes/admin-catalog.js`, `src/openapi/spec.js`, `openapi.yaml`, unit and integration tests. No database schema migrations required.
- **Web app (`apps/web`):** `src/features/admin-catalog/{api,hooks,poster-upload,validation-messages}.js`, `src/components/admin-catalog/{poster-upload-control,movie-form}.jsx`, `scripts/check-bundle.js`, unit and RTL component tests.
- **Infra & E2E:** `.env.example`, `services/docker-compose.yml`, `scripts/isolated.js`, `e2e/tests/admin-catalog.spec.js`.
- **Service boundaries & user journeys:** Affects `UF-08` / `UC-17` (`SCR-ADM-08` create & edit movie), `Core` admin catalog boundary (`ADM-16B`), and direct browser-to-Cloudinary upload transport. Payment and Notification services are unaffected.
