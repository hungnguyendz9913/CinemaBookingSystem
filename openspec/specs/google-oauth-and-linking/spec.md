# google-oauth-and-linking Specification

## Purpose

Provides Core-owned Google OpenID Connect Customer sign-in, runtime provider availability discovery, explicit password-reauthenticated Customer Google account linking, single-use PKCE flow governance, and responsive Vietnamese auth/profile UI flows under `EXT-04` and `BR-104`.

## Requirements

### Requirement: Runtime Google OAuth configuration endpoint exposes availability without secrets
Per `EXT-04`, `AD-11`, `ARC-06`, `SEC-08`, and `QAS-23`, `OAU-00` (`GET /api/v1/auth/google/config`) SHALL return `200 OK` with `Cache-Control: no-store` and `{ enabled: boolean }` reflecting Core's runtime Google OAuth configuration without exposing credentials, client identifiers, or callback secrets. When disabled, local authentication and profile operations MUST remain fully usable.

#### Scenario: Configuration probe reports disabled state when Google credentials are absent
- **WHEN** Core runs without Google OAuth credentials configured and a caller requests `GET /api/v1/auth/google/config`
- **THEN** Core returns `200 OK` with `Cache-Control: no-store` and `{ "enabled": false }`, local authentication continues unaffected, and `POST /api/v1/auth/google/start` returns `503 AUTH_OAUTH_UNAVAILABLE`

#### Scenario: Configuration probe reports enabled state when all Google settings are configured
- **WHEN** Core runs with valid `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_CALLBACK_URL`, and `OAUTH_FLOW_ENCRYPTION_KEY` and a caller requests `GET /api/v1/auth/google/config`
- **THEN** Core returns `200 OK` with `Cache-Control: no-store` and `{ "enabled": true }` containing no provider secrets or client identifiers

### Requirement: Google sign-in initiation creates a single-use browser-bound PKCE flow
Per `EXT-04`, `SEC-05`, `SEC-06`, `QAS-22`, `doc/system-architecture.md §6.6`, and `doc/database-design.md §2.2`, `OAU-01` (`POST /api/v1/auth/google/start`) SHALL enforce trusted `Origin`, IP rate limits, and strict JSON validation, persist a 10-minute `sign_in` `oauth_flows` row with hashed `state`/`browser_binding`/`nonce` and encrypted PKCE `S256` verifier, set the `google_oauth_flow` cookie, and return `{ authorizationUrl }`.

#### Scenario: Trusted caller starts a Google sign-in flow
- **WHEN** a browser from an allowlisted `Origin` posts `{}` to `POST /api/v1/auth/google/start` while Google OAuth is enabled
- **THEN** Core inserts a `purpose = 'sign_in'` row in `oauth_flows` with `target_user_id`, `refresh_family_id`, and `session_version` all `NULL`, an encrypted PKCE verifier, and 10-minute expiry, sets the `google_oauth_flow` cookie (`HttpOnly`, `SameSite=Strict`, `Path=/api/v1/auth`, `Max-Age=600`, `Secure` when `COOKIE_SECURE=true`), and returns `200 OK` with `Cache-Control: no-store` and a Google OIDC `authorizationUrl` containing `code_challenge_method=S256`, `state`, and `nonce`

#### Scenario: Untrusted origin or unknown fields are rejected before creating a flow
- **WHEN** a caller invokes `POST /api/v1/auth/google/start` with an untrusted `Origin` or unexpected JSON properties
- **THEN** Core returns `403 AUTH_ORIGIN_FORBIDDEN` for untrusted origins or `422 VALIDATION_ERROR` for unknown fields, creates zero `oauth_flows` rows, and sets zero cookies

#### Scenario: Excessive start requests trigger rate limiting
- **WHEN** requests to `POST /api/v1/auth/google/start` from one IP exceed the configured limit
- **THEN** Core returns `429 RATE_LIMIT_EXCEEDED` with a `Retry-After` header and creates zero `oauth_flows` rows

### Requirement: Google callback enforces atomic flow consumption, OIDC verification, and token non-persistence
Per `EXT-04`, `SEC-05`, `SEC-08`, `SEC-09`, `QAS-22`, `doc/system-architecture.md §6.6`, and `doc/database-design.md §2.2`, `OAU-03` (`POST /api/v1/auth/google/callback`) SHALL validate `Origin`, atomically claim the live `oauth_flows` row and scrub `pkce_verifier_ciphertext` before token exchange, verify ID token signature, `iss`, `aud`, `exp`, `nonce`, and boolean `email_verified === true`, clear `google_oauth_flow`, and never persist Google tokens.

