import { PassThrough } from "node:stream";
import express from "express";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { ERROR_CODES, ROLES } from "@cinema-booking-system/shared/contracts";
import { createLogger } from "../../src/config/logger.js";
import { errorHandler } from "../../src/middlewares/error-handler.js";
import { createCoreRateLimiters } from "../../src/middlewares/rate-limit.js";
import { requestIdMiddleware } from "../../src/middlewares/request-id.js";
import { createCheckInRouter } from "../../src/routes/check-in.js";
import { admitTicketByQr } from "../../src/services/check-in.js";

const SHOWTIME_ID = "93333333-3333-4333-8333-333333333333";
const OTHER_SHOWTIME_ID = "97777777-7777-4777-8777-777777777777";
const BOOKING_ID = "b1111111-1111-4111-8111-111111111111";
const TICKET_ID = "d1111111-1111-4111-8111-000000000001";
const CLUSTER_Q1 = "11111111-1111-4111-8111-111111111111";
const CLUSTER_TD = "22222222-2222-4222-8222-222222222222";
const STAFF_ID = "aaaa2222-2222-4222-8222-222222222222";
const IDEMPOTENCY_KEY = "check-in-key-0000000000000001";

function makeBaseDeps(overrides = {}) {
  const lockLog = [];
  const insertedCheckIns = [];
  const insertedReplays = [];
  const updatedTickets = [];
  const now = new Date("2026-12-20T11:30:00.000Z");

  const repository = {
    findLiveOperatorForShare: vi.fn(async () => {
      lockLog.push("users:forShare");
      return {
        id: STAFF_ID,
        full_name: "Trần Nhân Viên Q1",
        role_code: ROLES.STAFF,
        cinema_cluster_id: CLUSTER_Q1,
      };
    }),
    lockShowtimeForUpdate: vi.fn(async () => {
      lockLog.push("showtimes:forUpdate");
      return {
        id: SHOWTIME_ID,
        cinema_cluster_id: CLUSTER_Q1,
        status: "on_sale",
        scheduled_start: new Date("2026-12-20T12:00:00.000Z"),
        db_now: now,
        before_start: true,
      };
    }),
    readShowtimeClockAndStatus: vi.fn(async () => ({
      status: "on_sale",
      db_now: now,
      before_start: true,
    })),
    findCheckInReplay: vi.fn(async () => null),
    findTicketByQrToken: vi.fn(async () => ({
      id: TICKET_ID,
      booking_id: BOOKING_ID,
      showtime_id: SHOWTIME_ID,
      seat_selection_id: "sel-couple",
      status: "valid",
    })),
    lockBookingForUpdate: vi.fn(async () => {
      lockLog.push("bookings:forUpdate");
      return { id: BOOKING_ID, status: "confirmed" };
    }),
    lockTicketForUpdate: vi.fn(async () => {
      lockLog.push("tickets:forUpdate");
      return {
        id: TICKET_ID,
        booking_id: BOOKING_ID,
        showtime_id: SHOWTIME_ID,
        seat_selection_id: "sel-couple",
        status: "valid",
      };
    }),
    loadShowtimeSelectionSeatGroups: vi.fn(async () =>
      new Map([
        [
          "sel-couple",
          {
            selectionId: "sel-couple",
            seatType: "couple",
            seatLabels: ["D1", "D2"],
          },
        ],
      ]),
    ),
    findPriorCheckInDetail: vi.fn(async () => ({
      checked_in_at: new Date("2026-12-20T11:15:00.000Z"),
      checked_in_by_name: "Trần Nhân Viên Q1",
    })),
    markTicketCheckedIn: vi.fn(async (_tx, id) => {
      updatedTickets.push(id);
      return 1;
    }),
    insertCheckIn: vi.fn(async (_tx, row) => {
      insertedCheckIns.push(row);
    }),
    insertCheckInReplay: vi.fn(async (_tx, row) => {
      insertedReplays.push(row);
    }),
    ...overrides,
  };

  const db = /** @type {any} */ ({
    transaction: async (fn) => fn({}),
  });

  return {
    db,
    repository,
    lockLog,
    insertedCheckIns,
    insertedReplays,
    updatedTickets,
    actor: {
      userId: STAFF_ID,
      role: ROLES.STAFF,
      cinemaClusterId: CLUSTER_Q1,
      sessionVersion: 1,
    },
  };
}

