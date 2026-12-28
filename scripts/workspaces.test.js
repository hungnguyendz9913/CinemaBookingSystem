import { test, expect, afterEach } from "vitest";
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { parse } from "yaml";

function checkPackageCommands(source) {
  const commands =
    /(?:^\s*(?:(?:- )?run: |RUN |CMD \[")?|&& (?:exec )?)(?:CI=true )?(\w+)(?:", "| +)(?:install|ci|run|test|start|exec)\b/gm;
  for (const [, tool] of source.matchAll(commands)) {
    expect(["pnpm", "docker"]).toContain(tool);
  }
}
const dirs = [
  "apps/web",
  "services/core",
  "services/payment",
  "services/notification",
  "packages/shared",
  "e2e",
];
const roots = new Set();
test.each(dirs.filter((dir) => dir !== "packages/shared"))(
  "%s image includes shared workspaces before install",
  (dir) => {
    const dockerfile = readFileSync(join(dir, "Dockerfile"), "utf8");
    checkPackageCommands(dockerfile);
    expect(dockerfile).toContain("pnpm install --frozen-lockfile");
    expect(dockerfile.split("pnpm install")[0]).toContain(
      "COPY packages/ packages/",
    );
    if (dir.startsWith("services/"))
      expect(dockerfile).toContain(
        "COPY --from=build --chown=node:node /repo/packages/ packages/",
      );
  },
);
test.each([
  ["below threshold", { branches: { total: 100, pct: 59 } }, "branches"],
  ["at threshold", { branches: { total: 100, pct: 60 } }, ""],
  ["zero lines", { lines: { total: 0, pct: 100 } }, "lines"],
  ["zero statements", { statements: { total: 0, pct: 100 } }, "statements"],
  ["missing line count", { lines: { pct: 100 } }, "lines"],
  ["no branch sites", { branches: { total: 0, pct: 100 } }, ""],
  ["invalid percentage", { functions: { total: 1, pct: 101 } }, "functions"],
])("coverage checks %s", (_, overrides, failedMetric) => {
  const cwd = mkdtempSync(join(tmpdir(), "cinema-coverage-"));
  roots.add(cwd);
  for (const dir of dirs) {
    mkdirSync(join(cwd, dir), { recursive: true });
    writeFileSync(join(cwd, dir, "package.json"), "{}");
  }
  mkdirSync(join(cwd, "services/core/coverage"), { recursive: true });
  const total = {
    lines: { total: 10, pct: 90 },
    statements: { total: 10, pct: 90 },
    functions: { total: 10, pct: 90 },
    branches: { total: 10, pct: 90 },
    ...overrides,
  };
  writeFileSync(
    join(cwd, "services/core/coverage/coverage-summary.json"),
    JSON.stringify({ total }),
  );
  const result = spawnSync(
    process.execPath,
    [resolve("scripts/workspaces.js"), "coverage", "core"],
    { cwd, encoding: "utf8" },
  );
  expect(result.status).toBe(failedMetric ? 1 : 0);
  if (failedMetric) expect(result.stderr).toContain("core " + failedMetric);
});
afterEach(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
  roots.clear();
});

/** @param {string | string[]} active */
function inspect(active = "", commands = [], file = "", action = "plan") {
  const cwd = mkdtempSync(join(tmpdir(), "cinema-ci-"));
  roots.add(cwd);
  writeFileSync(join(cwd, "package.json"), "{}");
  const targets = Array.isArray(active) ? active : [active];
  writeFileSync(
    join(cwd, "pnpm-workspace.yaml"),
    JSON.stringify({
      packages: ["apps/*", "services/*", "packages/*", "e2e"],
    }),
  );
  for (const dir of [...dirs, "packages/contracts"]) {
    const folder = join(cwd, dir);
    mkdirSync(folder, { recursive: true });
    const scripts = {};
    if (targets.includes(dir)) {
      if (file) {
        mkdirSync(dirname(join(folder, file)), { recursive: true });
        writeFileSync(join(folder, file), "");
      } else {
        mkdirSync(join(folder, "src"));
        if (file !== null) writeFileSync(join(folder, "src/index.js"), "");
      }
      for (const key of commands) scripts[key] = "never-executed";
    }
    writeFileSync(join(folder, "package.json"), JSON.stringify({ scripts }));
  }
  return spawnSync(
    process.execPath,
    [resolve("scripts/workspaces.js"), action],
    {
      cwd,
      encoding: "utf8",
      env: { ...process.env, GITHUB_OUTPUT: "" },
    },
  );
}

test.each(["src/payment.config.js", "src/db/knexfile.js", "payment.config.js"])(
  "runtime file %s activates workspace checks",
  (file) => {
    const result = inspect("services/core", [], file);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("services/core missing test:unit");
  },
);
test.each([
  ["apps/web", "vite.config.js"],
  ["e2e", "playwright.config.ts"],
  ["packages/shared", "vitest.config.mjs"],
  ["services/core", "knexfile.js"],
])("%s with only %s does not require application checks", (path, file) => {
  const result = inspect(path, ["lint"], file);
  expect(result.status).toBe(0);
  expect(result.stdout).toContain("unit=false");
});
test("empty source directories stay pending", () => {
  const result = inspect("services/core", [], null);
  expect(result.status).toBe(0);
  expect(result.stdout).toContain("services=[]");
});
test("new shared packages require tests", () => {
  const result = inspect("packages/contracts");
  expect(result.stderr).toContain("packages/contracts missing test:unit");
});
const auth = ["apps/web", "services/core", "services/notification", "e2e"];
const scripts = [
  "lint",
  "typecheck",
  "build",
  "start",
  "test:unit",
  "test:e2e",
  "test:integration",
  "test:coverage",
  "db:migrate",
  "db:seed",
  "check:openapi",
  "check:bundle",
];
test("authentication E2E runs without Payment", () => {
  const result = inspect(auth, scripts);
  expect(result.status).toBe(0);
  expect(result.stdout).toContain("e2e=true");
  expect(result.stdout).toContain('services=["core","notification"]');
});
test("full E2E includes Payment once implemented", () => {
  const result = inspect([...auth, "services/payment"], scripts);
  expect(result.status).toBe(0);
  expect(result.stdout).toContain("e2e=true");
  expect(result.stdout).toContain('services=["core","payment","notification"]');
});
test("browser tests cannot silently skip a missing dependency", () => {
  const result = inspect(["apps/web", "services/core", "e2e"], scripts);
  expect(result.stderr).toContain("E2E requires web, core and notification");
  expect(result.status).toBe(1);
});
test.each(["build", "test:unit"])("empty %s gives an explicit error", (key) => {
  const result = inspect("", [], "", key);
  expect(result.status).toBe(1);
  expect(result.stderr).toContain("No workspace provides " + key);
});
test("a root entry point still requires tests", () => {
  const result = inspect("services/core", [], "index.js");
  expect(result.status).toBe(1);
  expect(result.stderr).toContain("services/core missing test:unit");
});
test("empty packages leave suites pending", () => {
  const result = inspect();
  expect(result.status).toBe(0);
  expect(result.stdout).toContain("unit=false");
  expect(result.stdout).toContain("e2e=false");
  expect(result.stdout).toContain("services=[]");
});
test("only active backend packages appear in the service matrix", () => {
  const result = inspect("services/payment", [
    "build",
    "start",
    "db:migrate",
    "lint",
    "typecheck",
    "test:unit",
    "test:integration",
    "test:coverage",
    "check:openapi",
  ]);
  expect(result.status).toBe(0);
  expect(result.stdout).toContain('services=["payment"]');
});
test.each([
  ["apps/web", "test:unit"],
  ["apps/web", "check:bundle"],
  ["services/core", "check:openapi"],
  ["services/payment", "test:coverage"],
  ["services/notification", "test:integration"],
  ["packages/shared", "test:unit"],
  ["e2e", "test:e2e"],
])("%s requires %s once source exists", (path, key) => {
  const result = inspect(path);
  expect(result.status).toBe(1);
  expect(result.stderr).toContain(path + " missing " + key);
});
test("shared tests can run before application workspaces exist", () => {
  const result = inspect("packages/shared", ["lint", "typecheck", "test:unit"]);
  expect(result.status).toBe(0);
  expect(result.stdout).toContain("unit=true");
  expect(result.stdout).toContain("build=false");
});
test("a shared-only build is scheduled without web or services", () => {
  const result = inspect(
    "packages/contracts",
    ["lint", "typecheck", "test:unit", "build"],
    null,
  );
  expect(result.status).toBe(0);
  expect(result.stdout).toContain("build=true");
  expect(result.stdout).toContain("web=false");
  expect(result.stdout).toContain("services=[]");
});
test.each([
  ["services/payment", "db:migrate"],
  ["services/core", "db:seed"],
  ["services/core", "test:coverage"],
  ["services/notification", "check:openapi"],
  ["apps/web", "check:bundle"],
])("%s activates on %s alone", (path, key) => {
  const result = inspect(path, [key], null);
  expect(result.status).toBe(1);
  expect(result.stderr).toContain(path + " missing test:unit");
});
test("lint and typecheck alone leave the workspace pending", () => {
  const result = inspect("services/core", ["lint", "typecheck"], null);
  expect(result.status).toBe(0);
  expect(result.stdout).toContain("services=[]");
});
const workflow = parse(readFileSync(".github/workflows/ci.yml", "utf8"));
const { jobs } = workflow;
test("CI triggers on pull requests and pushes to main", () => {
  expect(workflow.on).toEqual({
    pull_request: null,
    push: { branches: ["main"] },
  });
});
test("the build step follows the workspace build flag", () => {
  const build = jobs.verify.steps.find((step) => step.run === "pnpm run build");
  expect(build.if).toBe("steps.plan.outputs.build == 'true'");
});
test("the required check runs after both jobs even on failure or skip", () => {
  expect(jobs.required).toMatchObject({
    name: "Required checks",
    needs: ["verify", "service"],
    if: "always()",
    env: {
      VERIFY: "${{ needs.verify.result }}",
      SERVICES: "${{ needs.verify.outputs.services }}",
      SERVICE: "${{ needs.service.result }}",
    },
  });
});
test.each([
  ["success", "[]", "skipped", 0],
  ["success", '["core"]', "success", 0],
  ["success", '["core","payment"]', "failure", 1],
  ["success", '["core"]', "cancelled", 1],
  ["success", '["core"]', "skipped", 1],
  ["failure", "[]", "skipped", 1],
  ["cancelled", "[]", "skipped", 1],
  ["skipped", "[]", "skipped", 1],
  ["success", "", "skipped", 1],
  ["success", "[]", "failure", 1],
])(
  "required check: verify=%s services=%s service=%s",
  (VERIFY, SERVICES, SERVICE, expected) => {
    const step = jobs.required?.steps.at(-1);
    expect(step?.shell).toBe("node {0}");
    const result = spawnSync(process.execPath, ["-e", step.run], {
      env: { ...process.env, VERIFY, SERVICES, SERVICE },
      encoding: "utf8",
    });
    expect(result.status, result.stderr).toBe(expected);
  },
);
test("CI installs from the pnpm lock and runs the course audit", () => {
  const ci = readFileSync(".github/workflows/ci.yml", "utf8");
  expect(ci.match(/pnpm install --frozen-lockfile/g)).toHaveLength(2);
  expect(ci).toContain("pnpm run audit:ci");
  checkPackageCommands(ci);
});
test("audit inventory preserves multiple versions and scopes", async () => {
  const { inventory } = await import("./audit.js");
  const result = inventory(["@scope/a@1.0.0", "@scope/a@2.0.0", "b@1.2.3"]);
  expect(Object.values(result)).toEqual([
    { name: "@scope/a", version: "1.0.0" },
    { name: "@scope/a", version: "2.0.0" },
    { name: "b", version: "1.2.3" },
  ]);
});
test("isolated browser reaches Web on loopback for Secure checkout cookies", () => {
  const { e2e } = parse(readFileSync("docker-compose.yml", "utf8")).services;
  expect(e2e.environment.BASE_URL).toBe("http://localhost:3000");
  expect(e2e.network_mode).toBe("service:web");
  expect(e2e.networks).toBeUndefined();
});

test("base services Compose omits dev secret fallbacks and prod overlay requires explicit credentials", () => {
  const baseCompose = parse(readFileSync("services/docker-compose.yml", "utf8"));
  const prodCompose = parse(
    readFileSync("services/docker-compose.prod.yml", "utf8"),
  );
  const devOverride = parse(readFileSync("docker-compose.override.yml", "utf8"));

  const coreSecrets = [
    "JWT_ACCESS_SECRET",
    "REFRESH_TOKEN_PEPPER",
    "RATE_LIMIT_HMAC_KEY",
    "OUTBOX_ENCRYPTION_KEY",
    "S2S_ED25519_PRIVATE_KEY",
    "NOTIFICATION_S2S_API_KEY",
  ];
  const notificationSecrets = [
    "NOTIFICATION_PAYLOAD_ENCRYPTION_KEY",
    "CORE_S2S_ED25519_PUBLIC_KEY",
    "CORE_S2S_API_KEY_HASH",
  ];

  for (const key of coreSecrets) {
    expect(baseCompose.services.core.environment[key]).toBe(`\${${key}:-}`);
    expect(prodCompose.services.core.environment[key]).toMatch(
      new RegExp(`^\\$\\{${key}:\\?`),
    );
    expect(devOverride.services.core.environment[key]).toMatch(
      new RegExp(`^\\$\\{${key}:-.+\\}$`),
    );
  }
  for (const key of notificationSecrets) {
    expect(baseCompose.services.notification.environment[key]).toBe(
      `\${${key}:-}`,
    );
    expect(prodCompose.services.notification.environment[key]).toMatch(
      new RegExp(`^\\$\\{${key}:\\?`),
    );
    expect(devOverride.services.notification.environment[key]).toMatch(
      new RegExp(`^\\$\\{${key}:-.+\\}$`),
    );
  }
  expect(prodCompose.services.core.environment.NODE_ENV).toBe("production");
  expect(prodCompose.services.core.environment.COOKIE_SECURE).toBe("true");
  expect(prodCompose.services.core.environment.DEMO_SEED_ENABLED).toBe("false");
  expect(prodCompose.services.notification.environment.NODE_ENV).toBe(
    "production",
  );
});

test("Payment runs in development locally and requires the result relay in production", () => {
  const base = parse(readFileSync("services/docker-compose.yml", "utf8")).services;
  const prod = parse(readFileSync("services/docker-compose.prod.yml", "utf8")).services;
  // The image defaults to production, which rejects the local development credentials.
  expect(base.payment.environment.NODE_ENV).toBe("${NODE_ENV:-development}");
  expect(prod.payment.environment.NODE_ENV).toBe("production");
  for (const key of ["CORE_PAYMENT_EVENTS_API_KEY", "PAYMENT_EVENTS_SIGNING_KEY"])
    expect(prod.payment.environment[key]).toBe(`\${${key}:?Required}`);
  expect(prod.payment.environment.CORE_WEBHOOK_HMAC_SECRET).toBe("${PAYMENT_WEBHOOK_HMAC_SECRET:?Required}");
  for (const key of ["PAYMENT_EVENTS_API_KEY_HASH", "PAYMENT_EVENTS_PUBLIC_KEY", "PAYMENT_WEBHOOK_HMAC_SECRET"])
    expect(prod.core.environment[key]).toBe(`\${${key}:?Required}`);
});

test("CI runs benchmark tooling tests on every change", () => {
  const step = jobs.verify.steps.find((step) => step.run === "pnpm run test:performance");
  expect(step).toBeDefined();
  expect(step.if).toBeUndefined();
  expect(JSON.parse(readFileSync("package.json", "utf8")).scripts["test:performance"]).toBe("vitest run tests/performance");
});

test("Core OpenAPI check compares generated YAML before the Redocly lint", () => {
  const { scripts } = JSON.parse(readFileSync("services/core/package.json", "utf8"));
  expect(scripts["check:openapi"]).toBe("node src/openapi/generate.js --check && redocly lint openapi.yaml");
});

test("Azure Mailpit uses the demo subpath with a private listener", () => {
  const base = parse(readFileSync("services/docker-compose.yml", "utf8")).services;
  const production = parse(readFileSync("services/docker-compose.prod.yml", "utf8")).services;

  expect(production.mailpit?.environment?.MP_WEBROOT).toBe("/mailpit/");
  expect(base.mailpit.environment?.MP_WEBROOT).toBeUndefined();
  expect(base.mailpit.ports).toEqual(["127.0.0.1:${MAILPIT_PORT:-8025}:8025"]);
  expect(production.mailpit.ports).toBeUndefined();
});
