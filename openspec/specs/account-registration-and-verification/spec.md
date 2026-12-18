# account-registration-and-verification Specification

## Purpose

Enables Guest self-registration for Customer accounts, single-use 24-hour email verification proof redemption with password setup, and non-enumerating rate-limited resend behavior.

## Requirements

### Requirement: Customer self-registration accepts name and email only
Per `FR-10`, `BR-98`, `DEC-03`, `SCR-AUTH-02`, and `AUTH-01`–`AUTH-02`, `POST /api/v1/auth/register` and `/register` SHALL accept only `fullName` (trimmed, 2–150 characters without control characters) and normalized `email` (trimmed, lowercased, `<= 255` characters), omitting any password input. Core SHALL return `202 Accepted` with identical generic check-email guidance for new, unverified, and verified addresses without disclosing account existence.

#### Scenario: Unknown email creates unverified Customer and 24-hour proof
- **WHEN** an unauthenticated caller submits valid `fullName` and an unregistered `email` to `POST /api/v1/auth/register`
- **THEN** Core creates an unverified `customer` record with `password_hash = null`, issues a single-use 24-hour verification proof digest, enqueues verification delivery, returns `202 Accepted`, and `/register` shows `AUTH-02` check-email guidance

#### Scenario: Existing unverified Customer reissues proof without overwriting name
- **WHEN** an unauthenticated caller submits `POST /api/v1/auth/register` for an already registered unverified `customer` email
- **THEN** Core revokes any prior unused verification proof, keeps the existing stored `full_name`, issues a new 24-hour proof, enqueues delivery, and returns the identical `202 Accepted` response

#### Scenario: Verified or operational email produces no new proof or disclosure
- **WHEN** an unauthenticated caller submits `POST /api/v1/auth/register` for an already verified Customer or operational email
- **THEN** Core creates no verification proof or email job and returns the identical `202 Accepted` response

#### Scenario: Invalid registration payload or malformed JSON returns deterministic error
- **WHEN** a caller sends malformed JSON or invalid `fullName`/`email` fields to `POST /api/v1/auth/register`
- **THEN** Core returns `400 BAD_REQUEST` for malformed JSON/content type or `422 VALIDATION_ERROR` with `details` for schema violations, and `/register` displays `COMMON-06`/`AUTH-01` while keeping safe input

### Requirement: Verification resend enforces shared non-enumerating rate limits
Per `BR-98`, `SEC-06`, `SCR-AUTH-02`, and `COMMON-11`, `POST /api/v1/auth/resend-verification` and `POST /api/v1/auth/register` SHALL share a normalized-email rate limiter enforcing a 60-second cooldown and 5 requests per rolling hour alongside per-IP budgets, returning identical `202` or `429` outcomes regardless of whether the email exists.

#### Scenario: Eligible resend replaces unused verification proof
- **WHEN** a caller submits `POST /api/v1/auth/resend-verification` for an unverified Customer after the 60-second cooldown and within hourly limits
- **THEN** Core revokes prior unused proofs for that user, issues a fresh 24-hour proof, enqueues delivery, and returns `202 Accepted` with generic guidance

#### Scenario: Cooldown or hourly threshold across register and resend returns 429
- **WHEN** `/register` or `/resend-verification` receives requests for the same normalized email within 60 seconds or exceeding 5 requests in a rolling hour, or exceeds IP limits
- **THEN** Core returns `429 RATE_LIMIT_EXCEEDED` with a `Retry-After` header and standard error envelope, and `/register` displays `COMMON-11`

#### Scenario: Unknown or verified email hits identical rate-limit outcomes
- **WHEN** a caller submits an unknown or already verified email to `POST /api/v1/auth/resend-verification` within or beyond the rate budget
- **THEN** Core enforces the same rate counters and returns the identical `202 Accepted` or `429 RATE_LIMIT_EXCEEDED` response without issuing proofs

### Requirement: Proof redemption activates account and sets password without auto-login
Per `FR-10`, `UC-07`, `BR-98`, `DEC-03`, `SCR-AUTH-03`, `AUTH-03`–`AUTH-05`, and `SEC-08`, `/verify-email` SHALL extract the proof from the URL fragment (`#token=...`), clear it from the URL/history without consuming it on page load, and submit `POST /api/v1/auth/verify-email` with an untrimmed password (8–72 UTF-8 bytes, distinct from email and `fullName`). Core SHALL atomically verify the user, store the password hash, and mark the proof consumed, returning `200 OK` with no session tokens.

#### Scenario: Valid proof and compliant password activate account without signing in
- **WHEN** a caller submits an unconsumed, unrevoked, non-expired proof and a compliant password to `POST /api/v1/auth/verify-email`
- **THEN** Core atomically hashes and stores the password, sets `email_verified_at`, marks `consumed_at`, returns `200 OK` with no JWT or `refresh_token` cookie, and `/verify-email` displays `AUTH-04` with navigation to `/sign-in`

#### Scenario: Opening verification page alone preserves proof validity
- **WHEN** a browser or link preview loads `/verify-email#token=<rawToken>` without submitting the password form
- **THEN** the SPA removes `#token=<rawToken>` from the browser URL/history into memory, makes zero verification mutations on `GET`, and allows subsequent submission

#### Scenario: Expired, consumed, revoked, or invalid proof fails safely
- **WHEN** a caller submits a missing, malformed, expired (`>= 24h`), already consumed, or superseded/revoked proof to `POST /api/v1/auth/verify-email`
- **THEN** Core returns `400 AUTH_VERIFICATION_INVALID` with a uniform generic message leaving account state unchanged, and `/verify-email` shows `AUTH-05` recovery guidance

#### Scenario: Non-compliant password leaves proof unconsumed
- **WHEN** a caller submits a password shorter than 8 bytes, longer than 72 UTF-8 bytes, or equal to the user's email or `fullName`
- **THEN** Core rejects the request with `422 VALIDATION_ERROR` and preserves the unconsumed verification proof for retry
