import {
  createHash,
  createHmac,
  generateKeyPairSync,
  randomUUID,
} from "node:crypto";
import knex from "knex";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { SignJWT } from "jose";
import { S2S_CONTRACTS } from "@cinema-booking-system/shared/contracts";
import { ticketEmailJobDataSchema } from "@cinema-booking-system/shared/schemas";
import { createKnexConfig } from "../../knexfile.js";
import { createApp } from "../../src/app.js";
import { parseEnv } from "../../src/config/env.js";
import { createLogger } from "../../src/config/logger.js";
import { signAccessToken } from "../../src/services/access-token.js";
import {
  decryptOutboxSecret,
  parseEncryptionKey,
} from "../../src/services/payload-crypto.js";

const schema = "core_ticket_" + randomUUID().replaceAll("-", "");
const db = knex({ ...createKnexConfig(), searchPath: [schema, "public"] });
const paymentEventKey = generateKeyPairSync("ed25519");
const resultApiKey = "test-core-ticket-result-api-key";
const resultHmac = "test-core-ticket-result-hmac-key";
const outboxKey = `k1:${"cd".repeat(32)}`;
const keySpec = parseEncryptionKey(outboxKey);

const config = parseEnv({
  NODE_ENV: "test",
  CORE_DATABASE_URL: process.env.CORE_DATABASE_URL,
  APP_ORIGIN: "http://localhost:3000",
  CORS_ALLOWED_ORIGINS: "http://localhost:3000",
  JWT_ACCESS_SECRET: "1".repeat(48),
  REFRESH_TOKEN_PEPPER: "2".repeat(48),
  RATE_LIMIT_HMAC_KEY: "3".repeat(48),
  OUTBOX_ENCRYPTION_KEY: outboxKey,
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
const api = (overrides = {}) =>
  request(createApp({ db, config, logger, ...overrides }));

const user = {
  id: randomUUID(),
  email: "ticket-owner@example.test",
  full_name: "Nguyễn Văn An",
  role_code: "customer",
  session_version: 1,
  email_verified_at: new Date(),
};

const cinemaId = randomUUID();
const roomId = randomUUID();
const movieId = randomUUID();
const seatMapId = randomUUID();
const layoutId = randomUUID();
const seatRegularId = randomUUID();
const seatVipId = randomUUID();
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
    location: "Quận 7, TP.HCM",
  });
  await db("screening_rooms").insert({
    id: roomId,
    cinema_cluster_id: cinemaId,
    name: "Phòng 1",
  });
  await db("movies").insert({
    id: movieId,
    title: "Dòng Sông Đêm",
    description: "Phim điện ảnh",
    duration_minutes: 105,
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
      id: seatRegularId,
      seat_map_version_id: layoutId,
      row_label: "A",
      seat_number: 1,
      seat_label: "A1",
      segment_index: 0,
      segment_order: 0,
      grid_x: 0,
      grid_y: 0,
      seat_type: "regular",
      couple_group_key: null,
    },
    {
      id: seatVipId,
      seat_map_version_id: layoutId,
      row_label: "B",
      seat_number: 2,
      seat_label: "B2",
      segment_index: 0,
      segment_order: 0,
      grid_x: 1,
      grid_y: 1,
      seat_type: "vip",
      couple_group_key: null,
    },
    {
      id: seatCouple1Id,
      seat_map_version_id: layoutId,
      row_label: "J",
      seat_number: 1,
      seat_label: "J1",
      segment_index: 0,
      segment_order: 0,
      grid_x: 0,
      grid_y: 5,
      seat_type: "couple",
      couple_group_key: "J-1-2",
    },
    {
      id: seatCouple2Id,
      seat_map_version_id: layoutId,
      row_label: "J",
      seat_number: 2,
      seat_label: "J2",
      segment_index: 0,
      segment_order: 1,
      grid_x: 1,
      grid_y: 5,
      seat_type: "couple",
      couple_group_key: "J-1-2",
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

async function createLockedBookingWithPayment({
  includeCouple = true,
  contactEmail = "an@example.test",
  holdExpired = false,
} = {}) {
  const bookingId = randomUUID();
  const showtimeId = randomUUID();
  const holdId = randomUUID();
  const offset =
    Number((await db("showtimes").count("* as count").first()).count) + 1;
  const start = new Date(Date.now() + offset * 86_400_000);
  const {
    rows: [clock],
  } = await db.raw("SELECT clock_timestamp() AS now");
  const expiresAt = new Date(+clock.now + (holdExpired ? 0 : 600_000));

  await db("showtimes").insert({
    id: showtimeId,
    movie_id: movieId,
    screening_room_id: roomId,
    seat_map_version_id: layoutId,
    scheduled_start: start,
    scheduled_end: new Date(+start + 105 * 60_000),
    format: "2d",
    status: "on_sale",
    created_by: user.id,
  });

  const totalVnd = includeCouple ? 410000 : 90000;
  const bookingCode = `BK${bookingId.replaceAll("-", "").slice(0, 10).toUpperCase()}`;

  await db("bookings").insert({
    id: bookingId,
    showtime_id: showtimeId,
    booking_code: bookingCode,
    user_id: user.id,
    contact_name: "Nguyễn Văn An",
    contact_email: contactEmail,
    is_locked: true,
    locked_at: new Date(),
    ticket_total_vnd: totalVnd,
    total_amount_vnd: totalVnd,
  });

  await db("seat_reservations").insert({
    id: holdId,
    booking_id: bookingId,
    showtime_id: showtimeId,
    expires_at: expiresAt,
  });

  const ssReg = randomUUID();
  const ssVip = randomUUID();
  const ssC1 = randomUUID();
  const ssC2 = randomUUID();
  const showtimeSeats = includeCouple
    ? [
        { id: ssReg, seat_id: seatRegularId },
        { id: ssVip, seat_id: seatVipId },
        { id: ssC1, seat_id: seatCouple1Id },
        { id: ssC2, seat_id: seatCouple2Id },
      ]
    : [{ id: ssReg, seat_id: seatRegularId }];

  await db("showtime_seats").insert(
    showtimeSeats.map((item) => ({
      id: item.id,
      showtime_id: showtimeId,
      seat_id: item.seat_id,
      status: "held",
      active_reservation_id: holdId,
    })),
  );
  await db("seat_reservation_items").insert(
    showtimeSeats.map((item) => ({
      seat_reservation_id: holdId,
      showtime_seat_id: item.id,
    })),
  );

  const selReg = randomUUID();
  const selVip = randomUUID();
  const selCouple = randomUUID();

  if (includeCouple) {
    await db("seat_selections").insert([
      {
        id: selReg,
        booking_id: bookingId,
        seat_type: "regular",
        unit_label: "A1",
        unit_price_vnd: 90000,
      },
      {
        id: selVip,
        booking_id: bookingId,
        seat_type: "vip",
        unit_label: "B2",
        unit_price_vnd: 120000,
      },
      {
        id: selCouple,
        booking_id: bookingId,
        seat_type: "couple",
        unit_label: "J1-J2",
        unit_price_vnd: 200000,
      },
    ]);
    await db("seat_selection_items").insert([
      { seat_selection_id: selReg, showtime_seat_id: ssReg },
      { seat_selection_id: selVip, showtime_seat_id: ssVip },
      { seat_selection_id: selCouple, showtime_seat_id: ssC1 },
      { seat_selection_id: selCouple, showtime_seat_id: ssC2 },
    ]);
  } else {
    await db("seat_selections").insert({
      id: selReg,
      booking_id: bookingId,
      seat_type: "regular",
      unit_label: "A1",
      unit_price_vnd: 90000,
    });
    await db("seat_selection_items").insert({
      seat_selection_id: selReg,
      showtime_seat_id: ssReg,
    });
  }

  const headers = {
    Authorization: `Bearer ${await signAccessToken({ config, user })}`,
  };
  const { body: attempt } = await api()
    .post(`/api/v1/bookings/${bookingId}/payment-attempts`)
    .set(headers)
    .set("Idempotency-Key", randomUUID())
    .send({ mode: "simulated" })
    .expect(202);

  const job = await db("core_outbox_events")
    .where({ aggregate_id: attempt.id, event_type: "payment_attempt.requested" })
    .first();

  return {
    bookingId,
    bookingCode,
    showtimeId,
    scheduledStart: start,
    holdId,
    totalVnd,
    selectionIds: includeCouple ? [selReg, selVip, selCouple] : [selReg],
    showtimeSeatIds: showtimeSeats.map((s) => s.id),
    attempt,
    job,
    headers,
  };
}

async function sendPaymentEvent(event, client = api()) {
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
  return client
    .post("/api/v1/internal/payment-events")
    .type("json")
    .set("Authorization", `Bearer ${token}`)
    .set("X-API-Key", resultApiKey)
    .set("X-Request-Id", randomUUID())
    .set("X-Timestamp", String(now))
    .set("X-Event-Id", event.eventId)
    .set("X-Signature", `sha256=${proof}`)
    .send(payload);
}

describe("Core electronic ticket issuance integration", () => {
  it("atomically confirms a mixed Regular/VIP/Couple booking, issues 3 unique opaque tickets (1 per Couple pair), and queues 1 encrypted ticket_e_tickets outbox job", async () => {
    const fixture = await createLockedBookingWithPayment({
      includeCouple: true,
    });
    const paymentId = randomUUID();
    const event = {
      type: "payment_attempt_result",
      eventId: randomUUID(),
      occurredAt: new Date().toISOString(),
      bookingId: fixture.bookingId,
      operationId: fixture.job.operation_id,
      paymentId,
      outcome: "succeeded",
      amountCollectedVnd: fixture.totalVnd,
      evidenceSource: "simulated",
    };

    const res = await sendPaymentEvent(event);
    expect(res.status).toBe(204);

    const booking = await db("bookings")
      .where({ id: fixture.bookingId })
      .first();
    expect(booking.status).toBe("confirmed");
    expect(booking.confirming_payment_id).toBe(paymentId);

    const seats = await db("showtime_seats").whereIn(
      "id",
      fixture.showtimeSeatIds,
    );
    expect(seats).toHaveLength(4);
    expect(
      seats.every(
        (s) => s.status === "booked" && s.confirmed_booking_id === fixture.bookingId,
      ),
    ).toBe(true);

    const tickets = await db("tickets")
      .where({ booking_id: fixture.bookingId })
      .orderBy("issued_at", "asc");
    expect(tickets).toHaveLength(3);
    const qrSet = new Set(tickets.map((t) => t.qr_token));
    expect(qrSet.size).toBe(3);
    for (const ticket of tickets) {
      expect(ticket.status).toBe("valid");
      expect(ticket.showtime_id).toBe(fixture.showtimeId);
      expect(ticket.cancelled_at).toBeNull();
      expect(ticket.qr_token).toMatch(/^tkt_[A-Za-z0-9_-]+$/);
      expect(ticket.qr_token.length).toBeLessThanOrEqual(128);
    }

    const outboxRows = await db("core_outbox_events").where({
      aggregate_id: fixture.bookingId,
      target_service: "notification",
      event_type: S2S_CONTRACTS.TICKET_E_TICKETS_EVENT_TYPE,
    });
    expect(outboxRows).toHaveLength(1);
    const outbox = outboxRows[0];
    expect(outbox.payload.templateType).toBe("ticket_e_tickets");
    expect(outbox.payload.sendBefore).toBe(fixture.scheduledStart.toISOString());

    const decrypted = decryptOutboxSecret(
      outbox.payload.encrypted,
      keySpec,
      `${S2S_CONTRACTS.TICKET_E_TICKETS_EVENT_TYPE}:${outbox.operation_id}`,
    );
    expect(decrypted.recipientEmail).toBe("an@example.test");
    const parsedData = ticketEmailJobDataSchema.parse(decrypted.data);
    expect(parsedData.bookingId).toBe(fixture.bookingId);
    expect(parsedData.bookingCode).toBe(fixture.bookingCode);
    expect(parsedData.movieTitle).toBe("Dòng Sông Đêm");
    expect(parsedData.cinemaName).toBe("Riverside Cinema");
    expect(parsedData.roomName).toBe("Phòng 1");
    expect(parsedData.tickets).toHaveLength(3);
    const seatGroups = parsedData.tickets
      .map((t) => t.seatLabels.join(","))
      .sort();
    expect(seatGroups).toEqual(["A1", "B2", "J1,J2"]);
  });

  it("prevents duplicate tickets and outbox jobs across same-event and fresh-event payment replays", async () => {
    const fixture = await createLockedBookingWithPayment({
      includeCouple: true,
    });
    const paymentId = randomUUID();
    const baseEvent = {
      type: "payment_attempt_result",
      eventId: randomUUID(),
      occurredAt: new Date().toISOString(),
      bookingId: fixture.bookingId,
      operationId: fixture.job.operation_id,
      paymentId,
      outcome: "succeeded",
      amountCollectedVnd: fixture.totalVnd,
      evidenceSource: "simulated",
    };

    expect((await sendPaymentEvent(baseEvent)).status).toBe(204);
    const initialTickets = await db("tickets")
      .where({ booking_id: fixture.bookingId })
      .orderBy("id");
    expect(initialTickets).toHaveLength(3);

    // Same eventId replay
    expect((await sendPaymentEvent(baseEvent)).status).toBe(204);
    // Fresh eventId replay for same payment
    expect(
      (await sendPaymentEvent({ ...baseEvent, eventId: randomUUID() })).status,
    ).toBe(204);

    const afterReplayTickets = await db("tickets")
      .where({ booking_id: fixture.bookingId })
      .orderBy("id");
    expect(afterReplayTickets).toEqual(initialTickets);

    const outboxRows = await db("core_outbox_events").where({
      aggregate_id: fixture.bookingId,
      target_service: "notification",
      event_type: S2S_CONTRACTS.TICKET_E_TICKETS_EVENT_TYPE,
    });
    expect(outboxRows).toHaveLength(1);
  });

  it("issues zero tickets for failed, wrong-amount, late, and duplicate second payment outcomes", async () => {
    // 1. Failed payment
    const failedFix = await createLockedBookingWithPayment({
      includeCouple: false,
    });
    expect(
      (
        await sendPaymentEvent({
          type: "payment_attempt_result",
          eventId: randomUUID(),
          occurredAt: new Date().toISOString(),
          bookingId: failedFix.bookingId,
          operationId: failedFix.job.operation_id,
          paymentId: randomUUID(),
          outcome: "failed",
          amountCollectedVnd: null,
          evidenceSource: "simulated",
        })
      ).status,
    ).toBe(204);
    expect(
      await db("tickets").where({ booking_id: failedFix.bookingId }),
    ).toHaveLength(0);

    // 2. Wrong amount
    const wrongFix = await createLockedBookingWithPayment({
      includeCouple: false,
    });
    expect(
      (
        await sendPaymentEvent({
          type: "payment_attempt_result",
          eventId: randomUUID(),
          occurredAt: new Date().toISOString(),
          bookingId: wrongFix.bookingId,
          operationId: wrongFix.job.operation_id,
          paymentId: randomUUID(),
          outcome: "succeeded",
          amountCollectedVnd: 85000,
          evidenceSource: "simulated",
        })
      ).status,
    ).toBe(204);
    expect(
      await db("tickets").where({ booking_id: wrongFix.bookingId }),
    ).toHaveLength(0);

    // 3. Late payment (expired hold)
    const lateFix = await createLockedBookingWithPayment({
      includeCouple: false,
    });
    await db("seat_reservations")
      .where({ id: lateFix.holdId })
      .update({ expires_at: db.raw("clock_timestamp()") });
    expect(
      (
        await sendPaymentEvent({
          type: "payment_attempt_result",
          eventId: randomUUID(),
          occurredAt: new Date().toISOString(),
          bookingId: lateFix.bookingId,
          operationId: lateFix.job.operation_id,
          paymentId: randomUUID(),
          outcome: "succeeded",
          amountCollectedVnd: lateFix.totalVnd,
          evidenceSource: "simulated",
        })
      ).status,
    ).toBe(204);
    expect(
      await db("tickets").where({ booking_id: lateFix.bookingId }),
    ).toHaveLength(0);

    // 4. Duplicate second payment after confirmation preserves original tickets
    const dupFix = await createLockedBookingWithPayment({
      includeCouple: false,
    });
    expect(
      (
        await sendPaymentEvent({
          type: "payment_attempt_result",
          eventId: randomUUID(),
          occurredAt: new Date().toISOString(),
          bookingId: dupFix.bookingId,
          operationId: dupFix.job.operation_id,
          paymentId: randomUUID(),
          outcome: "succeeded",
          amountCollectedVnd: dupFix.totalVnd,
          evidenceSource: "simulated",
        })
      ).status,
    ).toBe(204);
    const originalTickets = await db("tickets").where({
      booking_id: dupFix.bookingId,
    });
    expect(originalTickets).toHaveLength(1);

    const secondOpId = randomUUID();
    await db("booking_payments").insert({
      booking_id: dupFix.bookingId,
      operation_id: secondOpId,
      execution_mode: "simulated",
      amount_vnd: dupFix.totalVnd,
    });
    expect(
      (
        await sendPaymentEvent({
          type: "payment_attempt_result",
          eventId: randomUUID(),
          occurredAt: new Date().toISOString(),
          bookingId: dupFix.bookingId,
          operationId: secondOpId,
          paymentId: randomUUID(),
          outcome: "succeeded",
          amountCollectedVnd: dupFix.totalVnd,
          evidenceSource: "simulated",
        })
      ).status,
    ).toBe(204);
    expect(
      await db("tickets").where({ booking_id: dupFix.bookingId }),
    ).toEqual(originalTickets);
  });

  it("rolls back confirmation, seat booking, and tickets when ticket writer fails", async () => {
    const fixture = await createLockedBookingWithPayment({
      includeCouple: false,
      contactEmail: null,
    });
    const event = {
      type: "payment_attempt_result",
      eventId: randomUUID(),
      occurredAt: new Date().toISOString(),
      bookingId: fixture.bookingId,
      operationId: fixture.job.operation_id,
      paymentId: randomUUID(),
      outcome: "succeeded",
      amountCollectedVnd: fixture.totalVnd,
      evidenceSource: "simulated",
    };

    const res = await sendPaymentEvent(event);
    expect(res.status).toBe(503);

    expect(
      await db("bookings").where({ id: fixture.bookingId }).first("status"),
    ).toEqual({ status: "pending" });
    expect(
      await db("showtime_seats")
        .where({ id: fixture.showtimeSeatIds[0] })
        .first("status"),
    ).toEqual({ status: "held" });
    expect(
      await db("tickets").where({ booking_id: fixture.bookingId }),
    ).toHaveLength(0);
    expect(
      await db("core_outbox_events").where({
        aggregate_id: fixture.bookingId,
        target_service: "notification",
      }),
    ).toHaveLength(0);
  });

  it("enforces PostgreSQL uniqueness on seat_selection_id and qr_token and cancelled_at check constraint", async () => {
    const fixture = await createLockedBookingWithPayment({
      includeCouple: false,
    });
    const event = {
      type: "payment_attempt_result",
      eventId: randomUUID(),
      occurredAt: new Date().toISOString(),
      bookingId: fixture.bookingId,
      operationId: fixture.job.operation_id,
      paymentId: randomUUID(),
      outcome: "succeeded",
      amountCollectedVnd: fixture.totalVnd,
      evidenceSource: "simulated",
    };
    expect((await sendPaymentEvent(event)).status).toBe(204);
    const [existing] = await db("tickets").where({
      booking_id: fixture.bookingId,
    });

    await expect(
      db("tickets").insert({
        booking_id: fixture.bookingId,
        showtime_id: fixture.showtimeId,
        seat_selection_id: existing.seat_selection_id,
        qr_token: `tkt_${randomUUID().replaceAll("-", "")}`,
      }),
    ).rejects.toMatchObject({ code: "23505" });

    const secondSel = randomUUID();
    await db("seat_selections").insert({
      id: secondSel,
      booking_id: fixture.bookingId,
      seat_type: "regular",
      unit_label: "Z9",
      unit_price_vnd: 90000,
    });
    await expect(
      db("tickets").insert({
        booking_id: fixture.bookingId,
        showtime_id: fixture.showtimeId,
        seat_selection_id: secondSel,
        qr_token: existing.qr_token,
      }),
    ).rejects.toMatchObject({ code: "23505" });

    await expect(
      db("tickets")
        .where({ id: existing.id })
        .update({ status: "cancelled", cancelled_at: null }),
    ).rejects.toMatchObject({ code: "23514" });
  });
});
