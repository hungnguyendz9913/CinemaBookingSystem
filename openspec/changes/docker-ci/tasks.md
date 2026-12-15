## 1. Previous dependency audit (historical, replaced by section 5)
- [x] 1.1 RED: `npm audit` at root failed with EBADDEVENGINES. `corepack pnpm exec vitest run scripts/audit.test.mjs -t "CI uses"` detected the missing CI audit.
- [x] 1.2 GREEN: `corepack pnpm exec vitest run scripts/audit.test.mjs` passed. `npm audit` reported no advisories. The request matched all 161 external versions in the workspace lock.
- [x] 1.3 REFACTOR: Node 22 frozen installation and `npm audit` passed (161 versions). A separate audit of lodash 4.17.20 returned exit 1.

## 2. Local stack
- [x] 2.1 RED: `docker compose config -q` failed with empty compose file.
- [x] 2.2 GREEN: `node scripts/isolated.mjs infra` passed with three roles, six peer denials, extension recovery, persistence and Mailpit.
- [x] 2.3 REFACTOR: `corepack pnpm test:infra` passed and removed its test project. All five Docker workspace stages and four Compose configurations passed.

## 3. PR checks
- [x] 3.1 RED: `corepack pnpm exec vitest run scripts/workspaces.test.mjs` failed 11 cases because the baseline did not reject missing suites, emit a matrix or reject 59% coverage.
- [x] 3.2 GREEN: `corepack pnpm exec vitest run scripts/workspaces.test.mjs` passed all 12 cases.
- [x] 3.3 REFACTOR: `pnpm exec vitest run scripts` passed 14 cases on Node 22. `pnpm lint`, `pnpm typecheck`, `nginx -t` and `actionlint .github/workflows/ci.yml` passed.

## 4. Pending integration
- [ ] 4.1 Verify application builds, migrations, Core seed, health endpoints, OpenAPI and bundle against real packages.
- [ ] 4.2 Run actual application suites on PR and confirm required checks with the administrator.
- [ ] 4.3 Resolve the npm workspaces proposal with the team before merge. Align the implementation, issue #21 and Architecture §7.1 with the agreed package manager.

## 5. Local npm workspace migration (supersedes the package manager in section 1)
- [x] 5.1 RED: npm ci --dry-run and npm audit both failed with EBADDEVENGINES because the root required pnpm.
- [x] 5.2 GREEN: npm ci, npm audit and npm ls --workspaces --depth=0 passed for all six workspaces. The root audit reported no vulnerabilities.
- [x] 5.3 REFACTOR: all five Docker workspace stages, npm run test:infra and actionlint passed. Node 22 passed npm ci, npm audit, npm run lint, npm run typecheck and npm run test:tooling (12 tests). Removed two obsolete temporary-inventory tests with the adapter.

## 6. Workspace commands (QA-07, issue #21)
- [x] 6.1 RED: `npm run test:tooling` failed four cases (Vite and Knex configuration, empty build and unit commands). `npm run build` and `npm run test:unit` returned 0 without running any workspace.
- [x] 6.2 GREEN: `npm run test:tooling` passed 17 cases. Empty `npm run build` and `npm run test:unit` returned 1 as expected.
- [x] 6.3 REFACTOR: `npm test` passed on Node 22. Lint, typecheck, actionlint and README link checks passed.

## 7. Authentication handoff (#20, #21)
- [x] 7.1 RED: `npm run test:tooling` failed 4 of 22 tests. "empty source directories stay pending" exited 1, "new shared packages require tests" missed the missing unit command, "authentication E2E runs without Payment" returned false and "browser tests cannot silently skip a missing dependency" found no dependency error.
- [x] 7.2 GREEN: `npm run test:tooling` passed 22 tests after deferring workspace discovery until needed. The first rerun exposed two coverage tests that do not require a workspace root.
- [x] 7.2a RED: `npm run test:tooling` failed all five "image includes shared workspaces before install" cases. Each image copied only packages/shared.
- [x] 7.2b GREEN: `npm test` passed 27 tests including the five image checks. All five Docker workspace stages built successfully.
- [x] 7.3 REFACTOR: `npm run typecheck` initially rejected multi-workspace test inputs (TS2345). After correcting the helper annotation, Node 22 passed `npm ci`, `npm run lint`, `npm run typecheck` and `npm test`. `npm audit`, `npm run test:infra`, actionlint, nginx and all four Compose configurations passed. One Compose dry run missed Mailpit. Explicitly listing PostgreSQL and Mailpit passed dry runs with and without Payment. `npm run test:e2e` exited 1 with no browser suite as expected. Actual application verification remains open in section 4.
