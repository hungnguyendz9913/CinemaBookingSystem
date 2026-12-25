## Why

The [PR #80 review](https://github.com/hungnguyendz9913/CinemaBookingSystem/pull/80#discussion_r5052776155) found that owner booking requests bypass the shared session refresh flow. `401 AUTH_TOKEN_EXPIRED` currently sends Customers to booking recovery even when the account session can still be renewed.

## What Changes

- Recover Customer-owner BKG-12 initial loads and manual refreshes through the existing account session flow. Retry the original operation once after successful renewal for the same Customer.
- Recover Customer-owner BKG-13 after access-token expiry with the original `{ "confirm": true }` body and `Idempotency-Key` for the same cancellation intent.
- Fail closed when account renewal fails, the session is revoked, or the original request loses its authorized context. Retain the separate Guest booking OTP and checkout-cookie rules.
- Add regressions for owner detail, cancellation, and the authorization boundary under FR-09, BR-42/101–103 and SEC-02/03/08.

## Capabilities

### New Capabilities

### Modified Capabilities

- `booking-lookup-ui`: Recover owner requests on `SCR-BKG-07/08` through the approved session lifecycle and preserve the cancellation intent across renewal.

## Impact

- Web booking-detail request dispatch and visit lifetime, with component and Compose browser tests.
- Existing Core BKG-12/13 and account refresh contracts are the inputs to the fix. Core, Notification, Payment, and storage migrations are outside the change scope.
