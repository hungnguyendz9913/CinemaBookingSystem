import { describe, expect, it } from "vitest";
import { safeErrorCode, serializeErrorForLog } from "../src/error-log.js";

const databaseError = (extra = {}) => Object.assign(
  new Error('insert into "users" values (\'alice@example.test\') - duplicate key'),
  { code: "23505", severity: "ERROR", detail: "Key (email)=(alice@example.test) already exists.",
    where: "alice@example.test", constraint: "users_email_unique", table: "users", ...extra },
);

describe("internal error log serialization", () => {
  it("keeps database diagnostics and drops values from messages, details and stacks", () => {
    const logged = serializeErrorForLog(databaseError());
    expect(logged).toMatchObject({ errorCode: "23505", constraint: "users_email_unique", table: "users" });
    expect(logged.stack).toMatch(/^\s*at /);
    expect(JSON.stringify(logged)).not.toContain("alice@example.test");
  });

  it("keeps system error codes and ordinary messages", () => {
    const error = Object.assign(new Error("connect failed"), { code: "ECONNREFUSED", syscall: "connect" });
    expect(serializeErrorForLog(error)).toMatchObject({ errorCode: "ECONNREFUSED", message: "connect failed" });
  });

  it.each(["ABC12", "123456", "4/0Adeu5BW-oauth-code"])("never logs %s as a code without database evidence", (code) => {
    const error = Object.assign(new Error("denied"), { code, token: "raw-token" });
    expect(safeErrorCode(error)).toBeUndefined();
    expect(JSON.stringify(serializeErrorForLog(error))).not.toMatch(new RegExp(`${code}|raw-token`));
  });

  it("sanitizes a database cause and survives cycles", () => {
    const outer = new Error("write failed", { cause: databaseError() });
    expect(serializeErrorForLog(outer)).toMatchObject({ cause: { errorCode: "23505" } });
    expect(JSON.stringify(serializeErrorForLog(outer))).not.toContain("alice@example.test");
    const cyclic = new Error("loop");
    cyclic.cause = cyclic;
    expect(() => JSON.stringify(serializeErrorForLog(cyclic))).not.toThrow();
  });

  it("passes through non-errors", () => {
    expect(serializeErrorForLog(undefined)).toBeUndefined();
    expect(serializeErrorForLog("text")).toBe("text");
  });
});
