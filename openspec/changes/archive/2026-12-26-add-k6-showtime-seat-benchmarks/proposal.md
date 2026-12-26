## Why

[Issue #81](https://github.com/hungnguyendz9913/CinemaBookingSystem/issues/81) selects k6 for EXT-05 and requires reproducible performance evidence for public showtime discovery and seat status. The project needs a verified benchmark and documented sample dataset before repeated Azure measurements can be compared against PERF-06 and PERF-07.

## What Changes

- Provide a k6 benchmark under `tests/performance/` for `PUB-05` and `BKG-01`, with documented local data preparation, a smoke profile, a staged load profile and environment-driven configuration.
- Validate status and response content, then export per-endpoint latency percentiles, throughput, error rates and threshold outcomes for successful and failed runs.
- Update EXT-05 tool references from autocannon to k6 in governing documentation and its cross-references.
- Hand off the verified benchmark, dataset instructions and export format to `record-ext05-azure-performance-results` for the three comparable cloud measurements and final report.

## Capabilities

### New Capabilities

- `showtime-seat-load-testing` — Reproducible k6 benchmarks and local validation for the public Core showtime and seat snapshot contracts.

### Modified Capabilities

## Impact

- The benchmark exercises Core `GET /api/v1/showtimes` and `GET /api/v1/showtimes/{showtimeId}/seats` using the public read paths documented in API Design §11. It uses the seeded local Compose environment and the existing pricing projection included in the seat snapshot.
- QA tooling, benchmark instructions and EXT-05 references are the change surface. The existing Core API contracts and runtime behavior are the acceptance baseline. Azure deployment and final cloud evidence use the follow-up change.
