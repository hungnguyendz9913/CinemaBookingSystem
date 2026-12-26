# showtime-seat-load-testing Specification

## Purpose

Provide repeatable, configurable k6 performance checks for public showtime discovery and seat status, with seeded data and evidence suitable for EXT-05 reporting.

## Requirements

### Requirement: Prepare and configure reproducible benchmarks

Under EXT-05 and QA-04, the project SHALL provide documented k6 commands for `PUB-05` and `BKG-01` backed by representative sample data.

#### Scenario: Run a smoke against seeded data
- **WHEN** the operator prepares the local Compose sample data and selects a movie, future showtime date and eligible showtime IDs
- **THEN** each endpoint has an independently runnable smoke profile using that dataset
- **AND** the instructions identify prerequisites, dates and timezone, dataset size, fixture selection and the k6 version used

#### Scenario: Select and validate a load profile
- **WHEN** the operator supplies the target URL, fixture filters and IDs, profile, stage settings and pacing through the environment
- **THEN** the benchmark applies those parameters and offers both a short smoke and staged load profile
- **AND** missing or invalid inputs produce an actionable failure before traffic starts

### Requirement: Validate the public responses being measured

Under API Design §§11.1 and 11.5, the benchmark SHALL exercise the public reads without creating Guest checkout sessions or mutating seat availability.

#### Scenario: Validate a representative showtime list and seat snapshot
- **WHEN** `PUB-05` or `BKG-01` returns HTTP 200
- **THEN** the benchmark verifies a non-empty showtime list matching the intended filter scope or a non-empty seat snapshot for the selected showtime with its seat version

#### Scenario: Reject a fast but invalid response
- **WHEN** an endpoint returns an HTTP error, malformed JSON, an empty result or content for the wrong fixture
- **THEN** the benchmark records an endpoint-specific failure, excludes invalid samples from the valid-response latency distribution and cannot treat a run with no valid samples as passing

### Requirement: Export comparable per-endpoint results

Under EXT-05, PERF-06, PERF-07 and QAS-01/02, the benchmark SHALL produce machine-readable performance evidence with observable validity and threshold outcomes.

#### Scenario: Export performance measures and run configuration
- **WHEN** either benchmark finishes a smoke or staged load run
- **THEN** the output identifies the operation, deployed revision, environment label, fixture size, time and effective profile
- **AND** it reports p50, p95, p99, request throughput, HTTP failures, content failures and threshold outcomes by operation without including credentials, cookies or response bodies

#### Scenario: Preserve threshold failures and rate-limit evidence
- **WHEN** a measured load stage misses a configured threshold or the API responds with 429
- **THEN** the output preserves the threshold outcome and counts rate-limited requests alongside other failures
- **AND** comparison against PERF-06 uses p95 strictly below 200 ms for `PUB-05` and PERF-07 uses p95 strictly below 100 ms for `BKG-01` at the stated load, including when experimental thresholds differ
