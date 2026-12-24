import { describe, expect, it } from "vitest";
import {
  buildJobMessageId,
  escapeHtml,
  renderEmailVerificationTemplate,
  validateVerificationUrl,
} from "../../src/services/email-template.js";

describe("Notification HTML escaping & email_verification template unit tests", () => {
  const APP_ORIGIN = "http://localhost:3000";

  it("escapes all critical HTML metacharacters (&, <, >, \", ')", () => {
    expect(escapeHtml(`<script>alert("xss" & '1')</script>`)).toBe(
      "&lt;script&gt;alert(&quot;xss&quot; &amp; &#39;1&#39;)&lt;/script&gt;",
    );
  });

  it("preserves safe Vietnamese Unicode text untouched during HTML escaping", () => {
    expect(escapeHtml("Nguyễn Minh Ánh - Rạp Quận 1")).toBe(
      "Nguyễn Minh Ánh - Rạp Quận 1",
    );
  });

  it("accepts valid verification URLs using #token=<raw> or #<raw> under configured APP_ORIGIN", () => {
    expect(
      validateVerificationUrl(
        "http://localhost:3000/verify-email#token=abc_123-XYZ",
        APP_ORIGIN,
      ),
    ).toBe("http://localhost:3000/verify-email#token=abc_123-XYZ");
    expect(
      validateVerificationUrl(
        "http://localhost:3000/verify-email#rawTokenValue",
        APP_ORIGIN,
      ),
    ).toBe("http://localhost:3000/verify-email#rawTokenValue");
  });

  it("rejects verification URLs pointing to foreign origins (anti-phishing/open-redirect)", () => {
    expect(() =>
      validateVerificationUrl(
        "https://evil.example/verify-email#token=abc",
        APP_ORIGIN,
      ),
    ).toThrow(/origin/i);
  });

  it("rejects verification URLs with unexpected pathname", () => {
    expect(() =>
      validateVerificationUrl(
        "http://localhost:3000/sign-in#token=abc",
        APP_ORIGIN,
      ),
    ).toThrow(/path/i);
  });

  it("rejects verification URLs leaking token in query string", () => {
    expect(() =>
      validateVerificationUrl(
        "http://localhost:3000/verify-email?token=abc#x",
        APP_ORIGIN,
      ),
    ).toThrow(/query/i);
  });

  it("rejects verification URLs missing a non-empty fragment", () => {
    expect(() =>
      validateVerificationUrl("http://localhost:3000/verify-email", APP_ORIGIN),
    ).toThrow(/fragment/i);
    expect(() =>
      validateVerificationUrl("http://localhost:3000/verify-email#", APP_ORIGIN),
    ).toThrow(/fragment/i);
  });

  it("renders HTML-escaped verification email and plain-text fallback without raw script tags", () => {
    const rendered = renderEmailVerificationTemplate({
      fullName: `Bob <img src=x onerror="alert(1)"> & "Cinema"`,
      verificationUrl: "http://localhost:3000/verify-email#token=proof-token-99",
      expiresInHours: 24,
      appOrigin: APP_ORIGIN,
    });

    expect(rendered.subject).not.toMatch(/[\r\n]/);
    expect(rendered.html).not.toContain("<img");
    expect(rendered.html).toContain(
      "Bob &lt;img src=x onerror=&quot;alert(1)&quot;&gt; &amp; &quot;Cinema&quot;",
    );
    expect(rendered.html).toContain(
      "http://localhost:3000/verify-email#token=proof-token-99",
    );
    expect(rendered.html).toContain("24");
    expect(rendered.text).toContain(
      "http://localhost:3000/verify-email#token=proof-token-99",
    );
  });

  it("builds a deterministic RFC-5322 Message-ID per deliveryId for safe SMTP retries", () => {
    const id1 = buildJobMessageId(
      "11111111-1111-4111-8111-111111111111",
      "no-reply@cinema.local",
    );
    const id2 = buildJobMessageId(
      "11111111-1111-4111-8111-111111111111",
      "no-reply@cinema.local",
    );
    expect(id1).toBe("<notif-11111111-1111-4111-8111-111111111111@cinema.local>");
    expect(id1).toBe(id2);
  });
});

describe("Operational invitation email", () => {
  const appOrigin = "http://localhost:3000";
  const render = (verificationUrl) => renderEmailVerificationTemplate({
    fullName: "<Nguyễn & An>",
    verificationUrl,
    expiresInHours: 24,
    appOrigin,
    ...{ invitation: true },
  });

  it("renders invitation copy, escaped name and the same activation link", () => {
    const link = `${appOrigin}/verify-email#token=invite-proof`;
    const mail = render(link);
    expect(mail.subject).toContain("Lời mời");
    expect(mail.html).toContain("&lt;Nguyễn &amp; An&gt;");
    expect(mail.text).toContain(link);
  });

  it.each([
    "http://other.test/verify-email#token=proof",
    "http://localhost:3000/other#token=proof",
    "http://localhost:3000/verify-email?x=1#token=proof",
    "http://localhost:3000/verify-email",
    "http://localhost:3000/verify-email#token=",
    "http://localhost:3000/verify-email#unexpected",
    "http://user:pass@localhost:3000/verify-email#token=proof",
  ])("rejects an invalid operational activation URL %s", (link) => {
    expect(() => render(link)).toThrow();
  });
});
