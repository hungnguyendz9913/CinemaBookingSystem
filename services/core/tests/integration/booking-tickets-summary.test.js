import {
  createHash,
  createHmac,
  generateKeyPairSync,
  randomBytes,
  randomUUID,
} from "node:crypto";
import knex from "knex";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { SignJWT } from "jose";
import { S2S_CONTRACTS } from "@cinema-booking-system/shared/contracts";
import { createKnexConfig } from "../../knexfile.js";
import { createApp } from "../../src/app.js";
import { parseEnv } from "../../src/config/env.js";
import { createLogger } from "../../src/config/logger.js";
import { signAccessToken } from "../../src/services/access-token.js";
import { sha256Hex } from "../../src/services/payload-crypto.js";

const schema = "core_bkg04_tkt_" + randomUUID().replaceAll("-", "");
const db = knex({ ...createKnexConfig(), searchPath: [schema, "public"] });
const paymentEventKey = generateKeyPairSync("ed25519");
const resultApiKey = "test-core-bkg04-api-key";
const resultHmac = "test-core-bkg04-hmac-key";

const config = parseEnv({
  NODE_ENV: "test",
  CORE_DATABASE_URL: process.env.CORE_DATABASE_URL,
  APP_ORIGIN: "http://localhost:3000",
  CORS_ALLOWED_ORIGINS: "http://localhost:3000",
  JWT_ACCESS_SECRET: "1".repeat(48),
  REFRESH_TOKEN_PEPPER: "2".repeat(48),
  RATE_LIMIT_HMAC_KEY: "3".repeat(48),
  OUTBOX_ENCRYPTION_KEY: `k1:${"ef".repeat(32)}`,
  S2S_ED25519_PRIVATE_KEY: generateKeyPairSync("ed25519")
    .privateKey.export({ type: "pkcs8", format: "der" })
    .toString("base64"),
  NOTIFICATION_SERVICE_URL: "http://notification:4002",
  NOTIFICATION_S2S_API_KEY: "4".repeat(32),
  PAYMENT_EVENTS_API_KEY_HASH: createHash("sha256")
    .update(resultApiKey)
    .digest("hex"),
  PAYMENT_EVENTS_PUBLIC_KEY: paymentEventKey.publicKey
    .export({ type: "spki", format: "der" })
    .toString("base64"),
  PAYMENT_WEBHOOK_HMAC_SECRET: resultHmac,
});

const logger = createLogger({ level: "silent" });
const user = {
  id: randomUUID(),
  email: "bkg04-owner@example.test",
  full_name: "Trần Thị B",
  role_code: "customer",
  session_version: 1,
  email_verified_at: new Date(),
};

const cinemaId = randomUUID();
const roomId = randomUUID();
const movieId = randomUUID();
const seatMapId = randomUUID();
const layoutId = randomUUID();
const seatRegId = randomUUID();
const seatCouple1Id = randomUUID();
const seatCouple2Id = randomUUID();

beforeAll(async () => {
  await db.schema.createSchema(schema);
  await db.migrate.latest();
  await db("roles").insert({ code: "customer", name: "Customer" });
  await db("users").insert(user);
  await db("cinema_clusters").insert({
    id: cinemaId,
    name: "Riverside Cinema",
    location: "Quận 7",
  });
  await db("screening_rooms").insert({
    id: roomId,
    cinema_cluster_id: cinemaId,
    name: "Phòng 2",
  });
  await db("movies").insert({
    id: movieId,
    title: "Biển Đêm",
    description: "Phim tâm lý",
    duration_minutes: 100,
  });
  await db("seat_maps").insert({ id: seatMapId, screening_room_id: roomId });
  await db("seat_map_versions").insert({
    id: layoutId,
    seat_map_id: seatMapId,
    version_number: 1,
    is_current: true,
  });
  await db("seats").insert([
    {
      id: seatRegId,
      seat_map_version_id: layoutId,
      row_label: "A",
      seat_number: 1,
      seat_label: "A1",
      segment_index: 0,
      segment_order: 0,
      grid_x: 0,
      grid_y: 0,
      seat_type: "regular",
    },
    {
      id: seatCouple1Id,
      seat_map_version_id: layoutId,
      row_label: "H",
      seat_number: 1,
      seat_label: "H1",
      segment_index: 0,
      segment_order: 0,
      grid_x: 0,
      grid_y: 4,
      seat_type: "couple",
      couple_group_key: "H-1-2",
    },
    {
      id: seatCouple2Id,
      seat_map_version_id: layoutId,
      row_label: "H",
      seat_number: 2,
      seat_label: "H2",
      segment_index: 0,
      segment_order: 1,
      grid_x: 1,
      grid_y: 4,
      seat_type: "couple",
      couple_group_key: "H-1-2",
    },
  ]);
});

