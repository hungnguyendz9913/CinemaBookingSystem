# Tasks

## 1. Physical seat limit

- [x] 1.1 **RED** — Test counting, Guest and Customer holds at 7, 8, 9 and 16 seats with mixed types, rejected replacement and UI feedback.
- [x] 1.2 **GREEN** — Add the shared rule, Core check and UI state. Update API design and OpenAPI.
- [x] 1.3 **REFACTOR** — Rerun Shared, Core and Web suites.

RED: `vitest run tests/seat-limit.test.js` (Shared) failed 6/6, `countPhysicalSeats is not a function`. `vitest run tests/integration/seat-limit.test.js` (Core) failed 4/4: 9 seats returned 201 and an oversized replacement returned 200, expected 422. The component test failed on the missing `Đã chọn 8/8 ghế`.

## 2. Browser protection and compression

- [x] 2.1 **RED** — Test SPA locations, assets with and without `Via`, Core header ownership and CSP behavior in `e2e/tests/web-headers.spec.js`.
- [x] 2.2 **GREEN** — Add the header snippet and gzip settings.
- [x] 2.3 **REFACTOR** — Move gzip above the server block so the file merges cleanly with PR #96. Rerun the Compose E2E suite.

RED: five request tests against the previous configuration failed with an empty CSP and no `Content-Encoding`. The Core ownership and browser CSP tests were not run at RED because they need the full stack.

## 3. Client attribution

- [x] 3.1 Add characterization tests for one and two proxies with spoofed headers and two clients. They passed before any change, so there is no RED. No trust setting changed.
- [x] 3.2 Check attribution with real Caddy and Nginx containers. Caddy discarded the spoofed value. One hop resolved the client for Caddy to Core and the proxy for Caddy to Nginx to Core.
- [x] 3.3 Record public evidence of the Azure route in `doc/deployment-azure.md`.
- [x] 3.4 Confirm the Caddyfile, `/ws` route and configured `TRUST_PROXY_HOPS` on the VM. Read-only SSH showed `/api`, `/share` and `/ws` proxied directly to Core with one hop. A public WebSocket upgrade returned 101.
- [x] 3.5 Add HSTS in the production Caddyfile with a backup, validation and reload. Public SPA, API and SSR responses carry the header and a WebSocket upgrade returned 101.

## 4. Error logs and Payment configuration

- [x] 4.1 **RED** — Test SQLSTATE and redaction in each service, a real unique violation through Core, and development credentials in PEM and DER forms.
- [x] 4.2 **GREEN** — Add the shared serializer, disable Knex binding interpolation, log safe codes in workers and reject the credentials.
- [x] 4.3 **REFACTOR** — Rerun all service suites.
- [x] 4.5 Run the new production check inside the live Payment container without printing values. The current credentials were accepted and the relay is configured.
- [x] 4.4 Require the complete result relay in Payment production, at the repository owner's direction. RED: four relay cases in `production-config.test.js` and the new Compose test in `scripts/workspaces.test.js` failed. GREEN: Payment unit 53 and tooling 89 passed, 1 opt-in test skipped.
- [x] 4.6 Fix a regression from 4.2: the Payment image defaults to production and base Compose did not override it, so local development credentials would have been rejected. The Compose test covers it.

RED: `tests/unit/error-logging.test.js` failed 2/2 in Core, Payment and Notification. Core and Notification logs contained the synthetic email. `tests/unit/production-config.test.js` failed 8 of 9. The Core integration log lacked `"errorCode":"23505"`.

## 5. Final verification (27 December 2026)

- [x] 5.1 `pnpm --filter <workspace> run test:unit`: Shared 230, Core 493, Payment 49, Notification 66, Web 768 passed. An earlier concurrent run timed out in 1 Core and 10 Web tests. Both suites passed when run alone.
- [x] 5.2 `node scripts/isolated.js integration <service>`: Core 434, Payment 44, Notification 25 passed.
- [x] 5.3 `node scripts/isolated.js e2e`: 65 passed, including OAuth, SSR, WebSocket, seat and payment journeys.
- [x] 5.4 `pnpm run lint`, `pnpm run typecheck`, Core `check:openapi` and strict OpenSpec validation passed.
- [x] 5.5 Add BR-112 to `doc/business-rules.md` at the repository owner's direction.
- [ ] 5.6 Deploy this revision and run `web-headers.spec.js` against the public origin.
