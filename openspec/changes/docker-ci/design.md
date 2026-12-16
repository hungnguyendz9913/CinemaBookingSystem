## Context
The course PDF §2.3 and §3, Architecture §§9–10 and Database Design §6
require service isolation, database readiness, npm audit and automated tests.

## Goals / Non-Goals
Verify Docker infrastructure even while application packages are empty.
Application implementation, production hosting and CD remain outside #21.

## Decisions
Use pnpm 12.29.0 and the committed pnpm lockfile for reproducible installs.
The course audit uses a temporary dependency inventory of locked package versions.
It preserves version coverage, including duplicates across workspaces, but
does not reconstruct transitive dependency paths. Audit failures fail CI.
Use a separate Compose project with fresh secrets and volumes per test run.
CI and local E2E use the same workspace plan. The authentication suite needs
Web, Core, Notification, PostgreSQL and Mailpit. Payment joins when active.
The workspace plan derives activation and validation from the same script
lists. Lint and type checking alone leave an empty workspace pending.
Build scheduling depends on the presence of a build script in any workspace,
including shared packages. The root README lists the required scripts.

The aggregate job `Required checks` provides one stable check name for branch
protection. It requires successful verification and accepts a skipped service
job only for an explicitly empty matrix. Enabling the rule on main requires
repository administrator approval.
Vitest checks CI decisions. Docker integration covers database and mail readiness.
API, component and Playwright verification require the upstream workspaces.

## Risks / Trade-offs
The first boot provisions databases once. Existing data requires explicit upgrade.
Full startup depends on real migration, seed and application scripts.
