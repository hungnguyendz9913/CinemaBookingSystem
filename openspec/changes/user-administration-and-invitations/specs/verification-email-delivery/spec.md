# Operational invitation delivery

## ADDED Requirements

### Requirement: Notification accepts and delivers operational invitations

Under BR-100/101, SEC-07/08 and DEC-10, Core SHALL submit `operational_invitation` jobs via S2S-06 using the existing service authentication, acknowledgement and replay rules. Notification SHALL send a link for SCR-AUTH-03 before proof expiry and protect the payload as it does for verification links.

#### Scenario: Durable intake accepts a fresh invitation and deduplicates retries
- **WHEN** Core commits a new proof and sends or retries its `operational_invitation.requested` outbox delivery
- **THEN** valid S2S-06 submissions with matching IDs and input produce one logical job, and the response confirms queue acceptance with no proof disclosure

#### Scenario: Superseded or expired delivery cannot activate the account
- **WHEN** a pending outbox invitation is superseded or reaches its expiry
- **THEN** Core cancels and scrubs a superseded job that has yet to be dispatched, delivery respects the expiry cutoff, and a stale link already in transit or delivered cannot be redeemed

#### Scenario: Template validates its link and protects data
- **WHEN** Notification receives a valid invitation or receives one with an untrusted link or invalid template data
- **THEN** a valid template escapes display text and contains the configured fragment link, invalid data is rejected, and proof and contact fields stay out of delivery logs and status responses

#### Scenario: Invitation support coexists with issued-ticket and account notifications

- **WHEN** Core submits an approved S2S-06 invitation, ticket, verification, email-change confirmation or credential notice to Notification
- **THEN** Notification validates and renders the matching template and exposes the existing sender-scoped delivery status under S2S-07
