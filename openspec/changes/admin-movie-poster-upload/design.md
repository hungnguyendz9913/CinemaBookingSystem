# Design

## Context

See `proposal.md` for motivation and scope. Currently, `services/core` validates `movies.poster_url` against `isValidCloudinaryPosterUrl(value, config.CLOUDINARY_CLOUD_NAME)` (`packages/shared/src/schemas/catalog.js`), requiring a versioned HTTPS delivery URL (`https://res.cloudinary.com/<cloud>/image/upload/v<digits>/<public_id>`, `≤ 500` chars, no transformation segments, query strings, or fragments). `apps/web` (`SCR-ADM-08`, `MovieForm`) exposes only a text input for pasting a URL uploaded manually in Cloudinary Media Library.

This design adds direct signed uploads while preserving:
- `AD-01` / `System Architecture §1.1`: Core remains the single catalog authority; no separate media upload service is introduced.
- `ARC-06` / `SEC-09` / `System Architecture §9.3`: Zero server secrets in `apps/web/dist/`; `CLOUDINARY_API_SECRET` lives strictly in `services/core`.
- `JSON_BODY_LIMIT=100kb` in `services/core`: Image binaries upload directly from browser to Cloudinary rather than proxying through Core.
- `BR-105`–`BR-107` and `ADM-11`–`ADM-16`: Existing movie/genre contracts and `isValidCloudinaryPosterUrl` rules remain unchanged.

## Goals / Non-Goals

**Goals:**
- Issue short-lived, Admin-only Cloudinary upload signatures via `POST /api/v1/admin/movies/poster-upload-signature` (`ADM-16B`).
- Enforce Cloudinary preset `cinema_posters`, folder `cinema/posters`, and allowed formats `jpg,png,webp` in the signed payload so Cloudinary stores `800 × 1200` posters via the preset's incoming transformation and returns a clean versioned `secure_url`.
- Provide real-time upload progress (`0–100%`), cancellation, client-side validation (`JPG`, `PNG`, `WebP`, `≤ 10 MB`), and localized Vietnamese error recovery in `SCR-ADM-08`.
- Keep all automated test suites deterministic without requiring live Cloudinary credentials in CI.

