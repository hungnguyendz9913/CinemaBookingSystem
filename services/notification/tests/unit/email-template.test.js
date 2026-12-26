import { describe, expect, it } from "vitest";
import { NOTIFICATION_TEMPLATE_TYPES } from "@cinema-booking-system/shared/contracts";
import * as emailTemplate from "../../src/services/email-template.js";
import {
  buildJobMessageId,
  escapeHtml,
  renderEmailVerificationTemplate,
  validateVerificationUrl,
} from "../../src/services/email-template.js";

describe("Notification HTML escaping & email_verification template unit tests", () => {
  const APP_ORIGIN = "http://localhost:3000";

  it("renders a booking lookup OTP as six digits without a link or internal challenge ID", async () => {
    const email = await emailTemplate.renderNotificationTemplate({
      templateType: NOTIFICATION_TEMPLATE_TYPES.BOOKING_LOOKUP_OTP,
      data: { otp: "012345", challengeId: "fixture-challenge" },
      appOrigin: APP_ORIGIN,
    });
    expect(email.subject).toBe("Mã xác minh tra cứu vé");
    expect(email.text).toContain("012345");
    expect(email.html).toContain("012345");
    expect(email.text).not.toContain("fixture-challenge");
    expect(email.html).not.toContain("fixture-challenge");
    expect(email.html).not.toContain("href=");
    expect(email.attachments).toEqual([]);
  });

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

  it("renders ticket_e_tickets with inline CID PNG QR attachments, Couple 1-QR labeling, Asia/Ho_Chi_Minh time, XSS escaping, and plain-text fallback", async () => {
    const rendered = await emailTemplate.renderNotificationTemplate({
      templateType: NOTIFICATION_TEMPLATE_TYPES.TICKET_E_TICKETS,
      appOrigin: APP_ORIGIN,
      data: {
        bookingId: "11111111-1111-4111-8111-111111111111",
        bookingCode: 'BK-<script>alert("c")</script>',
        movieTitle: 'Dòng Sông <img src=x onerror="xss"> & Đêm',
        cinemaName: "Riverside <b>Cinema</b>",
        roomName: "Phòng <1>",
        scheduledStart: "2026-12-25T12:30:00.000Z",
        tickets: [
          {
            ticketId: "22222222-2222-4222-8222-222222222222",
            seatLabels: ["A5"],
            qrPayload: "tkt_single_qr_payload_001",
          },
          {
            ticketId: "33333333-3333-4333-8333-333333333333",
            seatLabels: ["J1", "J2"],
            qrPayload: "tkt_couple_qr_payload_002",
          },
        ],
      },
    });

    expect(rendered.subject).not.toMatch(/[\r\n]/);
    expect(rendered.attachments).toHaveLength(2);
    for (const [idx, att] of rendered.attachments.entries()) {
      expect(att.cid).toBe(`ticket-qr-${idx}@cinema.local`);
      expect(att.contentType).toBe("image/png");
      expect(att.contentDisposition).toBe("inline");
      expect(Buffer.isBuffer(att.content)).toBe(true);
      // PNG file header magic bytes: 89 50 4E 47 0D 0A 1A 0A
      expect(att.content.subarray(0, 8)).toEqual(
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      );
      expect(rendered.html).toContain(`cid:${att.cid}`);
    }

    // Asia/Ho_Chi_Minh UTC+7: 2026-12-25T12:30:00Z -> 25/12/2026 19:30
    expect(rendered.html).toContain("25/12/2026");
    expect(rendered.html).toContain("19:30");
    expect(rendered.text).toContain("25/12/2026");
    expect(rendered.text).toContain("19:30");

    // Couple 2-seat 1-QR labeling & human-readable ticket identifiers
    expect(rendered.html).toContain("J1, J2");
    expect(rendered.html).toMatch(/ghế đôi/i);
    expect(rendered.html).toContain("22222222-2222-4222-8222-222222222222");
    expect(rendered.html).toContain("33333333-3333-4333-8333-333333333333");
    expect(rendered.text).toContain("A5");
    expect(rendered.text).toContain("J1, J2");
    expect(rendered.text).toContain("22222222-2222-4222-8222-222222222222");

    // Strict XSS HTML escaping (SEC-04)
    expect(rendered.html).not.toContain("<script>");
    expect(rendered.html).not.toContain("<img src=x");
    expect(rendered.html).not.toContain("<b>Cinema</b>");
    expect(rendered.html).toContain("BK-&lt;script&gt;alert(&quot;c&quot;)&lt;/script&gt;");
    expect(rendered.html).toContain("Dòng Sông &lt;img src=x onerror=&quot;xss&quot;&gt; &amp; Đêm");
  });

  it("renders email_change_confirmation for current and proposed mailboxes with origin validation and escaping", async () => {
    const currentMail = await emailTemplate.renderNotificationTemplate({
      templateType: NOTIFICATION_TEMPLATE_TYPES.EMAIL_CHANGE_CONFIRMATION,
      appOrigin: APP_ORIGIN,
      data: {
        confirmationUrl:
          "http://localhost:3000/account/confirm-email#proof=curProof1",
        mailbox: "current",
      },
    });
    const proposedMail = await emailTemplate.renderNotificationTemplate({
      templateType: NOTIFICATION_TEMPLATE_TYPES.EMAIL_CHANGE_CONFIRMATION,
      appOrigin: APP_ORIGIN,
      data: {
        confirmationUrl:
          "http://localhost:3000/account/confirm-email#proof=newProof2",
        mailbox: "proposed",
      },
    });

    expect(currentMail.html).toContain("#proof=curProof1");
    expect(currentMail.text).toContain("#proof=curProof1");
    expect(currentMail.html).toMatch(/hiện tại/i);
    expect(proposedMail.html).toContain("#proof=newProof2");
    expect(proposedMail.html).toMatch(/mới/i);
    expect(currentMail.attachments ?? []).toHaveLength(0);

    await expect(
      emailTemplate.renderNotificationTemplate({
        templateType: NOTIFICATION_TEMPLATE_TYPES.EMAIL_CHANGE_CONFIRMATION,
        appOrigin: APP_ORIGIN,
        data: {
          confirmationUrl:
            "https://evil.example/account/confirm-email#proof=bad",
          mailbox: "current",
        },
      }),
    ).rejects.toThrow(/APP_ORIGIN/i);
  });

  it("renders credential_change_notice with localized Asia/Ho_Chi_Minh timestamp and zero credential proofs for email_changed, password_changed, and password_reset", async () => {
    const emailNotice = await emailTemplate.renderNotificationTemplate({
      templateType: NOTIFICATION_TEMPLATE_TYPES.CREDENTIAL_CHANGE_NOTICE,
      appOrigin: APP_ORIGIN,
      data: {
        change: "email_changed",
        changedAt: "2026-12-25T14:05:00.000Z",
      },
    });

    expect(emailNotice.subject).toMatch(/thay đổi email|cập nhật email/i);
    // 14:05 UTC -> 21:05 ICT
    expect(emailNotice.html).toContain("25/12/2026");
    expect(emailNotice.html).toContain("21:05");
    expect(emailNotice.text).toContain("25/12/2026");
    expect(emailNotice.text).toContain("21:05");
    expect(emailNotice.html).not.toContain("href=");
    expect(emailNotice.text).not.toContain("http://");
    expect(emailNotice.attachments ?? []).toHaveLength(0);

    const passwordChangedNotice = await emailTemplate.renderNotificationTemplate({
      templateType: NOTIFICATION_TEMPLATE_TYPES.CREDENTIAL_CHANGE_NOTICE,
      appOrigin: APP_ORIGIN,
      data: {
        change: "password_changed",
        changedAt: "2026-12-25T14:05:00.000Z",
      },
    });
    expect(passwordChangedNotice.subject).toMatch(/thay đổi mật khẩu|đổi mật khẩu/i);
    expect(passwordChangedNotice.html).toMatch(/mật khẩu.*thay đổi/i);
    expect(passwordChangedNotice.text).toMatch(/mật khẩu.*thay đổi/i);
    expect(passwordChangedNotice.html).toContain("25/12/2026");
    expect(passwordChangedNotice.html).toContain("21:05");
    expect(passwordChangedNotice.html).not.toContain("href=");
    expect(passwordChangedNotice.text).not.toContain("http://");
    expect(passwordChangedNotice.attachments ?? []).toHaveLength(0);

    const passwordResetNotice = await emailTemplate.renderNotificationTemplate({
      templateType: NOTIFICATION_TEMPLATE_TYPES.CREDENTIAL_CHANGE_NOTICE,
      appOrigin: APP_ORIGIN,
      data: {
        change: "password_reset",
        changedAt: "2026-12-25T14:05:00.000Z",
      },
    });
    expect(passwordResetNotice.subject).toMatch(/đặt lại mật khẩu/i);
    expect(passwordResetNotice.html).toMatch(/đặt lại/i);
    expect(passwordResetNotice.text).toMatch(/đặt lại/i);
    expect(passwordResetNotice.html).toContain("25/12/2026");
    expect(passwordResetNotice.html).toContain("21:05");
    expect(passwordResetNotice.html).not.toContain("href=");
    expect(passwordResetNotice.text).not.toContain("http://");
    expect(passwordResetNotice.attachments ?? []).toHaveLength(0);
  });

  it("validates password_reset URLs against APP_ORIGIN, exact /reset-password path, zero query params, and non-empty fragment", () => {
    expect(typeof emailTemplate.validatePasswordResetUrl).toBe("function");
    expect(
      emailTemplate.validatePasswordResetUrl(
        "http://localhost:3000/reset-password#token=resetProof_123",
        APP_ORIGIN,
      ),
    ).toBe("http://localhost:3000/reset-password#token=resetProof_123");

    expect(() =>
      emailTemplate.validatePasswordResetUrl(
        "https://evil.example/reset-password#token=abc",
        APP_ORIGIN,
      ),
    ).toThrow(/origin/i);
    expect(() =>
      emailTemplate.validatePasswordResetUrl(
        "http://localhost:3000/verify-email#token=abc",
        APP_ORIGIN,
      ),
    ).toThrow(/path/i);
    expect(() =>
      emailTemplate.validatePasswordResetUrl(
        "http://localhost:3000/reset-password?token=abc#token=abc",
        APP_ORIGIN,
      ),
    ).toThrow(/query/i);
    expect(() =>
      emailTemplate.validatePasswordResetUrl(
        "http://localhost:3000/reset-password",
        APP_ORIGIN,
      ),
    ).toThrow(/fragment/i);
    expect(() =>
      emailTemplate.validatePasswordResetUrl(
        "http://localhost:3000/reset-password#",
        APP_ORIGIN,
      ),
    ).toThrow(/fragment/i);
  });

  it("renders HTML-escaped Vietnamese password_reset email with 30-minute expiry copy, plain-text fallback, and zero attachments", async () => {
    const rendered = await emailTemplate.renderNotificationTemplate({
      templateType: NOTIFICATION_TEMPLATE_TYPES.PASSWORD_RESET,
      appOrigin: APP_ORIGIN,
      data: {
        fullName: `Trần <script>alert("x")</script> & 'Bình'`,
        resetUrl: "http://localhost:3000/reset-password#token=reset-proof-77",
        expiresInMinutes: 30,
      },
    });

    expect(rendered.subject).not.toMatch(/[\r\n]/);
    expect(rendered.subject).toMatch(/đặt lại mật khẩu/i);
    expect(rendered.html).not.toContain("<script>");
    expect(rendered.html).toContain(
      "Trần &lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; &#39;Bình&#39;",
    );
    expect(rendered.html).toContain(
      "http://localhost:3000/reset-password#token=reset-proof-77",
    );
    expect(rendered.html).toContain("30 phút");
    expect(rendered.text).toContain(
      "http://localhost:3000/reset-password#token=reset-proof-77",
    );
    expect(rendered.text).toContain("30 phút");
    expect(rendered.attachments ?? []).toHaveLength(0);
  });

  it("exposes extensible TEMPLATE_RENDERERS registry and rejects unapproved template types cleanly", async () => {
    expect(Object.keys(emailTemplate.TEMPLATE_RENDERERS).sort()).toEqual([
      "booking_lookup_otp",
      "credential_change_notice",
      "email_change_confirmation",
      "email_verification",
      "operational_invitation",
      "password_reset",
      "ticket_e_tickets",
    ]);
    await expect(
      emailTemplate.renderNotificationTemplate({
        templateType: "unknown_template",
        appOrigin: APP_ORIGIN,
        data: {},
      }),
    ).rejects.toThrow(/unsupported notification template/i);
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
