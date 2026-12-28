# Manual Azure deployment

[DEV-INFRA-02 #77](https://github.com/hungnguyendz9913/CinemaBookingSystem/issues/77)
uses a Linux VM with the existing Docker Compose project, a host HTTPS reverse
proxy, and a persistent PostgreSQL volume. This guide covers updating that
existing stack. Architecture §9.2 describes the separate Vercel/Render/Brevo
submission profile. Mailpit on the Azure VM captures demo messages. See
[architecture §§9.1–9.4](system-architecture.md#91-local-environment-docker-compose)
and [database design §6](database-design.md#6-knex-migration--seed-architecture-ops-04-qa-02-ad-03).

## Prerequisites

- Use the existing authorized SSH path and a clean Git checkout of the
  repository. Git must support detached checkout, `--no-overwrite-ignore`
  and absolute Git-path resolution. The script also needs Bash, Python 3,
  `flock`, and the standard Linux file tools.
- The VM needs Docker and the Compose plugin with `up --wait-timeout`, `pull --policy`
  and JSON `config` output. Use the existing Docker access mode. Add
  `--sudo` if the documented VM commands use `sudo -n docker`.
- Use the existing Compose project name. The helper expects its existing
  `<project>_pgdata` volume and validates its Compose ownership and the
  PostgreSQL container mount. Moving the checkout on disk is supported if
  the operator supplies the same existing project name.
- Use the VM's existing private deployment environment. The default file is
  `.env` at the checkout root. Use `--env-file PATH` for another file. Keep it
  owner-only (usually mode 600). Use an ignored `.env*` filename inside the
  checkout so the repository's Docker ignore rules exclude it. Store other
  private configuration paths outside the checkout. Use the names required by the selected
  revision. The script resolves the path without sourcing the file as Bash.
- Plan for brief downtime when containers are recreated or migrations run.
  Review target migrations, free disk and memory before the update. The
  build stage keeps existing containers running and builds one image at a
  time. Leave the host proxy and certificate configuration in their
  operational locations.

| Configuration          | Azure production value or policy                                                                                                                                                                                                 |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Compose files          | `docker-compose.yml` and `services/docker-compose.prod.yml`                                                                                                                                                                      |
| Browser origin         | Existing public HTTPS URL in `APP_ORIGIN` and the applicable approved `CORS_ALLOWED_ORIGINS`                                                                                                                                     |
| Core                   | Production mode, secure cookies, and development fixture seed disabled                                                                                                                                                           |
| Private values         | Existing DB bootstrap/service passwords, auth secrets, signing and encryption keys, and internal service credentials. Confirm names and required values in the selected revision's production overlay and environment templates. |
| Optional Google OAuth  | Disabled cleanly when unset (`OAU-00` reports `{ enabled: false }`). To enable `EXT-04`, set all four private values (`GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_CALLBACK_URL=https://<public-domain>/auth/google/callback`, distinct `OAUTH_FLOW_ENCRYPTION_KEY=<keyId>:<64-hex>`) in `.env` and register the exact HTTPS redirect URI in Google Cloud Console (`GOOGLE_OIDC_ISSUER` stays locked to `https://accounts.google.com` in production). |
| Database               | Separate `core_role`, `payment_role`, and `notification_role` with their own databases and migration histories                                                                                                                   |
| Host proxy and Mailpit | Loopback published ports for the proxied Web/Core and operator Mailpit access. Keep SMTP and the other internal services private. Retain the configured demo mail transport and simulated payment.                               |

## Proxy chain and browser protection

`TRUST_PROXY_HOPS` must equal the number of proxies that API requests cross
before Core. Too few merges every visitor into one rate-limit bucket. Too
many can let a client choose its own address.

| API route | `TRUST_PROXY_HOPS` |
| --- | --- |
| Caddy to Core | `1` |
| Caddy to Web Nginx to Core | `2` |
| Local Compose, Web Nginx to Core | `1` |

Read-only inspection of the VM on 27 December 2026, running
`2aaab7f4c0426330859d440abeb40219fad48b39`, found Caddy 2.11.9 in the
`cinema-https-caddy-1` container with host networking and the configuration
at `~/cinema-https/Caddyfile`. It proxies `/api`, `/share` and `/ws` to Core on
`127.0.0.1:4000` and everything else to Web Nginx on `127.0.0.1:3000`. Core runs
with `TRUST_PROXY_HOPS=1`, which matches this route. Caddy must keep its
default of discarding `X-Forwarded-For` from untrusted clients, so do not add a
broad `trusted_proxies` range. Change the hop count whenever this route changes.

Web Nginx sends the CSP, `X-Frame-Options`, `nosniff` and gzip for JS and CSS.
Core sends its own headers. HSTS belongs to Caddy, which terminates HTTPS.
The site block contains this line. The `?` keeps the value Core already sends.

```caddyfile
header ?Strict-Transport-Security "max-age=31536000"
```

It was applied on 27 December 2026 and verified publicly on SPA, API and SSR
responses. The previous file is kept beside it as
`Caddyfile.bak-20261227T070528Z`. The container bind-mounts the file, so edit it
in place, then run `caddy validate` and `caddy reload` in the container.

After deployment, check the headers and assets with
`BASE_URL=https://<public-domain> pnpm --dir e2e exec playwright test tests/web-headers.spec.js`
and confirm `Strict-Transport-Security` on `/` with `curl -sI`.

Payment refuses to start in production with the development Core public key, API
key hash or relay credentials, or without the complete result relay. The
production overlay requires the matching Core values. The VM values passed this check on 27 December
2026. Repeat it after rotating credentials.

## Demo inbox

For the Azure demonstration, open
[Mailpit](https://cinema-hcmus-project.malaysiawest.cloudapp.azure.com/mailpit/)
and sign in with the separate inbox credential supplied by the operator. Give
this credential only to authorized demo participants. The inbox is shared and
contains verification links, booking codes and ticket emails.

The production Compose overlay sets `MP_WEBROOT=/mailpit/`. The Mailpit web
port remains at `127.0.0.1:8025`, and Notification sends to `mailpit:1025` on
the private Compose network. Add these directives inside the existing HTTPS site
block in the host Caddyfile. Use a password hash from `caddy hash-password`
and keep the password outside the repository. The proxy preserves the path for
the UI, assets, API and live inbox connection.

```caddyfile
redir /mailpit /mailpit/ 308
handle /mailpit/* {
    basic_auth {
        cinema-demo-inbox <password-hash>
    }
    header Cache-Control "no-store"
    reverse_proxy 127.0.0.1:8025 {
        header_up -Authorization
    }
}
```

Before recreating Mailpit, check the message count. Export any existing messages
to an operator-private directory and verify the export before recreating the
container. Mailpit uses temporary mail storage on this VM. With the production
Compose files and existing project name, run
`docker compose up -d --no-deps --no-build --pull never --wait mailpit`.
Restore exported messages through Mailpit's SMTP ingest command if needed.
Validate and reload Caddy. Verify the exact redirect, an HTTP 401 for
unauthenticated UI and API requests, assets and live updates after signing in,
and a synthetic message delivered through Cinema.

To disable demo access, remove the redirect and the entire Mailpit `handle`
block from the host Caddyfile, then validate and reload Caddy. Verify that
`/mailpit/` and `/mailpit/api/v1/messages` no longer serve Mailpit publicly.
The operator can still access `http://127.0.0.1:8025/mailpit/` over an authorized
SSH tunnel.

## Invoke over SSH

From the authorized workstation, use your existing SSH destination (shown as
`azure-demo` below). On the host, change into the known deployment checkout.
The script discovers the repository root, so the directory can be `~/Cinema`
or another authorized checkout.

```bash
ssh azure-demo
cd ~/Cinema
project=cinemabookingsystem   # Replace with the existing Compose project name.
bash scripts/deploy-azure.sh --sudo --project-name "$project" --tag "$reviewed_release_tag"
```

Pass exactly one of `--branch BRANCH`, `--tag TAG`, or `--commit FULL_SHA`.
`--remote NAME` selects an existing Git remote (default `origin`).
`--wait-timeout SECONDS` controls readiness waiting (default 180).
The script resolves the selection to a commit and leaves HEAD detached.
It preserves tracked edits and refuses nonignored untracked files, as well
as ignored files the target checkout would overwrite.

For a VM checkout that predates the helper, obtain it from the reviewed
implementation commit using the normal Git remote. Put the helper outside
the checkout so it is available for rollback to an earlier revision.
Run this in the deployment checkout. Fill the two full SHAs from the
reviewed implementation and deployment decisions.

```bash
set -e
umask 077
git fetch --no-tags origin "$reviewed_helper_sha"
verified_helper=$(git rev-parse --verify 'FETCH_HEAD^{commit}')
test "$verified_helper" = "$reviewed_helper_sha"
install -d -m 700 "$HOME/.local/state/cinema-azure-deploy"
helper=$(mktemp "$HOME/.local/state/cinema-azure-deploy/helper.XXXXXX")
git show "$verified_helper:scripts/deploy-azure.sh" > "$helper"
bash "$helper" --sudo --project-name "$project" --commit "$target_sha"
```

With Docker's containerd image store, a fully cached rebuild can give a tag a
new index digest while its platform manifest is unchanged. Compose then keeps
the running container. The helper accepts that container when its platform
manifest equals the prepared one, and records the running image ID.

An operator must invoke the helper again to deploy a later push. Record the
last verified SHA, image IDs and publication URL from the actual run.
The helper records a successful container check at
`$XDG_STATE_HOME/cinema-azure-deploy/<project>/last-healthy`, defaulting
`XDG_STATE_HOME` to `~/.local/state`. Keep that record available for
recovery.

## Failure and recovery

- Check the failed stage and the attempted and last healthy SHAs. A checkout
  can point to the attempted revision after a build or readiness failure.
  Treat the latest positive health record separately from checkout status.
- A configuration or build failure exits before a service update. Fix the
  named prerequisite or build problem, review the resulting target, and
  rerun it explicitly. On a first invocation, record the previous healthy
  revision and images separately before making changes.
- A startup or readiness failure can leave a mixture of old and new
  containers or a changed database schema. Inspect service status over SSH
  using the same env file, project and Compose files. Review raw logs
  privately and sanitize any evidence before sharing.

```bash
sudo -n docker compose --project-name "$project" --env-file .env \
  -f docker-compose.yml -f services/docker-compose.prod.yml ps --all
sudo -n docker compose --project-name "$project" --env-file .env \
  -f docker-compose.yml -f services/docker-compose.prod.yml logs --tail 100 core
```

Use the same helper and `--commit "$previous_healthy_sha"` to redeploy a
reviewed, schema-compatible revision. Verify all six services and public
smoke checks again. An image rollback does not undo migrations.

Before an update that changes migrations, back up each database using the
existing PostgreSQL container. Do this while the current stack is ready,
with the same Compose arguments used for the deployment. Keep the files
outside the repository.

```bash
set -e
umask 077
backup_dir=$(mktemp -d "$HOME/cinema-pre-deploy.XXXXXX")
for database in core_db payment_db notification_db; do
  sudo -n docker compose --project-name "$project" --env-file .env \
    -f docker-compose.yml -f services/docker-compose.prod.yml \
    exec -T postgres pg_dump -U postgres -Fc "$database" > "$backup_dir/$database.dump"
  test -s "$backup_dir/$database.dump"
  sudo -n docker compose --project-name "$project" --env-file .env \
    -f docker-compose.yml -f services/docker-compose.prod.yml \
    exec -T postgres pg_restore --list < "$backup_dir/$database.dump" > /dev/null
done
```

For restore verification, use a separate PostgreSQL 17 instance, provision
the database owners and use `pg_restore --exit-on-error --dbname DATABASE
ARCHIVE` there. Verify schema, owners and sample records in that isolated
instance. An in-place restore requires a separate operator decision about
downtime and transactions written after the snapshot.

## Verify Core documentation

The Azure targets are [Swagger UI](https://cinema-hcmus-project.malaysiawest.cloudapp.azure.com/docs) and
[OpenAPI JSON](https://cinema-hcmus-project.malaysiawest.cloudapp.azure.com/openapi.json).
Issue #95 is pending deployment and public verification. Before updating,
record the running SHA and inspect the active Caddy site, Web Nginx routes
and published ports. Confirm that the HTTPS proxy preserves the path and
host for Web or Core, including the entire `/docs/` subtree and exact
`/openapi.json`. Keep internal services and databases private.

After deploying the reviewed SHA, run this read-only check from the repository
root on a workstation with project dependencies and Playwright Chromium installed.

```sh
BASE_URL=https://cinema-hcmus-project.malaysiawest.cloudapp.azure.com pnpm --dir e2e exec playwright test tests/swagger.spec.js
```

For a local stack, use `BASE_URL=http://localhost:3000`. The check accepts
a redirect from `/docs` to `/docs/`, verifies Swagger markup, CSS, JavaScript
and OpenAPI 3.1 JSON, and executes `GET /api/v1/movies` (PUB-01) through
**Try it out** on the same origin. A 200 SPA response for docs fails the check.
Record the deployed SHA, date, URLs and sanitized results here and in the README
after completing the checks below.

## Verify an Azure update

Capture sanitized evidence during the approved maintenance window:

1. Record the old SHA, project name, PostgreSQL mount name and running image
   IDs. From SSH, run the helper with one reviewed target SHA, then repeat
   the same selection. Exercise an invalid selector to verify safe failure.
2. Compare the mount identity and a known synthetic record before and after.
   Retain counts and non-sensitive metadata only. Record the healthy SHA and
   running image IDs from the helper.
3. Verify the HTTPS homepage and deployed Swagger/SPA/SSR routes. Use the
   deployed origin for login/refresh/logout and identify the tested
   revision in the report. Verify discovery (`PUB-01/05`), seat map
   (`BKG-01`), and a supported simulated checkout and issued ticket
   (`BKG-07/08`). Check the configured demo mail sink. Exercise supported
   WebSocket seat updates and the REST fallback under [API Design §6.5](api-design.md#65-seat-updates-over-websocket).
   Record exact commands and mark unavailable feature checks separately.

For a disposable local Docker engine, run
`CINEMA_TEST_AZURE_COMPOSE=1 pnpm exec vitest run scripts/deploy-azure.compose.test.js`.
It uses a randomized Compose project, a separate PostgreSQL volume and
synthetic configuration. The Git and command-level checks use
`pnpm exec vitest run scripts/deploy-azure.test.js`.

Compose command behavior is documented in
[Docker Compose config](https://docs.docker.com/reference/cli/docker/compose/config/),
[build](https://docs.docker.com/reference/cli/docker/compose/build/) and
[up](https://docs.docker.com/reference/cli/docker/compose/up/).
