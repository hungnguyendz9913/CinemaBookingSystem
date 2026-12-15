# Cinema Booking System

## Development setup

### Prerequisites

- Node.js 22 or later.
- pnpm 12.29.0, pinned by the root `package.json`.

### Install and inspect the workspace

From the repository root:

```sh
pnpm install --frozen-lockfile
pnpm -r list --depth -1
```

The workspace includes `apps/web`, `services/core`, `services/payment`,
`services/notification`, `packages/shared`, and `e2e`.

### Docker and CI

Dockerfiles and Compose files are currently scaffolds only. Docker image builds,
runtime orchestration, database initialization, and CI are out of scope here and
are tracked in [DEV-INFRA-01](https://github.com/hungnguyendz9913/CinemaBookingSystem/issues/21).

## Project layout

- `apps/web/`: frontend workspace.
- `services/`: Core, Payment, and Notification workspaces.
- `packages/shared/`: shared workspace package.
- `e2e/`: end-to-end testing workspace.
- `doc/`: approved requirements, business rules, architecture, and design
  documents.
