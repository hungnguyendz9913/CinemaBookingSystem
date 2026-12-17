## ADDED Requirements

### Requirement: Dependency verification
CI SHALL run `pnpm install --frozen-lockfile` and `npm audit` on a temporary inventory derived from pnpm-lock.yaml (SEC-09, QA-05).

#### Scenario: Multiple locked versions
- **WHEN** workspaces use different versions of a package
- **THEN** the audit includes every external version and fails on audit errors

### Requirement: Isolated local stack
Compose SHALL provision isolated databases and check readiness (OPS-01, OPS-04, Database Design §6).

#### Scenario: Peer access
- **WHEN** a role connects to another service database
- **THEN** access is denied and its own data persists after container replacement

### Requirement: PR tests
CI SHALL run available workspace tests on every pull request (QA-06, QA-07).

#### Scenario: Incomplete workspace
- **WHEN** runtime code exists without required tests
- **THEN** verification fails and identifies the missing check

#### Scenario: Empty workspace
- **WHEN** the workspace has no implementation
- **THEN** its application tests remain pending

#### Scenario: Tool configuration before application code
- **WHEN** a workspace contains only Vite or Knex configuration and lint setup
- **THEN** application checks stay pending and explicit build or unit commands fail if no workspace provides them

#### Scenario: Shared package discovery
- **WHEN** a new shared workspace contains source files
- **THEN** CI requires its checks and Docker includes it during dependency installation

#### Scenario: Runtime configuration
- **WHEN** a workspace contains application configuration such as src/payment.config.js
- **THEN** CI requires the workspace scripts even if the filename ends in .config.js

#### Scenario: Shared package build
- **WHEN** only a shared package declares a build script
- **THEN** CI runs the workspace build without requiring Web or a backend

#### Scenario: Application scripts before source files
- **WHEN** a workspace first declares a migration, seed, coverage, OpenAPI or bundle script
- **THEN** CI checks its required commands even without source files

#### Scenario: Empty service coverage
- **WHEN** a service reports zero measured lines or statements, or omits either count
- **THEN** the coverage gate fails even if the reported percentages are 100%

#### Scenario: Authentication before payment
- **WHEN** Web, Core, Notification and browser tests are implemented
- **THEN** the isolated stack runs all browser tests with PostgreSQL and Mailpit and includes Payment only when implemented

#### Scenario: Missing authentication dependencies
- **WHEN** browser tests exist but Web, Core or Notification is missing
- **THEN** CI reports the missing prerequisites and fails verification

### Requirement: Aggregate CI result
CI SHALL publish a single `Required checks` result for repository administrators to require on main.

#### Scenario: Empty service matrix
- **WHEN** verification succeeds with an empty service list and the service job is skipped
- **THEN** the aggregate check passes

#### Scenario: Active services
- **WHEN** verification schedules one or more backend services
- **THEN** the aggregate check requires successful verification and a successful service matrix

#### Scenario: Incomplete verification
- **WHEN** verification fails, is cancelled, is skipped or has no valid service list
- **THEN** the aggregate check cannot pass