afterAll(async () => {
  try {
    await db.schema.dropSchemaIfExists(schema, true);
  } finally {
    await db.destroy();
  }
});

async function createBookingFixture({ guest = false, status = "pending" } = {}) {
  const bookingId = randomUUID();
  const showtimeId = randomUUID();
  const holdId = randomUUID();
  const guestToken = guest ? randomBytes(32).toString("base64url") : null;
  const offset =
    Number((await db("showtimes").count("* as count").first()).count) + 1;
  const start = new Date(Date.now() + offset * 86_400_000);
  const expiresAt = new Date(Date.now() + 600_000);

  await db("showtimes").insert({
    id: showtimeId,
    movie_id: movieId,
    screening_room_id: roomId,
    seat_map_version_id: layoutId,
    scheduled_start: start,
    scheduled_end: new Date(+start + 100 * 60_000),
    format: "2d",
    status: "on_sale",
    created_by: user.id,
  });

  const bookingCode = `BK${bookingId.replaceAll("-", "").slice(0, 10).toUpperCase()}`;
  await db("bookings").insert({
    id: bookingId,
    showtime_id: showtimeId,
    booking_code: bookingCode,
    user_id: guest ? null : user.id,
    checkout_token_hash: guestToken ? sha256Hex(guestToken) : null,
    contact_name: "Trần Thị B",
    contact_email: "b@example.test",
    status,
    expired_at: status === "expired" ? new Date() : null,
    is_locked: true,
    locked_at: new Date(),
    ticket_total_vnd: 290000,
    total_amount_vnd: 290000,
  });

  if (guestToken) {
    await db("guest_checkout_sessions").insert({
      token_hash: sha256Hex(guestToken),
      bootstrap_expires_at: new Date(0),
    });
    await db("guest_checkout_grants").insert({
      token_hash: sha256Hex(guestToken),
      booking_id: bookingId,
      expires_at: new Date(Date.now() + 1_800_000),
    });
  }

  await db("seat_reservations").insert({
    id: holdId,
    booking_id: bookingId,
    showtime_id: showtimeId,
    status: status === "expired" ? "expired" : "active",
    expires_at: expiresAt,
    closed_at: status === "expired" ? new Date() : null,
  });

  const ssReg = randomUUID();
  const ssC1 = randomUUID();
  const ssC2 = randomUUID();
  const ssRows = [
    { id: ssReg, seat_id: seatRegId },
    { id: ssC1, seat_id: seatCouple1Id },
    { id: ssC2, seat_id: seatCouple2Id },
  ];
  await db("showtime_seats").insert(
    ssRows.map((item) => ({
      id: item.id,
      showtime_id: showtimeId,
      seat_id: item.seat_id,
      status: status === "expired" ? "available" : "held",
      active_reservation_id: status === "expired" ? null : holdId,
    })),
  );
  await db("seat_reservation_items").insert(
    ssRows.map((item) => ({
      seat_reservation_id: holdId,
      showtime_seat_id: item.id,
    })),
  );

  const selReg = randomUUID();
  const selCouple = randomUUID();
  await db("seat_selections").insert([
    {
      id: selReg,
      booking_id: bookingId,
      seat_type: "regular",
      unit_label: "A1",
      unit_price_vnd: 90000,
    },
    {
      id: selCouple,
      booking_id: bookingId,
      seat_type: "couple",
      unit_label: "H1-H2",
      unit_price_vnd: 200000,
    },
  ]);
  await db("seat_selection_items").insert([
    { seat_selection_id: selReg, showtime_seat_id: ssReg },
    { seat_selection_id: selCouple, showtime_seat_id: ssC1 },
    { seat_selection_id: selCouple, showtime_seat_id: ssC2 },
  ]);

  const lockKey = randomUUID();
  await db("checkout_confirmations").insert({
    booking_id: bookingId,
    key: lockKey,
    expected_version: lockKey,
    review_version: lockKey,
    result: JSON.stringify({
      id: bookingId,
      status: "pending",
      seatLabels: ["A1", "H1", "H2"],
      contact: { fullName: "Trần Thị B", email: "b@example.test", phone: null },
      concessions: [],
      checkoutLocked: true,
      reviewStatus: "locked",
      quote: {
        reviewVersion: lockKey,
        seatSubtotalVnd: 290000,
        concessionSubtotalVnd: 0,
        totalVnd: 290000,
        seats: [],
        concessions: [],
      },
      unavailableComboIds: [],
      allowedPaymentModes: ["simulated"],
      latestAttempt: null,
      canStartNewAttempt: true,
      compensations: [],
      tickets: { available: false, count: 0, emailStatus: "not_queued" },
      showtime: {
        id: showtimeId,
        movieId,
        movieTitle: "Biển Đêm",
        cinema: { id: cinemaId, name: "Riverside Cinema" },
        roomName: "Phòng 2",
        scheduledStart: start.toISOString(),
        format: "2d",
        bookable: true,
      },
    }),
    expires_at: new Date(Date.now() + 3_600_000),
  });

  const headers = guestToken
    ? { Cookie: `guest_checkout=${guestToken}`, Origin: config.APP_ORIGIN }
    : { Authorization: `Bearer ${await signAccessToken({ config, user })}` };

  return { bookingId, bookingCode, showtimeId, headers };
}