**Non-Goals:**
- Proxying multipart image uploads through `services/core` or storing binaries in PostgreSQL.
- Adding client-side image cropping/editing UI (aspect normalization to `800 × 1200` is performed by Cloudinary's `cinema_posters` incoming transformation).
- Deleting orphaned Cloudinary assets when a movie's poster is replaced or cleared.
- Changing database schema or migrations (`movies.poster_url` already stores the resulting URL).

## Decisions

### 1. Signed Direct-to-Cloudinary Upload via `ADM-16B` (Zero New Backend Dependencies)
- **Choice:** Add `POST /api/v1/admin/movies/poster-upload-signature` (`ADM-16B`) in `services/core` using Node's built-in `node:crypto` (`createHash("sha1")`).
- **Signed parameter string:** Sort signed keys alphabetically:
  `allowed_formats=jpg,png,webp&folder=<CLOUDINARY_POSTER_FOLDER>&timestamp=<unixSeconds>&upload_preset=<CLOUDINARY_POSTER_UPLOAD_PRESET><CLOUDINARY_API_SECRET>`
- **Response contract (`posterUploadSignatureResponseSchema`):**
  ```json
  {
    "uploadUrl": "https://api.cloudinary.com/v1_1/<cloudName>/image/upload",
    "cloudName": "<cloudName>",
    "apiKey": "<apiKey>",
    "timestamp": 1734567890,
    "signature": "<40-char-lowercase-hex-sha1>",
    "uploadPreset": "cinema_posters",
    "folder": "cinema/posters",
    "allowedFormats": ["jpg", "png", "webp"]
  }
  ```
- **Alternatives considered:**
  - *Proxying multipart uploads through Core (`multer` + `cloudinary` SDK):* Rejected because it violates Core's `100kb` JSON body limit, adds memory/bandwidth pressure on Core, introduces two heavy dependencies, and obscures real client-to-CDN upload progress.
  - *Unsigned Cloudinary uploads from the browser:* Rejected because Issue #83 requires signed uploads restricted to Admin users.
- **Compatibility with `isValidCloudinaryPosterUrl`:** Because `cinema_posters` applies an **incoming transformation** (`800 × 1200`) at upload time, Cloudinary stores the transformed image and returns `https://res.cloudinary.com/<cloud>/image/upload/v<version>/cinema/posters/<public_id>.<ext>` with no delivery transformation segments, passing existing validation unchanged.

### 2. Environment Variable Pairing, Production Guard & `503` Unconfigured Behavior
- **Choice:** Add to `services/core/src/config/env.js`:
  - `CLOUDINARY_API_KEY` (optional string in dev/test)
  - `CLOUDINARY_API_SECRET` (optional string in dev/test; strictly server-only; added to `apps/web/scripts/check-bundle.js` `FORBIDDEN_SECRET_PATTERNS`)
  - `CLOUDINARY_POSTER_UPLOAD_PRESET` (default `"cinema_posters"`)
  - `CLOUDINARY_POSTER_FOLDER` (default `"cinema/posters"`)
  - `RATE_LIMIT_POSTER_UPLOAD_USER_MAX` (default `30` per window)
- **Pairing & production rules:**
  - If one of `CLOUDINARY_API_KEY` or `CLOUDINARY_API_SECRET` is set without the other, `parseEnv` fails fast.
  - When `NODE_ENV=production`, any known `local-dev-*` / `do-not-use-in-prod` placeholder in `CLOUDINARY_API_KEY` or `CLOUDINARY_API_SECRET` fails fast.
  - When both are unset in dev/test, Core still starts cleanly (preserving existing test suites and local Compose without Cloudinary keys), and `ADM-16B` returns `503` (`ERROR_CODES.INTERNAL_ERROR`, matching `services/core/src/services/payment-disposition.js`).

### 3. `XMLHttpRequest` Uploader with Progress, Abort & Client-Side Validation (`apps/web`)
- **Choice:** Implement `uploadPosterToCloudinary({ uploadUrl, signaturePayload, file, cloudName, onProgress, signal })` in `apps/web/src/features/admin-catalog/poster-upload.js` using `XMLHttpRequest`.
- **Rationale:** `fetch()` does not expose upload progress events across browsers; `XMLHttpRequest.upload.onprogress` provides real percentage updates (`0–100%`) and integrates cleanly with `AbortSignal` for user cancellation and unmount cleanup.
- **Validation order:**
  1. `validatePosterUploadFile({ name, type, size })` from `@cinema-booking-system/shared/schemas` validates MIME (`image/jpeg`, `image/png`, `image/webp`), extension (`.jpg`, `.jpeg`, `.png`, `.webp`), `size > 0`, and `size <= 10 MB` before any network request.
  2. Call `ADM-16B` via `authorizedRequest("/admin/movies/poster-upload-signature", { method: "POST" })`.
  3. Upload `FormData` (`file`, `api_key`, `timestamp`, `signature`, `upload_preset`, `folder`, `allowed_formats`) to `signaturePayload.uploadUrl`.
  4. Validate returned `secure_url` with `isValidCloudinaryPosterUrl(secure_url, cloudName)` before calling React Hook Form `setValue("posterUrl", secure_url, { shouldDirty: true, shouldValidate: true })`.

### 4. Test Layer Mapping & QA Gates

| Scenario Group | Test Layer & Location | Isolation & QA Gate |
| --- | --- | --- |
| File validation (`JPG`/`PNG`/`WebP`, size, empty) & `posterUploadSignatureResponseSchema` | Vitest unit (`packages/shared/tests/catalog-schemas.test.js`, `≥ 8` new cases) | Pure logic, zero I/O; `shared` lint + typecheck + unit |
| Core env pairing/prod guard & SHA-1 signature generation / secret isolation / `503` | Vitest unit (`services/core/tests/unit/perimeter.test.js`, `services/core/tests/unit/poster-upload.test.js`, `≥ 8` cases) | Pure logic with injected clock; `core` lint + typecheck + unit |
| `ADM-16B` auth (`401`/`403`), `200` + `no-store`, `503`, `429`, OpenAPI contract | Vitest + Supertest integration (`services/core/tests/integration/admin-poster-upload.test.js`) + `redocly lint` | Isolated `core_db_test`; `core` coverage `≥ 60%` all 4 metrics (`QA-06`) |
| XHR progress/abort/error handling & `SCR-ADM-08` create/edit upload UI | Vitest unit (`apps/web/tests/unit/poster-upload.test.js`, `≥ 8` cases) + RTL component (`apps/web/tests/component/admin-movies.test.jsx`) | Mocked XHR & API client; `web` lint + typecheck + unit + `build` + `check:bundle` (`≤ 250 KB` gzip, `0` secrets) |
| Full Admin create/edit poster upload journey & Customer `403` | Playwright E2E (`e2e/tests/admin-catalog.spec.js`) | Clean Docker Compose (`scripts/isolated.js` with test keys); real Core `ADM-16B` + intercepted `api.cloudinary.com` upload |

*Omitted layers:* None — all four project test layers (unit, component, integration, E2E) plus OpenAPI and bundle secret checks are exercised.

## Risks / Trade-offs

- **[Risk] Cloudinary `cinema_posters` preset misconfiguration (e.g., unsigned mode, wrong folder, or missing `800 × 1200` incoming transformation)** → **Mitigation:** Sign `upload_preset=cinema_posters`, `folder=cinema/posters`, and `allowed_formats=jpg,png,webp` explicitly on Core, verify `secure_url` matches `isValidCloudinaryPosterUrl` on the client, and document the required Cloudinary Console preset settings in `doc/system-architecture.md` §9.2.
- **[Risk] Orphaned images in Cloudinary if Admin uploads a poster and abandons the form or cancels movie creation** → **Mitigation:** Accepted trade-off for v1 (no media cleanup job or Cloudinary Admin API deletion scope); Admin can reuse or replace posters without impacting `movies` table integrity.
- **[Risk] Accidental exposure of `CLOUDINARY_API_SECRET` in frontend bundles** → **Mitigation:** Keep `CLOUDINARY_API_SECRET` out of `VITE_*` variables and add `/CLOUDINARY_API_SECRET/` to `apps/web/scripts/check-bundle.js` `FORBIDDEN_SECRET_PATTERNS`.
