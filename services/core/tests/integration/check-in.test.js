import { generateKeyPairSync, randomUUID } from "node:crypto";
import { PassThrough } from "node:stream";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { checkInResponseSchema } from "@cinema-booking-system/shared/schemas";
import { createApp } from "../../src/app.js";
import { parseEnv } from "../../src/config/env.js";
import { createLogger } from "../../src/config/logger.js";
import { createDb } from "../../src/db/knex.js";
import { seed as seedUsers } from "../../src/db/seeds/01_roles_and_demo_users.js";
import { seed as seedCatalog } from "../../src/db/seeds/02_catalog.js";
import {
  DEMO_SHOWTIME_IDS,
  seed as seedVenues,
} from "../../src/db/seeds/03_venue_and_showtimes.js";
import {
  DEMO_CHECKIN_QR_TOKENS,
  DEMO_CHECKIN_SHOWTIME_IDS,
  seed as seedBookingsAndTickets,
} from "../../src/db/seeds/04_demo_bookings_and_tickets.js";
import { signAccessToken } from "../../src/services/access-token.js";
import { cancelBooking } from "../../src/services/booking-cancellation.js";

const { privateKey } = generateKeyPairSync("ed25519");
const TEST_ED25519_PRIVATE_KEY = privateKey
  .export({ type: "pkcs8", format: "der" })
  .toString("base64");

function createTestEnv(overrides = {}) {
  return parseEnv({
    ...process.env,
    NODE_ENV: "test",
    CORE_DATABASE_URL:
      process.env.CORE_DATABASE_URL ??
      "postgresql://postgres:postgres@127.0.0.1:5432/core_test",
    APP_ORIGIN: "http://localhost:3000",
    CORS_ALLOWED_ORIGINS: "http://localhost:3000,http://web:3000",
    TRUST_PROXY_HOPS: "1",
    COOKIE_SECURE: "false",
    DEMO_SEED_ENABLED: "true",
    LOG_LEVEL: "silent",
    JWT_ISSUER: "cinema-core",
    JWT_AUDIENCE: "cinema-web",
    JWT_ACCESS_TTL_SECONDS: "900",
    JWT_ACCESS_SECRET: "a".repeat(64),
    REFRESH_TOKEN_PEPPER: "b".repeat(64),
    RATE_LIMIT_HMAC_KEY: "c".repeat(64),
    OUTBOX_ENCRYPTION_KEY: `k1:${"d".repeat(64)}`,
    S2S_ED25519_PRIVATE_KEY: TEST_ED25519_PRIVATE_KEY,
    NOTIFICATION_SERVICE_URL: "http://notification:4002",
    NOTIFICATION_S2S_API_KEY: "4".repeat(32),
    CLOUDINARY_CLOUD_NAME: "cinema-test",
    RATE_LIMIT_CHECKIN_IP_MAX: "200",
    RATE_LIMIT_CHECKIN_USER_MAX: "200",
    ...overrides,
  });
}

