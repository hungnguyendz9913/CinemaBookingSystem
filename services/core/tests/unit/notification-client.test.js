import { generateKeyPairSync, randomUUID } from "node:crypto";
import { decodeJwt, decodeProtectedHeader } from "jose";
import { describe, expect, it, vi } from "vitest";
import { S2S_CONTRACTS } from "@cinema-booking-system/shared/contracts";

const loadNotificationClient = () =>
  import("../../src/services/notification-client.js");

const keyPair = generateKeyPairSync("ed25519");
const baseConfig = {
  NOTIFICATION_SERVICE_URL: "http://notification:4002",
  NOTIFICATION_S2S_API_KEY: "test-notification-api-key-32-chars!!",
  S2S_ED25519_KEY_ID: "core-s2s-unit",
  S2S_ED25519_PRIVATE_KEY: keyPair.privateKey
    .export({ type: "pkcs8", format: "der" })
    .toString("base64"),
};

describe("Core S2S-07 notification client and emailStatus mapping", () => {
  it("signs a short-lived Ed25519 notification:read JWT and sends X-API-Key and X-Request-Id", async () => {
    const { createNotificationClient } = await loadNotificationClient();
    const deliveryId = randomUUID();
    const requestId = randomUUID();
    const sentAt = "2026-12-25T10:15:00.000Z";
    const fetchImpl = vi.fn().mockResolvedValue(
      Response.json(
        { deliveryId, status: "sent", sentAt },
        { status: 200 },
      ),
    );

    const client = createNotificationClient(baseConfig, fetchImpl, 5000);
    const result = await client.lookupDeliveryStatus(deliveryId, requestId);

    expect(result).toEqual({
      kind: "found",
      value: { deliveryId, status: "sent", sentAt },
    });
    expect(fetchImpl).toHaveBeenCalledOnce();
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe(
      `http://notification:4002/api/v1/internal/notifications/jobs/${deliveryId}`,
    );
    expect(init.method).toBe("GET");
    expect(init.redirect).toBe("error");
    expect(init.headers["X-API-Key"]).toBe(baseConfig.NOTIFICATION_S2S_API_KEY);
    expect(init.headers["X-Request-Id"]).toBe(requestId);
    expect(init.headers.Authorization).toMatch(/^Bearer /);

    const jwt = init.headers.Authorization.slice("Bearer ".length);
    const header = decodeProtectedHeader(jwt);
    const claims = decodeJwt(jwt);
    expect(header).toMatchObject({ alg: "EdDSA", kid: "core-s2s-unit" });
    expect(claims).toMatchObject({
      iss: S2S_CONTRACTS.CORE_SERVICE_ISSUER,
      aud: S2S_CONTRACTS.NOTIFICATION_SERVICE_AUDIENCE,
      scope: S2S_CONTRACTS.NOTIFICATION_READ_SCOPE,
    });
    expect(Number(claims.exp) - Number(claims.iat)).toBeLessThanOrEqual(
      S2S_CONTRACTS.MAX_JWT_TTL_SECONDS,
    );
  });

  it("returns missing on 404 RESOURCE_NOT_FOUND", async () => {
    const { createNotificationClient } = await loadNotificationClient();
    const fetchImpl = vi
      .fn()
      .mockResolvedValue(new Response(null, { status: 404 }));
    const client = createNotificationClient(baseConfig, fetchImpl, 5000);
    expect(
      await client.lookupDeliveryStatus(randomUUID(), randomUUID()),
    ).toEqual({ kind: "missing" });
  });

  it("returns error on 5xx, 401, or 403 peer responses", async () => {
    const { createNotificationClient } = await loadNotificationClient();
    for (const status of [401, 403, 500, 503]) {
      const fetchImpl = vi
        .fn()
        .mockResolvedValue(new Response(null, { status }));
      const client = createNotificationClient(baseConfig, fetchImpl, 5000);
      expect(
        await client.lookupDeliveryStatus(randomUUID(), randomUUID()),
      ).toEqual({ kind: "error", code: `http_${status}` });
    }
  });

  it("rejects malformed or leaky 200 responses as invalid_status_response", async () => {
    const { createNotificationClient } = await loadNotificationClient();
    const deliveryId = randomUUID();
    const fetchImpl = vi.fn().mockResolvedValue(
      Response.json(
        {
          deliveryId,
          status: "sent",
          sentAt: null,
        },
        { status: 200 },
      ),
    );
    const client = createNotificationClient(baseConfig, fetchImpl, 5000);
    expect(
      await client.lookupDeliveryStatus(deliveryId, randomUUID()),
    ).toEqual({ kind: "error", code: "invalid_status_response" });
  });

  it("enforces timeout and distinguishes http_timeout from network_error", async () => {
    const { createNotificationClient } = await loadNotificationClient();
    const slowFetch = vi.fn(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init.signal.addEventListener("abort", () => {
            reject(init.signal.reason ?? new Error("aborted"));
          });
        }),
    );
    const timeoutClient = createNotificationClient(baseConfig, slowFetch, 25);
    expect(
      await timeoutClient.lookupDeliveryStatus(randomUUID(), randomUUID()),
    ).toEqual({ kind: "error", code: "http_timeout" });

    const brokenFetch = vi.fn().mockRejectedValue(new Error("ECONNREFUSED"));
    const brokenClient = createNotificationClient(baseConfig, brokenFetch, 5000);
    expect(
      await brokenClient.lookupDeliveryStatus(randomUUID(), randomUUID()),
    ).toEqual({ kind: "error", code: "network_error" });
  });

  it("returns notification_not_configured when URL or API key is absent", async () => {
    const { createNotificationClient } = await loadNotificationClient();
    const fetchImpl = vi.fn();
    const client = createNotificationClient(
      { ...baseConfig, NOTIFICATION_SERVICE_URL: "" },
      fetchImpl,
      5000,
    );
    expect(
      await client.lookupDeliveryStatus(randomUUID(), randomUUID()),
    ).toEqual({ kind: "error", code: "notification_not_configured" });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("maps booking/outbox states before S2S-07 delivery cleanly", async () => {
    const { resolveTicketEmailStatus } = await loadNotificationClient();
    expect(
      resolveTicketEmailStatus({
        bookingStatus: "pending",
        outboxStatus: null,
        peerResult: null,
      }),
    ).toBe("not_queued");
    expect(
      resolveTicketEmailStatus({
        bookingStatus: "expired",
        outboxStatus: null,
        peerResult: null,
      }),
    ).toBe("not_queued");
    expect(
      resolveTicketEmailStatus({
        bookingStatus: "confirmed",
        outboxStatus: null,
        peerResult: null,
      }),
    ).toBe("not_queued");
    expect(
      resolveTicketEmailStatus({
        bookingStatus: "confirmed",
        outboxStatus: "pending",
        peerResult: null,
      }),
    ).toBe("queued");
    expect(
      resolveTicketEmailStatus({
        bookingStatus: "confirmed",
        outboxStatus: "processing",
        peerResult: null,
      }),
    ).toBe("queued");
    expect(
      resolveTicketEmailStatus({
        bookingStatus: "confirmed",
        outboxStatus: "failed_terminal",
        peerResult: null,
      }),
    ).toBe("failed");
  });

  it("maps delivered outbox + S2S-07 outcomes and degrades errors to unknown", async () => {
    const { resolveTicketEmailStatus } = await loadNotificationClient();
    const id = randomUUID();
    for (const status of /** @type {const} */ (["queued", "processing", "retrying"])) {
      expect(
        resolveTicketEmailStatus({
          bookingStatus: "confirmed",
          outboxStatus: "delivered",
          peerResult: {
            kind: "found",
            value: { deliveryId: id, status, sentAt: null },
          },
        }),
      ).toBe("queued");
    }
    expect(
      resolveTicketEmailStatus({
        bookingStatus: "confirmed",
        outboxStatus: "delivered",
        peerResult: {
          kind: "found",
          value: {
            deliveryId: id,
            status: "sent",
            sentAt: "2026-12-25T10:00:00Z",
          },
        },
      }),
    ).toBe("submitted");
    expect(
      resolveTicketEmailStatus({
        bookingStatus: "confirmed",
        outboxStatus: "delivered",
        peerResult: {
          kind: "found",
          value: { deliveryId: id, status: "failed_terminal", sentAt: null },
        },
      }),
    ).toBe("failed");
    expect(
      resolveTicketEmailStatus({
        bookingStatus: "confirmed",
        outboxStatus: "delivered",
        peerResult: { kind: "missing" },
      }),
    ).toBe("unknown");
    expect(
      resolveTicketEmailStatus({
        bookingStatus: "confirmed",
        outboxStatus: "delivered",
        peerResult: { kind: "error", code: "http_timeout" },
      }),
    ).toBe("unknown");
    expect(
      resolveTicketEmailStatus({
        bookingStatus: "confirmed",
        outboxStatus: "delivered",
        peerResult: null,
      }),
    ).toBe("unknown");
  });
});
