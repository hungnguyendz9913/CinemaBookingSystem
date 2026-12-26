import { expect, test, vi } from "vitest";
import {
  buildE2eCommand,
  resolveE2eGoogleOAuthConfig,
  runE2eWithDiagnostics,
} from "./isolated.js";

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

test("resolveE2eGoogleOAuthConfig enables local OIDC stub and OAuth env ONLY for mode === 'e2e'", () => {
  expect(typeof resolveE2eGoogleOAuthConfig).toBe("function");

  const e2eCfg = resolveE2eGoogleOAuthConfig({
    mode: "e2e",
    secret32: () => "ab".repeat(32),
  });
  expect(e2eCfg.composeFiles).toEqual(["-f", "e2e/compose-google-oauth.yml"]);
  expect(e2eCfg.extraServices).toEqual(["google-oidc-stub"]);
  expect(e2eCfg.env).toMatchObject({
    GOOGLE_CALLBACK_URL: "http://localhost:3000/auth/google/callback",
    GOOGLE_OIDC_ISSUER: "http://google-oidc-stub:4099",
    OAUTH_FLOW_ENCRYPTION_KEY: `g1:${"ab".repeat(32)}`,
  });
  expect(e2eCfg.env.GOOGLE_CLIENT_ID).toBeTruthy();
  expect(e2eCfg.env.GOOGLE_CLIENT_SECRET).toBeTruthy();
  expect(Number(e2eCfg.env.RATE_LIMIT_OAUTH_START_IP_MAX)).toBeGreaterThanOrEqual(
    100,
  );
  expect(
    Number(e2eCfg.env.RATE_LIMIT_OAUTH_CALLBACK_IP_MAX),
  ).toBeGreaterThanOrEqual(100);

  for (const nonE2eMode of ["infra", "integration", "coverage"]) {
    const nonE2eCfg = resolveE2eGoogleOAuthConfig({
      mode: nonE2eMode,
      secret32: () => "ab".repeat(32),
    });
    expect(nonE2eCfg.composeFiles).toEqual([]);
    expect(nonE2eCfg.extraServices).toEqual([]);
    expect(nonE2eCfg.env).toEqual({});
  }
});
