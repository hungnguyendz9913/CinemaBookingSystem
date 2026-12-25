import { getMailpitUrl } from "./mailpit.js";

/**
 * @template T
 * @param {{recipientEmail: string, timeoutMs?: number, pollIntervalMs?: number}} options
 * @param {(mail: {messageId:string, subject:string, text:string, html:string}) => T | undefined} select
 */
async function waitForAccountEmail(
  { recipientEmail, timeoutMs = 25_000, pollIntervalMs = 500 },
  select,
) {
  const mailpitBase = getMailpitUrl();
  const targetEmail = recipientEmail.trim().toLowerCase();
  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline) {
    const listRes = await fetch(`${mailpitBase}/api/v1/messages`);
    if (listRes.ok) {
      const data = await listRes.json();
      const messages = Array.isArray(data?.messages) ? data.messages : [];
      const matching = messages.filter(
        (msg) =>
          Array.isArray(msg.To) &&
          msg.To.some(
            (rcpt) =>
              typeof rcpt?.Address === "string" &&
              rcpt.Address.trim().toLowerCase() === targetEmail,
          ),
      );

      for (const msg of matching) {
        if (!msg?.ID) continue;
        const detailRes = await fetch(
          `${mailpitBase}/api/v1/message/${encodeURIComponent(msg.ID)}`,
        );
        if (!detailRes.ok) continue;
        const detail = await detailRes.json();
        const text = typeof detail.Text === "string" ? detail.Text : "";
        const html = typeof detail.HTML === "string" ? detail.HTML : "";
        const subject = String(detail.Subject ?? "");
        const result = select({ messageId: msg.ID, subject, text, html });
        if (result) return result;
      }
    }

    await new Promise((resolve) => setTimeout(resolve, pollIntervalMs));
  }

  throw new Error(
    `Timed out after ${timeoutMs}ms waiting for account email for ${targetEmail} in Mailpit (${mailpitBase})`,
  );
}

/** @param {Parameters<typeof waitForAccountEmail>[0]} options */
export function waitForEmailChangeConfirmationEmail(options) {
  return waitForAccountEmail(options, (mail) => {
    const urlMatch = (mail.text + "\n" + mail.html).match(
      /https?:\/\/[^\s"'<>]+\/account\/confirm-email#proof=[A-Za-z0-9_-]+/,
    );
    return urlMatch ? { ...mail, confirmationUrl: urlMatch[0] } : undefined;
  });
}

/** @param {Parameters<typeof waitForAccountEmail>[0]} options */
export function waitForEmailChangeNoticeEmail(options) {
  return waitForAccountEmail(options, (mail) =>
    mail.subject === "Thông báo thay đổi email tài khoản Cinema Booking System"
      ? mail
      : undefined,
  );
}