#### Scenario: Replayed, expired, or browser-mismatched callback is rejected with zero session
- **WHEN** a caller submits an unknown, expired (> 10 minutes), already-consumed, concurrently replayed, or cookie-mismatched `state` to `POST /api/v1/auth/google/callback`
- **THEN** Core rejects the request with `401 AUTH_OAUTH_INVALID`, clears `google_oauth_flow`, issues zero sessions, and creates zero `users` or `oauth_identities` rows

#### Scenario: Invalid provider ID token or unverified email claim is rejected
- **WHEN** the Google OIDC exchange returns a token with an invalid signature, wrong `iss`, wrong `aud`, expired `exp`, mismatched `nonce`, or `email_verified` that is not strict boolean `true`
- **THEN** Core rejects the request with `401 AUTH_OAUTH_INVALID`, keeps the flow consumed and scrubbed, issues zero sessions, and persists zero provider tokens

#### Scenario: Cancelled Google consent consumes the flow without disturbing active sessions
- **WHEN** a caller submits `{ state, error: "access_denied" }` with a matching live `google_oauth_flow` cookie to `POST /api/v1/auth/google/callback`
- **THEN** Core consumes and scrubs the `oauth_flows` row, clears `google_oauth_flow`, preserves any existing `refresh_token` cookie untouched, and returns `400 AUTH_OAUTH_CANCELLED`

#### Scenario: Provider timeout or outage fails safely after flow consumption
- **WHEN** Google's OIDC discovery or token endpoint times out or fails during `POST /api/v1/auth/google/callback`
- **THEN** Core leaves the flow consumed and scrubbed, persists zero sessions or identities, clears `google_oauth_flow`, and returns `503 AUTH_OAUTH_UNAVAILABLE`

### Requirement: Google sign-in resolves linked identities by subject and creates only authoritative Customers
Per `EXT-04`, `BR-98`, `BR-101`, `BR-104`, `SEC-01`, `SEC-02`, and `SEC-08`, `OAU-03` (`purpose = 'sign_in'`) SHALL resolve `(google, sub)` first for active verified Customers without altering local email on provider email changes, never auto-link local email collisions, and create a verified Google-only Customer only when no local email matches and Google is authoritative (`@gmail.com` or matching Workspace `hd`).

#### Scenario: Linked active verified Customer signs in via Google subject even after provider email change
- **WHEN** a valid `sign_in` callback carries a `(google, sub)` linked to an active, verified, unlocked `Customer` whose Google email differs from `users.email`
- **THEN** Core preserves `users.email` unchanged, issues a standard Core access JWT and `refresh_token` cookie (`HttpOnly`, `SameSite=Strict`, `Path=/api/v1/auth`), and returns `200 OK` with `{ purpose: "sign_in", session }` where the session works with `/api/v1/account/profile`, `/api/v1/auth/refresh`, and `/api/v1/auth/logout`

#### Scenario: New Customer with Gmail or matching Workspace hosted domain is provisioned as verified Google-only account
- **WHEN** a valid `sign_in` callback carries an unlinked `(google, sub)` with no matching `users.email` and either an `@gmail.com` address or a non-empty `hd` claim matching the email domain
- **THEN** Core atomically inserts a verified `Customer` (`password_hash = NULL`, `email_verified_at` set, sanitized non-empty `full_name`) and its `oauth_identities` row, issues a standard Core session with `hasLocalPassword: false`, and preserves existing Google-only restrictions (`401` on local password login, `403` on `CRD-01`/`ACC-04`, generic no-proof `202` on `CRD-02`, `422` on `ADM-29` operational role promotion)

#### Scenario: Local email collision, non-authoritative address, or ineligible account returns uniform 403 without auto-linking
- **WHEN** a valid `sign_in` callback matches an existing local `users.email` (verified Customer, unverified Customer, locked Customer, or operational Staff/Manager/Admin), presents an unlinked non-authoritative address (neither `@gmail.com` nor matching `hd`), or resolves a linked `(google, sub)` whose user is locked, unverified, or no longer `Customer`
- **THEN** Core returns `403 AUTH_OAUTH_INELIGIBLE` with identical safe generic guidance across all ineligible branches, issues zero sessions, sets zero `refresh_token` cookies, and inserts zero rows into `users` or `oauth_identities`

