# Spec Delta

## Purpose

Defines the Admin-only signed Cloudinary poster upload signature API (`ADM-16B`) in Core, enforcing authorization, secret isolation, upload preset and folder constraints, and rate limiting.

## ADDED Requirements

### Requirement: Admin-only signed upload signature issuance (`ADM-16B`, `FR-12`, `UC-17`, `SEC-03`)
Core SHALL expose `POST /api/v1/admin/movies/poster-upload-signature` (`ADM-16B`) restricted to authenticated `admin` users, returning signed Cloudinary upload parameters with `Cache-Control: no-store`.

#### Scenario: Authenticated Admin requests a poster upload signature
- **WHEN** an authenticated `admin` sends `POST /api/v1/admin/movies/poster-upload-signature` while Cloudinary upload credentials are configured
- **THEN** Core responds with HTTP `200`, `Cache-Control: no-store`, and a JSON payload containing `uploadUrl` (`https://api.cloudinary.com/v1_1/<cloudName>/image/upload`), `cloudName`, `apiKey`, `timestamp`, `signature`, `uploadPreset` (`cinema_posters`), `folder` (`cinema/posters`), and `allowedFormats` (`["jpg", "png", "webp"]`)

#### Scenario: Unauthenticated request is rejected
- **WHEN** a caller without a valid access token sends `POST /api/v1/admin/movies/poster-upload-signature`
- **THEN** Core responds with HTTP `401` (`AUTH_UNAUTHORIZED`) and does not issue a signature

#### Scenario: Non-admin authenticated role is rejected
- **WHEN** an authenticated `customer`, `staff`, or `manager` sends `POST /api/v1/admin/movies/poster-upload-signature`
- **THEN** Core responds with HTTP `403` (`AUTH_FORBIDDEN`) and does not issue a signature

### Requirement: Cloudinary signature integrity and secret isolation (`SEC-09`, `ARC-06`, `System Architecture §9.2–9.3`)
Core MUST compute the SHA-1 signature server-side from the canonical sorted upload parameters (`allowed_formats`, `folder`, `timestamp`, `upload_preset`) and `CLOUDINARY_API_SECRET`, and MUST NEVER expose `CLOUDINARY_API_SECRET` in any response, header, log, or client bundle.

#### Scenario: Canonical signed parameters match configured preset and folder
- **WHEN** Core generates a poster upload signature for configured `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`, `CLOUDINARY_POSTER_UPLOAD_PRESET`, and `CLOUDINARY_POSTER_FOLDER`
- **THEN** `signature` equals the lowercase 40-character hex SHA-1 digest of `allowed_formats=jpg,png,webp&folder=<folder>&timestamp=<timestamp>&upload_preset=<preset><apiSecret>` and the response contains zero occurrences of `CLOUDINARY_API_SECRET`

#### Scenario: Upload credentials are not configured on Core
- **WHEN** an authenticated `admin` calls `POST /api/v1/admin/movies/poster-upload-signature` while `CLOUDINARY_API_KEY` or `CLOUDINARY_API_SECRET` is unset
- **THEN** Core responds with HTTP `503` (`INTERNAL_ERROR`) without exposing secret details

### Requirement: Environment credential pairing and rate limiting (`SEC-09`, `OPS-01`)
Core SHALL reject mismatched Cloudinary upload credentials at startup, reject known development placeholder credentials in production, and enforce per-user rate limiting on `ADM-16B`.

#### Scenario: Mismatched Cloudinary API credentials fail startup validation
- **WHEN** Core parses environment configuration with only one of `CLOUDINARY_API_KEY` or `CLOUDINARY_API_SECRET` set
- **THEN** environment validation fails fast with a configuration error

#### Scenario: Development placeholder upload credentials are rejected in production
- **WHEN** Core parses environment configuration with `NODE_ENV=production` and `CLOUDINARY_API_KEY` or `CLOUDINARY_API_SECRET` containing a known development placeholder
- **THEN** environment validation fails fast with a configuration error

#### Scenario: Excessive signature requests are throttled
- **WHEN** an authenticated `admin` exceeds `RATE_LIMIT_POSTER_UPLOAD_USER_MAX` requests to `POST /api/v1/admin/movies/poster-upload-signature` within the rate-limit window
- **THEN** Core responds with HTTP `429` (`RATE_LIMIT_EXCEEDED`)
