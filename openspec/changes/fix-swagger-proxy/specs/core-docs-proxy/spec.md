## ADDED Requirements

### Requirement: Public Core documentation

Web SHALL expose existing Core documentation on the public origin per doc/requirement.md OPS-05 and §12.1 while retaining private services.

#### Scenario: Browse and execute
- **WHEN** a visitor opens /docs or /docs/
- **THEN** Swagger loads CSS and JavaScript and renders the operations
- **AND** Try it out can execute PUB-01 (GET /api/v1/movies) on the same origin

#### Scenario: Retrieve the generated contract
- **WHEN** a visitor requests /openapi.json
- **THEN** the response contains OpenAPI 3.1 JSON including PUB-01 and an HTML fallback fails verification

#### Scenario: Preserve route boundaries
- **WHEN** a visitor requests /docs-extra or /openapi.json/extra
- **THEN** Web retains SPA handling and existing API, sharing and WebSocket routes remain unchanged
