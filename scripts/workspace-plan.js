import { parse } from "yaml";
import { globSync, readFileSync } from "node:fs";
import { dirname } from "node:path";

const backend = ["core", "payment", "notification"];
export const read = (file) => JSON.parse(readFileSync(file, "utf8"));
export const packages = () =>
  globSync(
    parse(readFileSync("pnpm-workspace.yaml", "utf8")).packages.map(
      (pattern) => pattern + "/package.json",
    ),
  ).map((file) => dirname(file).replaceAll("\\", "/"));

// Only root tooling files can precede the workspace implementation.
const toolingFile =
  /^(?:knexfile|(?:vite|vitest|playwright|eslint|prettier|postcss|tailwind)\.config)\.[cm]?[jt]s$/;

const sharedScripts = ["test:unit"];
const serviceScripts = [
  ...sharedScripts,
  "build",
  "start",
  "db:migrate",
  "test:integration",
  "test:coverage",
  "check:openapi",
];
const scriptsByPath = new Map([
  ["apps/web", [...sharedScripts, "build", "check:bundle"]],
  ["e2e", ["test:e2e"]],
]);
for (const name of backend) {
  scriptsByPath.set(
    "services/" + name,
    name === "core" ? [...serviceScripts, "db:seed"] : serviceScripts,
  );
}
const applicationScripts = new Set([...scriptsByPath.values()].flat());

function ready({ path, commands }) {
  const required = scriptsByPath.get(path) ?? sharedScripts;
  const source = globSync("**/*.{js,jsx,mjs,cjs,ts,tsx,mts,cts}", {
    cwd: path,
    exclude: [
      "**/node_modules/**",
      "**/dist/**",
      "**/coverage/**",
      "**/playwright-report/**",
      "**/test-results/**",
    ],
  }).some((name) => !toolingFile.test(name));
  const hasScript = Object.keys(commands).some(
    (key) => applicationScripts.has(key) && commands[key]?.trim(),
  );
  if (!source && !hasScript) {
    console.log("::warning::Pending integration: " + path);
    return false;
  }
  for (const key of ["lint", "typecheck", ...required])
    if (!commands[key]?.trim()) {
      console.error(path + " missing " + key);
      process.exitCode = 1;
    }
  return true;
}

export function plan() {
  const workspaces = packages().map((path) => ({
    path,
    commands: read(path + "/package.json").scripts ?? {},
  }));
  const active = workspaces.filter(ready).map(({ path }) => path);
  const build = workspaces.some(({ commands }) => commands.build?.trim());
  const services = backend.filter((name) =>
    active.includes("services/" + name),
  );
  const web = active.includes("apps/web");
  const browser = active.includes("e2e");
  const e2e =
    browser &&
    web &&
    services.includes("core") &&
    services.includes("notification");
  if (browser && !e2e) {
    console.error("E2E requires web, core and notification");
    process.exitCode = 1;
  }
  return {
    services,
    web,
    build,
    unit: active.some((path) => path !== "e2e"),
    e2e,
  };
}
export { backend };
