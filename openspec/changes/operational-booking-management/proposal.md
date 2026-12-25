# Proposal

## Why

Managers and Admins need the operational booking list and detail required by `FR-15` and `UC-20`. [Issue #46](https://github.com/hungnguyendz9913/CinemaBookingSystem/issues/46) also requires Admins to cancel eligible whole bookings under `BR-93`, with verified refund status shown separately.

## What Changes

- Propose three Core operations for scoped booking list, scoped detail and Admin cancellation. Review the proposed API extension and incorporate the approved contract into `doc/api-design.md` before endpoint or client implementation (`T-046-01`, API design §§1–2, 7).
- Implement paginated booking inspection with authorized filters and limited personal information. Managers read only within their assigned cinema cluster, Admins can read across clusters, and Staff have no access (`T-046-02`, `BR-75/76/92`, `SEC-03/08`).
- Implement the Admin-only confirmation with a required reason. Use the shared whole-booking cancellation service and track the single full refund of the confirming payment through the existing compensation contract (`T-046-03`, `BR-38`–`BR-42/93`, `BP-07`, architecture `AD-02/08`).
- Deliver Vietnamese, responsive `SCR-OPS-05` and `SCR-OPS-06` in the existing Operations shell with filter restoration, safe recovery after conflicting writes and separate booking/refund statuses (`UF-08/09`, UI States `OPERATIONS-01`, `BOOKING-06`–`09`, `PAYMENT-09`–`11`).

## Capabilities

### New Capabilities

- `operational-booking-management` covers scoped Operations booking inspection, Admin whole-booking cancellation and verified refund feedback.

### Modified Capabilities

## Impact

- Core owns the browser operations, scoped reads and Admin authorization. Core also owns booking, ticket, seat and audit changes. Payment owns compensation execution under `S2S-03/04/05`. See `doc/system-architecture.md` §11 (`AD-01`–`AD-04`, `AD-08`).
- The web app replaces the Operations booking placeholder and adds guarded booking detail. Guest lookup/cancellation screens, check-in and reporting are outside #46.
- Dependencies are #20/#25 for authorization, #21 for Compose and CI, #22 for API conventions, #39 for current cluster assignments, #41 for booking snapshots and #44 for the shared cancellation and refund path. Verify the available integration interfaces before applying the reviewed design.
