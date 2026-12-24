## Context

`T-044-02` implements `BKG-09`–`BKG-12` and `booking_lookup_otp` from API Design §§6.6/11.9 and the `booking-lookup-cancellation-api` spec. Core already has booking codes, stored checkout contact, retained pricing, guest checkout grants and #43 ticket issuance. `BKG-04` reads a checkout projection. Notification's database already permits `booking_lookup_otp`, while `packages/shared/src/schemas/notification.js` and the Notification renderer do not process that template yet. The Core challenge table described in Database Design §2.5 needs a migration.

## Goals / Non-Goals

**Goals**

- Serve code-only summary, email proof and current authorized booking/ticket detail to the upcoming lookup UI.
- Reuse the existing checkout, ticket, outbox and Notification infrastructure under Core-owned booking authorization (AD-01/03/04, SEC-07 and DEC-10).

**Non-Goals**

- `BKG-13`, cancellation/refund writes, Admin permissions, check-in UI and `SCR-BKG-06/07/08` rendering belong to their respective changes. `BKG-12` reads Core's current cancellation eligibility and refund status.

## Decisions

### Public routes and rate limits

Use strict input validation and an explicit response allowlist, with existing Express error handling, `Cache-Control: no-store`, and redaction of booking codes, OTP, grant headers/tokens and QR data (SEC-03/06/08 and OPS-02). Send the code in the request body. Keep the stored code format and comparison behavior. Put dedicated per-operation IP limiters in the existing Core perimeter, with configurable deployment defaults aligned with current Core policies for comparable public queries, resend and verification. Keep these counters independent from account endpoints. Use the trusted-proxy policy and bound request size. The global limit remains active alongside the per-operation limits and durable booking budgets. Sharing the global limiter alone would let one public route exhaust the others before the booking controls apply.

### Serialize proof operations in Core

Add `booking_lookup_challenges` with the booking FK, unique grant hash, timestamp and history fields from Database Design §2.5. Use a booking-row lock before reading DB time or changing any challenge, with Core time evaluated after lock acquisition. The same transaction handles the 60-second resend interval, five sends per rolling hour, replacement of unused OTPs and encrypted outbox insert. Verification counts failed checks across challenges in the rolling 10-minute budget, persists failure accounting on rejected attempts, and atomically consumes the current OTP and stores the new scoped grant hash on success. At the expiry boundary both proof and grant are unusable. Replacement leaves existing grants on their original deadline. Follow Architecture §6.3 for the keyed OTP digest and independent random grant using existing runtime crypto utilities and validated secret configuration. Durable history avoids reset on resend or restart. OTP can only be issued when a recorded recipient exists. For a pre-review booking without a recorded recipient, plan to use the safe unavailable response (`404 RESOURCE_NOT_FOUND`) and create no challenge or email intent.

### Extend Notification through the existing envelope

Add a strict `booking_lookup_otp` variant to the shared envelope and existing Core dispatcher and Notification renderer. Use the stored booking email, opaque challenge ID and six-digit OTP. Scope the S2S call with the same service authorization and deduplication policy as the existing intake. One accepted issuance creates one `deliveryId`. Transport retry reuses it and respects `sendBefore` equal to OTP expiry. A resend creates a distinct operation. Core owns challenge state and can reject a superseded OTP even if its email arrives late. Notification renders the code in email and uses existing encrypted job storage and worker expiry checks. Using the existing outbox allows the public request to report queued work independently of SMTP availability.

### Authorize exactly one detail path

- On `BKG-12`, reject simultaneous explicit bearer and `X-Booking-Access` with `400`. Reuse current Customer authentication and ownership policy, or validate the live booking-bound OTP grant. When neither explicit credential is supplied, use the existing matching unexpired `guest_checkout` grant on a confirmed Guest booking. Failed explicit paths end with their own safe error. A checkout grant stays read-only and keeps its existing expiry.
- Reuse selected Core joins and #43 ticket read logic. Read booking, seat/concession snapshots and ticket status consistently so a cancelled or checked-in ticket cannot be projected as a usable QR. Apply the confirmed booking and valid ticket guards, and render each Couple selection as one ticket with two seat labels. Keep real booking and ticket IDs. Take the format and duration from the stored showtime, and project only masked name/email (`null` when unavailable). Preserve ticket email status, `totalVnd` and refund state under the approved contract. Calculate the advisory G-07 hint from current Core state and keep it independent from the caller's authority to cancel.
- Use the existing Core browser perimeter for the `X-Booking-Access` header. Check preflight on allowed origins and redaction in the test harness. Keeping `BKG-12` separate preserves the established shape and permissions of `BKG-04`.

## Risks / Trade-offs

- Concurrent verify or resend and older mail can produce stale attempts. Test one successful redemption, one accepted concurrent send and continued counting across replacement using separate transactions on a real PostgreSQL test DB.
- Notification can accept the job and lose the acknowledgement. Test a repeat with the same delivery ID and expiry deadline, and check that the worker sends one logical email while a superseded code cannot authorize access.
- Tests and error logs can expose sensitive fixtures. Assert redaction and keep OTPs, tokens and QR payloads out of test names, screenshots and diagnostics.

| Scenario | Verification |
| --- | --- |
| Summary, validation, masks and ticket projection | Vitest unit suites and Core Supertest with isolated Core test DB. Assert exact public fields, retained showtime/price data, no private leakage and the expected 200/4xx responses. |
| OTP, expiry, abuse and redemption races | Core unit and isolated DB integration, using controlled time/fixture timestamps and concurrent connections. Exercise limit boundaries, credential precedence and outside-scope cases. |
| Delivery and deadlines | Shared schema unit, Notification renderer unit and isolated Notification DB intake/worker integration with a controlled SMTP transport. Stub peers in service integration. Run API-driven Playwright on Compose against real Core, Notification and Mailpit for email receipt, OTP verification and authorized detail. |
| Existing checkout and contract compatibility | Run `BKG-04`/ticket notification regressions, coverage and project CI gates, and regenerate and lint Core and Notification OpenAPI. React component and browser UI journeys are assigned to `T-044-05/06`, where UI behavior changes. |

## Migration Plan

Apply the additive Core migration after the existing booking and outbox migrations. Test both an empty test DB and an upgrade with existing checkout/ticket rows. Deploy the shared contract and Notification support before enabling Core's OTP producer so new jobs can be accepted immediately. Keep synthetic fixture recipients in test/Compose data and obtain OTPs from Mailpit. If rollout needs to be reverted, stop new OTP issuance and retain the additive table and queued jobs through their deadlines. Leave existing checkout and ticket email paths available.
