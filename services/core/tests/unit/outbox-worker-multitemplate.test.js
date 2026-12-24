import { generateKeyPairSync, randomUUID } from "node:crypto";
import { Writable } from "node:stream";
import { decodeJwt } from "jose";
import { describe, expect, it, vi } from "vitest";
import {
  NOTIFICATION_TEMPLATE_TYPES,
  S2S_CONTRACTS,
} from "@cinema-booking-system/shared/contracts";
import { createNotificationJobRequestSchema } from "@cinema-booking-system/shared/schemas";
import { createLogger } from "../../src/config/logger.js";
import {
  encryptOutboxSecret,
  parseEncryptionKey,
} from "../../src/services/payload-crypto.js";
import {
  buildNotificationJobBody,
  createOutboxWorker,
} from "../../src/workers/outbox-worker.js";

const keyPair = generateKeyPairSync("ed25519");
const outboxKeyRaw = `k1:${"ab".repeat(32)}`;
const keySpec = parseEncryptionKey(outboxKeyRaw);

const config = /** @type {any} */ ({
  OUTBOX_ENCRYPTION_KEY: outboxKeyRaw,
  NOTIFICATION_SERVICE_URL: "http://notification:4002",
  NOTIFICATION_S2S_API_KEY: "test-notification-s2s-api-key-32bytes",
  S2S_ED25519_KEY_ID: "core-s2s-test",
  S2S_ED25519_PRIVATE_KEY: keyPair.privateKey
    .export({ type: "pkcs8", format: "der" })
    .toString("base64"),
});

function createStubRepo(row) {
  const leaseUntil = new Date(Date.now() + 60_000);
  const claimNextNotificationEvent = vi.fn().mockResolvedValue({
    kind: "claimed",
    row,
    leaseUntil,
  });
  const commitClaimedOutcome = vi.fn().mockResolvedValue({ committed: true });
  return { claimNextNotificationEvent, commitClaimedOutcome };
}

