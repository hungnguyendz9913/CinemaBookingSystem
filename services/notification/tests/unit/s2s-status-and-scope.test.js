import { randomUUID } from "node:crypto";
import { Writable } from "node:stream";
import { describe, expect, it, vi } from "vitest";
import {
  ERROR_CODES,
  NOTIFICATION_TEMPLATE_TYPES,
  S2S_CONTRACTS,
} from "@cinema-booking-system/shared/contracts";
import { createLogger } from "../../src/config/logger.js";
import { buildNotificationOpenApiDocument } from "../../src/openapi/spec.js";
import { computePayloadDigest } from "../../src/services/payload-crypto.js";
import { createNotificationService } from "../../src/services/notification-service.js";
import * as emailTemplate from "../../src/services/email-template.js";

const TEST_CONFIG = /** @type {any} */ ({
  APP_ORIGIN: "http://localhost:3000",
  NOTIFICATION_PAYLOAD_ENCRYPTION_KEY: `notif-k1:${"ab".repeat(32)}`,
});

describe("Notification S2S-06 multi-template, S2S-07 status/scope & SEC-09 redaction unit tests", () => {
  it("computes deterministic multi-template payload digests independent of key order and sensitive to ticket changes", () => {
    const deliveryId = randomUUID();
    const bookingId = randomUUID();
    const ticketId = randomUUID();
    const base = {
      deliveryId,
      templateType: NOTIFICATION_TEMPLATE_TYPES.TICKET_E_TICKETS,
      recipientEmail: "  An@Example.Test ",
      userId: null,
      sendBefore: "2026-12-25T12:00:00Z",
      data: {
        bookingId,
        bookingCode: "BK-ABC123",
        movieTitle: "Dòng Sông Đêm",
        cinemaName: "Riverside Cinema",
        roomName: "Phòng 1",
        scheduledStart: "2026-12-25T12:00:00.000Z",
        tickets: [
          { ticketId, seatLabels: ["J1", "J2"], qrPayload: "tkt_secret_1" },
        ],
      },
    };
    const reordered = {
      sendBefore: "2026-12-25T12:00:00.000Z",
      recipientEmail: "an@example.test",
      templateType: NOTIFICATION_TEMPLATE_TYPES.TICKET_E_TICKETS,
      deliveryId,
      userId: null,
      data: {
        tickets: [
          { qrPayload: "tkt_secret_1", seatLabels: ["J1", "J2"], ticketId },
        ],
        scheduledStart: "2026-12-25T12:00:00.000Z",
        roomName: "Phòng 1",
        cinemaName: "Riverside Cinema",
        movieTitle: "Dòng Sông Đêm",
        bookingCode: "BK-ABC123",
        bookingId,
      },
    };
    const altered = {
      ...base,
      data: {
        ...base.data,
        tickets: [
          { ticketId, seatLabels: ["J1", "J2"], qrPayload: "tkt_secret_2" },
        ],
      },
    };

    const digest1 = computePayloadDigest(base);
    const digest2 = computePayloadDigest(reordered);
    const digest3 = computePayloadDigest(altered);
    expect(digest1).toMatch(/^[0-9a-f]{64}$/);
    expect(digest1).toBe(digest2);
    expect(digest1).not.toBe(digest3);
  });

  it("computes distinct digests for email_change_confirmation mailboxes and credential_change_notice timestamps", () => {
    const deliveryId = randomUUID();
    const dCurrent = computePayloadDigest({
      deliveryId,
      templateType: NOTIFICATION_TEMPLATE_TYPES.EMAIL_CHANGE_CONFIRMATION,
      recipientEmail: "old@example.test",
      userId: randomUUID(),
      sendBefore: "2026-12-25T12:00:00Z",
      data: {
        confirmationUrl:
          "http://localhost:3000/account/email-change/confirm#proof1",
        mailbox: "current",
      },
    });
    const dProposed = computePayloadDigest({
      deliveryId,
      templateType: NOTIFICATION_TEMPLATE_TYPES.EMAIL_CHANGE_CONFIRMATION,
      recipientEmail: "old@example.test",
      userId: randomUUID(),
      sendBefore: "2026-12-25T12:00:00Z",
      data: {
        confirmationUrl:
          "http://localhost:3000/account/email-change/confirm#proof1",
        mailbox: "proposed",
      },
    });
    expect(dCurrent).not.toBe(dProposed);

    const notice1 = computePayloadDigest({
      deliveryId,
      templateType: NOTIFICATION_TEMPLATE_TYPES.CREDENTIAL_CHANGE_NOTICE,
      recipientEmail: "old@example.test",
      userId: null,
      sendBefore: "2026-12-26T12:00:00Z",
      data: { change: "email_changed", changedAt: "2026-12-25T10:00:00Z" },
    });
    const notice2 = computePayloadDigest({
      deliveryId,
      templateType: NOTIFICATION_TEMPLATE_TYPES.CREDENTIAL_CHANGE_NOTICE,
      recipientEmail: "old@example.test",
      userId: null,
      sendBefore: "2026-12-26T12:00:00Z",
      data: { change: "email_changed", changedAt: "2026-12-25T10:05:00Z" },
    });
    expect(notice1).not.toBe(notice2);
  });

  it("validates email_change_confirmation URLs against APP_ORIGIN, fragment proof, and absence of query string", () => {
    expect(typeof emailTemplate.validateEmailChangeConfirmationUrl).toBe(
      "function",
    );
    expect(
      emailTemplate.validateEmailChangeConfirmationUrl(
        "http://localhost:3000/account/email-change/confirm#proofToken123",
        "http://localhost:3000",
      ),
    ).toBe("http://localhost:3000/account/email-change/confirm#proofToken123");

    expect(() =>
      emailTemplate.validateEmailChangeConfirmationUrl(
        "https://evil.example/account/email-change/confirm#proofToken123",
        "http://localhost:3000",
      ),
    ).toThrow(/APP_ORIGIN/i);
    expect(() =>
      emailTemplate.validateEmailChangeConfirmationUrl(
        "http://localhost:3000/account/email-change/confirm?token=abc#proof",
        "http://localhost:3000",
      ),
    ).toThrow(/query/i);
    expect(() =>
      emailTemplate.validateEmailChangeConfirmationUrl(
        "http://localhost:3000/account/email-change/confirm",
        "http://localhost:3000",
      ),
    ).toThrow(/fragment/i);
  });

  it("persists bookingId on ticket_e_tickets intake and null bookingId on account templates", async () => {
    const enqueueJobIdempotent = vi.fn().mockResolvedValue({
      statusCode: 202,
      body: { deliveryId: randomUUID(), status: "queued" },
      duplicate: false,
    });
    const service = createNotificationService({
      db: /** @type {any} */ ({}),
      config: TEST_CONFIG,
      repository: /** @type {any} */ ({ enqueueJobIdempotent }),
    });

    const bookingId = randomUUID();
    const deliveryId = randomUUID();
    await service.intakeJob({
      senderService: S2S_CONTRACTS.CORE_SERVICE_ISSUER,
      requestId: "req-ticket-1",
      body: {
        deliveryId,
        templateType: NOTIFICATION_TEMPLATE_TYPES.TICKET_E_TICKETS,
        recipientEmail: "guest@example.test",
        userId: null,
        sendBefore: "2026-12-25T12:00:00Z",
        data: {
          bookingId,
          bookingCode: "BK-1001",
          movieTitle: "River",
          cinemaName: "Riverside",
          roomName: "Room 1",
          scheduledStart: "2026-12-25T12:00:00Z",
          tickets: [
            { ticketId: randomUUID(), seatLabels: ["A1"], qrPayload: "tkt_1" },
          ],
        },
      },
    });
    expect(enqueueJobIdempotent).toHaveBeenCalledWith(
      expect.objectContaining({
        bookingId,
        senderService: "core-service",
        templateType: "ticket_e_tickets",
      }),
    );

    enqueueJobIdempotent.mockClear();
    await service.intakeJob({
      senderService: S2S_CONTRACTS.CORE_SERVICE_ISSUER,
      requestId: "req-notice-1",
      body: {
        deliveryId: randomUUID(),
        templateType: NOTIFICATION_TEMPLATE_TYPES.CREDENTIAL_CHANGE_NOTICE,
        recipientEmail: "user@example.test",
        userId: randomUUID(),
        sendBefore: "2026-12-26T12:00:00Z",
        data: { change: "email_changed", changedAt: "2026-12-25T12:00:00Z" },
      },
    });
    expect(enqueueJobIdempotent).toHaveBeenCalledWith(
      expect.objectContaining({
        bookingId: null,
        templateType: "credential_change_notice",
      }),
    );

    enqueueJobIdempotent.mockClear();
    await service.intakeJob({
      senderService: S2S_CONTRACTS.CORE_SERVICE_ISSUER,
      requestId: "req-reset-1",
      body: {
        deliveryId: randomUUID(),
        templateType: NOTIFICATION_TEMPLATE_TYPES.PASSWORD_RESET,
        recipientEmail: "user@example.test",
        userId: randomUUID(),
        sendBefore: "2026-12-25T12:30:00Z",
        data: {
          fullName: "Nguyễn Văn Bình",
          resetUrl: "http://localhost:3000/reset-password#token=proofReset1",
          expiresInMinutes: 30,
        },
      },
    });
    expect(enqueueJobIdempotent).toHaveBeenCalledWith(
      expect.objectContaining({
        bookingId: null,
        templateType: "password_reset",
      }),
    );

    await expect(
      service.intakeJob({
        senderService: S2S_CONTRACTS.CORE_SERVICE_ISSUER,
        requestId: "req-reset-bad-origin",
        body: {
          deliveryId: randomUUID(),
          templateType: NOTIFICATION_TEMPLATE_TYPES.PASSWORD_RESET,
          recipientEmail: "user@example.test",
          userId: randomUUID(),
          sendBefore: "2026-12-25T12:30:00Z",
          data: {
            fullName: "Nguyễn Văn Bình",
            resetUrl: "https://evil.example/reset-password#token=proofReset1",
            expiresInMinutes: 30,
          },
        },
      }),
    ).rejects.toMatchObject({
      statusCode: 422,
      code: ERROR_CODES.VALIDATION_ERROR,
      details: [expect.objectContaining({ field: "data.resetUrl" })],
    });
  });

  it("returns allowlisted S2S-07 status DTO for owned delivery and omits sensitive fields", async () => {
    const deliveryId = randomUUID();
    const sentAt = new Date("2026-12-25T10:30:00.000Z");
    const findJobStatusByScope = vi.fn().mockResolvedValue({
      delivery_id: deliveryId,
      status: "sent",
      sent_at: sentAt,
      recipient_email: "should-never-appear@example.test",
      error_summary: "should-never-appear",
    });
    const service = createNotificationService({
      db: /** @type {any} */ ({}),
      config: TEST_CONFIG,
      repository: /** @type {any} */ ({ findJobStatusByScope }),
    });

    const dto = await service.getJobStatus({
      senderService: "core-service",
      deliveryId,
    });
    expect(dto).toEqual({
      deliveryId,
      status: "sent",
      sentAt: sentAt.toISOString(),
    });
    expect(Object.keys(dto).sort()).toEqual(["deliveryId", "sentAt", "status"]);
  });

  it("throws 404 RESOURCE_NOT_FOUND when S2S-07 delivery is missing or outside caller scope", async () => {
    const findJobStatusByScope = vi.fn().mockResolvedValue(null);
    const service = createNotificationService({
      db: /** @type {any} */ ({}),
      config: TEST_CONFIG,
      repository: /** @type {any} */ ({ findJobStatusByScope }),
    });

    await expect(
      service.getJobStatus({
        senderService: "core-service",
        deliveryId: randomUUID(),
      }),
    ).rejects.toMatchObject({
      statusCode: 404,
      code: ERROR_CODES.RESOURCE_NOT_FOUND,
    });
  });

  it("redacts qrPayload, qr_token, bookingCode, confirmationUrl, otp, and nested tickets in Notification logs (SEC-09)", () => {
    let output = "";
    const stream = new Writable({
      write(chunk, _encoding, cb) {
        output += chunk.toString("utf8");
        cb();
      },
    });
    const logger = createLogger({ level: "info", destination: stream });
    logger.info(
      {
        qrPayload: "tkt_secret_qr_1",
        qr_token: "tkt_secret_qr_2",
        bookingCode: "BK-SECRET99",
        confirmationUrl: "http://localhost:3000/account/email-change/confirm#secret",
        otp: "123456",
        data: {
          bookingCode: "BK-NESTED88",
          tickets: [{ qrPayload: "tkt_nested_secret" }],
        },
      },
      "Test SEC-09 log redaction",
    );

    expect(output).not.toContain("tkt_secret_qr_1");
    expect(output).not.toContain("tkt_secret_qr_2");
    expect(output).not.toContain("tkt_nested_secret");
    expect(output).not.toContain("BK-SECRET99");
    expect(output).not.toContain("BK-NESTED88");
    expect(output).not.toContain("#secret");
    expect(output).not.toContain("123456");
  });

  it("documents S2S-07 GET /api/v1/internal/notifications/jobs/{deliveryId} in Notification OpenAPI 3.1", () => {
    const doc = buildNotificationOpenApiDocument();
    const statusPath =
      doc.paths?.["/api/v1/internal/notifications/jobs/{deliveryId}"];
    expect(statusPath?.get).toBeTruthy();
    expect(statusPath?.get?.responses?.["200"]).toBeTruthy();
    expect(statusPath?.get?.responses?.["403"]).toBeTruthy();
    expect(statusPath?.get?.responses?.["404"]).toBeTruthy();
    expect(statusPath?.get?.responses?.["422"]).toBeTruthy();
  });
});
