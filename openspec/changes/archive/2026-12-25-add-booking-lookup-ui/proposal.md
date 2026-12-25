## Why

The public lookup entry currently leads to a placeholder, and the production router has no authorized booking detail route. T-044-05 of issue #44 connects the approved Core lookup, OTP and detail operations to the Guest and Customer journey (FR-06/08/09, UC-13/14, UF-07).

## What Changes

- Build `SCR-BKG-06` at `/booking-lookup`. Show the limited booking summary, request and verify the email OTP, handle expiry and resend, and use the safe `COMMON-12` error shown in the supplied reference.
- Build `SCR-BKG-07` at `/bookings/:bookingId`. Show authorized booking details, masked contact, retained prices and electronic tickets. Reuse the existing QR components and ticket validity rules. Connect existing lookup, checkout result and owned-booking history entry points when available.
- Use the supplied `SCR-BKG-06`, `COMMON-12` and `SCR-BKG-07` frames for layout and visual review. Use the cancelled frame to verify the cancelled badge, retained details and invalidated ticket card. The cancellation button and dialog, `BKG-13` mutation and dedicated refund-status presentation in that frame belong to `T-044-06`.

## Capabilities

### New Capabilities

- `booking-lookup-ui` — Public code and OTP flow, authorized booking detail and ticket presentation.

### Modified Capabilities

## Impact

- `apps/web` routes, lookup and detail components, request handling, and in-memory booking authorization. Existing `BKG-09` through `BKG-12` Core contracts and Notification OTP delivery are dependencies. The existing `electronic-ticket-presentation` capability supplies QR components and rules.
