import { defineConfig } from "@playwright/test";

const baseURL = process.env.BASE_URL ?? "http://localhost:3000";
/** @type {string[]} */
const chromiumArgs = [];

if (
  baseURL.startsWith("http://") &&
  !baseURL.includes("localhost") &&
  !baseURL.includes("127.0.0.1")
) {
  chromiumArgs.push(
    `--unsafely-treat-insecure-origin-as-secure=${new URL(baseURL).origin}`,
  );
}

export default defineConfig({
  testDir: "./tests",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 60_000,
  expect: {
    timeout: 15_000,
  },
  reporter: [["list"]],
  use: {
    baseURL,
    trace: "retain-on-failure",
    launchOptions: {
      args: chromiumArgs,
    },
  },
});
