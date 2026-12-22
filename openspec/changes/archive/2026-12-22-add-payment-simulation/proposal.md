## Why

Core needs a Payment service that can accept an identified attempt against a locked checkout and recover its simulated result after a retry or restart. This first slice of issue #42 (`T-042-01` and the Payment side of `T-042-02`) supplies the execution boundary required by `FR-07`, `UC-12`, `BP-06`, `BR-28/35/84` and `ARC-04`.

## What Changes

- Activate `services/payment` with its own PostgreSQL migrations, runtime configuration, readiness, Compose integration, test scripts and generated OpenAPI.
- Implement the Payment-owned `S2S-01` initiation and `S2S-02` lookup contracts for `simulated` mode under `doc/api-design.md` §7.1 and §11.6. Authenticate Core with the approved `SEC-07` service scheme and enforce the operation-specific scopes.
- Persist one execution per authenticated sender and operation, keep the checkout amount and expiry stable, and return the same execution on an identical retry. Record definitive simulated success or failure from a recoverable local worker and persist its `payment_attempt_result` for later delivery under `AD-04` and `AD-08`.
- Leave Core's browser APIs `BKG-07/08`, live `S2S-05` delivery and reconciliation, compensation execution, gateway integration, and payment/result screens to their follow-up changes. Checkout and booking confirmation remain in Core under `AD-01` and `BR-32/56`.

## Capabilities

### New Capabilities

- `payment-simulation` — Private initiation, durable simulation and lookup of a Payment execution.

### Modified Capabilities

None.

## Impact

This change affects the Payment workspace, its DB and internal service configuration, shared schemas and service-contract constants, and the monorepo build and verification entry points. The dependency on #41 is the shape and meaning of the locked checkout snapshot. Tests can use contract fixtures for the Core caller, and later changes will connect the live booking and result flows.
