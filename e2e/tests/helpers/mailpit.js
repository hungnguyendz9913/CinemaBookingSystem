const DEFAULT_MAILPIT_URL = "http://localhost:8025";

/**
 * Resolve configured Mailpit HTTP API base URL.
 */
export function getMailpitUrl() {
  return (process.env.MAILPIT_URL ?? DEFAULT_MAILPIT_URL).replace(/\/+$/, "");
}

/**
 * Poll Mailpit API until a message addressed to `recipientEmail` arrives and extract its verification URL.
 * @param {{
 *   recipientEmail: string,
 *   excludeMessageId?: string,
 *   timeoutMs?: number,
 *   pollIntervalMs?: number,
 * }} options
 * @returns {Promise<{ messageId: string, subject: string, verificationUrl: string, text: string, html: string }>}
 */
export async function waitForVerificationEmail({
  recipientEmail,
  excludeMessageId,
  timeoutMs = 25_000,
  pollIntervalMs = 500,
}) {
  const mailpitBase = getMailpitUrl();
  const targetEmail = recipientEmail.trim().toLowerCase();
  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline) {
    const listRes = await fetch(`${mailpitBase}/api/v1/messages`);
    if (listRes.ok) {
      const data = await listRes.json();
      const messages = Array.isArray(data?.messages) ? data.messages : [];
      const match = messages.find((msg) =>
        msg.ID !== excludeMessageId && Array.isArray(msg.To) &&
        msg.To.some(
          (rcpt) =>
            typeof rcpt?.Address === "string" &&
            rcpt.Address.trim().toLowerCase() === targetEmail,
        ),
      );

      if (match?.ID) {
        const detailRes = await fetch(
          `${mailpitBase}/api/v1/message/${encodeURIComponent(match.ID)}`,
        );
        if (detailRes.ok) {
          const detail = await detailRes.json();
          const text = typeof detail.Text === "string" ? detail.Text : "";
          const html = typeof detail.HTML === "string" ? detail.HTML : "";
          const combined = `${text}\n${html}`;
          const urlMatch = combined.match(
            /https?:\/\/[^\s"'<>]+\/verify-email#token=[A-Za-z0-9_-]+/,
          );
          if (urlMatch) {
            return {
              messageId: match.ID,
              subject: detail.Subject ?? "",
              verificationUrl: urlMatch[0],
              text,
              html,
            };
          }
        }
      }
    }

    await new Promise((resolve) => setTimeout(resolve, pollIntervalMs));
  }

  throw new Error(
    `Timed out after ${timeoutMs}ms waiting for verification email to ${targetEmail} in Mailpit (${mailpitBase})`,
  );
}

/**
 * Poll Mailpit API until an electronic ticket email addressed to `recipientEmail` arrives,
 * returning its HTML/text content and fetched inline/attached PNG QR parts.
 * @param {{
 *   recipientEmail: string,
 *   timeoutMs?: number,
 *   pollIntervalMs?: number,
 * }} options
 */
export async function waitForTicketEmail({
  recipientEmail,
  timeoutMs = 35_000,
  pollIntervalMs = 500,
}) {
  const mailpitBase = getMailpitUrl();
  const targetEmail = recipientEmail.trim().toLowerCase();
  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline) {
    const listRes = await fetch(`${mailpitBase}/api/v1/messages`);
    if (listRes.ok) {
      const data = await listRes.json();
      const messages = Array.isArray(data?.messages) ? data.messages : [];
      const matches = messages.filter(
        (msg) =>
          Array.isArray(msg.To) &&
          msg.To.some(
            (rcpt) =>
              typeof rcpt?.Address === "string" &&
              rcpt.Address.trim().toLowerCase() === targetEmail,
          ),
      );

      if (matches.length > 0 && matches[0]?.ID) {
        const detailRes = await fetch(
          `${mailpitBase}/api/v1/message/${encodeURIComponent(matches[0].ID)}`,
        );
        if (detailRes.ok) {
          const detail = await detailRes.json();
          const inlineParts = Array.isArray(detail.Inline) ? detail.Inline : [];
          const attachmentParts = Array.isArray(detail.Attachments)
            ? detail.Attachments
            : [];
          const allParts = [...inlineParts, ...attachmentParts];
          const pngParts = [];
          for (const part of allParts) {
            if (
              typeof part?.ContentType === "string" &&
              part.ContentType.toLowerCase().includes("image/png") &&
              part.PartID
            ) {
              const partRes = await fetch(
                `${mailpitBase}/api/v1/message/${encodeURIComponent(matches[0].ID)}/part/${encodeURIComponent(part.PartID)}`,
              );
              if (partRes.ok) {
                const bytes = Buffer.from(await partRes.arrayBuffer());
                pngParts.push({
                  partId: part.PartID,
                  contentId: part.ContentID ?? "",
                  contentType: part.ContentType,
                  bytes,
                });
              }
            }
          }

          return {
            messageId: matches[0].ID,
            totalMatchingMessages: matches.length,
            subject: detail.Subject ?? "",
            text: typeof detail.Text === "string" ? detail.Text : "",
            html: typeof detail.HTML === "string" ? detail.HTML : "",
            inlineParts,
            attachmentParts,
            pngParts,
          };
        }
      }
    }

    await new Promise((resolve) => setTimeout(resolve, pollIntervalMs));
  }

  throw new Error(
    `Timed out after ${timeoutMs}ms waiting for ticket email to ${targetEmail} in Mailpit (${mailpitBase})`,
  );
}
