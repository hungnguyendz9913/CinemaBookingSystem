import { PassThrough } from "node:stream";
import { describe, expect, it } from "vitest";
import { createLogger } from "../../src/config/logger.js";
import { errorHandler } from "../../src/middlewares/error-handler.js";
import { createKnexConfig } from "../../knexfile.js";

describe("Internal database error logs (SEC-09, OPS-02)", () => {
  it("logs the SQLSTATE while redacting credentials, codes and personal data", () => {
    const chunks = [];
    const destination = new PassThrough();
    destination.on("data", (chunk) => chunks.push(String(chunk)));
    const log = createLogger({ destination });
    const err = Object.assign(new Error("values ('alice@example.test', 'raw-hash')"), {
      code: "23505", severity: "ERROR", detail: "Key (email)=(alice@example.test)", constraint: "users_email_unique",
    });
    const res = /** @type {any} */ ({ status: () => res, json: (body) => { res.body = body; } });
    errorHandler(err, /** @type {any} */ ({ log, requestId: "req-db" }), res, () => {});
    log.info({ payload: { password: "raw-password", token: "raw-token", email: "bob@example.test" } });
    const output = chunks.join("");
    expect(output).toContain('"errorCode":"23505"');
    expect(output).toContain("users_email_unique");
    expect(output).not.toMatch(/alice@example|bob@example|raw-/);
    expect(JSON.stringify(res.body)).not.toContain("23505");
  });

  it("keeps bound values out of Knex error messages", () => {
    expect(createKnexConfig()).toMatchObject({ compileSqlOnError: false });
  });
});
