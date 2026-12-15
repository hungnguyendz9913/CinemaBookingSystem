## Context
The course PDF §2.3 and §3, Architecture §§9–10 and Database Design §6
require service isolation, database readiness, npm audit and automated tests.

## Goals / Non-Goals
Verify Docker infrastructure even while application packages are empty.
Application implementation, production hosting and CD remain outside #21.

## Decisions
Use one npm workspace lockfile for local installs, Docker and CI. Run npm audit
directly at the root. This proposed change supersedes the previous audit adapter
and conflicts with the pnpm requirement in #21 until the team approves it.
Use a separate Compose project with fresh secrets and volumes per test run.
CI and local E2E use the same workspace plan. The authentication suite needs
Web, Core, Notification, PostgreSQL and Mailpit. Payment joins when active.
Empty directories do not trigger application checks. The first implementation
must include the scripts listed in the root README.
Vitest checks CI decisions. Docker integration covers database and mail readiness.
API, component and Playwright verification require the upstream workspaces.

## Risks / Trade-offs
The first boot provisions databases once. Existing data requires explicit upgrade.
Full startup depends on real migration, seed and application scripts.
