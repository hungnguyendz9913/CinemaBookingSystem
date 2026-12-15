import { test, expect, afterEach } from "vitest";
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";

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
    expect(dockerfile.split("npm ci")[0]).toContain("COPY packages/ packages/");
    if (dir.startsWith("services/"))
      expect(dockerfile).toContain(
        "COPY --from=build --chown=node:node /repo/packages/ packages/",
      );
  },
);
test.each([59, 60])(
  "coverage enforces the per-service boundary at %i",
  (branches) => {
    const cwd = mkdtempSync(join(tmpdir(), "cinema-coverage-"));
    roots.add(cwd);
    for (const dir of dirs) {
      mkdirSync(join(cwd, dir), { recursive: true });
      writeFileSync(join(cwd, dir, "package.json"), "{}");
    }
    mkdirSync(join(cwd, "services/core/coverage"), { recursive: true });
    const total = {
      lines: { pct: 90 },
      statements: { pct: 90 },
      functions: { pct: 90 },
      branches: { pct: branches },
    };
    writeFileSync(
      join(cwd, "services/core/coverage/coverage-summary.json"),
      JSON.stringify({ total }),
    );
    const result = spawnSync(
      process.execPath,
      [resolve("scripts/workspaces.mjs"), "coverage", "core"],
      { cwd, encoding: "utf8" },
    );
    expect(result.status).toBe(branches < 60 ? 1 : 0);
    if (branches < 60) expect(result.stderr).toContain("core branches");
  },
);
afterEach(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
  roots.clear();
});

/** @param {string | string[]} active */
function inspect(active = "", commands = [], file = "", action = "plan") {
  const cwd = mkdtempSync(join(tmpdir(), "cinema-ci-"));
  roots.add(cwd);
  const targets = Array.isArray(active) ? active : [active];
  writeFileSync(
    join(cwd, "package.json"),
    JSON.stringify({
      workspaces: ["apps/*", "services/*", "packages/*", "e2e"],
    }),
  );
  for (const dir of [...dirs, "packages/contracts"]) {
    const folder = join(cwd, dir);
    mkdirSync(folder, { recursive: true });
    const scripts = {};
    if (targets.includes(dir)) {
      if (file) writeFileSync(join(folder, file), "");
      else {
        mkdirSync(join(folder, "src"));
        if (file !== null) writeFileSync(join(folder, "src/index.js"), "");
      }
      for (const key of commands) scripts[key] = "never-executed";
    }
    writeFileSync(join(folder, "package.json"), JSON.stringify({ scripts }));
  }
  return spawnSync(
    process.execPath,
    [resolve("scripts/workspaces.mjs"), action],
    {
      cwd,
      encoding: "utf8",
      env: { ...process.env, GITHUB_OUTPUT: "" },
    },
  );
}

test.each([
  ["apps/web", "vite.config.js"],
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
});
