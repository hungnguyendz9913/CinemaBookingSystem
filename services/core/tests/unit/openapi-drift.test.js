import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const script = fileURLToPath(new URL("../../src/openapi/generate.js", import.meta.url));
const committed = fileURLToPath(new URL("../../openapi.yaml", import.meta.url));

describe("Core OpenAPI drift check (#99)", () => {
  let directory;
  beforeEach(() => { directory = mkdtempSync(join(tmpdir(), "core-openapi-")); });
  afterEach(() => rmSync(directory, { recursive: true, force: true }));

  const check = (file) => spawnSync(process.execPath, [script, "--check", file], { encoding: "utf8" });

  it("accepts the committed file without rewriting it", () => {
    const before = readFileSync(committed, "utf8");
    const result = spawnSync(process.execPath, [script, "--check"], { encoding: "utf8" });
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain("up to date");
    expect(readFileSync(committed, "utf8")).toBe(before);
  });

  it("fails on a stale file, names the first difference and leaves the file unchanged", () => {
    const file = join(directory, "openapi.yaml");
    const stale = readFileSync(committed, "utf8").replace("title:", "staleTitle:");
    writeFileSync(file, stale);
    const result = check(file);
    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/stale.*line \d+/i);
    expect(result.stderr).toContain("openapi:generate");
    expect(readFileSync(file, "utf8")).toBe(stale);
  });

  it("accepts CRLF checkouts and fails when the file is missing", () => {
    const file = join(directory, "openapi.yaml");
    writeFileSync(file, readFileSync(committed, "utf8").replaceAll("\n", "\r\n"));
    expect(check(file).status).toBe(0);
    expect(check(join(directory, "missing.yaml")).status).toBe(1);
  });
});