#### Scenario: Concurrent new Customer sign-in callbacks preserve atomic uniqueness
- **WHEN** two concurrent valid `sign_in` callbacks race to create a new Customer for the same Google identity or email
- **THEN** database unique constraints (`uq_users_email`, `uq_oauth_provider_sub`) prevent duplicate rows or orphaned `users` rows and the losing request fails cleanly without leaking partial state

### Requirement: Explicit Google link initiation verifies local password and binds the active Customer session
Per `EXT-04`, `BR-101`, `BR-104`, `SEC-02`, `SEC-05`, and `doc/system-architecture.md §6.6`, `OAU-02` (`POST /api/v1/auth/google/link/start`) SHALL require an authenticated verified Customer with a local password, trusted `Origin`, current-password verification, and an active `refresh_token` cookie, persisting `target_user_id`, `session_version`, and `refresh_family_id` into a 10-minute `link` `oauth_flows` row.

#### Scenario: Wrong current password or ineligible caller is rejected on link initiation without ending Customer session
- **WHEN** a `Customer` submits a wrong `currentPassword` to `OAU-02`, or a Google-only Customer / operational user calls `OAU-02`
- **THEN** Core returns `401 AUTH_INVALID_CREDENTIALS` (leaving the active Customer session intact and counting toward credential rate limits with `skipSuccessfulRequests: true`) for wrong password, or `403 AUTH_FORBIDDEN` for Google-only or non-Customer callers, creating zero `oauth_flows` rows

#### Scenario: Valid local Customer initiates link flow bound to active session family
- **WHEN** an authenticated verified `Customer` with a local password and no existing Google link submits the correct `currentPassword`, a trusted `Origin`, and their active `refresh_token` cookie to `OAU-02`
- **THEN** Core inserts a `purpose = 'link'` row in `oauth_flows` bound to `target_user_id`, `session_version`, and `refresh_family_id`, sets `google_oauth_flow` without altering `refresh_token`, and returns `200 OK` with `{ authorizationUrl }`

### Requirement: Explicit Google link completion rechecks live session state, matches verified emails, and enforces uniqueness
Per `EXT-04`, `BR-101`, `BR-104`, `BR-111`, and `doc/system-architecture.md §6.6`, `OAU-03` (`purpose = 'link'`) SHALL recheck live Customer role, unlocked/verified status, `session_version`, and an unrevoked `refresh_token` cookie in the bound `refresh_family_id`, require verified Google email equal to `users.email`, atomically enforce unique constraints on `oauth_identities`, and preserve bookings and the active session.

#### Scenario: Verified local Customer links Google with matching verified email including BR-98 non-Gmail addresses
- **WHEN** an authenticated verified `Customer` with a local password confirms their current password on `OAU-02`, consents to Google with a verified email matching `users.email` (including a `BR-98`-verified non-Gmail address), and completes `OAU-03` (including after normal `refresh_token` rotation within the same `refresh_family_id`)
- **THEN** Core atomically inserts one `oauth_identities` row for `(user_id, 'google')`, preserves `users.id`, booking history, `session_version`, and the active `refresh_token` cookie, returns `200 OK` with `{ purpose: "link", linked: true, provider: "google", linkedAt }`, and subsequent local email change under `BR-111` preserves the linked Google subject

#### Scenario: Mismatched email or unique provider/slot conflict fails safely and preserves both accounts and session
- **WHEN** `OAU-03` (`purpose = 'link'`) receives a verified Google email differing from `users.email`, a `(google, sub)` already linked to another user (including under concurrent `Promise.all` linking), or a Customer who already has a linked Google identity
- **THEN** Core returns `409 AUTH_OAUTH_LINK_CONFLICT`, inserts zero `oauth_identities` rows, preserves both accounts and booking histories, and keeps the caller's active `refresh_token` session intact

#### Scenario: Session revocation, logout, credential change, lock, or role change during consent blocks linking
- **WHEN** the target Customer logs out, changes password or email (`session_version` increments), is locked, or is reassigned away from `Customer` between `OAU-02` and `OAU-03`
- **THEN** Core rejects `OAU-03` with `401 AUTH_SESSION_REVOKED` and inserts zero `oauth_identities` rows

