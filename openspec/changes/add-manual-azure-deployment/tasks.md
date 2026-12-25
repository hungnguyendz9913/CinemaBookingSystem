# Tasks

Record test names, exact commands and observed outcomes in the implementation notes. A RED run must fail for its intended missing behavior before GREEN work starts. Treat setup failures as blocked and leave affected checkboxes open.

## 1. Revision selection and preflight

- [x] 1.1 **RED** — Write command integration tests using temporary Git remotes and a Docker stub for branch, tag and commit selection, immutable SHA after ref movement, a checkout path different from the original VM path, invalid selectors, dirty or interrupted Git state, ignored-file collisions, and overlapping invocations. Record the intended failures before modifying the deployment script.
- [x] 1.2 **GREEN** — Implement `scripts/deploy-azure.sh` checkout discovery, selector validation, commit resolution, conflict checks and locking. Rerun the tests and verify refusal paths preserve tracked changes, ignored files, HEAD and running services.
- [x] 1.3 **REFACTOR** — Review path and argument quoting and rerun the command integration tests and `bash -n`. Document the tested SSH invocation, first installation through Git, prerequisites, and selector examples in `doc/deployment-azure.md`.

## 2. Production Compose update and preservation

- [x] 2.1 **RED** — Add command integration cases for invalid production config, project or mount mismatch, strict production files, sequential builds and build failure. Use a temporary Compose project with synthetic state for the existing-volume update scenario. Record the expected failures before implementing the update.
- [x] 2.2 **GREEN** — Implement quiet production configuration validation, existing-project guards, sequential image builds and the update stage. Rerun the same tests. Verify failure before service replacement and preservation of database owners, sample state, private env and TLS files during an update.
- [x] 2.3 **REFACTOR** — Rerun shell syntax, command tests and the isolated Compose update and repeat-update checks. Document the production files, project identity, secure configuration, downtime and supported env inputs. Review the guide and any sanitized example against the selected revision.

## 3. Readiness, diagnostics and recovery

- [x] 3.1 **RED** — Add tests for a healthy six-service result, missing or unhealthy services, timeout, failed startup after partial replacement and secret redaction. Assert that the last successful record survives failure and that a mutable image tag alone is insufficient evidence.
- [x] 3.2 **GREEN** — Add bounded readiness and running-image checks, success metadata and sanitized failure diagnostics. Run the same tests with command fixtures and exercise healthy and unhealthy isolated Compose deployments. Verify that only a healthy run replaces the last successful record.
- [x] 3.3 **REFACTOR** — Rerun command and Compose cases and review output with synthetic secret canaries. Complete the recovery section with the previous-SHA flow, migration compatibility checks, links to the existing backup/restore procedure, and an explanation of partial startup failures.

## 4. Acceptance of DEV-INFRA-02 #77 task 4

- [x] 4.1 Review the Git-tracked script and runbook together, and use the normal commit/PR workflow to deliver them. Verify that repository checks pass and scan the scoped diffs and evidence for credentials or private config.
- [ ] 4.2 During authorized VM testing, verify the documented SSH command on a reviewed revision, a repeat run and an invalid-ref or conflict stop. Capture sanitized evidence of the selected SHA, running images, health, unchanged volume identity and persistent demo records. Keep restart and cost checks scoped to the operator's prior evidence.
- [ ] 4.3 Run supported public regression checks after the update. Record HTTPS, SSR when implemented, authentication, discovery, simulated checkout, ticket issuance and the configured mail sink, plus WSS and REST fallback when supported. Cite `PUB-01/05`, `BKG-01/07/08`, and the exact browser smoke commands. Record unavailable features and failed or blocked checks separately from deployment readiness.

## Verification evidence

- RED — `node_modules/.bin/vitest run scripts/deploy-azure.test.js` ran 19 cases against the executable scaffold. All 19 failed for absent selector, update, readiness or safety behavior. Temporary Git repositories and test commits were created successfully.
- Command GREEN / REFACTOR — `node_modules/.bin/vitest run scripts/deploy-azure.test.js` passed 19 command tests. The cases verified timestamp-independent SHA selection, checkout boundaries and refusal, serial builds, secret canaries, readiness and preservation of the last healthy record. `bash -n scripts/deploy-azure.sh` and `node_modules/.bin/eslint scripts` passed. The tested flags, initial Git installation and SSH invocation are documented in `doc/deployment-azure.md`.
- Production config — Windows Docker Compose v2.40.3 rendered the deployed revision `af88db8` from an isolated copy with synthetic values. The deployment validator accepted all six service definitions, image selections and PostgreSQL volume.
- Isolated Compose setup — Docker Desktop was started locally. The initial daemon probe was blocked while it was off, and the first real fixture needed a PostgreSQL initialization grace period. Neither setup failure counted as RED. On the review branch based on `origin/main`, `CINEMA_TEST_AZURE_COMPOSE=1 pnpm run test:tooling` passed 86 tests, including the real Compose update, repeat, unhealthy target and PostgreSQL owner/data checks.
- Azure read-only preflight — Windows OpenSSH confirmed the VM stayed at `af88db8` with all six services healthy, owner-only env permissions, support for the required Compose flags, and the existing `cinemabookingsystem_pgdata` volume. The effective production configuration passed the script's validation without printing environment values. This was not a release or a public smoke run for the candidate.
- Final REFACTOR — `CINEMA_TEST_AZURE_COMPOSE=1 pnpm run test:tooling` passed all 86 tests on the review branch. The helper records Mailpit's actual healthy running image while verifying that the five buildable services run the prepared image IDs. A real healthy update and repeat preserved scoped database data. The controlled unhealthy update identified Core and retained the last healthy record. `bash -n`, ESLint, Prettier and strict OpenSpec validation passed.
- Review delivery — [draft PR #82](https://github.com/hungnguyendz9913/CinemaBookingSystem/pull/82) contains the scoped executable helper, guide, OpenSpec artifacts and tests. Reviewed the staged file list and Git diff checks. The remaining acceptance checks require a reviewed release SHA and an authorized Azure deployment window.
- CI typecheck follow-up — Reproduced TS2339 and TS2345 with `pnpm exec tsc -p tsconfig.infra.json`. After making the Compose fixture keys explicit and passing each trace line directly to `JSON.parse`, `pnpm run typecheck` passed for the tooling and all six workspaces in an isolated checkout.
- The combined Compose/tooling run exposed a five-second Vitest timeout when a readiness case ran two complete mocked deployments under local Docker load. The same case passed in isolation. The three two-deployment cases now have a 15-second test-harness timeout. The deployment command's readiness timeout is unaffected.
