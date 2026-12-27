# Cinema Booking System

## Development setup

### Prerequisites

- Node.js 22 or later.
- pnpm 12.29.0 via Corepack.

### Install and inspect the workspace

From the repository root:

```sh
corepack enable
pnpm install --frozen-lockfile
pnpm -r list --depth 0
pnpm run audit:ci
```

The workspace includes `apps/web`, `services/core`, `services/payment`,
`services/notification`, `packages/shared`, and `e2e`.

### Docker and CI

Use Docker with Linux containers and Compose 2.20.3 or later. All Compose
configurations use the same root environment file. Copy
[`.env.example`](.env.example) to a new local `.env` and set four distinct
random passwords before first startup. Never commit that file.

On PowerShell, use `Copy-Item .env.example .env` if the file does not exist.
On macOS or Linux, use `cp -n .env.example .env`. After setting the passwords,
run the following commands from the repository root.

```sh
docker compose --profile e2e config -q
docker compose up -d --build --wait postgres mailpit
docker compose ps
pnpm run test:infra
```

Both containers should report `healthy`. Open [Mailpit](http://localhost:8025)
to inspect local mail. If startup fails, inspect `docker compose logs postgres mailpit`.
Stop the development stack with `docker compose down`. Avoid sharing expanded
Compose configuration because it includes database credentials.

The infrastructure suite creates a disposable Compose project with its own
credentials, network and volume. It checks database ownership, persistence,
readiness and Mailpit connectivity. Local development data survives `down`.

For manual updates to the existing Azure demo, see the
[Azure deployment and recovery guide](doc/deployment-azure.md).

The Azure targets for Core are [Swagger UI](https://cinema-hcmus-project.malaysiawest.cloudapp.azure.com/docs) and
[OpenAPI JSON](https://cinema-hcmus-project.malaysiawest.cloudapp.azure.com/openapi.json).
Deployment and public verification for #95 are pending. After rollout, run
the read-only smoke check from the repository root with Playwright Chromium installed.

```sh
BASE_URL=https://cinema-hcmus-project.malaysiawest.cloudapp.azure.com pnpm --dir e2e exec playwright test tests/swagger.spec.js
```

#### Environment and service boundaries

| Variable | Purpose |
| --- | --- |
| `POSTGRES_PASSWORD` | PostgreSQL 17 bootstrap administrator |
| `CORE_DB_PASSWORD` | `core_role` on `core_db` |
| `PAYMENT_DB_PASSWORD` | `payment_role` on `payment_db` |
| `NOTIFICATION_DB_PASSWORD` | `notification_role` on `notification_db` |
| `WEB_PORT`, `CORE_PORT`, `MAILPIT_PORT` | Loopback ports 3000, 4000 and 8025 |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_CALLBACK_URL`, `OAUTH_FLOW_ENCRYPTION_KEY` | Optional all-or-nothing Google OIDC sign-in & linking (`EXT-04`); leave all four unset to disable cleanly at runtime (`OAU-00` returns `{ enabled: false }`) |

To exercise live Google sign-in and linking locally (`EXT-04`), create a **Web application** OAuth 2.0 Client in Google Cloud Console with Authorized JavaScript origin `http://localhost:3000` and Authorized redirect URI `http://localhost:3000/auth/google/callback`, then populate the four optional Google variables in your local gitignored `.env` (never place provider secrets in `VITE_*` or commit `.env`). Automated Playwright runs (`pnpm run test:e2e`) automatically boot the disposable local OIDC stub (`e2e/compose-google-oauth.yml`) and require no Google credentials.

[First-boot SQL](docker/postgres/init.sql) runs only on an empty volume. Changing
passwords in `.env` does not update existing roles. Readiness requires all three
databases and `btree_gist` in Core. For an older volume missing the extension, run
`docker compose exec postgres psql -U postgres -d core_db -c "CREATE EXTENSION IF NOT EXISTS btree_gist;"`.

Compose injects `PORT` and `CORE_DATABASE_URL`, `PAYMENT_DATABASE_URL` or
`NOTIFICATION_DATABASE_URL` per service. Core (4000) uses `PAYMENT_SERVICE_URL`
and `NOTIFICATION_SERVICE_URL`. Payment (4001) uses `CORE_WEBHOOK_URL`.
Notification (4002) uses `SMTP_HOST=mailpit` and `SMTP_PORT=1025`.
PostgreSQL (5432), SMTP and both auxiliary services stay on the private network.
Nginx forwards `/api`, `/ws` and `/share` to Core. [Mailpit](http://localhost:8025)
captures local email. See [Architecture §9.1](doc/system-architecture.md) and
[Database Design §6](doc/database-design.md).

#### Verification

| Command | Scope |
| --- | --- |
| `pnpm run audit:ci` | Check the pnpm lockfile for known vulnerabilities |
| `pnpm run test:infra` | Verify the database, private network and Mailpit without starting the application |
| `pnpm test` | Tooling tests plus available workspace unit and component suites |
| `pnpm run test:tooling` | CI scheduling, missing scripts and coverage thresholds |
| `pnpm run test:performance` | Benchmark tooling tests, without k6 or a live stack |
| `pnpm run lint`, `pnpm run typecheck` | ESLint and JavaScript type checks |
| `node scripts/workspaces.js plan` | Report pending integrations and missing required scripts |

[CI](.github/workflows/ci.yml) runs on pull requests and pushes to main. It uses
`pnpm install --frozen-lockfile` with the committed `pnpm-lock.yaml`. Add dependencies
with `pnpm --filter ./apps/web add <package>` (adjust the path for other workspaces).
Commit the updated lockfile with the manifest.

The course requires `npm audit` (SEC-09, QA-05). The audit script reads all
locked package versions, including multiple versions of the same dependency,
and writes a temporary dependency inventory outside the repository. It runs the audit
without reinstalling dependencies, propagates failures and removes the inventory.
The inventory represents package versions, not dependency paths.

The `verify` job builds the Docker dependency stages even when application
code is absent. It runs `pnpm run build` whenever any workspace declares a
nonempty `build` script, including a shared package on its own. Each active
backend gets a `service` job for its image, integration tests and coverage.

The aggregate job **Required checks** runs after both jobs, including on
failure. It requires `verify` to succeed. With active backends the service
matrix must succeed. With an empty matrix the service job must be skipped.
A passing run covers only the active workspaces. After the first PR run,
a repository administrator can require **Required checks** on `main`.

#### Workspace checks

CI discovers workspaces from the patterns in the root `pnpm-workspace.yaml`.
Empty directories and recognized tool configuration files at the workspace
root leave application checks pending. Runtime files such as
`src/payment.config.js`, tests or any nonempty application script in the
table activate the workspace. This includes migrations, seeds, coverage,
OpenAPI and bundle checks even before source files exist. Declaring only
`lint` and `typecheck` leaves a workspace pending. Missing required scripts
in an active workspace fail the CI plan.

| Workspace | Required scripts |
| --- | --- |
| All active workspaces | `lint`, `typecheck` |
| Each shared package | `test:unit`. The `build` script is optional and runs when present. |
| Web | `test:unit` (including components), `build`, `check:bundle` |
| Each backend service | `test:unit`, `build`, `start`, `db:migrate`, `test:integration`, `test:coverage`, `check:openapi` |
| Core only | Also `db:seed` |
| E2E | `test:e2e` |

The Playwright suite requires Web, Core and Notification. The isolated E2E
stack includes PostgreSQL and Mailpit. Payment joins when its workspace is
active. CI fails if the browser suite is active but a prerequisite is missing.
Without a browser suite, CI reports pending integration and `pnpm run test:e2e`
exits with an error. Explicit build and unit test commands also fail when
no workspace provides the corresponding script.

#### Application commands (pending integration)

Application builds, service health checks and business tests require the
corresponding workspace implementations. The infrastructure checks above
can run independently.

| Command | Purpose |
| --- | --- |
| `docker compose up --build` | Start the full local development stack (auto-merges `docker-compose.override.yml` dev defaults) |
| `docker compose up --build core` | Start Core with dependencies. Substitute payment, notification or web |
| `docker compose --env-file .env -f apps/docker-compose.yml up --build` | Serve the standalone SPA. Use the root stack for the Core proxy |
| `docker compose --env-file .env -f services/docker-compose.yml -f docker-compose.override.yml up --build` | Start the local backend stack with dev credentials |
| `docker compose -f services/docker-compose.yml -f services/docker-compose.prod.yml up -d` | Production deployment overlay (requires explicit credentials and disables dev defaults) |
| `pnpm run build`, `docker compose --profile e2e build` | Build packages and images |
| `docker compose run --rm core pnpm run db:migrate` | Migrate one service after building its image |
| `pnpm run test:unit` | Run workspace unit and component suites |
| `pnpm run test:integration core` | Run one service's integration suite with a fresh database |
| `pnpm run test:e2e` | Run Playwright against the isolated stack with `BASE_URL=http://localhost:3000` and `MAILPIT_URL=http://mailpit:8025` |

Stop one service with `docker compose stop core`. Use the same Compose file
and environment options with `down` for standalone stacks. Replace
`core` with `payment` or `notification` for migrations and integration tests.

Each backend container runs `pnpm run db:migrate` before starting its service.
Core also runs `pnpm run db:seed` after migration on every startup, so the seed
must be safe to repeat. Compose checks for HTTP 200 at `/health` on each service.
To rerun the seed manually, use `docker compose exec core pnpm run db:seed`.

With the full stack running, use [Web](http://localhost:3000) and
[Core health](http://localhost:4000/health) at the default ports. The backend
seed has not yet supplied demo accounts. Guest checkout requires no account.
Customer, Staff, Manager and Admin demo logins remain pending seed integration.

Under [Architecture §§9–10](doc/system-architecture.md), web builds `dist` and
`check:bundle` verifies the 250 KB gzip entry budget and scans for secrets.
Services expose `check:openapi` for Redocly validation. Core also compares the generated
document with its committed YAML. Each `test:coverage`
combines unit and integration suites, writes text, HTML, LCOV and
`coverage/coverage-summary.json`, and must reach 60% separately for lines,
branches, functions and statements. Reports must include at least one measured
line and one statement. A module can have no branches or functions.
See [remaining checks](openspec/changes/docker-ci/tasks.md).

## Project layout

- `apps/web/`: frontend workspace.
- `services/`: Core, Payment, and Notification workspaces.
- `packages/shared/`: shared workspace package.
- `e2e/`: end-to-end testing workspace.
- `openspec/changes/docker-ci/`: [proposal](openspec/changes/docker-ci/proposal.md),
  design, requirements and verification tasks for issue #21.
- `doc/`: approved requirements, business rules, architecture, and design
  documents.
