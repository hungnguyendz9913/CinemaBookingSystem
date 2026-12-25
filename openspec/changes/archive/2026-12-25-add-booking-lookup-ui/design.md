## Context

`router.jsx` has a public `/booking-lookup` placeholder and an optional `bookingDetailRoute` registration under `CheckoutShell`. `PaymentCheckout` already uses that registration to enable the result screen's ticket link. `features/tickets` contains `ElectronicTicketSection`, `ElectronicTicketCard`, QR rendering and status formatters. Core provides `BKG-09`–`BKG-12` under API Design §§6.6/11.9. The four supplied images are visual references. `ui-prototype.md` §7 and Screen Specification `SCR-BKG-06/07` define the additional limited-summary, OTP and expiry states.

## Goals / Non-Goals

**Goals**

- Implement public lookup, current booking-scoped authorization and two responsive screens using the existing shells, UI primitives and electronic ticket components.
- Connect available authorized result/history entries, support explicit refresh, and clear restricted data on loss or change of booking authority.

**Scope boundary**

T-044-06 owns the cancel button and dialog (`SCR-BKG-08`), `BKG-13` client mutation and dedicated refund panel (`PAYMENT-09/10/11`). This change covers the cancelled detail shell and unusable tickets from `BOOKING-08`. The code-verification flow uses the approved OTP API and Notification template. Independent booking-history implementation, ticket resend/download and service/API changes are outside scope.

## Decisions

1. Reuse the current route architecture (§7.3, Sitemap §4). Lazy-load `/booking-lookup` in `PublicShell`. Mount one `/bookings/:bookingId` under `CheckoutShell` by using the existing `bookingDetailRoute` extension and enabling the real checkout result link. Preserve the originating lookup, result or available history navigation through an allowlisted origin marker. Direct links use safe destinations. `AccountBookingsRoute` is currently a placeholder. Keep the existing account navigation and support owner deep links through `BKG-12`; the future history screen can link to the same detail route.
2. Separate lookup, challenge and proof. Post trimmed case-preserving codes with the approved ASCII syntax, render only the four public fields and request OTP on user action. Use fields `challengeId`, `expiresAt`, `resendAvailableAt` and `Retry-After` rather than extending timers locally. Permit leading zeroes, discard the previous challenge on successful replacement, and prevent stale in-flight responses from reinstating old data after code/challenge changes. `404` uses one safe lookup alert, `422` on verification uses generic invalid/expired proof copy, `429` honors server delay, and network failures allow a scoped retry (BR-102/103, COMMON-11/12).
3. Select exactly one detail path per visit (API Design §6.6, SEC-03/08). Code flow for either role uses in-memory `{bookingId, bookingAccessToken, expiresAt}` and `X-Booking-Access`; owned entry uses the current Customer bearer/state, and Guest checkout entry uses its matching live cookie with no explicit credential. Never retry denied explicit access using a different credential. Preserve only benign navigation provenance across reload. For lost OTP context, expiry, sign-out or actor/booking changes, clear grant, private detail and QR as applicable, cancel or ignore stale requests and give safe recovery. Prevent private DTOs or credentials from entering persistent caches, URLs, telemetry, or route history state. Ordinary refresh uses the same selected path and never extends authority.
4. Match the reference hierarchy with existing tokens (UI-01/04/06). `SCR-BKG-06` uses a compact centered form with an inline error above the input. Add summary and OTP panels in the same layout. `SCR-BKG-07` uses a header with origin-aware Back and Refresh, two cards at desktop and a single-column flow as space narrows. Show source data such as format, duration, retained totals, masked contact and readable ticket IDs, even when IDs differ from the image examples. Format VND and dates consistently with existing formatters. Mount `ElectronicTicketSection` with the approved DTO. Render QR locally only for valid tickets on a confirmed booking, with one QR for a Couple selection and no QR value in alternative text. The cancelled reference informs the invalidated-ticket layout, and its amber refund block is a handoff reference for T-044-06.

## Risks / Trade-offs

- A credential change during a delayed response can expose private detail. Test overlapping transitions, current-grant enforcement, cache/state disposal and stale-response suppression with controlled clocks and requests.
- The references do not show intermediate proof states. Follow DEC-05 and use the same visual hierarchy for the limited summary, send, verification and expiry states. Verify keyboard focus, announcement of safe errors, contrast, touch target sizes and no horizontal overflow at 1280, 768 and 360 px.
- Use Vitest for authority, timer and response logic, React Testing Library for route and component states, and Playwright on Compose with real paid Guest fixtures and Mailpit. Rerun Core integration contracts for `BKG-09`–`BKG-12` as compatibility checks. OTPs, QR values, codes and credentials stay out of retained traces and screenshots with real test data.

## Migration Plan

Deploy after the verified Core/Notification lookup contracts. Web-only rollout uses existing route URLs. The prior web build can restore the placeholder and conditional result link without a database migration.

## Open Questions

The provided references and approved API establish the current scope. The cancellation/refund reference includes controls reserved for the next change.
