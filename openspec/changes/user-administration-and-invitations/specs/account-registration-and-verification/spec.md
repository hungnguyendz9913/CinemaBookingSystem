# Operational account activation

## ADDED Requirements

### Requirement: Staff and Managers activate through the shared verification operation

Under BR-100/101 and SCR-AUTH-03, `verifyEmailAndSetPassword` SHALL accept a live operational invitation for its eligible pending Staff or Manager account and use the existing password validation and response contract. Core SHALL consume the proof and verify the account atomically.

#### Scenario: Operational invitee activates and signs in
- **WHEN** an eligible invitee submits their live proof and a valid password through SCR-AUTH-03
- **THEN** Core returns `200` with the existing message response and no session, consumes the proof, and allows subsequent login under the stored role and cluster

#### Scenario: Stale or invalid invitation is rejected uniformly
- **WHEN** an invitee submits an expired, already used or superseded proof, or the proof belongs to an ineligible or locked account
- **THEN** Core returns `400 AUTH_VERIFICATION_INVALID` without changing the account, and SCR-AUTH-03 offers generic recovery with guidance to contact Admin for an operational invitation

#### Scenario: Existing Customer resend cannot issue operational links
- **WHEN** a public caller supplies an operational account's email to registration or resend verification
- **THEN** the inherited generic Customer response and rate behavior apply and Core issues no operational invitation
