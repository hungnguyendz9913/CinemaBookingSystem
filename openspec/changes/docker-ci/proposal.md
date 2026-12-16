## Why
Issue #21 requires reproducible builds and tests for the six pnpm workspaces.
The course PDF §3.1–3.2 requires npm audit and PR checks. OPS-04 requires
a single local entry point for the SPA and three isolated services.

## What Changes
- Keep pnpm workspaces and use the frozen pnpm lockfile for local, Docker and CI installs.
- Define independent and combined Docker builds, database provisioning and isolated CI tests.

## Capabilities

### New Capabilities
- `local-verification`: Reproducible development infrastructure and CI.

## Impact
Developer tooling and Docker only. No changes to user journeys, business APIs,
cloud resources, service ownership or deployment.
