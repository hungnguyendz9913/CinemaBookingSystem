## Context

T-044-05 registered `SCR-BKG-07` and its `BKG-12` reader in `apps/web/src/features/booking-lookup/booking-detail.jsx`. `BookingVisit` selects owner bearer, an in-memory OTP grant, or the Guest checkout cookie. `BookingDetails` owns the authorized projection and refresh, and `ElectronicTicketSection` already hides unusable QR codes for cancelled bookings. Core's `BKG-13` and the simulated refund handoff are implemented. The browser currently reads cancelled bookings but has no self-service cancellation mutation or refund panel.

The governing sources are API Design §§2.1, 6.6 and 11.9, the `SCR-BKG-08` screen specification, Sitemap §4, UF-07 and BP-07. Use the `SCR-BKG-08` panel in `doc/wireframes/bkg-06-07-08-lookup-ticket-cancel.svg` and the previously supplied `BOOKING-08 + PAYMENT-09` frame to guide layout. `ui-states.md` defines `BOOKING-06/07/08/09/13`, `COMMON-11/13` and `PAYMENT-09/10/11`.

## Goals / Non-Goals

**Goals**

- Give an authorized user a clear view of all affected items and the full simulated refund amount before explicit confirmation.
- Recover a pending or uncertain cancellation through the existing authorized detail and idempotent command contracts.
- Keep ticket invalidation, booking status and financial completion consistent and independently visible.

**Scope boundary**

This change uses the existing detail route, Core APIs, and simulated Payment workflow. Admin actions, partial cancellation, standalone refunds, check-in, account history and real gateway changes remain outside T-044-06.

## Decisions

1. **Keep confirmation in booking detail.** Use the shared `Dialog` and `Button` primitives, the 50% backdrop from UI Prototype §5 and a scrollable body within the viewport. List reference, showtime, all seats and concession quantities from `BKG-12`; include a clear ticket invalidation warning and the full simulated refund amount from locked `totalVnd`. Offer a safe initial focus on “Giữ đặt chỗ”, a destructive “Xác nhận hủy đặt vé”, and focus restoration on dismissal. On success, move focus to the updated detail heading or status if the trigger disappears. Use a Vietnamese status announcement, keyboard navigation and at least 44 px targets (UI-02/04/05). An independent dialog route would require recreating private booking context and is outside the sitemap.
2. **Use the current visit's authority.** Offer the destructive action only for `confirmed` with `cancellation.eligible` and current owner/OTP authority. A checkout-cookie visitor who otherwise appears eligible gets a safe link to booking-code verification without the code in the URL or navigation state. Route refresh and submit use the selected credential path. `BookingVisit` remains the source of authority and disposal, including OTP expiry and account/booking changes. Close the dialog and clear private content and pending client state when access is lost. Guard late responses by visit and request identity. Core alone evaluates `G-07` and the check-in race. Client-side countdowns cannot determine eligibility (SEC-03/08, BR-37/38/102/103, Architecture §6.3).
3. **Use one intent key and one in-flight mutation.** On explicit confirmation, send `POST /bookings/{bookingId}/cancel` with exactly `{ "confirm": true }`, a fresh key from `createIdempotencyKey`, and the current owner bearer or `X-Booking-Access`. Prevent duplicate confirmation immediately and expose a pending status. Scope in-memory intent state to the current authorized visit. A network error, timeout, unusable response, retryable server failure or `409 OPERATION_PENDING` enters recovery. Re-read `BKG-12` first. If the booking is already cancelled, settle through that read. While a matching attempt remains unverified and a fresh read still allows cancellation, offer an explicit retry of the same intent and key after applicable `Retry-After`. A failed detail read permits another status check and leaves submission blocked. A durable browser cache of the key is unnecessary. Re-entry or reload starts with an authorized detail read before a new, explicit confirmation. The server serializes overlapping work and deduplicates the financial obligation (API Design §§2.1/6.6, BR-42, DEC-10).
4. **Handle definitive refusals and request ordering.** On `SHOWTIME_CLOSED` or generic `CONFLICT`, present a safe reason and refresh detail to recover the authoritative eligibility and ticket state. `IDEMPOTENCY_CONFLICT` ends the conflicting submit and triggers a fresh read. A new command requires a later explicit confirmation after successful reconciliation and current eligibility. On `429` apply the server delay to the affected action. On `401/403/404` for a private request, prefer the existing safe recovery surface and clear the previously rendered private data. Keep mutation and refresh coordination above the dialog body so dismissing a dialog or an older GET cannot overwrite a known cancellation.
5. **Render the three status dimensions separately.** A valid matching `BKG-13` result confirms cancellation and immediately removes usable QR, even if the follow-up detail read is slow or fails. Keep an already verified cancelled snapshot during a transient read failure while authority is current and provide “Làm mới trạng thái.” An uncertain mutation shows processing/unverified feedback until reconciled. Retain allowed price/seat/combos and readable ticket IDs. Render a separate Vietnamese refund block using the locked `totalVnd` with `required` as “Đang chờ xác minh hoàn tiền” and `completed` as verified simulated completion. A timeout or unknown result does not promote `required`, create a separate failure enum or offer another refund operation. `none` does not imply a refund. Refresh via the same authorized `BKG-12` path, ignoring outdated results to prevent a terminal outcome or QR from regressing (BK-04, TK-03, SS-05, PC-02/04, `payment_compensation_result` through `S2S-05`).

## Risks / Trade-offs

- A timeout can follow a committed write. Verify duplicate click, stable same-key retry, fresh-read gating and no stale response overwrite with controlled promises and clocks. Compare checkout read-only and OTP/owner request headers explicitly.
- Long seat/combination lists can overflow a modal. Verify interior scrolling, safe-action focus, Escape before submit, busy behavior, title/status announcements and back navigation at 360, 768 and 1280 px.
- Exercise unit tests for intent, eligibility, deadline and refund presentation logic, React Testing Library for route/modal behavior, and Compose Playwright for real paid Guest → OTP → confirm → pending/completed → reload, seeded by the existing Mailpit and controlled refund fixtures. Use RTL for deterministic permission, conflict and lost-response variants and rerun Core `BKG-12/13` integration contracts for compatibility. Keep proof and QR values out of retained test artifacts (QA-01–QA-04/07, SEC-08).

## Migration Plan

Roll out the web bundle after the existing `T-044-04` and `T-044-05` dependencies. No storage migration or contract version change is planned. A web rollback preserves committed cancellations, invalidated tickets and Payment's durable refund records.

## Open Questions

The approved contracts establish the scope. The wireframe and cancelled-state reference are the UI reference for T-044-06.
