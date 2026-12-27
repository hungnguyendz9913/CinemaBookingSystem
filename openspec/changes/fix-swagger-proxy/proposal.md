## Why

Issue #95 violates doc/requirement.md OPS-05 and §12.1. The Web SPA fallback returns HTML with status 200 for Core documentation, preventing reviewers from browsing operations.

## What Changes

Forward Swagger and the generated JSON through Web. Verify content and run PUB-01 in Chromium. Document local checks and the later Azure rollout.

## Capabilities

### New Capabilities

- `core-docs-proxy` covers public same-origin documentation delivery.

### Modified Capabilities

None.

## Impact

Web Nginx, Playwright and deployment guidance only. Core owns the existing contract. No new ports, database changes or service dependencies.
