import { S2S_CONTRACTS } from "@cinema-booking-system/shared/contracts";
import { notificationJobStatusResponseSchema } from "@cinema-booking-system/shared/schemas";
import { signS2sToken } from "./s2s-token.js";

/** @typedef {import("zod").infer<typeof notificationJobStatusResponseSchema>} NotificationJobStatus */
/** @typedef {{ kind: "found", value: NotificationJobStatus } | { kind: "missing" } | { kind: "error", code: string }} NotificationStatusResult */
/** @typedef {{ lookupDeliveryStatus: (deliveryId: string, requestId: string) => Promise<NotificationStatusResult> }} NotificationClient */

const DEFAULT_TIMEOUT_MS = 5000;

/**
 * Create Core's S2S-07 client for post-commit Notification delivery-status reads (API Design §7.1, DEC-10).
 * @param {{
 *   NOTIFICATION_SERVICE_URL?: string,
 *   NOTIFICATION_S2S_API_KEY?: string,
 *   S2S_ED25519_KEY_ID: string,
 *   S2S_ED25519_PRIVATE_KEY: string,
 * }} config
 * @param {typeof fetch} [fetchImpl]
 * @param {number} [timeoutMs]
 * @returns {NotificationClient}
 */
export function createNotificationClient(
  config,
  fetchImpl = globalThis.fetch,
  timeoutMs = DEFAULT_TIMEOUT_MS,
) {
  const baseUrl = config.NOTIFICATION_SERVICE_URL?.replace(/\/+$/, "") || "";

  /**
   * Query GET /api/v1/internal/notifications/jobs/{deliveryId} with Ed25519 notification:read scope.
   * @param {string} deliveryId
   * @param {string} requestId
   * @returns {Promise<NotificationStatusResult>}
   */
  async function lookupDeliveryStatus(deliveryId, requestId) {
    if (!baseUrl || !config.NOTIFICATION_S2S_API_KEY) {
      return { kind: "error", code: "notification_not_configured" };
    }
    const signal = AbortSignal.timeout(timeoutMs);
    try {
      const credential = await signS2sToken({
        config,
        audience: S2S_CONTRACTS.NOTIFICATION_SERVICE_AUDIENCE,
        scope: S2S_CONTRACTS.NOTIFICATION_READ_SCOPE,
      });
      const response = await fetchImpl(
        `${baseUrl}/api/v1/internal/notifications/jobs/${encodeURIComponent(deliveryId)}`,
        {
          method: "GET",
          signal,
          redirect: "error",
          headers: {
            Accept: "application/json",
            "X-API-Key": config.NOTIFICATION_S2S_API_KEY,
            Authorization: `Bearer ${credential}`,
            "X-Request-Id": requestId,
          },
        },
      );
      if (response.status === 404) {
        await response.body?.cancel();
        return { kind: "missing" };
      }
      if (response.status !== 200) {
        await response.body?.cancel();
        return { kind: "error", code: `http_${response.status}` };
      }
      const parsed = notificationJobStatusResponseSchema.safeParse(
        await response.json(),
      );
      if (!parsed.success || parsed.data.deliveryId !== deliveryId) {
        return { kind: "error", code: "invalid_status_response" };
      }
      return { kind: "found", value: parsed.data };
    } catch {
      return {
        kind: "error",
        code: signal.aborted ? "http_timeout" : "network_error",
      };
    }
  }

  return { lookupDeliveryStatus };
}

/**
 * Map Core outbox status + optional post-commit S2S-07 result to BKG-04 TicketSummary.emailStatus (API Design §6.2).
 * @param {{
 *   bookingStatus: string,
 *   outboxStatus: string | null | undefined,
 *   peerResult: NotificationStatusResult | null | undefined,
 * }} input
 * @returns {"not_queued" | "queued" | "submitted" | "failed" | "unknown"}
 */
export function resolveTicketEmailStatus({
  bookingStatus,
  outboxStatus,
  peerResult,
}) {
  if (
    (bookingStatus !== "confirmed" && bookingStatus !== "cancelled") ||
    !outboxStatus
  ) {
    return "not_queued";
  }
  if (outboxStatus === "pending" || outboxStatus === "processing") {
    return "queued";
  }
  if (outboxStatus === "failed_terminal") {
    return "failed";
  }
  if (outboxStatus === "delivered") {
    if (peerResult?.kind === "found") {
      if (peerResult.value.status === "sent") return "submitted";
      if (peerResult.value.status === "failed_terminal") return "failed";
      return "queued";
    }
    return "unknown";
  }
  return "unknown";
}
