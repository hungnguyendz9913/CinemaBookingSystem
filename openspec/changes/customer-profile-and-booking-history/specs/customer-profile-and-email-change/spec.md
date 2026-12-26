## ADDED Requirements

### Requirement: Customer profile inspection and permitted field edits
Core SHALL expose `GET /api/v1/account/profile` (`ACC-01`) and `PATCH /api/v1/account/profile` (`ACC-02`) exclusively to authenticated Customers with `Cache-Control: no-store` (`FR-10`, `UC-09`, `BR-99`, `SEC-03`, `SEC-08`, `doc/api-design.md` §4.2).

#### Scenario: Account requests rejected before routing
- **WHEN** Core rejects an account request during JSON parsing or global rate limiting
- **THEN** the error response SHALL include `Cache-Control: no-store` just like the routed response (API design §2)

#### Scenario: Read current customer profile
- **WHEN** an authenticated Customer requests `GET /api/v1/account/profile`
- **THEN** Core returns `200 OK` with `Cache-Control: no-store` and `{ fullName, email, emailVerified, phone, canChangeEmail, pendingEmailChange }`.
- **AND** `canChangeEmail` is `true` only for an active, unlocked, verified Customer with a local password hash; Google-only accounts receive `false`.
- **AND** `pendingEmailChange` exposes only live unexpired progress flags and expiry for the current `session_version`, or `null`; raw proofs, proof hashes, and `password_hash` are never returned.

#### Scenario: Update permitted profile fields while preserving prior booking snapshots
- **WHEN** an authenticated Customer submits `PATCH /api/v1/account/profile` with valid `fullName` (trimmed 1–150 chars, no control chars) and/or `phone` (normalized `^\+?[0-9]{7,15}$` within 30 raw chars, or `null` to clear)
- **THEN** Core updates only the supplied fields on `users`, preserves omitted fields, leaves all prior `bookings.contact_*` snapshots unchanged, and returns `200 Profile` with `Cache-Control: no-store`.
- **AND** empty payloads, blank strings, unknown write fields (such as `email` or `role`), or non-Customer roles are rejected with `422 VALIDATION_ERROR` or `403 AUTH_FORBIDDEN` respectively.

### Requirement: Dual-mailbox email change request and confirmation
Core SHALL expose `POST /api/v1/account/email-changes` (`ACC-04`) and `POST /api/v1/account/email-changes/confirm` (`ACC-05`) enforcing `BR-109` and `BR-111` (`doc/api-design.md` §§4.2, 11.2; `doc/database-design.md` §2.2).

#### Scenario: Initiate email change with current password and replacement rules
- **WHEN** an eligible Customer submits `POST /api/v1/account/email-changes` with a valid `currentPassword` and unused normalized `newEmail`
- **THEN** Core verifies the local password, enforces the 60-second replacement cooldown and 5 requests per rolling hour per account (`429 RATE_LIMIT_EXCEEDED` with `Retry-After`), closes any prior open request and supersedes its pending outbox jobs, creates one open request with 30-minute expiry and two independent 32-byte CSPRNG proof digests, enqueues two `email_change_confirmation` notifications (current and proposed mailboxes), and returns `202 Accepted` with `Cache-Control: no-store`.
- **AND** wrong current password or identical email returns `422 VALIDATION_ERROR`, a taken email returns `409 CONFLICT`, and accounts without a local password receive `403 AUTH_FORBIDDEN`.

#### Scenario: Confirm both mailbox proofs in either order and revoke sessions atomically
- **WHEN** the same authenticated Customer redeems the current and proposed mailbox proofs via `POST /api/v1/account/email-changes/confirm` in either order before expiry and with matching `session_version`
- **THEN** the first valid proof marks that mailbox confirmed and returns `200 EmailChangeProgress` with `status: "pending"` while keeping the current email and active sessions intact.
- **AND** the second valid proof rechecks uniqueness under concurrency (`409 CONFLICT` closes and scrubs the request with no account mutation), atomically updates `users.email`, `users.email_verified_at`, and increments `users.session_version`, closes and scrubs the request, revokes all active `refresh_tokens` families and unused `account_tokens` proofs, enqueues `credential_change_notice` to both old and new addresses, clears the refresh cookie, and returns `200 EmailChangeProgress` with `status: "completed"`.

#### Scenario: Reject expired, replaced, replayed, or mismatched proofs safely
- **WHEN** a caller submits a missing, unknown, expired, already-used, replaced, wrong-account, or stale-`session_version` proof
- **THEN** Core returns safe `422 AUTH_VERIFICATION_INVALID` without disclosing proof ownership or state, commits closure/scrubbing if the open request expired or lost session version, and leaves the account email unchanged.

#### Scenario: Expire an abandoned request and preserve session revocation
- **WHEN** no mailbox link is opened before the 30-minute deadline
- **THEN** Core rejects both links, scrubs the proposed address and both digests during periodic cleanup, and removes terminal metadata after 24 hours under Architecture §5.4.
- **AND** rolling back and reapplying the account migration preserves previously revoked sessions, existing bookings and issued tickets.

### Requirement: Customer profile and email-change confirmation UI (`SCR-ACC-01`)
The SPA SHALL render `/account/profile` and `/account/confirm-email` in Vietnamese with Light Mode design tokens, responsive layouts (`360`/`768`/`1280 px`), and `COMMON`/`AUTH-08`/`AUTH-12` states (`doc/screen-specification.md` `SCR-ACC-01`).

