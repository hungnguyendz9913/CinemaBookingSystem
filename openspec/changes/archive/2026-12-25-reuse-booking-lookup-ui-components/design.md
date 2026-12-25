## Context

SCR-BKG-06 already uses shared `Input`, `Button` and `Alert`, but two inline labels predate this reuse pass. SCR-BKG-07 already uses `Badge` for booking status and shared ticket/QR components. Its refund panel still builds a status pill locally. This change spans the lookup and refund UI modules and defines how the shared primitives maintain accessible names and status announcements.

## Goals / Non-Goals

**Goals**

- Reuse existing Web `Label` and `Badge` props for the three audited elements.
- Preserve the documented layout and interactions for SCR-BKG-06 through SCR-BKG-08, including short viewport wrapping and keyboard access. Follow Design System §§7.1 and 9 and requirement UI-04.

**Scope boundary**

- The public shell, ticket cards, QR renderer, cancellation dialog and checkout summary are outside the presentation changes. Booking, authorization and refund decisions continue to come from the existing APIs and state flow.

## Decisions

1. **Compose the lookup fields from shared primitives.** Use `Label` with the existing input IDs and required cue for both fields. Keep native required input state, help-text association on the booking-code field, invalid state, focus transitions, and the existing localized lookup and proof feedback. The shared `Label` renders its marker independently from the accessible name. Reuse it directly to match existing auth and checkout forms (BR-102/103, DEC-05, API Design §6.6).
2. **Use `Badge` within the existing refund panel.** Map `required` to its warning variant and `completed` to its success variant. Keep the current icon, Vietnamese status text, locked amount, heading and live status region. The outer panel keeps the caption and the explanation about outstanding refunds. The standalone `Badge` is a better fit than replacing the whole panel because both pieces have distinct semantics. Continue to omit the panel for `none` and retain the existing cancellation/refresh state handling (BR-39–42, DEC-10, API Design §6.6).
3. **Verify the user-facing behavior at the existing boundaries.** Extend the lookup and booking-detail React Testing Library suites for the required-field and refund scenarios. Keep the cancellation-state unit suite as a regression check. Use the existing `electronic-tickets.spec.js` Compose journey for real BKG-09–13, Mailpit OTP and the controlled refund result. Existing Core integration and branch CI cover the unchanged server contracts. No additional service-layer cases are needed for composing these controls (Architecture §10.3, QA-01–04/07).

## Risks / Trade-offs

- Adding the shared required marker may change the visual cue or accessible name. Check that each label still identifies the same input, the marker stays out of its accessible name, and the field retains its required and invalid semantics.
- Badge typography and spacing may wrap differently on mobile. Review the pending and completed states at 360, 768 and 1280 px for readable text, visible amount and a single status announcement. Keep view-specific adjustments local if needed.
- The shared badge is a visual status indicator. Keep refund announcements on the existing status region and verify that unverified responses cannot display a completed refund.

## Migration Plan

Deploy as a Web bundle update. Roll back with the previous Web bundle. Backend schemas and persisted bookings do not need migration.

## Open Questions

The audit establishes the scope. Check the existing responsive references during implementation to choose any local spacing adjustments.
