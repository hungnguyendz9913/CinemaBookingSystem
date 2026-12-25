## Context

`use-booking-detail.js` sends BKG-12 and BKG-13 through `requestJson` with a bearer captured from `BookingVisit`. The hook treats a 401 as denial even when the response is `AUTH_TOKEN_EXPIRED` and the Customer still has a valid refresh session. The shared `AuthSessionProvider.authorizedRequest` already coordinates one renewal and a retry with the original options. It guards the retry with the session generation. The existing auth spec and API Design §§2.1, 6.6 and 11.9 define the relevant request, booking authority and idempotency boundaries.

## Goals / Non-Goals

**Goals**

- Recover initial detail reads, manual refreshes and confirmed cancellations for the same Customer owner after access-token expiry.
- Keep one active cancellation intent through renewal, preserve the original key and body, and continue to apply the existing receipt and refund reconciliation rules.
- Keep Guest authority separate and clear restricted booking data when the original authority is lost.

**Scope boundary**

- Web booking-detail dispatch, visit lifetime and regression tests. The shared auth coordinator, wire contracts, storage and service-side cancellation operation are existing dependencies.

## Decisions

1. **Use the shared account request flow for owner operations.** Pass `useAuthSession().authorizedRequest` into the booking-detail flow for an authenticated Customer owner. Use `credentials: "omit"` on explicit booking requests. The provider's own `/auth/refresh` call carries the refresh cookie under its existing rules. A confirmed OTP visit keeps `X-Booking-Access` with cookie credentials omitted, and a checkout-cookie read sends only its checkout authority. Centralizing token renewal in the provider preserves its single-flight and session-generation checks under BR-101 and the session-authentication spec.
2. **Bind the request to a booking visit and account identity.** The owner dispatch and effect dependencies use a stable request function and the visit identity. A same-account token rotation must let the running request finish with the renewed bearer. Route changes, account changes and definitive loss of authority still abort or ignore outstanding requests and clear booking data, QR and pending cancellation state. `CheckoutShell` currently keys its booking provider by actor, so verify that a revoked owner visit cannot be recreated as a Guest checkout read when auth state clears, including a direct detail URL with no origin state. Keep the detail visit identity across that transition at the narrowest boundary that preserves the existing checkout guards. An explicitly opened Guest booking visit still follows the approved checkout rules in API Design §6.6.
3. **Keep request options stable across the auth retry.** Build the cancellation intent and options once per confirmed action. Use the same path, method, body, `Idempotency-Key` and cancellation signal for both sends. Let renewal and the authenticated retry remain inside the same in-flight operation. On an uncertain outcome after retry, follow the existing BKG-12 reconciliation and explicit retry policy. A definitive authorization failure clears the view through the existing recovery path. Ownership errors, session revocation and OTP failures retain their approved handling under BR-42/101–103 and SEC-02/03/08.
4. **Verify with the real auth client at the Web boundary.** In `booking-detail.test.jsx`, supply `createAuthApi` with the controlled fetch implementation to exercise the provider's refresh handling. Use controlled promises for abort and account-change cases and assert sanitized request metadata. In Compose Playwright, use an owned confirmed booking and return `AUTH_TOKEN_EXPIRED` once for each targeted owner operation. Let the real refresh, retry, cancellation and detail requests run. Exercise both the owner success path and the existing Guest OTP journey. Existing Core API integration tests provide contract regression evidence for the unchanged server endpoints (QA-01–04/07, Architecture §10.3).

## Risks / Trade-offs

- A refreshed bearer can recreate the hook's callback if it is captured, causing effect cleanup to abort a write or launch a competing detail load. Assert a single logical cancellation and the expected request sequence.
- Revocation can clear the auth provider before the original request settles. Verify denial from a previously visible booking, with no Guest fallback and no stale QR restoration.
- Refresh failure can happen while there is a visible cancellation dialog or retained detail. Use the current safe recovery surface, clear private data and keep recoverable errors for still-authorized operations separate from definitive denial.

## Migration Plan

Deploy the Web bundle update with the existing Core and auth contracts. A Web rollback uses the previous bundle. Database migrations are unnecessary for this change.

## Open Questions

The review and existing contracts define the requested behavior. The direct-detail revocation regression determines how much of the detail visit boundary needs adjustment during apply.