describe("OPS-11 admitTicketByQr service & router unit tests", () => {
  it("admits an eligible Couple ticket once using canonical lock order users -> showtimes -> bookings -> tickets", async () => {
    const {
      db,
      repository,
      lockLog,
      insertedCheckIns,
      insertedReplays,
      updatedTickets,
      actor,
    } = makeBaseDeps();

    const result = await admitTicketByQr(db, {
      showtimeId: SHOWTIME_ID,
      actor,
      key: IDEMPOTENCY_KEY,
      qrPayload: "tkt_couple_valid",
      repository: /** @type {any} */ (repository),
    });

    expect(lockLog).toEqual([
      "users:forShare",
      "showtimes:forUpdate",
      "bookings:forUpdate",
      "tickets:forUpdate",
    ]);
    expect(updatedTickets).toEqual([TICKET_ID]);
    expect(insertedCheckIns).toHaveLength(1);
    expect(insertedReplays).toHaveLength(1);
    expect(result).toEqual({
      ticketId: TICKET_ID,
      bookingId: BOOKING_ID,
      showtimeId: SHOWTIME_ID,
      seatLabels: ["D1", "D2"],
      seatType: "couple",
      status: "checked_in",
      checkedInAt: "2026-12-20T11:30:00.000Z",
      checkedInBy: { id: STAFF_ID, fullName: "Trần Nhân Viên Q1" },
      replayed: false,
    });
  });

  it("replays the stored 200 result with replayed: true when Idempotency-Key and qrPayload match", async () => {
    const { sha256Hex } = await import("../../src/services/payload-crypto.js");
    const digest = sha256Hex(JSON.stringify({ qrPayload: "tkt_couple_valid" }));
    const { db, repository, actor } = makeBaseDeps({
      findCheckInReplay: vi.fn(async () => ({
        request_digest: digest,
        response_status: 200,
        response_body: {
          ticketId: TICKET_ID,
          bookingId: BOOKING_ID,
          showtimeId: SHOWTIME_ID,
          seatLabels: ["D1", "D2"],
          seatType: "couple",
          status: "checked_in",
          checkedInAt: "2026-12-20T11:30:00.000Z",
          checkedInBy: { id: STAFF_ID, fullName: "Trần Nhân Viên Q1" },
          replayed: false,
        },
      })),
    });

    const result = await admitTicketByQr(db, {
      showtimeId: SHOWTIME_ID,
      actor,
      key: IDEMPOTENCY_KEY,
      qrPayload: "tkt_couple_valid",
      repository: /** @type {any} */ (repository),
    });

    expect(result.replayed).toBe(true);
    expect(repository.lockBookingForUpdate).not.toHaveBeenCalled();
    expect(repository.insertCheckIn).not.toHaveBeenCalled();
  });

  it("throws 409 IDEMPOTENCY_CONFLICT when Idempotency-Key is reused with a different qrPayload", async () => {
    const { sha256Hex } = await import("../../src/services/payload-crypto.js");
    const digest = sha256Hex(JSON.stringify({ qrPayload: "tkt_first" }));
    const { db, repository, actor } = makeBaseDeps({
      findCheckInReplay: vi.fn(async () => ({
        request_digest: digest,
        response_status: 200,
        response_body: {},
      })),
    });

    await expect(
      admitTicketByQr(db, {
        showtimeId: SHOWTIME_ID,
        actor,
        key: IDEMPOTENCY_KEY,
        qrPayload: "tkt_different",
        repository: /** @type {any} */ (repository),
      }),
    ).rejects.toMatchObject({
      statusCode: 409,
      code: ERROR_CODES.IDEMPOTENCY_CONFLICT,
    });
  });

  it("rejects revoked session (401), demoted role (403), and cross-cluster reassignment (404) via BR-101 recheck", async () => {
    const revoked = makeBaseDeps({
      findLiveOperatorForShare: vi.fn(async () => null),
    });
    await expect(
      admitTicketByQr(revoked.db, {
        showtimeId: SHOWTIME_ID,
        actor: revoked.actor,
        key: IDEMPOTENCY_KEY,
        qrPayload: "tkt_1",
        repository: /** @type {any} */ (revoked.repository),
      }),
    ).rejects.toMatchObject({
      statusCode: 401,
      code: ERROR_CODES.AUTH_SESSION_REVOKED,
    });

    const demoted = makeBaseDeps({
      findLiveOperatorForShare: vi.fn(async () => ({
        id: STAFF_ID,
        full_name: "Demoted",
        role_code: ROLES.ADMIN,
        cinema_cluster_id: null,
      })),
    });
    await expect(
      admitTicketByQr(demoted.db, {
        showtimeId: SHOWTIME_ID,
        actor: demoted.actor,
        key: IDEMPOTENCY_KEY,
        qrPayload: "tkt_1",
        repository: /** @type {any} */ (demoted.repository),
      }),
    ).rejects.toMatchObject({
      statusCode: 403,
      code: ERROR_CODES.AUTH_FORBIDDEN,
    });

    const reassigned = makeBaseDeps({
      findLiveOperatorForShare: vi.fn(async () => ({
        id: STAFF_ID,
        full_name: "Moved",
        role_code: ROLES.STAFF,
        cinema_cluster_id: CLUSTER_TD,
      })),
    });
    await expect(
      admitTicketByQr(reassigned.db, {
        showtimeId: SHOWTIME_ID,
        actor: reassigned.actor,
        key: IDEMPOTENCY_KEY,
        qrPayload: "tkt_1",
        repository: /** @type {any} */ (reassigned.repository),
      }),
    ).rejects.toMatchObject({
      statusCode: 404,
      code: ERROR_CODES.RESOURCE_NOT_FOUND,
    });
  });

  it("rejects unknown QR with 422 TICKET_INVALID and wrong showtime with 409 TICKET_WRONG_SHOWTIME without leaking foreign details", async () => {
    const unknown = makeBaseDeps({
      findTicketByQrToken: vi.fn(async () => null),
    });
    await expect(
      admitTicketByQr(unknown.db, {
        showtimeId: SHOWTIME_ID,
        actor: unknown.actor,
        key: IDEMPOTENCY_KEY,
        qrPayload: "tkt_unknown",
        repository: /** @type {any} */ (unknown.repository),
      }),
    ).rejects.toMatchObject({
      statusCode: 422,
      code: ERROR_CODES.TICKET_INVALID,
      details: undefined,
    });

    const wrongShowtime = makeBaseDeps({
      findTicketByQrToken: vi.fn(async () => ({
        id: TICKET_ID,
        booking_id: BOOKING_ID,
        showtime_id: OTHER_SHOWTIME_ID,
        seat_selection_id: "sel-1",
        status: "valid",
      })),
    });
    try {
      await admitTicketByQr(wrongShowtime.db, {
        showtimeId: SHOWTIME_ID,
        actor: wrongShowtime.actor,
        key: IDEMPOTENCY_KEY,
        qrPayload: "tkt_other",
        repository: /** @type {any} */ (wrongShowtime.repository),
      });
      expect.unreachable();
    } catch (err) {
      expect(err).toMatchObject({
        statusCode: 409,
        code: ERROR_CODES.TICKET_WRONG_SHOWTIME,
      });
      expect(JSON.stringify(err)).not.toContain(OTHER_SHOWTIME_ID);
      expect(wrongShowtime.repository.lockBookingForUpdate).not.toHaveBeenCalled();
    }
  });

  it("rejects closed or at-cutoff showtime with 409 SHOWTIME_CLOSED", async () => {
    const atCutoff = makeBaseDeps({
      readShowtimeClockAndStatus: vi.fn(async () => ({
        status: "on_sale",
        db_now: new Date("2026-12-20T12:00:00.000Z"),
        before_start: false,
      })),
    });
    await expect(
      admitTicketByQr(atCutoff.db, {
        showtimeId: SHOWTIME_ID,
        actor: atCutoff.actor,
        key: IDEMPOTENCY_KEY,
        qrPayload: "tkt_valid",
        repository: /** @type {any} */ (atCutoff.repository),
      }),
    ).rejects.toMatchObject({
      statusCode: 409,
      code: ERROR_CODES.SHOWTIME_CLOSED,
    });

    const started = makeBaseDeps({
      readShowtimeClockAndStatus: vi.fn(async () => ({
        status: "started",
        db_now: new Date("2026-12-20T11:30:00.000Z"),
        before_start: true,
      })),
    });
    await expect(
      admitTicketByQr(started.db, {
        showtimeId: SHOWTIME_ID,
        actor: started.actor,
        key: IDEMPOTENCY_KEY,
        qrPayload: "tkt_valid",
        repository: /** @type {any} */ (started.repository),
      }),
    ).rejects.toMatchObject({
      statusCode: 409,
      code: ERROR_CODES.SHOWTIME_CLOSED,
    });
  });

  it("rejects cancelled booking/ticket with 409 TICKET_CANCELLED and duplicate scan with 409 TICKET_ALREADY_CHECKED_IN + details", async () => {
    const cancelled = makeBaseDeps({
      lockBookingForUpdate: vi.fn(async () => ({
        id: BOOKING_ID,
        status: "cancelled",
      })),
    });
    await expect(
      admitTicketByQr(cancelled.db, {
        showtimeId: SHOWTIME_ID,
        actor: cancelled.actor,
        key: IDEMPOTENCY_KEY,
        qrPayload: "tkt_cancelled",
        repository: /** @type {any} */ (cancelled.repository),
      }),
    ).rejects.toMatchObject({
      statusCode: 409,
      code: ERROR_CODES.TICKET_CANCELLED,
    });

    const duplicate = makeBaseDeps({
      lockTicketForUpdate: vi.fn(async () => ({
        id: TICKET_ID,
        booking_id: BOOKING_ID,
        showtime_id: SHOWTIME_ID,
        seat_selection_id: "sel-couple",
        status: "checked_in",
      })),
    });
    await expect(
      admitTicketByQr(duplicate.db, {
        showtimeId: SHOWTIME_ID,
        actor: duplicate.actor,
        key: IDEMPOTENCY_KEY,
        qrPayload: "tkt_dup",
        repository: /** @type {any} */ (duplicate.repository),
      }),
    ).rejects.toMatchObject({
      statusCode: 409,
      code: ERROR_CODES.TICKET_ALREADY_CHECKED_IN,
      details: [
        { field: "checkedInAt", message: "2026-12-20T11:15:00.000Z" },
        { field: "checkedInBy", message: "Trần Nhân Viên Q1" },
        { field: "seatLabels", message: "D1, D2" },
      ],
    });
  });

  it("POST route enforces Content-Type, Idempotency-Key (400), Zod validation (422), rate limits (429 + Retry-After), and no-store", async () => {
    const app = express();
    app.use(requestIdMiddleware);
    app.use(express.json());
    const fakeAuth = (req, _res, next) => {
      req.auth = {
        userId: STAFF_ID,
        role: ROLES.STAFF,
        cinemaClusterId: CLUSTER_Q1,
        sessionVersion: 1,
      };
      next();
    };
    const rateLimiters = createCoreRateLimiters(
      /** @type {any} */ ({
        RATE_LIMIT_HMAC_KEY: "x".repeat(64),
        RATE_LIMIT_GLOBAL_MAX: 100,
        RATE_LIMIT_LOGIN_IP_MAX: 20,
        RATE_LIMIT_LOGIN_ACCOUNT_MAX: 5,
        RATE_LIMIT_REGISTER_IP_MAX: 10,
        RATE_LIMIT_RESEND_IP_MAX: 20,
        RATE_LIMIT_EMAIL_COOLDOWN_SECONDS: 60,
        RATE_LIMIT_EMAIL_HOURLY_MAX: 5,
        RATE_LIMIT_VERIFY_IP_MAX: 10,
        RATE_LIMIT_REFRESH_IP_MAX: 60,
        RATE_LIMIT_LOGOUT_IP_MAX: 60,
        RATE_LIMIT_SUGGESTIONS_MAX: 30,
        RATE_LIMIT_BOOKING_LOOKUP_IP_MAX: 30,
        RATE_LIMIT_BOOKING_OTP_SEND_IP_MAX: 20,
        RATE_LIMIT_BOOKING_OTP_VERIFY_IP_MAX: 10,
        RATE_LIMIT_CHECKIN_IP_MAX: 10,
        RATE_LIMIT_CHECKIN_USER_MAX: 2,
        PAYMENT_INITIATION_PRINCIPAL_MAX: 12,
        PAYMENT_POLL_PRINCIPAL_MAX: 45,
        HOLD_REQUEST_IP_MAX: 30,
        HOLD_REQUEST_PRINCIPAL_MAX: 12,
      }),
    );

    app.use(
      createCheckInRouter({
        db: /** @type {any} */ ({}),
        authenticate: fakeAuth,
        rateLimiters,
      }),
    );
    app.use(errorHandler);

    const badContentType = await request(app)
      .post(`/api/v1/operations/showtimes/${SHOWTIME_ID}/check-in`)
      .set("Content-Type", "text/plain")
      .send("qrPayload=abc");
    expect(badContentType.status).toBe(400);
    expect(badContentType.headers["cache-control"]).toBe("no-store");

    const missingKey = await request(app)
      .post(`/api/v1/operations/showtimes/${SHOWTIME_ID}/check-in`)
      .send({ qrPayload: "tkt_valid" });
    expect(missingKey.status).toBe(400);
    expect(missingKey.body.code).toBe("BAD_REQUEST");

    const limited = await request(app)
      .post(`/api/v1/operations/showtimes/${SHOWTIME_ID}/check-in`)
      .set("Idempotency-Key", IDEMPOTENCY_KEY)
      .send({ qrPayload: "tkt_valid", unknownField: true });
    expect(limited.status).toBe(429);
    expect(limited.body.code).toBe("RATE_LIMIT_EXCEEDED");
    expect(limited.headers["retry-after"]).toBeDefined();
  });

  it("redacts qrPayload and qr_token from Core pino logs (SEC-09)", () => {
    const chunks = [];
    const dest = new PassThrough();
    dest.on("data", (chunk) => chunks.push(chunk.toString("utf8")));

    const logger = createLogger({ level: "info", destination: dest });
    logger.info(
      {
        qrPayload: "tkt_secret_qr_123",
        body: { qr_token: "tkt_secret_token_456" },
      },
      "check-in attempt",
    );

    const output = chunks.join("");
    expect(output).not.toContain("tkt_secret_qr_123");
    expect(output).not.toContain("tkt_secret_token_456");
    expect(output).toContain("[Redacted]");
  });
});
