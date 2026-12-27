# Proposal

## Why

Issue #98 reports that hold quotas count reservations, so one Guest can hold a whole room (FR-04, SEC-06, QAS-12). The SPA is served without the headers required by SEC-08, static assets rely on the host proxy for PERF-02, and internal logs hide SQLSTATE codes while exposing bound values (SEC-09, OPS-02). Payment production accepts published development credentials (OPS-01).

## What Changes

- Limit each booking to 8 physical seats in Core and the seat selection UI. A Couple counts as two (BR-87). Applies to new and edited holds for Guests and Customers.
- Send CSP, frame protection and `nosniff` from Web Nginx and compress JS and CSS.
- Document the proxy chain, matching `TRUST_PROXY_HOPS` and HSTS at Caddy, with regression tests for client attribution.
- Log SQLSTATE and constraint identifiers without row values. Reject development credentials and require the result relay in Payment production.

## Capabilities

### New Capabilities
- `booking-seat-limit`: Physical seat maximum per booking for `BKG-02` and `SCR-BKG-01`.
- `deployment-hardening`: Browser protection, compression, client attribution, internal error logs and Payment production credentials.

### Modified Capabilities

None.

## Impact

- `packages/shared`, `services/*`, `apps/web`, `e2e`, `doc/api-design.md` and `doc/deployment-azure.md`.
- `apps/web/nginx.conf` is also edited by PR #96. The changes touch different lines.
- `doc/business-rules.md` gains BR-112 for the limit proposed in #98, added at the repository owner's direction on 27 December 2026.
- `doc/csr-ssr-evaluation.md` records measurements without Nginx compression and is left as a historical result.
- Out of scope: Swagger delivery (#95) and deployment of this revision.
