# Design

## Context

The Azure demo already runs on one Linux VM with a host HTTPS proxy and an explicit Compose stack. The prior inspection recorded a persistent PostgreSQL volume, separate Core, Payment and Notification ownership, and loopback bindings for Web, Core and Mailpit. The operator confirmed tasks 1–3 of #77. The checked-out production overlay and the inspected deployed revision differ, so the command must validate the selected revision's files and compatible configuration before service updates. The Azure profile follows the established service boundaries (Architecture §§1.1 and 11, AD-03/04, Database Design §§1.3 and 6).

## Goals / Non-Goals

**Goals**

- Make one intentional Git selection and one operator invocation correspond to one auditable deployment result.
- Reuse the VM's Compose project, production environment and HTTPS proxy. Keep existing app and database smoke checks useful after an update.

**Non-Goals**

The scope is task 4. Azure resource provisioning, spend controls, host restart policy, a new release pipeline and application changes are outside this design. The existing Azure HTTPS and mail transport choices are documented as profile-specific. The Vercel, Render and Brevo submission profile stays governed by Architecture §9.2 and its corresponding database guidance.

## Decisions

1. **Resolve the checkout, then pin the target.** Use Bash and Git from the current checkout, including paths such as `~/Cinema`. Resolve the canonical root and use an explicit, mutually exclusive branch, tag or commit selector against the configured remote. Fetch and dereference to a commit before switching a clean checkout to that SHA. Check tracked, staged and conflicting untracked or ignored paths, including private configuration that a target might track. Reject in-progress Git operations and serialize per checkout/Compose project. A moving-branch checkout would obscure which revision ran. A detached deployment checkout makes the selected SHA explicit and avoids moving operator branches.

2. **Preflight and keep the existing Compose identity.** Check Git, Compose features, Docker access, required files and the private environment before building. Validate effective production configuration quietly and compare the project identity and persistent mount with the running deployment where present. Use root `docker-compose.yml` and `services/docker-compose.prod.yml` explicitly. Exclude the automatic development override and e2e profile. Use the VM's existing operator access and a private env file without sourcing it as shell code. A second project name could create a new volume and make existing bookings appear missing. These checks enforce the service and credential boundaries in `ARC-04/06`, `SEC-02/09` and Architecture §§9.1 and 9.4.

3. **Separate preparation from service replacement.** Build PostgreSQL, Core, Payment, Notification and Web sequentially using the existing Dockerfiles. Leave running services in place if the build stage fails. Start or update the six expected services using the built images and enforce a bounded wait for their actual health checks. Check that running buildable services use the prepared images, by image ID or, when a cached rebuild changes only the index digest, by identical platform manifest. A parallel build would raise peak demand on the small VM. The script will not use teardown, volume deletion, credential generation or an explicit demo reseed. Normal service-owned migrations remain part of container startup, per Database Design §6.

4. **Keep an auditable status and bounded diagnostics.** Store the last successful SHA, verified images and timestamp in a private operator state file outside the tracked source. Replace that record atomically after readiness. Keep an attempted SHA and stage separate on failure. Use phase/service/exit status and allowlisted Git and Docker metadata on stdout or stderr. Avoid dumping effective Compose configuration, container environment, raw logs or session values into evidence. Provide scoped diagnostic commands in the guide. If startup fails after replacement begins, existing services may be partially updated. The result identifies that condition and leaves the last healthy record available (OPS-01/02, SEC-09, QAS-18/19).

## Risks / Trade-offs

- **Checkout and running state can diverge after a failed build** → Report both the attempted SHA and last recorded healthy SHA. Treat the checkout HEAD alone as insufficient evidence.
- **Startup can apply migrations before readiness is established** → Capture the previous healthy revision and use the existing backup procedure before applying a migration-bearing revision. A previous image or SHA does not reverse schema changes. Document a compatible revision recovery and a separately authorized restore when necessary.
- **A large build or recreation can cause an outage on the VM** → Build one service at a time, document disk and memory prerequisites and schedule the live check for an agreed window. Verify public HTTPS separately from container readiness.
- **The first deployed revision predates the helper** → Document how an operator obtains the reviewed Git-tracked script from the implementation PR, with its commit recorded, before invoking it for a separately chosen target revision.

## Migration Plan

1. Add the script, tests and deployment guide through the existing Git/PR workflow. Reuse the Azure demonstration data runbook for protected backup and fixture instructions.
2. Exercise valid and failing deployments using a disposable repository and Compose project. Verify that data, project identity and configuration survive tests before an authorized VM run.
3. During the approved VM window capture the current healthy SHA, images and mount, then deploy a reviewed compatible revision. Verify HTTPS and supported regressions. Demonstrate safe failure without interrupting the running stack by using an invalid or conflicting preflight input. Keep simulated payments and the configured mail sink.
4. Roll back by explicitly selecting the previous compatible SHA and rechecking health and state. If migration compatibility is unclear, keep recovery pending until an approved backup and restore plan is available.

## Verification Layers

- **Command and integration** — Use temporary Git repositories and command stubs for selector, dirty checkout, failure ordering and redaction cases. Use an isolated Compose project with private test config and synthetic DB state to verify successful update, repeated update, failed readiness handling, persistence and script exit status. Use existing project scripts and checks where applicable.
- **End-to-end** — After an authorized VM deployment, run public HTTPS and existing Playwright smoke checks. Use UC-06/08/10–13 and the established `PUB-01/05`, `BKG-01/07/08`, `seatAvailabilityChanged` and ticket-notification contracts (API Design §§4.1, 6 and 7). Record SSR sharing, WSS and mail sink results when supported by the selected SHA. Compare persistence without sending external mail or using a real payment.
- **Unit and component scope** — No business logic or React changes are proposed. The new shell behavior is covered by its command tests. Preserve existing service, UI and CI QA gates under Requirements §§5–7 and Architecture §§9.4 and 10.3. Leave any blocked check explicitly incomplete.
