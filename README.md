# Cinema Booking System

## Development setup

### Prerequisites

- Node.js 22 or later.
- npm 10 or later with npm workspaces.

### Install and inspect the workspace

From the repository root:

```sh
npm ci
npm ls --workspaces --depth=0
npm audit
```

The workspace includes `apps/web`, `services/core`, `services/payment`,
`services/notification`, `packages/shared`, and `e2e`.

### Docker and CI

Use Docker with Linux containers and Compose 2.20.3 or later. Copy
[`.env.example`](.env.example) to a new local `.env` and set four distinct
random passwords before first startup. Never commit that file.

On PowerShell, use `Copy-Item .env.example .env` if the file does not exist.
On macOS or Linux, use `cp -n .env.example .env`. After setting the passwords,
run the following commands from the repository root.

```sh
docker compose --profile e2e config -q
docker compose up -d --build --wait postgres mailpit
docker compose ps
npm run test:infra
```

Both containers should report `healthy`. Open [Mailpit](http://localhost:8025)
to inspect local mail. If startup fails, inspect `docker compose logs postgres mailpit`.
Stop the development stack with `docker compose down`. Avoid sharing expanded
Compose configuration because it includes database credentials.

The infrastructure suite creates a disposable Compose project with its own
credentials, network and volume. It checks database ownership, persistence,
readiness and Mailpit connectivity. Local development data survives `down`.

#### Environment and service boundaries

| Variable | Purpose |
| --- | --- |
| `POSTGRES_PASSWORD` | PostgreSQL 17 bootstrap administrator |
| `CORE_DB_PASSWORD` | `core_role` on `core_db` |
| `PAYMENT_DB_PASSWORD` | `payment_role` on `payment_db` |
| `NOTIFICATION_DB_PASSWORD` | `notification_role` on `notification_db` |
| `WEB_PORT`, `CORE_PORT`, `MAILPIT_PORT` | Loopback ports 3000, 4000 and 8025 |

[First-boot SQL](services/db/init.sql) runs only on an empty volume. Changing
passwords in `.env` does not update existing roles. Readiness requires all three
databases and `btree_gist` in Core. For an older volume missing the extension, run
`docker compose exec postgres psql -U postgres -d core_db -c "CREATE EXTENSION IF NOT EXISTS btree_gist;"`.

Compose injects `PORT`, `PGHOST`, `PGPORT`, `PGUSER`, `PGDATABASE` and `PGPASSWORD`
per service. Core (4000) uses `PAYMENT_URL` and `NOTIFICATION_URL`. Payment (4001)
uses `CORE_URL`. Notification (4002) uses `SMTP_HOST=mailpit` and `SMTP_PORT=1025`.
PostgreSQL (5432), SMTP and both auxiliary services stay on the private network.
Nginx forwards `/api`, `/ws` and `/share` to Core. [Mailpit](http://localhost:8025)
captures local email. See [Architecture §9.1](doc/system-architecture.md) and
[Database Design §6](doc/database-design.md).

#### Verification

| Command | Scope |
| --- | --- |
| `npm audit` | Check the root dependency lockfile for known vulnerabilities |
| `npm run test:infra` | Verify the database, private network and Mailpit without starting the application |
| `npm test` | Tooling tests plus available workspace unit and component suites |
| `npm run test:tooling` | CI scheduling, missing scripts and coverage thresholds |
| `npm run lint`, `npm run typecheck` | ESLint and JavaScript type checks |
| `node scripts/workspaces.mjs plan` | Report pending integrations and missing required scripts |

[CI](.github/workflows/ci.yml) runs on pull requests and pushes to main. It uses
`npm ci` and `npm audit` with the root lockfile. Add packages with
`npm install <package> --workspace <path>` and include the updated lockfile.

**Package manager:** [Issue #21](https://github.com/hungnguyendz9913/CinemaBookingSystem/issues/21)
and [Architecture §7.1](doc/system-architecture.md) specify pnpm. The switch
to npm workspaces is pending team approval.

The verify job builds the dependency stages even when application code is
absent. An empty backend matrix skips the service job. A passing tooling run
does not establish application readiness. Service jobs publish coverage
reports when those suites run. Required checks need administrator approval.

#### Workspace checks

CI discovers workspaces from the patterns in the root `package.json`.
Empty directories, Vite or Knex configuration and lint setup alone leave
application checks pending. Source files, tests or application scripts
activate the checks below. Missing required scripts fail the CI plan.

| Workspace | Required scripts |
| --- | --- |
| All active workspaces | `lint`, `typecheck` |
| Each shared package | `test:unit` |
| Web | `test:unit` (including components), `build`, `check:bundle` |
| Each backend service | `test:unit`, `build`, `start`, `db:migrate`, `test:integration`, `test:coverage`, `check:openapi` |
| Core only | Also `db:seed` |
| E2E | `test:e2e` |

The Playwright suite requires Web, Core and Notification. The isolated E2E
stack includes PostgreSQL and Mailpit. Payment joins when its workspace is
active. CI fails if the browser suite is active but a prerequisite is missing.
Without a browser suite, CI reports pending integration and `npm run test:e2e`
exits with an error. Explicit build and unit test commands also fail when
no workspace provides the corresponding script.

#### Application commands (pending integration)

The following commands require application builds and test suites that are
not yet available.

| Command | Purpose |
| --- | --- |
| `docker compose up --build` | Start the full application |
| `docker compose up --build core` | Start Core with dependencies. Substitute payment, notification or web |
| `docker compose -f apps/docker-compose.yml up --build` | Serve the standalone SPA. Proxying requires reachable Core |
| `docker compose --env-file .env -f services/docker-compose.yml up --build` | Start the backend stack |
| `npm run build`, `docker compose --profile e2e build` | Build packages and images |
| `docker compose run --rm core npm run db:migrate` | Migrate one service after building its image |
| `npm run test:unit` | Run workspace unit and component suites |
| `npm run test:integration -- core` | Run one service's integration suite with a fresh database |
| `npm run test:e2e` | Run Playwright against the isolated stack with `BASE_URL=http://web:3000` and `MAILPIT_URL=http://mailpit:8025` |

Use the same Compose file options with `down` for standalone stacks. Replace
`core` with `payment` or `notification` for migrations and integration tests.

Each backend container runs `npm run db:migrate` before starting its service.
Core also runs `npm run db:seed` after migration on every startup, so the seed
must be safe to repeat. Compose checks for HTTP 200 at `/health` on each service.
To rerun the seed manually, use `docker compose exec core npm run db:seed`.

With the full stack running, use [Web](http://localhost:3000) and
[Core health](http://localhost:4000/health) at the default ports. The backend
seed has not yet supplied demo accounts. Guest checkout requires no account.
Customer, Staff, Manager and Admin demo logins remain pending seed integration.

Under [Architecture §§9–10](doc/system-architecture.md), web builds `dist` and
`check:bundle` verifies the 250 KB gzip entry budget and scans for secrets.
Services expose `check:openapi` for Redocly drift checks. Each `test:coverage`
combines unit and integration suites, writes text, HTML, LCOV and
`coverage/coverage-summary.json`, and must reach 60% separately for lines,
branches, functions and statements. See [remaining checks](openspec/changes/docker-ci/tasks.md).

## Project layout

- `apps/web/`: frontend workspace.
- `services/`: Core, Payment, and Notification workspaces.
- `packages/shared/`: shared workspace package.
- `e2e/`: end-to-end testing workspace.
- `openspec/changes/docker-ci/`: [proposal](openspec/changes/docker-ci/proposal.md),
  design, requirements and verification tasks for issue #21.
- `doc/`: approved requirements, business rules, architecture, and design
  documents.
