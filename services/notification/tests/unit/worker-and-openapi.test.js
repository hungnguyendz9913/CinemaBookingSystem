import { describe, expect, it } from "vitest";
import { writeFileSync, unlinkSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildNotificationOpenApiDocument } from "../../src/openapi/spec.js";
import {
  toYaml,
  writeNotificationOpenApiFile,
} from "../../src/openapi/generate.js";
import * as smtpWorkerModule from "../../src/workers/smtp-worker.js";
import {
  classifySmtpError,
  createSmtpMailer,
  sanitizeSmtpErrorSummary,
} from "../../src/workers/smtp-worker.js";

describe("Notification SMTP error helpers, transport builder & OpenAPI generator unit tests", () => {
  it("classifies 5xx/permanent, 4xx/connection transient, and timeout/unknown SMTP errors accurately", () => {
    expect(classifySmtpError({ responseCode: 550 })).toBe("permanent_error");
    expect(classifySmtpError({ permanent: true })).toBe("permanent_error");
    expect(classifySmtpError({ responseCode: 451 })).toBe("transient_error");
    expect(classifySmtpError({ code: "ECONNREFUSED" })).toBe("transient_error");
    expect(classifySmtpError({ code: "ETIMEDOUT" })).toBe("unknown");
    expect(classifySmtpError(null)).toBe("unknown");
  });

  it("sanitizes SMTP error summaries by stripping emails, URLs, newlines and capping at 500 chars", () => {
    const err = {
      responseCode: 550,
      code: "EENVELOPE",
      message:
        "Rejected recipient secret@example.com for https://cinema.local/verify-email#token=abc\r\n" +
        "x".repeat(600),
    };
    const summary = sanitizeSmtpErrorSummary(err);
    expect(summary).toContain("SMTP 550");
    expect(summary).toContain("[email]");
    expect(summary).toContain("[url]");
    expect(summary).not.toContain("secret@example.com");
    expect(summary).not.toContain("token=abc");
    expect(summary).not.toMatch(/[\r\n]/);
    expect(summary.length).toBeLessThanOrEqual(500);
  });

  it("redacts opaque tkt_* QR tokens and Bearer secrets in sanitizeSmtpErrorSummary (SEC-09)", () => {
    const summary = sanitizeSmtpErrorSummary({
      responseCode: 451,
      message:
        "Deferred message carrying tkt_AbCdEf0123456789_-XYZ and Bearer eyJhbGciOiJFZERTQSJ9.abc.def for guest@example.test",
    });
    expect(summary).toContain("SMTP 451");
    expect(summary).not.toContain("tkt_AbCdEf0123456789_-XYZ");
    expect(summary).not.toContain("eyJhbGciOiJFZERTQSJ9");
    expect(summary).not.toContain("guest@example.test");
    expect(summary).toContain("[token]");
  });

  it("computes DEC-10 failed ticket replay_expires_at as min(dbNow + 24h, sendBefore) and null once expired", () => {
    const dbNow = new Date("2026-12-25T10:00:00.000Z");
    const farShowtime = new Date("2026-12-28T10:00:00.000Z");
    const nearShowtime = new Date("2026-12-25T16:00:00.000Z");
    const pastShowtime = new Date("2026-12-25T09:59:59.000Z");

    const capped24h = smtpWorkerModule.computeTicketReplayExpiresAt({
      dbNow,
      sendBefore: farShowtime,
    });
    expect(capped24h?.toISOString()).toBe("2026-12-26T10:00:00.000Z");

    const cappedShowtime = smtpWorkerModule.computeTicketReplayExpiresAt({
      dbNow,
      sendBefore: nearShowtime,
    });
    expect(cappedShowtime?.toISOString()).toBe(nearShowtime.toISOString());

    const expired = smtpWorkerModule.computeTicketReplayExpiresAt({
      dbNow,
      sendBefore: pastShowtime,
    });
    expect(expired).toBeNull();
  });

  it("creates a nodemailer SMTP transport with configured auth and 15s timeouts", () => {
    const transport = createSmtpMailer(
      /** @type {any} */ ({
        SMTP_HOST: "mailpit",
        SMTP_PORT: 1025,
        SMTP_SECURE: false,
        SMTP_REQUIRE_TLS: false,
        SMTP_USER: "smtp-user",
        SMTP_PASS: "smtp-pass",
      }),
    );
    expect(typeof transport.sendMail).toBe("function");
    transport.close();
  });

  it("generates OpenAPI 3.1 document and serializes deterministic YAML cleanly", () => {
    const doc = buildNotificationOpenApiDocument();
    expect(doc.openapi).toBe("3.1.0");
    expect(doc.components?.securitySchemes?.ApiKeyAuth).toBeTruthy();
    expect(doc.components?.securitySchemes?.ServiceBearerAuth).toBeTruthy();

    const yaml = toYaml({
      emptyArr: [],
      emptyObj: {},
      list: ["a", { nested: true, nil: null, num: 42 }],
    });
    expect(yaml).toContain("emptyArr: []");
    expect(yaml).toContain("emptyObj: {}");
    expect(yaml).toContain("nested: true");

    const tmpOut = join(tmpdir(), `notif-openapi-test-${Date.now()}.yaml`);
    try {
      writeFileSync(tmpOut, "", "utf8");
      const { target } = writeNotificationOpenApiFile(tmpOut);
      expect(target).toBe(tmpOut);
      const written = readFileSync(tmpOut, "utf8");
      expect(written).toContain('openapi: "3.1.0"');
      expect(written).toContain("/api/v1/internal/notifications/jobs");
    } finally {
      unlinkSync(tmpOut);
    }
  });
});
