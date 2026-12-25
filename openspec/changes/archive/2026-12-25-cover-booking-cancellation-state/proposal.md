## Why

The QA review of #44 found two reported Vitest cases for booking cancellation state, with several independent behaviors grouped inside their assertions. Explicit cases make it possible to verify the QA-01 threshold and identify regressions in receipt validation, refund status or QR invalidation individually.

## What Changes

- Split grouped assertions and add missing boundary cases for the existing `booking-cancellation-state` Web module, with at least eight independently reported unit cases.
- Record verification evidence for BKG-13 receipt matching and SCR-BKG-07 state merging, including stale reads and the retained booking total and ticket identifiers.
- Make the existing booking-detail requirements for receipt verification and stale-state handling explicit in the spec. The implementation scope is tests and QA evidence.

## Capabilities

### New Capabilities

### Modified Capabilities

- `booking-lookup-ui`: Make the existing cancellation receipt and refund-state guarantees independently verifiable under UI-04, QA-01, BKG-12/13 and the SCR-BKG-07 specification.

## Impact

- `apps/web/tests/unit/booking-cancellation-state.test.js` and focused booking-detail regression verification.
- Evidence for the #44 PR. Core, Payment, Notification, production Web code and API contracts stay outside this test change.
