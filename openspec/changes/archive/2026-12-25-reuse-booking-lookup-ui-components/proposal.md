## Why

The booking lookup form and simulated refund panel added in #44 recreate field labels and status pills that the design system already provides. Reusing those controls aligns required-field cues and refund states with the existing checkout UI and the accessibility requirements in UI-04 and Design System §§7.1 and 9.

## What Changes

- Use the shared field label for the booking code and OTP on SCR-BKG-06. Give both required fields the standard visible cue and preserve their input associations and existing validation feedback (UC-14, BR-102/103).
- Use the shared status badge for pending and verified simulated refunds on SCR-BKG-07. Keep a readable state and retained amount in the separate refund panel (UC-15, BR-39–42, PAYMENT-09/10/11).
- Scope the change to the audited presentation. The shared public shell, ticket and QR components, and SCR-BKG-08 confirmation dialog already serve these screens.

## Capabilities

### New Capabilities

### Modified Capabilities

- `booking-lookup-ui`: Specify the required-field presentation on the lookup form and consistent, accessible refund-state badges on booking detail.

## Impact

- Web files `booking-lookup.jsx` and `booking-cancellation.jsx`, plus the lookup and booking-detail component suites and the existing Compose journey.
- `Label` and `Badge` are existing Web primitives. Core BKG-09–13, Payment results and Notification delivery supply the same data under their approved contracts.
