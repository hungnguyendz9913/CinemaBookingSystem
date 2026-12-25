# Proposal

## Why

Admin needs a way to manage accounts and provision Staff and Managers for a single Cinema Cluster under FR-16 and UC-21. Issue #39 extends the merged #20 authentication foundation with the administrative contracts that issue #22 left to a separate review.

## What Changes

- Add Admin-only account list and detail reads, identity/role/cluster/status filters and pagination, and controlled edits in SCR-ADM-13/14.
- Add Staff/Manager invitation and resend with one active Cinema Cluster at assignment. Reuse SCR-AUTH-03 and the existing verification request for proof redemption and password setup under BR-98 and BR-100.
- Revoke sessions and handle pending invitations on security changes under BR-101 and SEC-02. Preserve the actor matrix and role/cluster constraints.
- Extend the existing Notification job contract with the operational invitation template. Record contract approval and publish the approved API design before starting implementation.

## Capabilities

### New Capabilities

- `user-administration` provides Admin-only account browsing, controlled edits, invitation issuance and resend.

### Modified Capabilities

- `account-registration-and-verification` adds Staff/Manager activation through the existing verification operation.
- `verification-email-delivery` adds invitation outbox and template delivery through the existing service boundary.

## Impact

Core owns user, proof, session and outbox transactions. Notification owns invitation delivery under S2S-06. The SPA reuses the Admin shell, venue reads ADM-01/03 and SCR-AUTH-03. Update the Core and Notification OpenAPI descriptions with the approved contracts. Follow requirement.md FR-16 and SEC-02/03/08, business-rules.md BR-98/100/101/106, actor-analysis.md System administration, database-design.md §2.2, and api-design.md §§2, 5.1 and 7. Scope excludes Customer profile management, Google Sign-In and operator Admin bootstrap.
