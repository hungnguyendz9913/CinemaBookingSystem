import { describe, expect, it } from "vitest";
import {
  renderCredentialChangeNoticeTemplate,
  renderEmailChangeConfirmationTemplate,
  validateEmailChangeConfirmationUrl,
} from "../../src/services/email-template.js";

const APP_ORIGIN = "http://localhost:3000";

describe("Account email-change & credential-change templates (S2S-06, BR-111, SEC-04)", () => {
  it("accepts a valid confirmation URL matching APP_ORIGIN, /account/confirm-email, no query, and #proof= fragment", () => {
    const valid = `${APP_ORIGIN}/account/confirm-email#proof=abcDEF_123-xyz`;
    expect(validateEmailChangeConfirmationUrl(valid, APP_ORIGIN)).toBe(valid);
  });

  it("rejects confirmation URL with foreign origin", () => {
    expect(() =>
      validateEmailChangeConfirmationUrl(
        "https://evil.example/account/confirm-email#proof=abc",
        APP_ORIGIN,
      ),
    ).toThrow(/origin/i);
  });

  it("rejects confirmation URL targeting wrong pathname", () => {
    expect(() =>
      validateEmailChangeConfirmationUrl(
        `${APP_ORIGIN}/verify-email#proof=abc`,
        APP_ORIGIN,
      ),
    ).toThrow(/path/i);
  });

  it("rejects confirmation URL containing query parameters", () => {
    expect(() =>
      validateEmailChangeConfirmationUrl(
        `${APP_ORIGIN}/account/confirm-email?proof=abc#proof=abc`,
        APP_ORIGIN,
      ),
    ).toThrow(/query/i);
  });

  it("rejects confirmation URL missing #proof= fragment value", () => {
    expect(() =>
      validateEmailChangeConfirmationUrl(
        `${APP_ORIGIN}/account/confirm-email`,
        APP_ORIGIN,
      ),
    ).toThrow(/fragment|proof/i);
    expect(() =>
      validateEmailChangeConfirmationUrl(
        `${APP_ORIGIN}/account/confirm-email#token=abc`,
        APP_ORIGIN,
      ),
    ).toThrow(/proof/i);
  });

  it("renders Vietnamese email_change_confirmation for current mailbox with escaped HTML URL", () => {
    const url = `${APP_ORIGIN}/account/confirm-email#proof=curProof_123`;
    const rendered = renderEmailChangeConfirmationTemplate({
      confirmationUrl: url,
      mailbox: "current",
      appOrigin: APP_ORIGIN,
    });
    expect(rendered.subject).toMatch(/đổi email/i);
    expect(rendered.text).toContain(url);
    expect(rendered.text).toMatch(/hộp thư hiện tại/i);
    expect(rendered.text).toMatch(/30 phút/i);
    expect(rendered.html).toContain(`href="${url}"`);
    expect(rendered.html).toMatch(/hộp thư hiện tại/i);
  });

  it("renders Vietnamese email_change_confirmation for proposed mailbox distinguishing mailbox role", () => {
    const url = `${APP_ORIGIN}/account/confirm-email#proof=propProof_456`;
    const rendered = renderEmailChangeConfirmationTemplate({
      confirmationUrl: url,
      mailbox: "proposed",
      appOrigin: APP_ORIGIN,
    });
    expect(rendered.subject).toMatch(/đổi email/i);
    expect(rendered.text).toContain(url);
    expect(rendered.text).toMatch(/hộp thư mới/i);
    expect(rendered.html).toMatch(/hộp thư mới/i);
  });

  it("renders Vietnamese credential_change_notice formatted in Asia/Ho_Chi_Minh without any credential proof", () => {
    const rendered = renderCredentialChangeNoticeTemplate({
      change: "email_changed",
      changedAt: "2026-12-20T12:30:00Z", // 19:30 ICT
    });
    expect(rendered.subject).toMatch(/email/i);
    expect(rendered.text).toContain("20/12/2026");
    expect(rendered.text).toContain("19:30");
    expect(rendered.text).toMatch(/đăng xuất|đăng nhập lại/i);
    expect(rendered.html).toContain("20/12/2026");
    expect(rendered.html).toContain("19:30");
    expect(rendered.text).not.toMatch(/#proof=/i);
    expect(rendered.html).not.toMatch(/#proof=/i);
  });
});
