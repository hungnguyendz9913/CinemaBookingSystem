## Context

Core already serves `PUB-05` and `BKG-01` (API Design §11). Both public read paths run through the existing proxy and Core rate limiter. The seat snapshot includes indicative pricing. The checkout flag also enables Guest session creation, so the benchmark omits that flag. The fixture seed in `services/core/src/db/seeds/03_venue_and_showtimes.js` creates future showtimes relative to the seed time in development, and the Azure production profile disables dev seeds.

## Goals / Non-Goals

**Goals**

- Reproduce representative requests and report metrics for both operations on local Docker Compose.
- Make the dataset, load, thresholds and artifact format repeatable for the subsequent Azure benchmark.

**Scope boundaries**

- This change covers test tooling and EXT-05 documentation. Backend optimization, checkout writes, Azure deployment, final cloud measurements and mandatory load-test CI gates belong to their respective work.

## Decisions

1. **Use k6 at the public proxy boundary.** Run a documented k6 version as a separate process, outside the application containers. Keep k6 under `tests/performance/` for QA use in Architecture §§9.1, 10.1 and 10.3. Measure `PUB-05` with representative `movieId`, cinema-local date and bounded pagination. Measure `BKG-01` using explicit public showtime IDs and the snapshot read without checkout bootstrap. Each scenario uses its own stable metric label. Scenarios can be executed independently to control interference from the shared IP limit.
2. **Discover and record the local fixture.** Use the existing Compose seed with `DEMO_SEED_ENABLED=true` for the local catalogue. Seeded on-sale examples may have no materialized showtime seats. Document how to publish an 8 × 10 room layout and create a future showtime using ADM-06/10 and OPS-02/06 so the existing open-sales operation generates a non-empty snapshot. Verify the exact selected list and seat requests before load. Record snapshot time, timezone, effective seed prerequisites and counts of cinemas, movies, eligible showtimes and seat units in a small manifest. Capture instance-specific IDs in run metadata so another run can use the same fixture. The Azure follow-up selects or provisions equivalent approved data using its own deployment procedure.
3. **Make the traffic and constraints explicit.** Document environment inputs such as `BASE_URL`, `MOVIE_ID`, `SHOWTIME_DATE`, `SHOWTIME_IDS`, scenario, profile, VUs, stage durations, pacing and output location. Smoke starts at one VU and three iterations per operation. A proposed staged local profile uses 1, 2 and 3 VUs with at least two seconds of pacing per iteration and a final steady stage. Document effective values and run operations sequentially, allowing the shared rate-limit window to clear. Core defaults to 120 requests per minute per IP. Check the effective environment limit and keep the expected rate below it with headroom for other requests. Report any actual 429s separately, alongside other failures.
4. **Separate contract validity from speed.** Check 200 and valid JSON, matching filter scope and non-empty `items` for `PUB-05`, and matching showtime ID, seat version and non-empty `units` for `BKG-01`. Scope requests, checks and latency distributions by operation. Report HTTP failures and content failures separately. A fast API error or empty response cannot count as a valid sample or a passing benchmark. Record p50/p95/p99 and request throughput with units. Use a documented steady-stage selection for PERF comparisons and include whole-run results as context. Compare valid-response p95 against the canonical strict limits of 200 ms and 100 ms even when the operator configures different experimental thresholds. A failed threshold remains visible in the run result and process status. See [k6 thresholds](https://grafana.com/docs/k6/latest/using-k6/thresholds/).
5. **Export enough to repeat the run.** Write machine-readable metrics, check and threshold outcomes, and explicit run metadata to an operator-selected output path, including on completed threshold-failed runs. Record the application revision, k6 version, fixture counts, scenario, stage durations, pacing and time. Keep stable endpoint labels and avoid exporting request headers, body contents, cookies, credentials or unrestricted raw URLs. Document that client-observed HTTP duration is separate from backend timing. See [k6 custom summaries](https://grafana.com/docs/k6/latest/results-output/end-of-test/custom-summary/).
6. **Verify at the relevant layers.** Use small deterministic tests for configuration parsing, response validation and summary shaping, then run real k6 against a seeded local Compose stack and controlled negative responses. Confirm both endpoints can be selected, output remains separate, and invalid content and configured threshold failures produce a failing result. These are the tooling and integration checks appropriate to QA-01/04/07 and Architecture §10.3. Existing UI and service checks remain the regression baseline for the unchanged browser and API contracts.

## Risks / Trade-offs

- Seeded showtimes become past showtimes. Resolve future IDs and dates during preparation, and retain the exact fixture metadata for comparable runs.
- Multiple operations from the same runner may share the same rate budget. Use serial profiles and record observed throughput and 429s alongside configured VUs.
- A reduced list query or empty seat map can produce deceptively low duration. Verify the real fixture and valid-response count before interpreting p95.

## Migration Plan

Install or run the documented k6 version on a benchmark runner. The change requires no application deployment or database migration. The Azure follow-up reuses the same interface and report fields.

## Open Questions

Confirm the Azure revision, approved sample dataset, runner location and permitted load during the cloud follow-up. These inputs are needed for final cloud comparisons.
