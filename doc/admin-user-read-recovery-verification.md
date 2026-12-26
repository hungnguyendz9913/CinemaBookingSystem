# Admin user-list recovery verification

[Issue #87](https://github.com/hungnguyendz9913/CinemaBookingSystem/issues/87) covers the component test for SCR-ADM-13. The expected states come from [Screen Specification §8, SCR-ADM-13](screen-specification.md#scr-adm-13---user-list) and the [OpenSpec read-recovery scenario](../openspec/changes/user-administration-and-invitations/specs/user-administration/spec.md#scenario-admin-recovers-from-an-unsuccessful-read). The mocked list request follows ADM-25 in [API Design §5.5](api-design.md#55-user-administration).

## RED

On `d6a5a7c`, the original test passed with normal request scheduling. To force the suspected ordering, temporarily set TanStack Query offline before rendering. Wait for the loading text, assert zero list reads, call the original `rejectRead()`, then set the query client back online and wait for one list read. The first read started after the call to the initial no-op, so its promise stayed pending.

With Node 22.24.0, `pnpm --filter ./apps/web run test:unit tests/component/admin-users.test.jsx -t 'shows loading and lets Admin retry a failed account read'` failed at `findByRole("alert")` with `TestingLibraryElementError: Unable to find role="alert"` after the 3-second wait. This reproduces the race and its symptom under controlled scheduling. The CI failure reported in issue #87 does not establish the exact ordering on that runner.

## GREEN

The focused command passed after the fixture created the deferred response before render, waited for the first list read, and rejected it inside React's async `act`. The test asserts loading and the list error, verifies that only one read happened before clicking the alert's retry button, then checks that the second read shows the empty state.

A temporary copy of the fixed test also passed with TanStack Query held offline through the loading assertion. It confirmed zero reads while offline and then verified recovery after the request started. The command was `pnpm --filter ./apps/web run test:unit tests/component/admin-users-delayed-start-87.test.jsx -t 'shows loading and lets Admin retry a failed account read'`.

## REFACTOR

Checks used Node 22.24.0, matching the CI workflow's Node major version.

- The focused command passed 10 consecutive runs.
- `pnpm run test:unit` passed all 1,309 tests, including all 656 frontend unit and component tests across 30 files.
- `pnpm run test:tooling` passed on a standalone rerun with 87 passes and one skip. Its initial concurrent run timed out in the Azure deployment branch-selection test.
- `pnpm run lint`, `pnpm run typecheck`, `pnpm run build`, and `pnpm --filter ./apps/web run check:bundle` passed.
- `pnpm run audit:ci` passed. `pnpm -r --if-present run check:openapi` passed, with the existing Payment readiness warning about a missing `4XX` response.

## Pending verification

- [ ] Docker-based CI checks. `pnpm run test:infra` stopped at setup because the Docker Desktop Linux engine was unavailable in WSL. Compose integration and Playwright checks remain unverified.
- [ ] GitHub Actions run for the fix.
