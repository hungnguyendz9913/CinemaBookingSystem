## Context

Web fronts Core in the Azure deployment (doc/deployment-azure.md). Core already serves Swagger with a relative default server per doc/system-architecture.md §5.2.

## Goals / Non-Goals

Expose existing docs via Web and retain the network boundaries of §9. No change to API handlers, business rules, Swagger generation or React.

## Decisions

Extend the current proxy matcher with a docs path segment and anchored JSON path. Reuse its URI, header and upgrade handling. A second upstream configuration would duplicate those settings. Verify both positive and negative matches with Playwright through Nginx and exercise doc/api-design.md PUB-01. Run Compose per §10.3. No unit, component or Supertest changes apply because only Nginx routing changes.

## Risks / Trade-offs

A successful HTML fallback masks failure. Assert media types, parsed operations and rendered results. Inspect the active Caddy and Nginx configuration before Azure changes and retain the previous SHA for rollback.
