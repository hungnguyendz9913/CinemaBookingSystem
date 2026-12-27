## 1. Web proxy

- [x] 1.1 RED Record Playwright Swagger, asset and JSON failures against the original proxy with exact command and test names.
- [x] 1.2 GREEN Forward Core docs and record passing rerun including PUB-01.
- [x] 1.3 REFACTOR Review route boundaries and record local Playwright regression and static checks.
- [x] 1.4 Verify README and deployment guide URLs and smoke commands agree.
- [x] 1.5 Run Compose E2E including SPA, sharing and seat updates and record results.

## 2. Azure after review

- [ ] 2.1 Inspect running SHA, Caddy, Nginx and port bindings before deployment.
- [ ] 2.2 Deploy reviewed SHA per doc/deployment-azure.md and record sanitized public smoke results, regressions and SHA in both documents.

## Local evidence

Using the built Web SPA, native Nginx with loopback listen/upstream and local dist root, Core createApp and a migrated disposable PostgreSQL 17 database. Run from the worktree root.

```sh
cd e2e && BASE_URL=http://127.0.0.1:19095 node_modules/.bin/playwright test tests/swagger.spec.js
```

RED at 2aaab7f. Direct Core returned 200 application/json. Through Web, “Core serves the OpenAPI contract through Web” and “Swagger assets load through Web” received text/html for JSON and CSS. “Swagger executes PUB-01 on the Web origin” received SPA HTML without the Swagger mount. “documentation lookalikes retain the SPA fallback” passed.

The initial Compose attempt was blocked. `node scripts/isolated.js e2e` reported missing WSL integration and `docker.exe info --format '{{.ServerVersion}}'` reported a missing Linux engine pipe.

GREEN. The same command passed all four checks after narrowing the response locator to the 200 cell because Swagger also marks the column heading as a status cell. Chromium executed PUB-01 on the same origin and displayed 200.

REFACTOR. Added explicit /docs/ and SPA root checks. Same Playwright command passed 4/4. Nginx syntax passed with `nginx -t -c /tmp/ng95.conf` on the loopback configuration. The following checks passed (67 Core tests across three suites).

```sh
cd services/core && CORE_DATABASE_URL=postgresql://postgres@127.0.0.1:19097/postgres ../../node_modules/.bin/vitest run tests/integration/auth-session.test.js tests/integration/perimeter.test.js tests/unit/perimeter.test.js
```

```sh
cd e2e && ../node_modules/.bin/eslint tests/swagger.spec.js && ../node_modules/.bin/tsc -p tsconfig.json
```

Compared both Azure links and the BASE_URL command in README.md and doc/deployment-azure.md. All three matched. No Azure results are claimed.

Compose rerun on e0c16c3 after starting Docker Desktop (Engine 28.5.1, Compose v2.40.3). `node scripts/isolated.js e2e` exited 0 with 59/59 Playwright tests passing. All seven services were healthy. The four Swagger checks passed alongside SPA discovery, SSR sharing and cross-browser seat updates. The runner removed the isolated stack and test volume.
