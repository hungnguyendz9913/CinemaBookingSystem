# Proposal

## Why

The first three tasks of [DEV-INFRA-02 #77](https://github.com/hungnguyendz9913/CinemaBookingSystem/issues/77) have been verified by the operator. The remaining task is a Git-tracked manual deployment tool that can update the existing Azure Compose stack to an explicitly selected revision and produce a trustworthy deployment result.

## What Changes

- Add a Bash deployment command, `scripts/deploy-azure.sh`, for manual invocation over SSH from the VM's Git checkout. It will resolve a branch, tag, or commit to one exact SHA and report the deployed SHA and running image identifiers.
- Make normal updates fail safely on conflicting work, missing configuration, failed builds, or failed readiness. Build images sequentially on the small VM and reuse its production Compose project, private configuration, persistent data, and HTTPS certificate storage.
- Document the script's initial installation through Git, SSH invocation, prerequisites, diagnostics, downtime, and revision rollback alongside the existing deployment evidence. Verify success and safe failure before completing task 4.

## Capabilities

### New Capabilities

- `manual-azure-deployment` — Operator-controlled revision selection, production Compose deployment, and verifiable outcomes.

### Modified Capabilities

None.

## Impact

The script reuses the Docker and CI foundation from #21. It operates the existing Web, Core, Payment, Notification, PostgreSQL and Mailpit stack and preserves separate database ownership (`ARC-04`, `AD-03`, Database Design §§1.3 and 6). Readiness and diagnostics follow `OPS-01/02` and `SEC-09`. The operator guide and Git workflow support `OPS-05–07`.

Browser authentication, public discovery and simulated checkout are deployment regression checks under UC-08, UC-06 and UC-10–13. Their contracts and service boundaries are unchanged. Azure provisioning, costs, and host recovery are accepted as prior operator work for this proposal. Architecture §9.2 and Database Design §6 describe a separate Vercel/Render/Brevo cloud profile. The Azure instructions will describe this issue's existing deployment as a separate profile and flag any evidence that applies to only one profile.
