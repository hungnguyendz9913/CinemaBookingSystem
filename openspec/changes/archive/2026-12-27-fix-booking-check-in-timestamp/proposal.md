## Why

[Issue #97 R3 (A-15)](https://github.com/hungnguyendz9913/CinemaBookingSystem/issues/97#r3--check-in-timestamp-a-15) requires operational booking detail to show the recorded check-in time. Core currently returns `checkedInAt: null` for every ticket in `OPS-08`, although `OPS-11` already writes the timestamp and `SCR-OPS-06` already renders it when supplied (`FR-15/17`, `UC-20/22`, `BR-48/92`).

## What Changes

- Populate `OPS-08` ticket `checkedInAt` from the matching `check_ins.checked_in_at` record. Return `null` when a ticket has no admission record.
- Preserve Admin and Manager access, current cluster enforcement, response privacy and the existing ticket and cancellation behavior.
- Verify the recorded instant in the API and the existing `SCR-OPS-06` display under `UF-08/09`.

## Capabilities

### New Capabilities

- `operational-booking-check-in-timestamp` specifies the authoritative timestamp projection on the existing operational booking detail contract.

### Modified Capabilities

## Impact

- Core read path in `services/core/src/services/operational-bookings.js`, API Design §5.6, the existing OpenAPI field description, and regression coverage for Core and the Web journey.
- The existing `Nullable<Instant>` response and `check_ins` schema from Database Design §2.5 support the fix. The Web detail component already consumes the field.