describe("Core multi-template notification outbox relay & SEC-09 logger redaction", () => {
  it("relays encrypted ticket_e_tickets outbox payload to S2S-06 and scrubs on 202", async () => {
    const deliveryId = randomUUID();
    const bookingId = randomUUID();
    const ticketId = randomUUID();
    const sendBefore = new Date(Date.now() + 7_200_000).toISOString();
    const aad = `${S2S_CONTRACTS.TICKET_E_TICKETS_EVENT_TYPE}:${deliveryId}`;
    const data = {
      bookingId,
      bookingCode: "BK-RELAY01",
      movieTitle: "Dòng Sông Đêm",
      cinemaName: "Riverside Cinema",
      roomName: "Phòng 1",
      scheduledStart: sendBefore,
      tickets: [
        { ticketId, seatLabels: ["J1", "J2"], qrPayload: "tkt_opaque_123" },
      ],
    };
    const row = {
      id: randomUUID(),
      operation_id: deliveryId,
      event_type: S2S_CONTRACTS.TICKET_E_TICKETS_EVENT_TYPE,
      request_id: "req-relay-tkt",
      attempts: 1,
      payload: {
        templateType: NOTIFICATION_TEMPLATE_TYPES.TICKET_E_TICKETS,
        bookingId,
        userId: null,
        sendBefore,
        encrypted: encryptOutboxSecret(
          { recipientEmail: "guest@example.test", data },
          keySpec,
          aad,
        ),
      },
    };
    const repo = createStubRepo(row);
    const fetchImpl = vi
      .fn()
      .mockResolvedValue(
        Response.json({ deliveryId, status: "queued" }, { status: 202 }),
      );

    const worker = createOutboxWorker({
      db: /** @type {any} */ ({}),
      config,
      logger: createLogger({ level: "silent" }),
      repository: /** @type {any} */ (repo),
      fetchImpl,
    });

    const outcome = await worker.processNext();
    expect(outcome).toEqual({
      processed: true,
      outcome: "delivered",
      id: row.id,
    });
    expect(fetchImpl).toHaveBeenCalledOnce();
    const [, init] = fetchImpl.mock.calls[0];
    expect(init.headers["X-Request-Id"]).toBe("req-relay-tkt");
    const claims = decodeJwt(init.headers.Authorization.slice(7));
    expect(claims.scope).toBe(S2S_CONTRACTS.NOTIFICATION_WRITE_SCOPE);

    const sentBody = JSON.parse(init.body);
    expect(createNotificationJobRequestSchema.parse(sentBody)).toEqual({
      deliveryId,
      templateType: "ticket_e_tickets",
      recipientEmail: "guest@example.test",
      userId: null,
      sendBefore,
      data,
    });
    expect(repo.commitClaimedOutcome).toHaveBeenCalledWith(
      expect.objectContaining({
        nextStatus: "delivered",
        scrubReason: "delivered",
      }),
    );
  });

  it("relays encrypted invitation and credential notification payloads cleanly", async () => {
    for (const variant of [
      {
        eventType: S2S_CONTRACTS.OPERATIONAL_INVITATION_EVENT_TYPE,
        templateType: NOTIFICATION_TEMPLATE_TYPES.OPERATIONAL_INVITATION,
        data: {
          fullName: "Nguyễn Minh",
          activationUrl: "http://localhost:3000/verify-email#token=fixture",
          expiresInHours: 24,
        },
      },
      {
        eventType: S2S_CONTRACTS.EMAIL_CHANGE_CONFIRMATION_EVENT_TYPE,
        templateType: NOTIFICATION_TEMPLATE_TYPES.EMAIL_CHANGE_CONFIRMATION,
        data: {
          confirmationUrl:
            "http://localhost:3000/account/email-change/confirm#proofA",
          mailbox: "proposed",
        },
      },
      {
        eventType: S2S_CONTRACTS.CREDENTIAL_CHANGE_NOTICE_EVENT_TYPE,
        templateType: NOTIFICATION_TEMPLATE_TYPES.CREDENTIAL_CHANGE_NOTICE,
        data: {
          change: "email_changed",
          changedAt: new Date().toISOString(),
        },
      },
    ]) {
      const deliveryId = randomUUID();
      const sendBefore = new Date(Date.now() + 3_600_000).toISOString();
      const aad = `${variant.eventType}:${deliveryId}`;
      const row = {
        id: randomUUID(),
        operation_id: deliveryId,
        event_type: variant.eventType,
        request_id: "req-sec-1",
        attempts: 1,
        payload: {
          templateType: variant.templateType,
          userId: randomUUID(),
          sendBefore,
          encrypted: encryptOutboxSecret(
            { recipientEmail: "user@example.test", data: variant.data },
            keySpec,
            aad,
          ),
        },
      };
      const repo = createStubRepo(row);
      const fetchImpl = vi
        .fn()
        .mockResolvedValue(
          Response.json({ deliveryId, status: "queued" }, { status: 202 }),
        );
      const worker = createOutboxWorker({
        db: /** @type {any} */ ({}),
        config,
        logger: createLogger({ level: "silent" }),
        repository: /** @type {any} */ (repo),
        fetchImpl,
      });

      const outcome = await worker.processNext();
      expect(outcome.outcome).toBe("delivered");
      const sentBody = JSON.parse(fetchImpl.mock.calls[0][1].body);
      expect(createNotificationJobRequestSchema.parse(sentBody).data).toEqual(
        variant.data,
      );
    }
  });

  it("relays older invitation jobs with a top-level proof URL", () => {
    const data = {
      fullName: "Nguyễn Minh",
      activationUrl: "http://localhost:3000/verify-email#token=fixture",
      expiresInHours: 24,
    };
    const job = buildNotificationJobBody(
      {
        operation_id: randomUUID(),
        payload: {
          templateType: NOTIFICATION_TEMPLATE_TYPES.OPERATIONAL_INVITATION,
          userId: randomUUID(),
          sendBefore: new Date(Date.now() + 86_400_000).toISOString(),
          expiresInHours: data.expiresInHours,
        },
      },
      {
        recipientEmail: "user@example.test",
        fullName: data.fullName,
        verificationUrl: data.activationUrl,
      },
    );
    expect(createNotificationJobRequestSchema.parse(job).data).toEqual(data);
  });

  it("remains backward-compatible with legacy #20 email_verification outbox secret shape", async () => {
    const deliveryId = randomUUID();
    const sendBefore = new Date(Date.now() + 86_400_000).toISOString();
    const aad = `${S2S_CONTRACTS.EMAIL_VERIFICATION_EVENT_TYPE}:${deliveryId}`;
    const row = {
      id: randomUUID(),
      operation_id: deliveryId,
      event_type: S2S_CONTRACTS.EMAIL_VERIFICATION_EVENT_TYPE,
      request_id: "req-legacy-ver",
      attempts: 1,
      payload: {
        templateType: NOTIFICATION_TEMPLATE_TYPES.EMAIL_VERIFICATION,
        userId: randomUUID(),
        sendBefore,
        expiresInHours: 24,
        encrypted: encryptOutboxSecret(
          {
            recipientEmail: "legacy@example.test",
            fullName: "Legacy User",
            verificationUrl: "http://localhost:3000/verify-email#tok123",
          },
          keySpec,
          aad,
        ),
      },
    };
    const repo = createStubRepo(row);
    const fetchImpl = vi
      .fn()
      .mockResolvedValue(
        Response.json({ deliveryId, status: "queued" }, { status: 202 }),
      );
    const worker = createOutboxWorker({
      db: /** @type {any} */ ({}),
      config,
      logger: createLogger({ level: "silent" }),
      repository: /** @type {any} */ (repo),
      fetchImpl,
    });

    const outcome = await worker.processNext();
    expect(outcome.outcome).toBe("delivered");
    const sentBody = JSON.parse(fetchImpl.mock.calls[0][1].body);
    expect(sentBody.data).toEqual({
      fullName: "Legacy User",
      verificationUrl: "http://localhost:3000/verify-email#tok123",
      expiresInHours: 24,
    });
  });

  it("honors Retry-After on 429 and scrubs on terminal 422 rejection", async () => {
    const deliveryId = randomUUID();
    const sendBefore = new Date(Date.now() + 7_200_000).toISOString();
    const aad = `${S2S_CONTRACTS.CREDENTIAL_CHANGE_NOTICE_EVENT_TYPE}:${deliveryId}`;
    const baseRow = {
      id: randomUUID(),
      operation_id: deliveryId,
      event_type: S2S_CONTRACTS.CREDENTIAL_CHANGE_NOTICE_EVENT_TYPE,
      request_id: "req-retry-1",
      attempts: 1,
      payload: {
        templateType: NOTIFICATION_TEMPLATE_TYPES.CREDENTIAL_CHANGE_NOTICE,
        userId: null,
        sendBefore,
        encrypted: encryptOutboxSecret(
          {
            recipientEmail: "u@example.test",
            data: {
              change: "email_changed",
              changedAt: new Date().toISOString(),
            },
          },
          keySpec,
          aad,
        ),
      },
    };

    const retryRepo = createStubRepo(baseRow);
    const retryWorker = createOutboxWorker({
      db: /** @type {any} */ ({}),
      config,
      logger: createLogger({ level: "silent" }),
      repository: /** @type {any} */ (retryRepo),
      fetchImpl: vi
        .fn()
        .mockResolvedValue(
          new Response(null, {
            status: 429,
            headers: { "Retry-After": "120" },
          }),
        ),
    });
    expect((await retryWorker.processNext()).outcome).toBe("retrying");
    expect(retryRepo.commitClaimedOutcome).toHaveBeenCalledWith(
      expect.objectContaining({ nextStatus: "pending", delaySeconds: 120 }),
    );

    const terminalRepo = createStubRepo(baseRow);
    const terminalWorker = createOutboxWorker({
      db: /** @type {any} */ ({}),
      config,
      logger: createLogger({ level: "silent" }),
      repository: /** @type {any} */ (terminalRepo),
      fetchImpl: vi.fn().mockResolvedValue(new Response(null, { status: 422 })),
    });
    expect((await terminalWorker.processNext()).outcome).toBe(
      "failed_terminal",
    );
    expect(terminalRepo.commitClaimedOutcome).toHaveBeenCalledWith(
      expect.objectContaining({
        nextStatus: "failed_terminal",
        scrubReason: "http_422",
      }),
    );
  });

  it("redacts qrPayload, qr_token, bookingCode, confirmationUrl, otp, and nested tickets in Core logs (SEC-09)", () => {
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
        qrPayload: "tkt_core_secret_1",
        qr_token: "tkt_core_secret_2",
        bookingCode: "BK-CORE99",
        confirmationUrl:
          "http://localhost:3000/account/email-change/confirm#coreSecret",
        otp: "654321",
        data: {
          bookingCode: "BK-CORE-NESTED",
          tickets: [{ qrPayload: "tkt_core_nested" }],
        },
      },
      "Test Core SEC-09 log redaction",
    );

    expect(output).not.toContain("tkt_core_secret_1");
    expect(output).not.toContain("tkt_core_secret_2");
    expect(output).not.toContain("tkt_core_nested");
    expect(output).not.toContain("BK-CORE99");
    expect(output).not.toContain("BK-CORE-NESTED");
    expect(output).not.toContain("#coreSecret");
    expect(output).not.toContain("654321");
  });
});
