## 1. Workspace installation and CI checks

Earlier test commands and results are recorded in the history of this file at commits `35c4fdd` and `5fd573d`. See the [README](../../../README.md) for current development commands.

- [x] 1.1 RED: The pnpm migration exposed 27 failures in 29 tooling tests. Five images and the CI workflow lacked frozen installation, the planner read the wrong workspace manifest and the audit inventory helper was missing.
- [x] 1.2 RED: `corepack pnpm run test:tooling` detected one frozen install instead of two. The service runner also imports the YAML parser.
- [x] 1.3 GREEN: `corepack pnpm test` passed 29 tests. All five workspace image builds, `corepack pnpm run test:infra` and actionlint passed. `corepack pnpm run audit:ci` checked 179 locked versions and reported no vulnerabilities. A separate inventory containing lodash 4.17.20 and 4.17.21 returned exit 1.
- [x] 1.4 REFACTOR: The first Node 22 verification container omitted .github. With the workflow included, `pnpm install --frozen-lockfile`, `pnpm run audit:ci`, `pnpm run lint`, `pnpm run typecheck`, `pnpm test` (29 tests) and `CI=true pnpm install --prod --frozen-lockfile` passed.
- [x] 1.5 RED: `corepack pnpm run test:tooling` failed six cases out of 39. The coverage check accepted zero lines, zero statements, missing line counts and 101% coverage. Both payment.config.js and src/payment.config.js escaped workspace checks.
- [x] 1.6 GREEN: `corepack pnpm run test:tooling` passed 39 tests. `corepack pnpm run typecheck` passed.
- [x] 1.7 REFACTOR: Node 22 passed `pnpm install --frozen-lockfile`, `pnpm run audit:ci`, `pnpm run lint`, `pnpm run typecheck` and `pnpm test` (39 tests). `corepack pnpm run test:infra`, actionlint and four Compose validations passed.

## 2. Local stack
- [x] 2.1 RED: `docker compose config -q` failed with empty compose file.
- [x] 2.2 GREEN: `node scripts/isolated.mjs infra` passed with three roles, six peer denials, extension recovery, persistence and Mailpit.
- [x] 2.3 REFACTOR: `corepack pnpm test:infra` passed and removed its test project. All five Docker workspace stages and four Compose configurations passed.

## 3. pnpm cleanup
- [x] 3.1 RED: `git check-ignore --no-index .pnpm-store/v11/sample pnpm-debug.log.1` returned 1. The Docker context also lacked both pnpm exclusions.
- [x] 3.2 GREEN: The same Git check returned both paths. Docker excludes pnpm caches and rotated debug logs. All five workspace image builds and four Compose configurations passed.
- [x] 3.3 REFACTOR: The updated workflow and image tests rejected both package manager substitutions in an isolated copy. The original workflow and five Dockerfiles use pnpm. `corepack pnpm test` passed 39 tests. Lint, type checking, the infrastructure suite and the dependency audit passed.

## 4. Issue #21 acceptance checks

- [x] 4.1 Verify separate database credentials, cross-database denial, persistent storage and isolated test infrastructure.
- [x] 4.2 Retain pnpm workspaces per PR #24 and Architecture §7.1. The [PR verification run](https://github.com/hungnguyendz9913/CinemaBookingSystem/actions/runs/49791348297) passed on 5fd573d. Application checks and the service matrix were skipped.
- [ ] 4.3 Build and start each application independently and the full stack together. Verify service communication, readiness, migrations and repeatable Core seed data.
- [ ] 4.4 Run real unit, component, integration, security, coverage and Playwright checks on a PR. Verify OpenAPI, the SPA bundle and isolation of E2E data.
- [ ] 4.5 Confirm that a failed application build or test fails CI. After the aggregate job runs on a PR, confirm administrator approval and enforcement of `Required checks` on main.

## 5. Workspace scheduling and required check
- [x] 5.1 RED: `corepack pnpm run test:tooling` failed 9 of 48 tests. The plan had no build flag, five script-only workspaces stayed pending, the workflow used the Web/service condition and no aggregate job existed. Adding ten result combinations reproduced the missing job in all ten cases (19 failures in 58 tests).
- [x] 5.2 GREEN: `corepack pnpm run test:tooling` passed all 58 tests, including ten combinations of verification and service results. Type checking and actionlint passed.
- [x] 5.3 REFACTOR: Local and Node 22 `pnpm test` passed all 58 tests after unifying script detection and validation. The extracted job step returned the expected result in 80 local combinations, including missing and malformed matrix data. Frozen installation, lint, type checks, audit, actionlint, four Compose configurations and `corepack pnpm run test:infra` passed. GitHub execution and enforcement remain open in 4.5.