describe("OPS-11 atomic QR ticket check-in integration", () => {
  /** @type {ReturnType<typeof createDb>} */
  let db;
  let config;
  /** @type {import("express").Express} */
  let app;
  let staffQ1;
  let managerQ1;
  let staffQ1Token;
  let managerQ1Token;
  let staffTdToken;
  let adminToken;
  let customerToken;
  let customerUser;

  async function createDisposableTicketFixture({
    showtimeId = DEMO_CHECKIN_SHOWTIME_IDS.Q1_ON_SALE,
    seatType = "regular",
    bookingStatus = "confirmed",
    ticketStatus = "valid",
  } = {}) {
    const bookingId = randomUUID();
    const paymentId = randomUUID();
    const selectionId = randomUUID();
    const ticketId = randomUUID();
    const qrToken = `tkt_it_${randomUUID().replace(/-/g, "")}`;
    const now = new Date();

    const showtime = await db("showtimes")
      .where({ id: showtimeId })
      .first("seat_map_version_id");
    const seatLabel = `T${randomUUID().slice(0, 5).toUpperCase()}`;
    const [seat] = await db("seats")
      .insert({
        seat_map_version_id: showtime.seat_map_version_id,
        row_label: "Z",
        seat_number: Math.floor(Math.random() * 100000) + 100,
        seat_label: seatLabel,
        segment_index: 0,
        segment_order: 0,
        grid_x: Math.floor(Math.random() * 100000) + 100,
        grid_y: 99,
        seat_type: seatType === "couple" ? "regular" : seatType,
        couple_group_key: null,
      })
      .returning("id");
    const [showtimeSeat] = await db("showtime_seats")
      .insert({
        showtime_id: showtimeId,
        seat_id: seat.id,
        status: bookingStatus === "confirmed" ? "booked" : "available",
        confirmed_booking_id: bookingStatus === "confirmed" ? bookingId : null,
      })
      .returning("id");
    await db("bookings").insert({
      id: bookingId,
      booking_code: `IT${randomUUID().slice(0, 10).toUpperCase()}`,
      showtime_id: showtimeId,
      user_id: customerUser.id,
      status: bookingStatus,
      is_locked: true,
      locked_at: now,
      confirmed_at: now,
      confirming_payment_id: paymentId,
      refund_status: bookingStatus === "cancelled" ? "required" : "none",
      cancellation_source: bookingStatus === "cancelled" ? "customer_owner" : null,
      cancelled_by_user_id: bookingStatus === "cancelled" ? customerUser.id : null,
      cancelled_at: bookingStatus === "cancelled" ? now : null,
      ticket_total_vnd: 90000,
      concession_total_vnd: 0,
      total_amount_vnd: 90000,
    });
    if (bookingStatus === "confirmed") {
      await db("booking_payments").insert({
        booking_id: bookingId,
        operation_id: randomUUID(),
        payment_id: paymentId,
        execution_mode: "simulated",
        amount_vnd: 90000,
        collected_amount_vnd: 90000,
        attempt_status: "succeeded",
        compensation_status: "none",
      });
    }
    await db("seat_selections").insert({
      id: selectionId,
      booking_id: bookingId,
      seat_type: "regular",
      unit_label: seatLabel,
      unit_price_vnd: 90000,
      is_active: true,
    });
    await db("seat_selection_items").insert({
      seat_selection_id: selectionId,
      showtime_seat_id: showtimeSeat.id,
    });
    await db("tickets").insert({
      id: ticketId,
      booking_id: bookingId,
      showtime_id: showtimeId,
      seat_selection_id: selectionId,
      qr_token: qrToken,
      status: ticketStatus,
      cancelled_at: ticketStatus === "cancelled" ? now : null,
    });

    return {
      bookingId,
      paymentId,
      selectionId,
      ticketId,
      qrToken,
      seatLabel,
      showtimeId,
      showtimeSeatId: showtimeSeat.id,
    };
  }

  beforeAll(async () => {
    config = createTestEnv();
    db = createDb(config.CORE_DATABASE_URL);
    await db.migrate.latest();

    const prevDemo = process.env.DEMO_SEED_ENABLED;
    process.env.DEMO_SEED_ENABLED = "true";
    try {
      await seedUsers(db);
      await seedCatalog(db);
      await seedVenues(db);
      await seedBookingsAndTickets(db);
    } finally {
      if (prevDemo === undefined) delete process.env.DEMO_SEED_ENABLED;
      else process.env.DEMO_SEED_ENABLED = prevDemo;
    }

    app = createApp({
      config,
      db,
      logger: createLogger({ level: "silent" }),
    });

    const users = await db("users")
      .whereIn("email", [
        "staff.q1@cinema.local",
        "manager.q1@cinema.local",
        "staff.td@cinema.local",
        "admin@cinema.local",
        "customer@cinema.local",
      ])
      .select("id", "role_code", "cinema_cluster_id", "session_version");
    const byEmail = Object.fromEntries(users.map((u) => [u.email, u]));

    staffQ1 = byEmail["staff.q1@cinema.local"];
    managerQ1 = byEmail["manager.q1@cinema.local"];
    customerUser = byEmail["customer@cinema.local"];

    staffQ1Token = await signAccessToken({ user: staffQ1, config });
    managerQ1Token = await signAccessToken({ user: managerQ1, config });
    staffTdToken = await signAccessToken({ user: byEmail["staff.td@cinema.local"], config });
    adminToken = await signAccessToken({ user: byEmail["admin@cinema.local"], config });
    customerToken = await signAccessToken({ user: customerUser, config });
  });

  afterAll(async () => {
    await db?.destroy();
  });

  it("admits Regular, VIP, and Couple tickets once, preserves confirmed booking/booked seats, and rejects duplicate scans", async () => {
    const showtimeId = DEMO_CHECKIN_SHOWTIME_IDS.Q1_ON_SALE;

    const regularRes = await request(app)
      .post(`/api/v1/operations/showtimes/${showtimeId}/check-in`)
      .set("Authorization", `Bearer ${staffQ1Token}`)
      .set("Idempotency-Key", randomUUID())
      .send({ qrPayload: DEMO_CHECKIN_QR_TOKENS.Q1_REGULAR_VALID });
    expect(regularRes.status).toBe(200);
    expect(regularRes.headers["cache-control"]).toBe("no-store");
    const regularBody = checkInResponseSchema.parse(regularRes.body);
    expect(regularBody).toMatchObject({
      seatLabels: ["B1"],
      seatType: "regular",
      status: "checked_in",
      replayed: false,
      checkedInBy: { id: staffQ1.id },
    });

    const coupleKey = randomUUID();
    const coupleRes = await request(app)
      .post(`/api/v1/operations/showtimes/${showtimeId}/check-in`)
      .set("Authorization", `Bearer ${managerQ1Token}`)
      .set("Idempotency-Key", coupleKey)
      .send({ qrPayload: DEMO_CHECKIN_QR_TOKENS.Q1_COUPLE_VALID });
    expect(coupleRes.status).toBe(200);
    expect(coupleRes.body).toMatchObject({
      seatLabels: ["D1", "D2"],
      seatType: "couple",
      status: "checked_in",
      replayed: false,
      checkedInBy: { id: managerQ1.id },
    });

    // Booking stays confirmed and seats remain booked
    const booking = await db("bookings").where({ id: coupleRes.body.bookingId }).first();
    expect(booking.status).toBe("confirmed");
    const bookedSeats = await db("showtime_seats")
      .where({ confirmed_booking_id: booking.id })
      .select("status");
    expect(bookedSeats.every((s) => s.status === "booked")).toBe(true);

    // Same Idempotency-Key + same qrPayload -> safe 200 replay without second check_ins row
    const replayRes = await request(app)
      .post(`/api/v1/operations/showtimes/${showtimeId}/check-in`)
      .set("Authorization", `Bearer ${managerQ1Token}`)
      .set("Idempotency-Key", coupleKey)
      .send({ qrPayload: DEMO_CHECKIN_QR_TOKENS.Q1_COUPLE_VALID });
    expect(replayRes.status).toBe(200);
    expect(replayRes.body.replayed).toBe(true);
    expect(replayRes.body.checkedInAt).toBe(coupleRes.body.checkedInAt);
    const checkInRows = await db("check_ins").where({ ticket_id: coupleRes.body.ticketId });
    expect(checkInRows).toHaveLength(1);

    // Same Idempotency-Key + different qrPayload -> 409 IDEMPOTENCY_CONFLICT
    const conflictKeyRes = await request(app)
      .post(`/api/v1/operations/showtimes/${showtimeId}/check-in`)
      .set("Authorization", `Bearer ${managerQ1Token}`)
      .set("Idempotency-Key", coupleKey)
      .send({ qrPayload: DEMO_CHECKIN_QR_TOKENS.Q1_VIP_VALID });
    expect(conflictKeyRes.status).toBe(409);
    expect(conflictKeyRes.body.code).toBe("IDEMPOTENCY_CONFLICT");

    // Duplicate scan with fresh Idempotency-Key -> 409 TICKET_ALREADY_CHECKED_IN
    const dupRes = await request(app)
      .post(`/api/v1/operations/showtimes/${showtimeId}/check-in`)
      .set("Authorization", `Bearer ${staffQ1Token}`)
      .set("Idempotency-Key", randomUUID())
      .send({ qrPayload: DEMO_CHECKIN_QR_TOKENS.Q1_COUPLE_VALID });
    expect(dupRes.status).toBe(409);
    expect(dupRes.body.code).toBe("TICKET_ALREADY_CHECKED_IN");
  });

  it("rejects invalid QR, wrong showtime, cancelled ticket, cutoff/started showtime, bad key/body, roles, and cross-cluster", async () => {
    const showtimeId = DEMO_CHECKIN_SHOWTIME_IDS.Q1_ON_SALE;

    const invalidQr = await request(app)
      .post(`/api/v1/operations/showtimes/${showtimeId}/check-in`)
      .set("Authorization", `Bearer ${staffQ1Token}`)
      .set("Idempotency-Key", randomUUID())
      .send({ qrPayload: "tkt_nonexistent_qr" });
    expect(invalidQr.status).toBe(422);
    expect(invalidQr.body.code).toBe("TICKET_INVALID");

    const wrongShowtime = await request(app)
      .post(`/api/v1/operations/showtimes/${showtimeId}/check-in`)
      .set("Authorization", `Bearer ${staffQ1Token}`)
      .set("Idempotency-Key", randomUUID())
      .send({ qrPayload: DEMO_CHECKIN_QR_TOKENS.Q1_OTHER_SHOWTIME });
    expect(wrongShowtime.status).toBe(409);
    expect(wrongShowtime.body.code).toBe("TICKET_WRONG_SHOWTIME");
    expect(JSON.stringify(wrongShowtime.body)).not.toContain(
      DEMO_CHECKIN_SHOWTIME_IDS.Q1_OTHER_ON_SALE,
    );

    const cancelled = await request(app)
      .post(`/api/v1/operations/showtimes/${showtimeId}/check-in`)
      .set("Authorization", `Bearer ${staffQ1Token}`)
      .set("Idempotency-Key", randomUUID())
      .send({ qrPayload: DEMO_CHECKIN_QR_TOKENS.Q1_REGULAR_CANCELLED });
    expect(cancelled.status).toBe(409);
    expect(cancelled.body.code).toBe("TICKET_CANCELLED");

    const pastCutoff = await request(app)
      .post(`/api/v1/operations/showtimes/${DEMO_CHECKIN_SHOWTIME_IDS.Q1_PAST_CUTOFF}/check-in`)
      .set("Authorization", `Bearer ${staffQ1Token}`)
      .set("Idempotency-Key", randomUUID())
      .send({ qrPayload: DEMO_CHECKIN_QR_TOKENS.Q1_PAST_CUTOFF });
    expect(pastCutoff.status).toBe(409);
    expect(pastCutoff.body.code).toBe("SHOWTIME_CLOSED");

    const startedRes = await request(app)
      .post(`/api/v1/operations/showtimes/${DEMO_SHOWTIME_IDS[5]}/check-in`)
      .set("Authorization", `Bearer ${staffQ1Token}`)
      .set("Idempotency-Key", randomUUID())
      .send({ qrPayload: DEMO_CHECKIN_QR_TOKENS.Q1_VIP_VALID });
    expect(startedRes.status).toBe(409);
    expect(startedRes.body.code).toBe("TICKET_WRONG_SHOWTIME");

    const badKey = await request(app)
      .post(`/api/v1/operations/showtimes/${showtimeId}/check-in`)
      .set("Authorization", `Bearer ${staffQ1Token}`)
      .set("Idempotency-Key", "short")
      .send({ qrPayload: DEMO_CHECKIN_QR_TOKENS.Q1_VIP_VALID });
    expect(badKey.status).toBe(400);
    expect(badKey.body.code).toBe("BAD_REQUEST");

    const badBody = await request(app)
      .post(`/api/v1/operations/showtimes/${showtimeId}/check-in`)
      .set("Authorization", `Bearer ${staffQ1Token}`)
      .set("Idempotency-Key", randomUUID())
      .send({ qrPayload: "   ", extra: 1 });
    expect(badBody.status).toBe(422);
    expect(badBody.body.code).toBe("VALIDATION_ERROR");

    const guestRes = await request(app)
      .post(`/api/v1/operations/showtimes/${showtimeId}/check-in`)
      .set("Idempotency-Key", randomUUID())
      .send({ qrPayload: DEMO_CHECKIN_QR_TOKENS.Q1_VIP_VALID });
    expect(guestRes.status).toBe(401);

    for (const token of [adminToken, customerToken]) {
      const forbiddenRes = await request(app)
        .post(`/api/v1/operations/showtimes/${showtimeId}/check-in`)
        .set("Authorization", `Bearer ${token}`)
        .set("Idempotency-Key", randomUUID())
        .send({ qrPayload: DEMO_CHECKIN_QR_TOKENS.Q1_VIP_VALID });
      expect(forbiddenRes.status).toBe(403);
    }

    const crossClusterRes = await request(app)
      .post(`/api/v1/operations/showtimes/${DEMO_CHECKIN_SHOWTIME_IDS.TD_ON_SALE}/check-in`)
      .set("Authorization", `Bearer ${staffQ1Token}`)
      .set("Idempotency-Key", randomUUID())
      .send({ qrPayload: DEMO_CHECKIN_QR_TOKENS.TD_REGULAR_VALID });
    expect(crossClusterRes.status).toBe(404);
    expect(crossClusterRes.body.code).toBe("RESOURCE_NOT_FOUND");
  });

  it("serializes concurrent duplicate check-in scans so exactly 1 succeeds and 1 returns 409", async () => {
    const fixture = await createDisposableTicketFixture();

    const [resA, resB] = await Promise.all([
      request(app)
        .post(`/api/v1/operations/showtimes/${fixture.showtimeId}/check-in`)
        .set("Authorization", `Bearer ${staffQ1Token}`)
        .set("Idempotency-Key", randomUUID())
        .send({ qrPayload: fixture.qrToken }),
      request(app)
        .post(`/api/v1/operations/showtimes/${fixture.showtimeId}/check-in`)
        .set("Authorization", `Bearer ${managerQ1Token}`)
        .set("Idempotency-Key", randomUUID())
        .send({ qrPayload: fixture.qrToken }),
    ]);

    const statuses = [resA.status, resB.status].sort();
    expect(statuses).toEqual([200, 409]);
    const loser = resA.status === 409 ? resA : resB;
    expect(loser.body.code).toBe("TICKET_ALREADY_CHECKED_IN");

    const rows = await db("check_ins").where({ ticket_id: fixture.ticketId });
    expect(rows).toHaveLength(1);
  });

  it("serializes concurrent check-in vs self-service and Admin cancellations without deadlock", async () => {
    const fixture1 = await createDisposableTicketFixture();
    const [checkIn1, cancel1] = await Promise.all([
      request(app)
        .post(`/api/v1/operations/showtimes/${fixture1.showtimeId}/check-in`)
        .set("Authorization", `Bearer ${staffQ1Token}`)
        .set("Idempotency-Key", randomUUID())
        .send({ qrPayload: fixture1.qrToken }),
      cancelBooking(db, {
        bookingId: fixture1.bookingId,
        actor: { userId: customerUser.id },
        key: randomUUID(),
        body: { confirm: true },
        requestId: randomUUID(),
      }).catch((err) => err),
    ]);

    if (checkIn1.status === 200) {
      expect(cancel1.statusCode).toBe(409);
      expect(cancel1.code).toBe("CONFLICT");
    } else {
      expect(checkIn1.status).toBe(409);
      expect(checkIn1.body.code).toBe("TICKET_CANCELLED");
      expect(cancel1.status).toBe("cancelled");
    }

    const fixture2 = await createDisposableTicketFixture();
    const [checkIn2, cancel2] = await Promise.all([
      request(app)
        .post(`/api/v1/operations/showtimes/${fixture2.showtimeId}/check-in`)
        .set("Authorization", `Bearer ${staffQ1Token}`)
        .set("Idempotency-Key", randomUUID())
        .send({ qrPayload: fixture2.qrToken }),
      request(app)
        .post(`/api/v1/operations/bookings/${fixture2.bookingId}/cancel`)
        .set("Authorization", `Bearer ${adminToken}`)
        .set("Idempotency-Key", randomUUID())
        .send({ reason: "Concurrent Admin cancel" }),
    ]);

    expect([checkIn2.status, cancel2.status].sort()).toEqual([200, 409]);
  });

  it("enforces check-in rate limits (429 + Retry-After) and omits qrPayload from logs", async () => {
    const chunks = [];
    const dest = new PassThrough();
    dest.on("data", (c) => chunks.push(c.toString("utf8")));
    const limitedEnv = createTestEnv({
      RATE_LIMIT_CHECKIN_IP_MAX: "10",
      RATE_LIMIT_CHECKIN_USER_MAX: "2",
    });
    const limitedApp = createApp({
      config: limitedEnv,
      db,
      logger: createLogger({ level: "info", destination: dest }),
    });

    const showtimeId = DEMO_CHECKIN_SHOWTIME_IDS.TD_ON_SALE;
    for (let i = 0; i < 2; i += 1) {
      await request(limitedApp)
        .post(`/api/v1/operations/showtimes/${showtimeId}/check-in`)
        .set("Authorization", `Bearer ${staffTdToken}`)
        .set("Idempotency-Key", randomUUID())
        .send({ qrPayload: "tkt_log_secret_probe" });
    }
    const throttled = await request(limitedApp)
      .post(`/api/v1/operations/showtimes/${showtimeId}/check-in`)
      .set("Authorization", `Bearer ${staffTdToken}`)
      .set("Idempotency-Key", randomUUID())
      .send({ qrPayload: "tkt_log_secret_probe" });
    expect(throttled.status).toBe(429);
    expect(throttled.body.code).toBe("RATE_LIMIT_EXCEEDED");
    expect(throttled.headers["retry-after"]).toBeDefined();

    expect(chunks.join("")).not.toContain("tkt_log_secret_probe");
  });
});
