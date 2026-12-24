import { mkdtempSync, readFileSync, rmdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { writePaymentOpenApiFile } from "../../src/openapi/generate.js";

it("generates the checked-in Payment contract byte for byte", () => {
  const directory = mkdtempSync(join(tmpdir(), "payment-openapi-"));
  try {
    const target = join(directory, "openapi.yaml");
    writePaymentOpenApiFile(target);
    expect(readFileSync(target, "utf8")).toBe(
      readFileSync(
        new URL("../../openapi.yaml", import.meta.url),
        "utf8",
      ).replaceAll("\r\n", "\n"),
    );
  } finally {
    rmSync(join(directory, "openapi.yaml"), { force: true });
    rmdirSync(directory);
  }
});
