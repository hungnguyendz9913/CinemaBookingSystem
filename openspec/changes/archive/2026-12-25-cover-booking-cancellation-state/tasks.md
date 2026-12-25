## 1. Add unit evidence for the existing cancellation behavior

- [x] 1.1 Run `pnpm --dir apps/web exec vitest run tests/unit/booking-cancellation-state.test.js --maxWorkers=1` before editing. Record the reported baseline count and result against QA-01.
  - Baseline passed 2/2. Vitest reported two independent cases against the QA-01 minimum of eight per module.
- [x] 1.2 Give each receipt outcome an independent test in `booking-cancellation-state.test.js`. Cover valid `required` and `completed` receipts for the current booking, a different booking, an invalid timestamp, an unsupported refund status, and a status other than `cancelled`. Run the focused unit command and record the results.
  - The same focused command passed 7/7 after splitting receipt handling into six individually reported cases. The original grouped snapshot and merge test still accounted for one case in this run.
- [x] 1.3 Give the snapshot and merge outcomes independent cases. Verify retained total and ticket IDs, cancelled ticket status, removed QR and disabled cancellation, a verified `required` to `completed` transition, and older confirmed, required and none projections. Rerun the focused unit command and record the reported total and pass count. Require at least eight distinct passing cases across the module.
  - The focused command passed 12/12 independently reported cases. Six cover receipt acceptance and rejection. Six cover snapshots, initial cancelled detail, refund progression, and the three stale projections.

## 2. Verify the test change and record the evidence

- [x] 2.1 Run `pnpm --dir apps/web exec vitest run tests/unit/booking-cancellation-state.test.js tests/component/booking-detail.test.jsx --maxWorkers=1`, `pnpm --dir apps/web run lint`, `pnpm --dir apps/web run typecheck`, `git diff --check` and `openspec validate cover-booking-cancellation-state --strict`. Record the QA-01 count and the booking-detail regression result for #44. Confirm the source diff contains test code and OpenSpec evidence only. If a new assertion exposes a behavior defect, record its failure and resolve the scope through a separate behavioral change with RED → GREEN → REFACTOR.
  - The combined Vitest command passed 39/39 (12 unit cases and 27 booking-detail component cases). Web lint, typecheck, diff check and strict OpenSpec validation passed. The working changes are the unit test and this change's OpenSpec artifacts.
