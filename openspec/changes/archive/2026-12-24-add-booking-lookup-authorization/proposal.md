## Why

Issue [#44](https://github.com/hungnguyendz9913/CinemaBookingSystem/issues/44) requires Guests and Customers to recover booking information without exposing private details or usable QR codes to someone who only knows the booking code. `T-044-02` implements the approved API contract in `doc/api-design.md` §§6.6 and 11.9 for the lookup and detail journeys in `SCR-BKG-06/07` and `UC-14`.

## What Changes

- Implement the limited public booking summary (`BKG-09`), booking email OTP request and verification (`BKG-10/11`), and authorized booking and ticket detail (`BKG-12`).
- Persist booking-scoped challenges and grants in Core. Enforce expiry, single use, resend and attempt limits, and strict credential selection under BR-102/103 and SEC-03/06/08.
- Deliver `booking_lookup_otp` through the existing `S2S-06` notification operation. Publish runtime OpenAPI, prepare synthetic fixtures, and verify the Core–Notification flow through Mailpit.
- Provide the API and OTP authority for the downstream lookup/detail UI and cancellation changes. The cancellation write operation, refund execution and frontend implementation are assigned to later #44 changes.

## Capabilities

### New Capabilities

### Modified Capabilities

- `booking-lookup-cancellation-api` — Add observable implementation requirements for `BKG-09`–`BKG-12`, including rate-limit recovery, OTP delivery and credential-scoped ticket disclosure. The approved `BKG-13` requirements remain in the main spec for the cancellation change.

## Impact

Core owns the public routes, booking data and migration. The shared notification schema and Notification template extend `S2S-06`. This change reuses Customer authentication from #20, checkout and confirming-payment data from #41/#42, and the ticket/QR read path from #43. The existing `BKG-04` response and ticket delivery remain compatible. Compose and Mailpit exercise the backend journey before `T-044-05` binds the screens.
