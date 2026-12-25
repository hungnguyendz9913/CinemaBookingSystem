## Context

`booking-cancellation-state.js` is the pure Web module used by the authorized booking-detail route to check BKG-13 receipts and merge BKG-12 reads. Its two current Vitest entries each exercise several behaviors. The QA review for #44 needs individually reported results for the QA-01 minimum, with traceability to API Design §§6.6 and 11.9, SCR-BKG-07, BR-39–42 and DEC-10.

## Goals / Non-Goals

**Goals**

- Report at least eight independent unit cases covering receipt validation, ticket invalidation, and the order of booking and refund states.
- Preserve the verified behavior from the existing component and Core suites. Keep the unit cases deterministic with local objects and fixed timestamps.

**Scope boundary**

- Web test code and QA evidence. Existing Production Web, API, storage and service behavior are the baseline for the assertions.

## Decisions

1. **Receipt cases.** Report separate cases for `required` and `completed` on the current booking. Reject a different booking ID, an invalid cancellation timestamp, a refund value outside the BKG-13 receipt enum, and a status other than `cancelled`. Use a valid fixture with one field varied per case so each failure identifies its boundary.
2. **Snapshot and merge cases.** Verify that cancellation preserves the retained amount and ticket IDs, marks tickets cancelled, removes usable QR and disables cancellation eligibility. Test that a `required` booking can advance to `completed`. Test stale confirmed detail after cancellation, stale `required` after verified completion, and stale `none` after a known `required` state independently. Keep claims scoped to the authoritative details that the module receives.
3. **Evidence.** Use the test runner's reported cases for the QA-01 count. The existing booking-detail RTL suite checks that receipt validation and merging reach the UI under QA-03. Core integration and Playwright remain evidence for the broader #44 changes under QA-02 and QA-04. This change exercises production-equivalent pure functions with synthetic booking IDs, amounts and QR payloads without requiring an infrastructure fixture.

## Risks / Trade-offs

- Splitting assertions mechanically can inflate the count without improving coverage. Use separate names for different contract outcomes, plus explicit assertions for the preserved snapshot and terminal state.
- The module handles client-side response ordering within the current authorized view. Keep server authorization and financial idempotency assertions in their existing test layers.

## Migration Plan

The test changes run with Vitest and the existing branch checks. The deployed application bundle and databases use their existing versions.

## Open Questions

The current code and approved contract provide the test expectations.
