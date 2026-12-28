## Context

`BKG-04` reaches `checkout()` through the existing booking guard in `services/core/src/routes/showtimes.js`. The service loads the owned booking row and checks the live Guest grant before returning its checkout projection. Confirmed results already derive `booking.status` and ticket and email state from that server response. `apps/web/src/features/booking/payment-checkout.jsx` renders a placeholder in the confirmed result. The active `payment-checkout-ui` delta specifies that placeholder until the contract provides the code. The change follows AD-01, ARC-04, BR-34/102, SEC-08, API Design §§6.4 and 11.5, Database Design §2.5 and Screen Specification `SCR-BKG-05`.

## Goals / Non-Goals

- Return the original booking code on the authorized confirmed checkout read and show it in the existing result summary.
- Keep this change scoped to the `BKG-04` read and `SCR-BKG-05`. Payment reconciliation, code-based lookup and OTP, operational check-in and ticket issuance are separate flows.

Issue #97 R2 defines what the checkout must return and display. This design selects `BKG-04` because the result screen already uses it for authoritative state. The `electronic-ticket-issuance` delta replaces the conflicting restriction on booking codes in this read projection and preserves the QR exclusion, ticket counts and `S2S-07` delivery status handling.

## Decisions

1. **Expose an additive field on the checkout read.** Add `bookingCode` as an optional response field on `BKG-04` and populate it from `bookings.booking_code` when the stored booking status is `confirmed`. Omit it in other statuses. Reading the owned row after the booking guard and Guest grant check uses the same trust boundary as the checkout projection. Existing booking codes, including historical formats within the database length limit, are displayed verbatim. Keep the field on the read response, with the shared write and confirmation replay shapes outside its scope. Use a read-specific OpenAPI schema or extension so checkout write responses do not advertise the field. Synchronize API Design and regenerate checked-in OpenAPI.
2. **Keep checkout authorization and privacy at the current boundary.** Continue requiring a Customer owner or matching live Guest checkout grant. Preserve existing missing or out-of-scope response semantics and `Cache-Control: no-store`. Render the code as text in `SCR-BKG-05` without putting it in navigation URLs, storage or telemetry. BR-102 continues to govern retrieval through booking-code lookup and its OTP grant.
3. **Use the authoritative result already loaded.** Render the code from `BKG-04` when Core reports `confirmed`, using the existing “Mã đặt chỗ” row. Ticket issuance visibility and email status can change independently. A confirmed response from an older API without the additive field can use the existing accessible unavailable state. Keep the same result loader on refresh or manual recheck. `BKG-08` describes a payment attempt and remains separate from the booking code.
4. **Test at the ownership and presentation boundaries.** Use the existing Core Vitest/Supertest PostgreSQL suite for owner and Guest success, stale or foreign grants, unauthorized reads and absence on pending, expired or cancelled responses. Verify the documented shape and generated OpenAPI using the existing contract test. Use React Testing Library for the confirmed, missing-field and non-confirmed result states. Compose/Playwright covers checkout to result and reload, comparing the displayed code with the authorized API result and checking the URL. Follow Requirements §7 and Architecture §§7.1 and 10.3 for the affected gates.

## Risks / Trade-offs

- Checkout read and write projections share code → Scope the field to the authorized `BKG-04` call and verify mutation and replay contracts.
- Web and Core deployments can briefly run different revisions → Use an additive response and the accessible fallback until the response supplies a code.

## Migration Plan

Deploy the additive Core contract and the Web reader together or in that order. Both use the existing database field. A Web rollback restores the previous result presentation.

## Open Questions

The current scope follows issue #97 R2 and the approved checkout authorization model.
