# Design

## Context

See `proposal.md` for motivation and scope (`EXT-04`, Issue #75 / `T-EXT-04-01`). Core Service already owns local authentication (`#20`), Customer profiles and email changes (`#37`), and password management (`#38`) backed by `core_db` (`users`, `account_tokens`, `refresh_tokens`, `email_change_requests`, `core_outbox_events`). `users` already allows `password_hash NULL` for verified Customer accounts while enforcing `chk_users_ops_password` for operational roles (`staff`, `manager`, `admin`). `refresh_token` cookies are restricted to `HttpOnly; SameSite=Strict; Path=/api/v1/auth`, and access JWTs live exclusively in SPA memory (`AuthSessionContext`) without `refresh_family_id`.

## Goals / Non-Goals

**Goals:**
- Implement standards-compliant Google OIDC Authorization Code + PKCE `S256` Customer sign-in and explicit password-reauthenticated Customer linking strictly inside `services/core` and `apps/web` (`AD-11`, `ARC-02`).
- Preserve `doc/database-design.md §2.2` column-for-column for `oauth_identities` and `oauth_flows` with zero extra columns or upstream schema rewrites.
- Prevent CSRF, replay, token leakage, account enumeration, race conditions against SPA `/auth/refresh` bootstrap, and database deadlocks (`SEC-01`–`SEC-09`, `QAS-22`, `QAS-23`).
- Maintain full automated coverage across unit, component, isolated-DB integration, and Docker Compose E2E layers using stubbed OIDC peers, plus one sanitized manual Google demo.

**Non-Goals:**
- Multi-provider OAuth, account unlinking, account merging, operational (`Staff`/`Manager`/`Admin`) Google sign-in, Google API access tokens, or altering baseline local auth/profile/password/email-change behavior.
- Adding a separate OAuth microservice (`ARC-02`) or persisting Google `access_token`/`refresh_token`/`id_token`.

## Decisions

### 1. Embed `EXT-04` inside Core using `openid-client` v6 (`AD-11`, `ARC-02`, `QAS-23`)
- **Choice:** Install exact-pinned `openid-client` (v6, ESM-native OpenID Foundation certified library) inside `services/core`, wrapped by a thin `google-oidc-client.js` adapter with bounded request timeout (`GOOGLE_OIDC_TIMEOUT_MS`, default `5000` ms) and cached discovery metadata.
- **Security boundary:** `GOOGLE_OIDC_ISSUER` defaults to `https://accounts.google.com`. When `NODE_ENV === "production"`, `parseEnv` strictly requires `GOOGLE_OIDC_ISSUER === "https://accounts.google.com"` (HTTPS only). `openid-client`'s `allowInsecureRequests` execute option is enabled **only** when `NODE_ENV !== "production"` and `GOOGLE_OIDC_ISSUER` targets an explicit `http://` local/E2E stub.
- **Alternative considered:** Hand-rolling OIDC discovery/JWKS/token exchange with `jose` + `fetch`. Rejected because Issue #75 §3 mandates an established OIDC library for ID-token and flow validation.
- **Verification spike:** Pin exact version, verify v6 API signatures (`discovery`, `buildAuthorizationUrl`, `authorizationCodeGrant`, `allowInsecureRequests`), and pass `pnpm run audit:ci` before writing behavioral tests.

### 2. Mount all four endpoints under `/api/v1/auth/google/*` (`OAU-00`–`OAU-03`)
- **Choice:** Place `OAU-00` (`GET /config`), `OAU-01` (`POST /start`), `OAU-02` (`POST /link/start`), and `OAU-03` (`POST /callback`) under `/api/v1/auth/google/*` rather than putting link initiation under `/api/v1/account/*`.
- **Rationale:** `refresh_token` is scoped to `Path=/api/v1/auth` and `SameSite=Strict` (`SEC-02`, `doc/system-architecture.md §8.3`), and access JWTs intentionally omit `refresh_family_id`. Placing `OAU-02` and `OAU-03` on `/api/v1/auth/*` lets the browser attach the restricted `refresh_token` cookie on same-origin `POST` requests so Core can bind `refresh_family_id` on `OAU-02` and reverify the live family on `OAU-03` without weakening `refresh_token` scope (`doc/system-architecture.md §6.6`).
- **Coupling note:** Future changes to `REFRESH_COOKIE_PATH` MUST keep `OAU-02` and `OAU-03` within that cookie path or explicit Google linking will fail.

### 3. Runtime availability probe `OAU-00` instead of build-time `VITE_*` flag (`AD-11`, `QAS-23`, `ARC-06`)
- **Choice:** Expose `OAU-00` `GET /api/v1/auth/google/config` returning `200 { enabled: boolean }` (`Cache-Control: no-store`), consumed via TanStack Query on `SCR-AUTH-01`/`02`. On `SCR-ACC-01`, `Profile.googleAccount.canLink` already incorporates runtime Google availability.
- **Alternative considered:** `VITE_GOOGLE_AUTH_ENABLED`. Rejected because `apps/web/Dockerfile` bakes `VITE_*` variables at image build time while Core toggles Google OAuth at runtime across local dev, Compose E2E, and Azure VM deployments.

### 4. Preserve `doc/database-design.md §2.2` schema verbatim (no `return_to` column; deterministic HMAC `nonce`)
- **No `return_to` column (`D1-A`):** `oauth_flows` contains strictly the documented columns (`id`, `state_hash`, `browser_binding_hash`, `nonce_hash`, `pkce_verifier_ciphertext`, `purpose`, `target_user_id`, `refresh_family_id`, `session_version`, `expires_at`, `consumed_at`, `created_at`). After `sign_in` success, `/auth/google/callback` navigates safely via `getDefaultHomeForRole(session.user.role)` (`/` for Customer); after `link` success, to `/account/profile`; on cancel/error, offers safe navigation to `/sign-in`, `/register`, or `/account/profile`. `localStorage` and `sessionStorage` stay completely empty (`expectEmptyWebStorage`).
- **Deterministic HMAC `nonce` (`D2`):** Compute `nonce = base64url(HMAC-SHA256(nonceKey, "oauth-nonce:" + flow.id + ":" + flow.state_hash))` using a subkey derived from `OAUTH_FLOW_ENCRYPTION_KEY`. Store `nonce_hash = sha256Hex(nonce)` in `oauth_flows.nonce_hash` and store **only** the AES-256-GCM encrypted `pkceCodeVerifier` (with AAD `oauth_flow:<flowId>:<stateHash>`) in `oauth_flows.pkce_verifier_ciphertext`. On callback, recompute `expectedNonce`, verify `timingSafeEqual(sha256Hex(expectedNonce), flow.nonce_hash)`, and supply `expectedNonce` to `openid-client`. This keeps `pkce_verifier_ciphertext` faithful to `doc/database-design.md §2.2` without storing plaintext nonce.

### 5. Dedicated `OAUTH_FLOW_ENCRYPTION_KEY` and all-or-nothing environment validation (`SEC-09`, `OPS-01`)
- **Choice:** Require `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_CALLBACK_URL`, and `OAUTH_FLOW_ENCRYPTION_KEY` (`<keyId>:<64-hex>`) all together or all absent (`superRefine` in `services/core/src/config/env.js`). Include `OAUTH_FLOW_ENCRYPTION_KEY` in `distinctSecrets` when set, reject known dev defaults in production, and verify `GOOGLE_CALLBACK_URL` origin is in `CORS_ALLOWED_ORIGINS` (or `APP_ORIGIN`) with pathname `/auth/google/callback`.
- **Alternative considered:** Deriving from `OUTBOX_ENCRYPTION_KEY` via HKDF. Rejected to honor `SEC-09` cryptographic secret separation and independent key rotation.

### 6. Strict Google email-authority rule (`BR-104`, `doc/system-architecture.md §6.6`)
- **Choice:** New Customer creation on `sign_in` requires strict boolean `email_verified === true` AND (`domain === "gmail.com"` OR (`typeof hd === "string" && hd.trim().length > 0 && domain === hd.trim().toLowerCase()`)). Explicit linking (`purpose = 'link'`) accepts any `BR-98`-verified email as long as `email_verified === true` and `normalizedGoogleEmail === user.email`.
- **Rationale:** Aligns with Google's official email-authority guidance cited in `doc/system-architecture.md §6.6` and defends against forged or domain-mismatched `hd` claims.

### 7. Non-enumerating error semantics, consumer impact, and additive `Profile.googleAccount` (`doc/api-design.md §2.2`, `SEC-08`)
- **Error codes:** Add `AUTH_OAUTH_INVALID` (`401`), `AUTH_OAUTH_CANCELLED` (`400`), `AUTH_OAUTH_INELIGIBLE` (`403`), `AUTH_OAUTH_LINK_CONFLICT` (`409`), and `AUTH_OAUTH_UNAVAILABLE` (`503`) to `packages/shared/src/contracts/index.js`.
- **Consumer check (`§2.2`):** Because `services/core`, `services/payment`, and `services/notification` share `errorEnvelopeSchema` (`z.enum(ERROR_CODES)`), regenerate and `redocly lint` OpenAPI specs across all three services (`pnpm -r --if-present run openapi:generate` and `check:openapi`).
- **Uniform ineligible feedback:** Local email collisions (Customer, unverified, locked, Staff/Manager/Admin), non-authoritative addresses, and linked locked/unverified/non-Customer accounts all return identical `403 AUTH_OAUTH_INELIGIBLE` with the same generic guidance to prevent account enumeration.
- **Additive `Profile.googleAccount`:** Extend `ACC-01`/`ACC-02` `Profile` DTO with `googleAccount: { linked: boolean, linkedAt: Nullable<Instant>, canLink: boolean }` (never returning `provider_subject`) and update strict schema & existing profile tests in lockstep.

### 8. Transaction locking order, reusable `issueSessionForUser`, and SPA callback/bootstrap coordination
- **Session helper refactor (`G2`):** Extract `issueSessionForUser(trx, user)` from `session-service.js` `login()` first, verify existing auth suites pass, and reuse it in `google-oauth-service.js` so session issuance, refresh rotation, and logout stay identical (`AVS-04`).
- **Atomic flow claim before outbound I/O:** `OAU-03` opens a short transaction (`SELECT ... FROM oauth_flows WHERE state_hash = ? FOR UPDATE`), verifies `consumed_at IS NULL`, `expires_at > clock_timestamp()`, and `timingSafeEqual(bindingHash)`, and updates `consumed_at = clock_timestamp(), pkce_verifier_ciphertext = NULL` **before** calling Google. No PostgreSQL lock is held during outbound HTTP calls.
- **Canonical lock order for `link`:** Always lock `users` (`FOR UPDATE`) first, then `lockRefreshFamily(trx, flow.refresh_family_id)` — identical to `session-service.js` and `account-repository.js` to prevent deadlocks with `/auth/refresh` or Admin updates (`ADM-29`).
- **SPA `/auth/google/callback` race & StrictMode protection:**
  1. On mount (`useLayoutEffect`), capture `code`, `state`, `error` into a ref guarded against React 19 StrictMode double-invoke and immediately scrub the URL via `window.history.replaceState(null, "", "/auth/google/callback")`.
  2. Wait until `AuthSessionProvider` bootstrap finishes (`!isChecking`) before sending `POST /api/v1/auth/google/callback`. For `link`, if bootstrap rotated `RT_1 → RT_2`, the browser now sends live `RT_2` in the same bound `refresh_family_id`, which Core accepts seamlessly; if the session was revoked during consent, bootstrap clears state and Core rejects linking with `401 AUTH_SESSION_REVOKED`.
  3. On `sign_in` success, apply the session through `AuthSessionContext.completeGoogleSignInSession(session)` using `coordinateLogin` (`BroadcastChannel` + Web Lock).
  4. Validate `authorizationUrl` on the SPA (`https:` in production; `http:` permitted only in non-production dev/stub) before `window.location.assign`.

### 9. Consolidated cleanup, Nginx headers, Azure overlay, and E2E OIDC stub
- **Cleanup consolidation (`G7`):** Extend `services/core/src/workers/proof-cleanup-worker.js` with `purgeExpiredOauthFlows()` instead of adding a new background timer to `server.js`.
- **Nginx & Azure (`G1`):** Add `location = /auth/google/callback` (`Cache-Control: no-store`, `Referrer-Policy: no-referrer`) to `apps/web/nginx.conf` (repo has no `vercel.json`). Keep Google env vars optional in `services/docker-compose.yml` and `services/docker-compose.prod.yml` so existing Azure deployments without Google configured stay green (`QAS-23`), and document optional production configuration in `doc/deployment-azure.md`.
- **E2E OIDC stub (`G5`, `G6`):** Add a zero-dependency Node 22 OIDC stub (`e2e/fixtures/google-oidc-stub.js` + `e2e/compose-google-oauth.yml`) on `cinema_net:4099` activated only when `scripts/isolated.js` runs `mode === "e2e"`. Both Core and Playwright Chromium (`network_mode: "service:web"` on `cinema_net`) reach `http://google-oidc-stub:4099`, `GOOGLE_CALLBACK_URL` is `http://localhost:3000/auth/google/callback`, and E2E overrides raise `RATE_LIMIT_OAUTH_START_IP_MAX` and `RATE_LIMIT_OAUTH_CALLBACK_IP_MAX`.

## Test Layer & QA Gate Mapping (`requirement.md §§5–7`, `system-architecture.md §10.3`)

| Scenario group | Unit (`Vitest`) | Component (`RTL`) | Integration (`Vitest + Supertest`, isolated `core_db`) | E2E (`Playwright` on Compose) | QA / Security Gates |
| --- | --- | --- | --- | --- | --- |
| Schemas, `ERROR_CODES`, env parsing & logger redaction | `packages/shared/tests/google-oauth-schemas.test.js`, `account-schemas.test.js`, `services/core/tests/unit/google-oauth-env-and-logger.test.js` (≥ 8 cases each) | — | — | — | `audit:ci`, `lint`, `typecheck`, `SEC-09` |
| `oauth_identities`/`oauth_flows` constraints, rollback & cleanup | — | — | `services/core/tests/integration/google-oauth-migration.test.js` (`rollBackThrough`, unique/check/FK, worker scrub & 24h purge) | — | `DB-REV-06`, Core coverage ≥ 60% |
| OIDC adapter, PKCE/nonce/AES-GCM, email authority, name sanitization | `services/core/tests/unit/google-oidc-client.test.js`, `google-oauth-service.test.js` (≥ 8 cases each) | — | — | — | `QAS-22`, Core coverage ≥ 60% |
| `OAU-00`/`01`/`03` `sign_in` (linked, changed provider email, new Gmail/Workspace, collisions, non-authoritative, locked/unverified/ops, Google-only preservation incl. `ADM-29`, replay/expired/bad-nonce/`email_verified`, cancel, `503`, `429`, concurrent `Promise.all`) | `session-and-origin.test.js` | — | `services/core/tests/integration/google-oauth-signin.test.js` (stubbed OIDC client) | `e2e/tests/google-oauth.spec.js` (local OIDC stub) | `QAS-22`, `QAS-23`, `AVS-04`, `SEC-01/02/05/06/08` |
| `ACC-01` `googleAccount`, `OAU-02`/`03` `link` (password verify, `BR-98` non-Gmail link, history/session preservation, `BR-111` email change preservation, wrong password, mismatched email, duplicate `sub`/slot incl. `Promise.all`, logout/password/role/lock during consent, rotated refresh family) | `account-service.test.js` | — | `services/core/tests/integration/google-oauth-linking.test.js`, updated `account-profile-and-history.test.js` | `e2e/tests/google-oauth.spec.js` | `BR-101`, `BR-104`, `BR-111`, `SEC-02/03/08` |
| OpenAPI 3.1 contract parity across all services | `services/core/tests/unit/google-oauth-openapi.test.js` | — | — | — | `pnpm -r --if-present run check:openapi` |
| `SCR-AUTH-01/02`, `/auth/google/callback`, `SCR-ACC-01` (URL scrub before POST, StrictMode single-submit, bootstrap wait, loading/success/cancel/error/conflict, `COMMON-09`, safe redirect validation, responsive `360/768/1280`, zero Web Storage) | `apps/web/tests/unit/auth-session-and-redirect.test.js`, `api-error-mapper.test.js` | `apps/web/tests/component/google-oauth-screens.test.jsx`, updated `account-screens.test.jsx` | — | `e2e/tests/google-oauth.spec.js` (`expectEmptyWebStorage`, `expectNoHorizontalOverflow`) | `check:bundle` (≤ 250 KB gzip), `nginx -t`, `UI-01..04` |
| Compose/Azure infrastructure & live dev Google smoke demo | `scripts/isolated.test.js`, `scripts/deploy-azure.test.js`, `scripts/deploy-azure.compose.test.js` | — | — | `pnpm run test:infra`, `pnpm run test:e2e` | Manual Google dev demo recorded cleanly with zero credentials/artifacts |

No test layer is omitted.

## Risks / Trade-offs

- **Race between `AuthSessionProvider` bootstrap `/auth/refresh` and `/auth/google/callback`** → Callback scrubs URL immediately on mount, waits for `!isChecking` before posting to Core, and Core accepts any live unrevoked refresh token in the bound `refresh_family_id`.
- **Two browser tabs starting Google OAuth concurrently** → The second start overwrites `google_oauth_flow`; the first tab receives `401 AUTH_OAUTH_INVALID` with a safe retry prompt and zero partial state.
- **Pre-exchange flow consumption on transient Google outage (`503`)** → Flow cannot be replayed by design (`QAS-22`); user restarts cleanly from `/sign-in` or `/account/profile`.
- **Adding `ERROR_CODES` affects strict schemas across Payment and Notification** → Regenerate and lint all three service OpenAPI YAML specs in the same PR.
- **Figma edit access unavailable for `D5iljSJ4KMfNIpmyCyVhQO`** → Complete full responsive/state delta specification in `doc/ui-prototype.md §9` and record manual Figma sync status transparently.

## Migration Plan

1. Deploy database migration `202612260002_create_oauth_tables.js` (`CREATE TABLE oauth_identities`, `CREATE TABLE oauth_flows`, constraints and `idx_oauth_flows_expires_at`). Fully additive; zero changes to existing tables.
2. Deploy Core and Web with Google env vars optional (`enabled: false` by default when unset, preserving zero-downtime compatibility for environments without Google OAuth configured).
3. To enable Google OAuth in an environment, configure `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_CALLBACK_URL`, and `OAUTH_FLOW_ENCRYPTION_KEY` in the private `.env` file and register `${APP_ORIGIN}/auth/google/callback` in Google Cloud Console.
4. **Rollback:** Unset the four Google env vars (disables `EXT-04` immediately via `OAU-00` `{ enabled: false }` without breaking local auth); if full schema rollback is required, run `knex migrate:down` (`DROP TABLE oauth_flows; DROP TABLE oauth_identities;`).