async function confirmBooking(client, fixture) {
  const { body: attempt } = await client
    .post(`/api/v1/bookings/${fixture.bookingId}/payment-attempts`)
    .set(fixture.headers)
    .set("Idempotency-Key", randomUUID())
    .send({ mode: "simulated" })
    .expect(202);
  const job = await db("core_outbox_events")
    .where({ aggregate_id: attempt.id, target_service: "payment" })
    .first();

  const event = {
    type: "payment_attempt_result",
    eventId: randomUUID(),
    occurredAt: new Date().toISOString(),
    bookingId: fixture.bookingId,
    operationId: job.operation_id,
    paymentId: randomUUID(),
    outcome: "succeeded",
    amountCollectedVnd: 290000,
    evidenceSource: "simulated",
  };
  const now = Math.floor(Date.now() / 1000);
  const payload = JSON.stringify(event);
  const proof = createHmac("sha256", resultHmac)
    .update(`${now}\n${event.eventId}\n`)
    .update(payload)
    .digest("hex");
  const token = await new SignJWT({ scope: "payment-events:write" })
    .setProtectedHeader({ alg: "EdDSA" })
    .setIssuer("payment-service")
    .setAudience("core-service")
    .setIssuedAt(now)
    .setExpirationTime(now + 60)
    .sign(paymentEventKey.privateKey);

  await client
    .post("/api/v1/internal/payment-events")
    .type("json")
    .set("Authorization", `Bearer ${token}`)
    .set("X-API-Key", resultApiKey)
    .set("X-Request-Id", randomUUID())
    .set("X-Timestamp", String(now))
    .set("X-Event-Id", event.eventId)
    .set("X-Signature", `sha256=${proof}`)
    .send(payload)
    .expect(204);

  return db("core_outbox_events")
    .where({
      aggregate_id: fixture.bookingId,
      target_service: "notification",
      event_type: S2S_CONTRACTS.TICKET_E_TICKETS_EVENT_TYPE,
    })
    .first();
}

