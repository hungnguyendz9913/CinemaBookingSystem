## 1. Prepare the local benchmark fixture

- [x] 1.1 Start the documented local Compose stack with development seed enabled. Find an eligible future on-sale showtime with an active cinema and a non-empty published seat map. Verify the intended `PUB-05` filter and `BKG-01` read with real seeded data, and record the accepted IDs, cinema-local date, effective rate limit and fixture counts.
  - Ran `docker compose -p cinema-ext05-local up -d --build --wait` with `DEMO_SEED_ENABLED=true`. Seeded on-sale examples returned empty snapshots. Used the existing admin room, seat-map publication, showtime creation and open-sales endpoints to prepare an 8 × 10 layout on the seeded catalogue. `PUB-05` returned six items for movie `cccc1111-1111-4111-8111-111111111111` on 2027-01-01 (Asia/Ho_Chi_Minh), and `BKG-01` returned 80 units for showroom fixture showtime `73bc9747-6eb5-42bf-af44-fb872dd4422f` without issuing a checkout cookie. The local dataset had two public cinemas, 15 movies and 39 bookable future showtimes. Core reported a 120 request/minute/IP environment limit.

## 2. Configure and select k6 scenarios

- [x] 2.1 RED — Add deterministic tests for parsing target and fixture inputs, rejecting invalid HTTP targets, IDs, dates and stage settings, choosing one operation, and applying smoke and staged profiles. Run the tests before implementing the configuration and record the intended failures.
  - `pnpm exec vitest run tests/performance/config.test.js --maxWorkers=1` reported 20 expected assertion failures. Valid configurations produced no settings and invalid values produced no validation errors.
- [x] 2.2 GREEN — Add the k6 entry point and environment-driven profile selection under `tests/performance/`. Configure independent endpoint runs, smoke iterations, staged VUs and timing, pacing and configurable thresholds. Validate configuration before traffic and rerun the same tests.
  - The same configuration suite passed 20/20 after adding the k6 configuration and scenario builder.
- [x] 2.3 REFACTOR — Keep default profiles and validation in one place. Verify default and overridden values, early failure for bad configuration, and repeatable scenario invocation with the documented k6 version. Record passing evidence.
  - The configuration suite again passed 20/20, including assertions on the built scenario. On k6 v2.3.0, `k6 inspect --include-system-env-vars tests/performance/benchmark.js` selected a three-iteration smoke and a ramping-VU stage with the two configurations and rejected an FTP target at init.

## 3. Validate endpoint responses

- [x] 3.1 RED — Add tests for a valid filtered `PUB-05` list, valid `BKG-01` snapshot, fast HTTP error, wrong fixture, empty payload and non-JSON response. Verify that bad payloads and non-200 statuses fail checks. Record the observed failures before adding the validators.
  - `pnpm exec vitest run tests/performance/response.test.js --maxWorkers=1` reported 16 expected assertion failures for missing public paths and response classifications.
- [x] 3.2 GREEN — Send requests through the public proxy. Check list filters and snapshot identity, seat version and non-empty units. Keep the seat request on the read-only path. Track HTTP and content failures independently and rerun the validator tests.
  - The response suite passed 16/16 with endpoint-specific validation and separate HTTP, content and 429 classifications.
- [x] 3.3 REFACTOR — Use stable operation labels and keep assertions specific to each endpoint. Run both smoke scenarios against the seeded Compose data and a controlled negative end-to-end run with unexpected or empty content and a bad target. Record successful checks on the fixture and failing exit status in the negative runs.
  - With `PROFILE=smoke` and each `ENDPOINT` selected separately, `k6 run --quiet tests/performance/benchmark.js` passed 3/3 for both APIs through the Compose proxy. A local stub returned 200 with empty items and then stopped accepting connections. The two negative runs each exited 99 on their respective content or HTTP thresholds.

## 4. Produce reproducible performance evidence

- [x] 4.1 RED — Add tests for per-operation metrics and metadata, excluding invalid responses from valid latency, retaining 429 counts, recording stage/threshold outcomes and excluding secrets from JSON. Record the intended failures before implementing the exporter.
  - `pnpm exec vitest run tests/performance/report.test.js --maxWorkers=1` reported three expected assertion failures. Valid latency selection, strict PERF comparisons and the sanitized summary were absent.
- [x] 4.2 GREEN — Export per-operation p50/p95/p99, throughput, validity and failure counts, stage metadata, and configured thresholds with canonical PERF comparisons. Export completed threshold failures and keep their nonzero exit status. Rerun the same tests.
  - `pnpm exec vitest run tests/performance --maxWorkers=1` passed 39/39. A real k6 run against a controlled 429 endpoint returned exit 99, exported one HTTP failure and one rate-limited request, and kept valid latency null with no response body in the file.
- [x] 4.3 REFACTOR — Run each staged scenario separately on the seeded local Compose stack. Confirm sufficient valid steady-stage samples and distinguish the two endpoint outputs. Demonstrate a controlled threshold miss with a failing exit status and an exported result. Record exact commands, fixture metadata, checks, outcomes and limitations.
  - On 2026-12-26, ran `k6 run --quiet tests/performance/benchmark.js` with `PROFILE=staged`, `ENDPOINT=showtimes` and then `ENDPOINT=seats`, using a 60-second gap. Both exited 0 with 113/113 valid responses, zero 429s and 90 steady-stage samples at 1.5 requests/s. PUB-05 p95 was 18.01 ms and BKG-01 p95 was 39.05 ms. The exports record revision `16f4e8e`, the filtered fixture date or selected seat snapshot ID and the refreshed inventory of two cinemas, 15 movies, 37 future bookable showtimes and 80 units. These are local client-run observations at the stated load.
  - A controlled valid smoke using `P95_LIMIT_MS=0.001`, `SMOKE_ITERATIONS=1` and `PACE_SECONDS=0.01` exited 99 and still exported a failed measured-latency threshold alongside one valid response.

## 5. Document and hand off

- [x] 5.1 Document fixture preparation, runner prerequisites, environment inputs, commands, default profiles, rate-limit interaction, metric definitions and threshold interpretation under `tests/performance/`. Update EXT-05 autocannon references in `doc/requirement.md`, `doc/system-architecture.md`, `doc/database-design.md`, `doc/use-cases.md` and `doc/ui-traceability.md`, and search for any other stale EXT-05 tooling references.
  - The three PowerShell example blocks parse successfully. A search found no remaining autocannon references in `doc/`. Earlier design notes for `admin-movie-catalog`, `public-movie-discovery` and the archived `auth-module` still record the former tool choice.
- [x] 5.2 Run the relevant repository checks, review source and exported evidence for sensitive values, and run `openspec validate add-k6-showtime-seat-benchmarks --strict`. Hand off the commands, one sanitized local example of each endpoint export and outstanding Azure inputs to `record-ext05-azure-performance-results`.
  - Repository lint, typecheck, benchmark-specific lint, 39 benchmark tests and strict OpenSpec validation passed. The native Windows tooling run failed to resolve Bash script paths. The Linux tooling run passed 87 tests with one opt-in deployment test skipped.
  - Reviewed the benchmark source and both sanitized JSON exports for sensitive data. Reproduction commands and the showtimes and seat examples are linked from `tests/performance/README.md`. The Azure follow-up needs an approved Core origin and load budget, the deployed revision, equivalent approved fixtures and a separate authorized runner.
