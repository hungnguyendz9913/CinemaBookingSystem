import { globSync, readFileSync } from "node:fs";
import { dirname } from "node:path";

const backend = ["core", "payment", "notification"];
export const read = (file) => JSON.parse(readFileSync(file, "utf8"));
export const packages = () =>
  globSync(
    read("package.json").workspaces.map((pattern) => pattern + "/package.json"),
  ).map((file) => dirname(file).replaceAll("\\", "/"));

function ready(path) {
  const commands = read(path + "/package.json").scripts ?? {};
  const source = globSync("**/*.{js,jsx,mjs,cjs,ts,tsx,mts,cts}", {
    cwd: path,
    exclude: [
      "**/node_modules/**",
      "**/dist/**",
      "**/coverage/**",
      "**/playwright-report/**",
      "**/test-results/**",
    ],
  }).some((name) => !/(?:\.config|^knexfile)\.[cm]?[jt]s$/.test(name));
  if (
    !source &&
    !["start", "build", "test:unit", "test:e2e", "test:integration"].some(
      (key) => commands[key]?.trim(),
    )
  ) {
    console.log("::warning::Pending integration: " + path);
    return false;
  }
  const required = [
    "lint",
    "typecheck",
    path === "e2e" ? "test:e2e" : "test:unit",
  ];
  if (path === "apps/web") required.push("build", "check:bundle");
  if (path.startsWith("services/"))
    required.push(
      "build",
      "start",
      "db:migrate",
      "test:integration",
      "test:coverage",
      "check:openapi",
    );
  if (path === "services/core") required.push("db:seed");
  for (const key of required)
    if (!commands[key]?.trim()) {
      console.error(path + " missing " + key);
      process.exitCode = 1;
    }
  return true;
}

export function plan() {
  const active = packages().filter(ready);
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
  return { services, web, unit: active.some((path) => path !== "e2e"), e2e };
}
export { backend };
