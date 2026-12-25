# User administration

## Purpose

Give Admins controlled access to account records and Staff/Manager provisioning while enforcing role, cluster and session rules.

## ADDED Requirements

### Requirement: Admin can browse private account records

Core SHALL restrict ADM-25 and ADM-26 to Admin and return only the account summary defined in the approved contract. SCR-ADM-13 SHALL support identity, role, cinema cluster and account-status filtering and pagination under FR-16, UC-21 and SEC-03/08.

#### Scenario: Admin filters and pages accounts
- **WHEN** an Admin supplies supported filters to ADM-25
- **THEN** Core returns the matching page in deterministic order with the filtered total, including an empty page for zero matches

#### Scenario: Admin opens an account
- **WHEN** an Admin calls ADM-26 with an existing user ID
- **THEN** Core returns the current allowlisted account and invitation metadata with `Cache-Control: no-store` and excludes credentials, internal session fields and proof data

#### Scenario: Invalid role, query, or resource
- **WHEN** a Guest, non-Admin, or Admin submits a browse request
- **THEN** Core rejects missing or invalid authentication with `401`, valid non-Admin access with `403`, an invalid filter or ID syntax with `422`, and a well-formed missing detail ID with `404`

#### Scenario: Admin recovers from an unsuccessful read
- **WHEN** a list or detail read is in flight, has no matches, or fails
- **THEN** the responsive Vietnamese UI shows the applicable loading, empty or error state and offers retry, clearing filters or return navigation as appropriate

### Requirement: Admin can invite Staff and Managers

ADM-27 SHALL provision one pending Staff or Manager account with a unique normalized email, a name and one active Cinema Cluster. Core SHALL issue one single-use 24-hour invitation and queue delivery under BR-98, BR-100 and BR-106.

#### Scenario: Invite joins a pending account to the requested cluster
- **WHEN** an Admin submits a valid invitation for a new email
- **THEN** Core creates the pending account and accepts the invitation for delivery using the specified role and cluster, and returns `201` with the safe account details

#### Scenario: Duplicate or invalid invitation is rejected
- **WHEN** an Admin submits an existing normalized email, an invalid role or a missing, unknown or inactive cluster
- **THEN** Core returns `409` for the duplicate or `422` for the invalid assignment and creates no account, proof or delivery

#### Scenario: Invitation retry preserves the original issuance
- **WHEN** an authorized Admin retries the same normalized request and idempotency key after a lost reply
- **THEN** Core returns the original accepted result with one account, proof and delivery, and rejects different input under that key with `409 IDEMPOTENCY_CONFLICT`

### Requirement: Admin can resend a pending operational invitation

ADM-28 SHALL target an unlocked, pending Staff or Manager account. A successful resend SHALL supersede the previous unused proof and queue a replacement for the current assignment under BR-98 and BR-100.

#### Scenario: Eligible resend replaces the previous proof
- **WHEN** Admin resends within the permitted issuance budget, including after a proof expires
- **THEN** Core returns `202`, activates the replacement proof for 24 hours and rejects future use of the superseded proof

#### Scenario: Rate limit and eligibility preserve the existing state
- **WHEN** a resend exceeds the 60-second cooldown, five sends per rolling hour, or applicable IP budget, or targets an account that is locked, activated or ineligible
- **THEN** Core returns `429` with `Retry-After` for budget exhaustion or `409` for the ineligible account, with zero new proofs or deliveries

#### Scenario: Resend preserves an unsaved account edit

- **WHEN** an Admin resends an invitation while editing the pending account in SCR-ADM-14
- **THEN** the editor refreshes the persisted invitation state and keeps unsaved account edits available to save separately

#### Scenario: Resend retries do not send twice
- **WHEN** an Admin retries an accepted resend with the original key
- **THEN** Core returns the original acknowledgement with the original expiry, even during the cooldown

### Requirement: Admin can change permitted account fields

ADM-29 SHALL validate the final role, cluster and account state before applying an edit. Role, cluster and lock-state changes SHALL invalidate existing access tokens, revoke refresh families and handle pending operational invitations atomically under BR-101, BR-106 and SEC-02/03.

#### Scenario: A security edit takes effect immediately
- **WHEN** an Admin changes the role, cluster or lock state of an eligible account
- **THEN** Core returns the new account state, rejects prior access and refresh credentials, and applies the new role and scope on the next eligible sign-in

#### Scenario: Pending operational assignment changes
- **WHEN** an Admin changes the role or cluster of an unlocked pending Staff or Manager account with sufficient issuance budget
- **THEN** Core invalidates the previous link and queues one replacement for the current assignment as part of the same commit
- **AND** if the budget is exhausted, Core returns `429` and preserves the previous assignment and proof

#### Scenario: Locking and unlocking a pending operational account
- **WHEN** Admin locks an eligible pending operational account and later unlocks it
- **THEN** the lock revokes its outstanding invitation, and the unlock leaves it pending with Admin resend available under BR-100

#### Scenario: Invalid patch cannot change security state
- **WHEN** an Admin attempts an invalid final role/cluster combination, a forbidden security transition, or a write with unsupported fields
- **THEN** Core returns the documented error and leaves account, session and invitation state intact

#### Scenario: Confirmed edits are reflected in the UI
- **WHEN** the Admin saves a valid edit or receives an error or uncertain response
- **THEN** SCR-ADM-14 confirms the verified result and relevant session consequences, or retains safe inputs and offers correction or recovery without claiming success