describe("Core BKG-04 TicketSummary projection and post-commit S2S-07 lookup", () => {
  it("returns unissued tickets and skips S2S-07 for pending and expired bookings", async () => {
    const lookupDeliveryStatus = vi.fn();
    const client = request(
      createApp({
        db,
        config,
        logger,
        notificationClient: { lookupDeliveryStatus },
      }),
    );

    const pending = await createBookingFixture({ status: "pending" });
    const pendingRes = await client
      .get(`/api/v1/bookings/${pending.bookingId}`)
      .set(pending.headers)
      .expect(200);
    expect(pendingRes.body.tickets).toEqual({
      available: false,
      count: 0,
      emailStatus: "not_queued",
    });

    const expired = await createBookingFixture({ status: "expired" });
    const expiredRes = await client
      .get(`/api/v1/bookings/${expired.bookingId}`)
      .set(expired.headers)
      .expect(200);
    expect(expiredRes.body.tickets).toEqual({
      available: false,
      count: 0,
      emailStatus: "not_queued",
    });

    expect(lookupDeliveryStatus).not.toHaveBeenCalled();
  });

  it("projects issued ticket count (Couple = 1) and outbox pending/failed_terminal without leaking QR or bookingCode", async () => {
    const lookupDeliveryStatus = vi.fn();
    const client = request(
      createApp({
        db,
        config,
        logger,
        notificationClient: { lookupDeliveryStatus },
      }),
    );
    const fixture = await createBookingFixture({ guest: true });
    const outbox = await confirmBooking(client, fixture);

    // Outbox still pending -> emailStatus = queued, zero S2S-07 calls
    const pendingEmailRes = await client
      .get(`/api/v1/bookings/${fixture.bookingId}`)
      .set(fixture.headers)
      .expect(200);
    expect(pendingEmailRes.body.status).toBe("confirmed");
    expect(pendingEmailRes.body.tickets).toEqual({
      available: true,
      count: 2,
      emailStatus: "queued",
    });
    expect(lookupDeliveryStatus).not.toHaveBeenCalled();

    // Ensure no QR tokens or bookingCode leak in BKG-04 JSON
    const serialized = JSON.stringify(pendingEmailRes.body);
    expect(serialized).not.toContain("tkt_");
    expect(serialized).not.toContain("qrPayload");
    expect(serialized).not.toContain(fixture.bookingCode);

    // Outbox failed_terminal -> emailStatus = failed, zero S2S-07 calls
    await db("core_outbox_events")
      .where({ id: outbox.id })
      .update({ status: "failed_terminal", last_error: "http_422" });
    const failedEmailRes = await client
      .get(`/api/v1/bookings/${fixture.bookingId}`)
      .set(fixture.headers)
      .expect(200);
    expect(failedEmailRes.body.tickets).toEqual({
      available: true,
      count: 2,
      emailStatus: "failed",
    });
    expect(lookupDeliveryStatus).not.toHaveBeenCalled();
  });

  it("queries S2S-07 post-commit when outbox is delivered and maps queued/retrying/sent/failed_terminal/error accurately", async () => {
    const lookupDeliveryStatus = vi.fn();
    const client = request(
      createApp({
        db,
        config,
        logger,
        notificationClient: { lookupDeliveryStatus },
      }),
    );
    const fixture = await createBookingFixture({ guest: false });
    const outbox = await confirmBooking(client, fixture);
    await db("core_outbox_events")
      .where({ id: outbox.id })
      .update({ status: "delivered" });

    const cases = [
      [
        {
          kind: "found",
          value: {
            deliveryId: outbox.operation_id,
            status: "queued",
            sentAt: null,
          },
        },
        "queued",
      ],
      [
        {
          kind: "found",
          value: {
            deliveryId: outbox.operation_id,
            status: "retrying",
            sentAt: null,
          },
        },
        "queued",
      ],
      [
        {
          kind: "found",
          value: {
            deliveryId: outbox.operation_id,
            status: "sent",
            sentAt: "2026-12-25T10:00:00.000Z",
          },
        },
        "submitted",
      ],
      [
        {
          kind: "found",
          value: {
            deliveryId: outbox.operation_id,
            status: "failed_terminal",
            sentAt: null,
          },
        },
        "failed",
      ],
      [{ kind: "error", code: "http_timeout" }, "unknown"],
      [{ kind: "error", code: "http_500" }, "unknown"],
      [{ kind: "missing" }, "unknown"],
    ];

    for (const [peerResult, expectedEmailStatus] of cases) {
      lookupDeliveryStatus.mockReset();
      lookupDeliveryStatus.mockResolvedValueOnce(peerResult);
      const res = await client
        .get(`/api/v1/bookings/${fixture.bookingId}`)
        .set(fixture.headers)
        .expect(200);
      expect(lookupDeliveryStatus).toHaveBeenCalledExactlyOnceWith(
        outbox.operation_id,
        expect.any(String),
      );
      expect(res.body.tickets).toEqual({
        available: true,
        count: 2,
        emailStatus: expectedEmailStatus,
      });
    }
  });
});