#### Scenario: Edit profile with dirty exit protection and recovery
- **WHEN** a Customer edits name or phone on `/account/profile`
- **THEN** unsaved edits are protected by `COMMON-09` confirmation on navigation, confirmed saves update the shell/user state (`COMMON-08`), validation errors appear beside fields (`COMMON-06`), and unknown mutation outcomes block repeat submissions until an authoritative read succeeds (`COMMON-13`).

#### Scenario: Confirm email change from URL fragment without leaking proof
- **WHEN** a visitor opens `/account/confirm-email#proof=<raw>` signed out or signed in
- **THEN** the SPA stores the proof strictly in RAM, immediately strips `#proof=` from the browser URL/history, never stores it in Web Storage or `returnTo`, sets `no-referrer`, redirects signed-out visitors to `/sign-in?returnTo=%2Faccount%2Fconfirm-email`, and redeems the proof only upon explicit user button activation.
- **AND** upon `status: "completed"`, the SPA wipes private session/query state, notifies sibling tabs, and directs the Customer to sign in again with the new email (`AUTH-12`).

#### Scenario: Another login replaces the session during confirmation
- **WHEN** a previous session's ACC-05 response or ACC-01 reconciliation arrives after a new login
- **THEN** the stale response SHALL NOT change the active customer's profile, clear the new session, or announce success (AUTH-12)
- **AND** a new login by the same customer with an outstanding email write SHALL require a fresh read before repeating it

#### Scenario: Retry delay survives navigation
- **WHEN** ACC-04 or ACC-05 returns 429 with Retry-After and the customer leaves and returns in the same session
- **THEN** the application SHALL prevent resubmission until that operation's original deadline (COMMON-11)

#### Scenario: Confirmation outcome is unknown on return
- **WHEN** an ACC-05 response is lost or ambiguous and the customer returns to confirmation
- **THEN** the application SHALL offer an ACC-01 status check and prevent another POST until successful reconciliation (COMMON-13)
- **AND** failed checks SHALL preserve the retry guard without persisting the proof

#### Scenario: Uncertain confirmation preserves unused proof when one mailbox is confirmed
- **WHEN** an ACC-05 POST fails with an uncertain outcome (such as a network drop before reaching Core) and ACC-01 reconciliation returns a live `pendingEmailChange` with either mailbox confirmed (`{ current: true, proposed: false }` or `{ current: false, proposed: true }`) or neither mailbox confirmed
- **THEN** the SPA SHALL preserve the held proof in RAM, display the authoritative mailbox confirmation flags and expiry, and re-enable explicit confirmation so the Customer can complete the change without reopening the email link (`BR-111`, `COMMON-13`)
- **AND** the SPA SHALL NOT infer proof consumption from the other mailbox's confirmation or automatically replay POST during reconciliation

#### Scenario: Uncertain confirmation handles consumed proofs and expiry safely
- **WHEN** Core already consumed the submitted proof before the response was lost, or the pending request expired, was replaced, or was closed
- **THEN** retrying a consumed first-mailbox proof SHALL be rejected safely with `422 AUTH_VERIFICATION_INVALID`, clearing the RAM proof without falsely reporting completion
- **AND** a `401 AUTH_SESSION_REVOKED` response on ACC-01 after a lost second-mailbox completion SHALL clear private state and the held RAM proof and redirect to sign-in with generic session-ended guidance without claiming email-change completion (`AUTH-08`, `AUTH-12`)
- **AND** `pendingEmailChange: null`, live expiry while open, authenticated logout, or cross-account switch SHALL clear the RAM proof and block submission while keeping proofs out of Web Storage

#### Scenario: Rate-limited profile save
- **WHEN** ACC-02 returns 429 with Retry-After
- **THEN** SCR-ACC-01 SHALL identify the profile save, keep the draft and block clicks and form submissions until that deadline (COMMON-11)

#### Scenario: Replacement login during a profile save
- **WHEN** a new login replaces the current session before ACC-02 completes, including a login by the same customer
- **THEN** the prior response SHALL NOT update the active user, profile cache, draft or feedback

#### Scenario: Concurrent profile and email forms
- **WHEN** a customer starts ACC-02 or ACC-04 on SCR-ACC-01
- **THEN** the page SHALL prevent the other form from submitting until the first write settles and preserve the pending confirmation status in the profile

#### Scenario: Rate-limited profile reads and reconciliation
- **WHEN** ACC-01 returns 429 with Retry-After during initial load, navigation back to SCR-ACC-01, or COMMON-13 status reconciliation from SCR-ACC-01 or /account/confirm-email
- **THEN** the application SHALL enforce that session-scoped deadline across route transitions and reconciliation buttons, display Vietnamese wait guidance, and allow fresh ACC-01 reads again after expiry or session change (COMMON-11, COMMON-13)

#### Scenario: Profile retry becomes available
- **WHEN** the last profile read failed with 429 and the deadline expires or a replacement login clears it while the failed read is still displayed
- **THEN** SCR-ACC-01 SHALL replace the wait instruction with `Bạn có thể thử lại ngay.` and allow retry when no read is in flight
- **AND** previously loaded profile data SHALL remain marked as potentially stale until a successful read (COMMON-05)
