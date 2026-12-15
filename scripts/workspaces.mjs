import { appendFileSync } from "node:fs";
import { backend, packages, plan, read } from "./workspace-plan.mjs";
function coverage(service) {
  if (!backend.includes(service)) throw new Error("Unknown service");
  const { total } = read(
    "services/" + service + "/coverage/coverage-summary.json",
  );
  for (const metric of ["lines", "branches", "functions", "statements"]) {
    const value = total?.[metric]?.pct;
    if (!Number.isFinite(value) || value < 60)
      throw new Error(
        service + " " + metric + " coverage missing or below 60%",
      );
  }
}

function printPlan() {
  const { services, ...checks } = plan();
  const flags = { ...checks, services: JSON.stringify(services) };
  for (const [key, value] of Object.entries(flags)) {
    const line = key + "=" + value;
    console.log(line);
    if (process.env.GITHUB_OUTPUT)
      appendFileSync(process.env.GITHUB_OUTPUT, line + "\n");
  }
}

const action = process.argv[2];
if (action === "coverage") coverage(process.argv[3]);
else if (action === "plan") printPlan();
else if (action === "build" || action === "test:unit") {
  if (
    !packages().some((path) =>
      read(path + "/package.json").scripts?.[action]?.trim(),
    )
  ) {
    console.error(
      "No workspace provides " +
        action +
        " yet. Application integration is pending.",
    );
    process.exitCode = 1;
  }
} else throw new Error("Expected plan, build, test:unit or coverage <service>");
