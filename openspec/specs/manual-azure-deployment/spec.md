# manual-azure-deployment Specification

## Purpose

Give the Azure demonstration operator a reproducible way to deploy an explicit Git revision from the VM checkout and verify the result without losing persistent data or exposing credentials.

## Requirements

### Requirement: Explicit deployment revision

The manual deployment command SHALL accept one explicit Git branch, tag, or commit, fetch it from the configured remote, and resolve it to a single commit before using its files (DEV-INFRA-02 #77 task 4, OPS-06).

#### Scenario: Select a branch, tag, or commit

- **WHEN** the operator runs the script from a supported checkout with one valid selector
- **THEN** the script resolves and reports the exact commit SHA and deploys that resolved checkout
- **AND** later pushes do not change the running deployment without another invocation

#### Scenario: Refuse to overwrite work

- **WHEN** the selection is missing or invalid, another deployment is in progress, or the checkout contains conflicting local changes or an in-progress Git operation
- **THEN** the script returns a nonzero exit status before changing the checkout or running services
- **AND** it preserves the operator's changes and identifies the failed prerequisite

### Requirement: Preserve production resources

The script SHALL operate the existing production Compose project with its private configuration, data volumes and HTTPS certificate storage intact (ARC-04, SEC-02/09, OPS-04/05, AD-03).

#### Scenario: Update an existing project

- **WHEN** an operator deploys an eligible revision using the existing project identity
- **THEN** the script uses explicit production configuration, builds images sequentially, and starts or updates the required services
- **AND** it preserves private environment files, separate database owners and credentials, existing data, and TLS configuration
- **AND** routine deployment leaves production secure-cookie settings and development fixture guards in effect

#### Scenario: Configuration or build fails

- **WHEN** a prerequisite, target configuration validation, or image build fails
- **THEN** the command returns a nonzero exit status with a sanitized stage-specific diagnostic
- **AND** no service update is attempted after that failure, and the last successful deployment record is retained

### Requirement: Verifiable deployment outcome

The script SHALL report deployment success only when all expected services pass their bounded readiness checks. A successful record SHALL include the exact deployed SHA and running image identifiers (OPS-01/02/05, Architecture §9.4).

#### Scenario: Services become healthy

- **WHEN** Web, Core, Payment, Notification, PostgreSQL and Mailpit are healthy
- **THEN** the script exits successfully and records the deployed SHA and running images

#### Scenario: Services fail readiness

- **WHEN** a required service is unhealthy, exits, is missing, or fails to become healthy in time
- **THEN** the script reports failure and identifies the affected service or readiness stage
- **AND** it distinguishes the attempted SHA from the last healthy record and provides a safe diagnostic location or command
- **AND** the result and log excerpts contain no private environment values, credentials or tokens

### Requirement: Documented manual operation

The repository SHALL document initial installation, SSH invocation, prerequisites, expected downtime and revision recovery for the existing Azure demonstration deployment (OPS-05–07, DEV-INFRA-02 #77 task 4).

#### Scenario: Roll back after a failed deployment

- **WHEN** the operator follows the recovery instructions for a failed or incompatible revision
- **THEN** the guide shows how to identify the previous healthy SHA and safely redeploy it when compatible
- **AND** it identifies migration and backup checks required before switching revisions or considering a restore

#### Scenario: Capture acceptance evidence

- **WHEN** task 4 is verified
- **THEN** the record covers a successful selected-revision deployment, a repeat deployment, and a controlled safe failure
- **AND** it distinguishes internal readiness from public smoke results for supported HTTPS, authentication, discovery, simulated checkout and seat updates (`PUB-01/05`, `BKG-01/07/08`, API Design §§6.5 and 7)
