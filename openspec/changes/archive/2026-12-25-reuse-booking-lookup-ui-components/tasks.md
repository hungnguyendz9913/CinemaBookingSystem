## 1. Reuse the required labels in booking lookup

- [x] 1.1 RED — Extend `apps/web/tests/component/booking-lookup.test.jsx` for the required-field scenario. Check the exact accessible names, each `label` association, a visible required marker hidden from the accessible name, the booking-code help association, and invalid proof feedback. Run `pnpm --dir apps/web exec vitest run tests/component/booking-lookup.test.jsx --maxWorkers=1` before implementation and record the intended failure from the inline required cue and missing OTP marker.
  - The command reproduced the incorrect exact accessible name for the booking-code field and the missing OTP required marker. The concurrent run also timed out once on the existing lookup route's initial render. The GREEN rerun runs the suites serially.
- [x] 1.2 GREEN — Use shared `Label` for both existing `Input` fields in `booking-lookup.jsx`. Preserve names, IDs, focus, input attributes and validation feedback. Rerun 1.1 and record passing results.
  - The serial focused run passed the exact-name, required-marker, input description, and invalid-OTP focus cases.
- [x] 1.3 REFACTOR — Remove redundant label markup and field styles covered by the primitive. Review initial lookup, invalid booking, and OTP states against SCR-BKG-06. Rerun the lookup suite and record the result.
  - Both fields now derive label styling and markers from `Label`. The lookup suite passed in the serial run below. Playwright also verified the exact accessible names, visible required marks, `COMMON-12` feedback, and OTP focus in the real browser.

## 2. Reuse the status badge for simulated refunds

- [x] 2.1 RED — Extend `apps/web/tests/component/booking-detail.test.jsx` for the refund badge scenario. Check the shared warning and success presentation, readable state and locked amount within the status region, no badge for `none`, and safe output while a refresh is unresolved. Run `pnpm --dir apps/web exec vitest run tests/component/booking-detail.test.jsx --maxWorkers=1` before implementation and record the intended failure from the locally styled status pill.
  - The command reproduced the missing warning treatment. The local pill returned the neutral card background instead of the shared warning badge. The concurrent run also timed out once on the existing detail route's initial render.
- [x] 2.2 GREEN — Compose `CancellationRefund` with shared `Badge` using warning for `required` and success for `completed`. Keep the surrounding live region, current eligibility and QR suppression, and retained refund amount. Rerun 2.1 and record passing results.
  - The focused run passed the warning and success badge assertions, retained amount, and existing stale-response, unresolved-read and `none` states.
- [x] 2.3 REFACTOR — Remove redundant pill styling and keep view-specific layout at the call site. Rerun `pnpm --dir apps/web exec vitest run tests/component/booking-lookup.test.jsx tests/component/booking-detail.test.jsx tests/unit/booking-cancellation-state.test.js --maxWorkers=1` and record results.
  - The combined command passed all 42 tests in 3 files. `Badge` supplies the color and pill styles. The refund panel retains its live region, and the call site specifies the badge border and available width.

## 3. Verify the combined UI change

- [x] 3.1 Run the existing Compose booking journey via `pnpm run test:e2e` and controlled refund recovery via `node scripts/isolated.js e2e refund`. Verify lookup, Mailpit OTP, QR visibility before cancellation, and pending-to-completed refund status after cancellation. Check 360, 768 and 1280 px for no horizontal overflow, readable badge text and amount, and keyboard focus. Record results and leave blocked checks open.
  - The controlled refund journey passed the pending and completed refund badge assertions at 360, 768 and 1280 px, the OTP and confirmation focus checks, QR invalidation, and the single-effect ledger check. The first full run passed the booking journey and 36 of 37 tests. `BR-106 room started` received HTTP 409 at its showtime start transition. The serial rerun passed all 37 tests, including that case.
  - The `e2e` and `e2e refund` isolated runner modes used a temporary Compose override to mount the current tests into an existing local Chromium image. The full mode ran the repository Playwright suite and the refund mode verified the controlled result and ledgers.
- [x] 3.2 Run `pnpm run lint`, `pnpm run typecheck`, `git diff --check`, and `openspec validate reuse-booking-lookup-ui-components --strict`. Review the diff against SCR-BKG-06/07, UI-04 and the stated Web scope. Record the outcome.
  - All four commands passed after narrowing the refund-region locator in the component test to an `HTMLElement`. The 42-test focused rerun passed after the same adjustment. Application edits are limited to the audited label and refund badge call sites.
