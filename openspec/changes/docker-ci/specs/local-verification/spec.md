## ADDED Requirements

### Requirement: Dependency verification
CI SHALL run npm ci and npm audit against the root package-lock.json (SEC-09, QA-05).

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

#### Scenario: Authentication before payment
- **WHEN** Web, Core, Notification and browser tests are implemented
- **THEN** the isolated stack runs all browser tests with PostgreSQL and Mailpit and includes Payment only when implemented

#### Scenario: Missing authentication dependencies
- **WHEN** browser tests exist but Web, Core or Notification is missing
- **THEN** CI reports the missing prerequisites and fails verification
