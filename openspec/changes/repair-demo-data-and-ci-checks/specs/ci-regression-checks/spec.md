## ADDED Requirements

### Requirement: CI runs benchmark tooling tests
PR verification SHALL run the tests in `tests/performance` without a live load test.

#### Scenario: Tooling regression
- **WHEN** a benchmark tooling test fails
- **THEN** the required check fails.

### Requirement: CI detects stale Core OpenAPI YAML
The Core OpenAPI check SHALL compare the generated document with the committed YAML and then run the Redocly lint.

#### Scenario: Stale YAML
- **WHEN** the generated document differs from `services/core/openapi.yaml`
- **THEN** the check fails, names the first differing line and leaves the file unchanged.