### Requirement: Customer profile exposes Google link status and cleanup purges expired OAuth flows
Per `EXT-04`, `BR-99`, `BR-104`, `SEC-08`, and `doc/database-design.md §2.2`, `ACC-01` (`GET /api/v1/account/profile`) and `ACC-02` (`PATCH /api/v1/account/profile`) SHALL include `googleAccount: { linked, linkedAt, canLink }` without exposing `provider_subject`. Periodic cleanup SHALL scrub `pkce_verifier_ciphertext` on expired `oauth_flows` and delete expired or consumed `oauth_flows` rows older than 24 hours.

#### Scenario: Customer profile reports accurate Google link status and eligibility
- **WHEN** an authenticated `Customer` reads `GET /api/v1/account/profile` or updates `PATCH /api/v1/account/profile`
- **THEN** Core returns `googleAccount` with `linked: true` and `linkedAt` (UTC instant) once linked (`canLink: false`), or `linked: false, linkedAt: null` with `canLink: true` only when the Customer has a local password and Google OAuth is enabled, while never returning `provider_subject`

#### Scenario: Periodic cleanup scrubs expired PKCE ciphertexts and removes aged flow rows
- **WHEN** the periodic cleanup sweep runs over `oauth_flows` containing expired unconsumed rows, aged (> 24h) consumed/expired rows, and live (< 10m) unconsumed rows
- **THEN** cleanup sets `pkce_verifier_ciphertext = NULL` on expired rows, deletes rows whose expiry/consumption is older than 24 hours, and leaves live unconsumed flows untouched

### Requirement: SPA auth, callback, and profile screens implement responsive Vietnamese Google OAuth journeys
Per `EXT-04`, `UI-01`–`UI-04`, `ARC-07`, `SEC-01`, `SEC-08`, `doc/screen-specification.md §12`, `doc/ui-states.md §16`, and `doc/ui-prototype.md §9`, the SPA SHALL render `Tiếp tục với Google` on `SCR-AUTH-01`/`02` when enabled, scrub OAuth query parameters from `/auth/google/callback` before posting to Core, and expose Google link status and password-confirmed `Liên kết Google` on `SCR-ACC-01` with zero Web Storage and responsive layouts.

#### Scenario: Callback route strips query artifacts before posting and coordinates with session bootstrap
- **WHEN** Google redirects the browser to `/auth/google/callback?code=...&state=...&iss=...` or `?error=access_denied&state=...`
- **THEN** the web proxy serves `/auth/google/callback` with `Cache-Control: no-store` and `Referrer-Policy: no-referrer`, the SPA immediately removes `code`/`state`/`error`/`iss` from the address via `history.replaceState`, displays Vietnamese loading feedback (`EXT-AUTH-01`), waits for initial session bootstrap to settle before issuing a single `POST /api/v1/auth/google/callback` (forwarding optional RFC 9207 `iss` when present), keeps `localStorage` and `sessionStorage` empty, and navigates safely to `/` on `sign_in` success or `/account/profile` on `link` success

#### Scenario: Cancelled, ineligible, or conflicted callback shows safe Vietnamese guidance and recovery
- **WHEN** `/auth/google/callback` receives `AUTH_OAUTH_CANCELLED`, `AUTH_OAUTH_INELIGIBLE`, `AUTH_OAUTH_LINK_CONFLICT`, `AUTH_OAUTH_INVALID`, or `AUTH_OAUTH_UNAVAILABLE`
- **THEN** the SPA renders safe generic Vietnamese feedback (`EXT-AUTH-01` / `EXT-AUTH-02`) without disclosing account existence or internal errors, leaves any signed-in Customer profile/session intact after failed linking, and offers safe navigation to `/sign-in`, `/register`, or `/account/profile`

#### Scenario: Customer profile displays linked state and password-confirmed Google linking form
- **WHEN** an authenticated `Customer` opens `SCR-ACC-01` (`/account/profile`) at `360`, `768`, or `1280 px`
- **THEN** the page displays the Google linked status badge without horizontal overflow, exposes `Liên kết Google` with a current-password confirmation form only when `googleAccount.canLink` is `true`, validates `authorizationUrl` before redirecting, preserves the profile/session on wrong password or failed linking, and hides linking controls for Google-only or already-linked accounts
