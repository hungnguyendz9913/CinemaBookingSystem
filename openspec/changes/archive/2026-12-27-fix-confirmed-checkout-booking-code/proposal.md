## Why

[Issue #97 R2 (A-18)](https://github.com/hungnguyendz9913/CinemaBookingSystem/issues/97#r2--booking-code-a-18) requires returning the booking code to the authorized Guest or Customer on confirmed checkout, replacing the result placeholder, and updating the API contract and tests. Core stores the unique code under BR-34, but the current `BKG-04` response omits it and `SCR-BKG-05` shows a placeholder (UC-03/04/12–14).

## What Changes

- Add `bookingCode` to the authorized `BKG-04` response for a confirmed booking. Use the stored code and the existing Customer ownership or Guest checkout grant.
- Show the returned code in `SCR-BKG-05` when Core confirms the booking, independently of ticket and email availability.
- Update the ticket issuance specification's projection rule to permit the code on an authorized confirmed checkout read and protect QR payloads. Document the read contract in API Design, Screen Specification and OpenAPI. Verify the authorization boundary, non-confirmed states and the result across reload.

## Capabilities

### New Capabilities

- `confirmed-checkout-booking-code` defines how the authorized checkout read exposes the stored code and how the result screen presents it.

### Modified Capabilities

- `electronic-ticket-issuance` aligns the existing `BKG-04` projection requirement with the confirmed-only booking-code rule while preserving ticket and email status semantics and QR privacy.

## Impact

- Core's checkout projection and `BKG-04` OpenAPI response, the Web payment result and their integration, component and Compose tests.
- Database Design §2.5 already defines `bookings.booking_code`. The work uses that stored value within the existing scope of `BKG-04` under API Design §6.4, with booking-code lookup and OTP authorization governed separately by BR-102.
