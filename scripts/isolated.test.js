import { expect, test, vi } from "vitest";
import { buildE2eCommand, runE2eWithDiagnostics } from "./isolated.js";

test("buildE2eCommand wraps playwright test to dump error-context.md on failure", () => {
  const cmd = buildE2eCommand();
  expect(cmd).toContain("pnpm run test:e2e");
  expect(cmd).toContain("error-context.md");
  expect(cmd).toContain("exit $status");
});

test("runE2eWithDiagnostics runs services and e2e without dumping logs on success", () => {
  const compose = vi.fn();

  runE2eWithDiagnostics({
    compose,
    services: ["core", "payment", "notification"],
  });

  expect(compose).toHaveBeenCalledTimes(2);
  expect(compose).toHaveBeenNthCalledWith(
    1,
    "up",
    "--build",
    "--wait",
    "postgres",
    "mailpit",
    "core",
    "payment",
    "notification",
    "web",
  );
  expect(compose).toHaveBeenNthCalledWith(
    2,
    "run",
    "--build",
    "--rm",
    "--no-deps",
    "e2e",
    "sh",
    "-ec",
    buildE2eCommand(),
  );
});

test("runE2eWithDiagnostics prints core/notification/web logs and rethrows original error when e2e fails", () => {
  const e2eFailure = new Error("e2e failed with exit code 1");
  const compose = vi.fn((action) => {
    if (action === "run") {
      throw e2eFailure;
    }
  });

  expect(() =>
    runE2eWithDiagnostics({
      compose,
      services: ["core", "notification"],
    }),
  ).toThrow(e2eFailure);

  expect(compose).toHaveBeenNthCalledWith(
    3,
    "logs",
    "--no-color",
    "--tail",
    "150",
    "core",
    "notification",
    "web",
  );
});

test("runE2eWithDiagnostics preserves original e2e error even if log collection fails", () => {
  const e2eFailure = new Error("e2e failed with exit code 1");
  const compose = vi.fn((action) => {
    if (action === "run") {
      throw e2eFailure;
    }
    if (action === "logs") {
      throw new Error("logs unavailable");
    }
  });

  expect(() =>
    runE2eWithDiagnostics({
      compose,
      services: ["core"],
    }),
  ).toThrow(e2eFailure);
});
