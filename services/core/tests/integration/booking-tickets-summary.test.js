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
import { decryptOutboxSecret, hmacSha256Hex, parseEncryptionKey, sha256Hex } from "../../src/services/payload-crypto.js";
import { createOutboxWorker } from "../../src/workers/outbox-worker.js";
import { createCompensationDispatcher } from "../../src/workers/payment-worker.js";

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
    .where({ aggregate_id: attempt.id, event_type: "payment_attempt.requested" })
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
  await deliverPaymentEvent(client, event);

  return db("core_outbox_events")
    .where({
      aggregate_id: fixture.bookingId,
      target_service: "notification",
      event_type: S2S_CONTRACTS.TICKET_E_TICKETS_EVENT_TYPE,
    })
    .first();
}

async function deliverPaymentEvent(client, event, status = 204) {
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
    .expect(status);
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

  it("projects the stored booking code, issued ticket count and email status without exposing QR payloads", async () => {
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

    // BKG-04 exposes the booking reference while protecting the QR credentials.
    const serialized = JSON.stringify(pendingEmailRes.body);
    expect(serialized).not.toContain("tkt_");
    expect(serialized).not.toContain("qrPayload");
    expect(pendingEmailRes.body.bookingCode).toBe(fixture.bookingCode);

    // Outbox failed_terminal -> emailStatus = failed, zero S2S-07 calls
    await db("core_outbox_events")
      .where({ id: outbox.id })
      .update({ status: "failed_terminal", last_error: "http_422" });
    const failedEmailRes = await client
      .get(`/api/v1/bookings/${fixture.bookingId}`)
      .set(fixture.headers)
      .expect(200);
    expect(failedEmailRes.body.bookingCode).toBe(fixture.bookingCode);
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

describe("Core BKG-09 public booking lookup", () => {
  const path = "/api/v1/booking-lookup";
  const makeClient = () => request(createApp({ db, config, logger }));

  it("returns only the public summary for a trimmed existing hyphenless code", async () => {
    const fixture = await createBookingFixture({ guest: true });
    const code = fixture.bookingId.replaceAll("-", "");
    await db("bookings").where({ id: fixture.bookingId }).update({ booking_code: code });
    const showtime = await db("showtimes").where({ id: fixture.showtimeId }).first();
    const res = await makeClient().post(path).send({ bookingCode: ` ${code} ` }).expect(200);

    expect(res.body).toEqual({
      movieTitle: "Biển Đêm",
      cinemaName: "Riverside Cinema",
      scheduledStart: showtime.scheduled_start.toISOString(),
      status: "pending",
    });
    expect(res.headers["cache-control"]).toBe("no-store");
  });

  it.each([
    {}, { bookingCode: " " }, { bookingCode: "/'" },
    { bookingCode: "A".repeat(33) }, { bookingCode: 123 },
    { bookingCode: "FIND-ME", email: "extra@example.test" },
  ])("rejects malformed lookup input %#", async (input) => {
    const res = await makeClient().post(path).send(input).expect(422);
    expect(res.body.code).toBe("VALIDATION_ERROR");
    expect(res.headers["cache-control"]).toBe("no-store");
  });

  it("returns a safe not-found error for an unknown code", async () => {
    const code = "CBS-UNKNOWN";
    const res = await makeClient().post(path).send({ bookingCode: code }).expect(404);
    expect(res.body.code).toBe("RESOURCE_NOT_FOUND");
    expect(JSON.stringify(res.body).includes(code)).toBe(false);
    expect(res.headers["cache-control"]).toBe("no-store");
  });

  it("limits lookup requests from one IP and returns Retry-After", async () => {
    const client = request(createApp({ db, logger, config: { ...config, RATE_LIMIT_BOOKING_LOOKUP_IP_MAX: 2 } }));
    for (const bookingCode of ["UNKNOWN-1", "UNKNOWN-2"]) {
      await client.post(path).send({ bookingCode }).expect(404);
    }
    const res = await client.post(path).send({ bookingCode: "UNKNOWN-3" }).expect(429);
    expect(res.body.code).toBe("RATE_LIMIT_EXCEEDED");
    expect(Number(res.headers["retry-after"])).toBeGreaterThan(0);
    expect(res.headers["cache-control"]).toBe("no-store");
  });
});

describe("Core BKG-10 booking lookup OTP issuance", () => {
  const path = "/api/v1/booking-lookup/challenges";
  const table = "booking_lookup_challenges";
  const makeClient = (overrides = {}) => request(createApp({ db, logger, config: { ...config, ...overrides } }));

  it("migrates on clean and populated Core schemas", async () => {
    const fixture = await createBookingFixture();
    expect(await db.schema.hasTable(table)).toBe(true);
    await db.migrate.down({ name: "202612240002_create_booking_lookup_challenges.js" });
    try {
      expect(await db.schema.hasTable(table)).toBe(false);
      await db.migrate.latest();
      expect(await db.schema.hasTable(table)).toBe(true);
      expect(await db("bookings").where({ id: fixture.bookingId }).first("id")).toBeTruthy();
    } finally {
      await db.migrate.latest();
    }
  });

  it("atomically enqueues encrypted OTP for the recorded recipient and reuses identity on transport retry", async () => {
    const fixture = await createBookingFixture();
    const res = await makeClient().post(path).send({ bookingCode: fixture.bookingCode }).expect(202);
    expect(Object.keys(res.body).sort()).toEqual(["challengeId", "expiresAt", "resendAvailableAt"]);
    expect(res.headers["cache-control"]).toBe("no-store");
    const challenge = await db(table).where({ id: res.body.challengeId }).first();
    const row = await db("core_outbox_events").where({ aggregate_id: fixture.bookingId, target_service: "notification" }).first();
    expect(challenge.booking_id).toBe(fixture.bookingId);
    expect(row.payload.sendBefore).toBe(res.body.expiresAt);
    expect(+new Date(res.body.expiresAt) - +new Date(res.body.resendAvailableAt)).toBe(540_000);
    const secret = decryptOutboxSecret(row.payload.encrypted, parseEncryptionKey(config.OUTBOX_ENCRYPTION_KEY), `${row.event_type}:${row.operation_id}`);
    expect(secret.recipientEmail).toBe("b@example.test");
    expect(secret.data.challengeId).toBe(challenge.id);
    expect(secret.data.otp).toMatch(/^[0-9]{6}$/);
    expect(challenge.otp_digest).not.toBe(secret.data.otp);

    await db("core_outbox_events").where({ target_service: "notification" }).whereNot({ id: row.id })
      .update({ next_retry_at: db.raw("clock_timestamp() + interval '1 day'") });
    const fetchImpl = vi.fn().mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockResolvedValueOnce(new Response(null, { status: 202 }));
    const worker = createOutboxWorker({ db, config, logger, fetchImpl });
    expect((await worker.processNext()).outcome).toBe("retrying");
    await db("core_outbox_events").where({ id: row.id }).update({ next_retry_at: new Date(0) });
    expect((await worker.processNext()).outcome).toBe("delivered");
    for (const [, init] of fetchImpl.mock.calls) {
      expect(JSON.parse(init.body)).toMatchObject({ deliveryId: row.operation_id, sendBefore: res.body.expiresAt });
    }
  });

  it("rejects missing contact and additional recipient fields without queuing email", async () => {
    const fixture = await createBookingFixture();
    await db("bookings").where({ id: fixture.bookingId }).update({ contact_email: null });
    const client = makeClient();
    await client.post(path).send({ bookingCode: fixture.bookingCode, recipientEmail: "other@example.test" }).expect(422);
    await client.post(path).send({ bookingCode: fixture.bookingCode }).expect(404);
    expect(await db(table).where({ booking_id: fixture.bookingId })).toHaveLength(0);
  });

  it("serializes concurrent resends and accepts replacement after 60 seconds up to five sends per hour", async () => {
    const fixture = await createBookingFixture();
    const client = makeClient();
    const issue = () => client.post(path).send({ bookingCode: fixture.bookingCode });
    const results = await Promise.all([issue(), issue()]);
    expect(results.map((res) => res.status).sort()).toEqual([202, 429]);
    expect(Number(results.find((res) => res.status === 429).headers["retry-after"])).toBeGreaterThan(0);
    for (let replacement = 0; replacement < 4; replacement += 1) {
      await db(table).where({ booking_id: fixture.bookingId }).update({ created_at: db.raw("created_at - interval '60 seconds'") });
      await issue().expect(202);
    }
    await db(table).where({ booking_id: fixture.bookingId }).update({ created_at: db.raw("created_at - interval '60 seconds'") });
    await issue().expect(429);
    const rows = await db(table).where({ booking_id: fixture.bookingId });
    expect(rows).toHaveLength(5);
    expect(rows.filter((row) => row.revoked_at === null)).toHaveLength(1);
    const jobs = await db("core_outbox_events").where({ aggregate_id: fixture.bookingId, target_service: "notification" });
    expect(new Set(jobs.map((row) => row.operation_id)).size).toBe(5);
  });

  it("enforces the separate OTP request IP limit", async () => {
    const client = makeClient({ RATE_LIMIT_BOOKING_OTP_SEND_IP_MAX: 1 });
    await client.post(path).send({ bookingCode: "UNKNOWN-1" }).expect(404);
    const limited = await client.post(path).send({ bookingCode: "UNKNOWN-2" }).expect(429);
    expect(Number(limited.headers["retry-after"])).toBeGreaterThan(0);
  });

  it("rolls back the challenge when its outbox insert fails", async () => {
    const fixture = await createBookingFixture();
    await db.raw(`alter table core_outbox_events add constraint reject_lookup_test check (aggregate_id <> '${fixture.bookingId}'::uuid) not valid`);
    try {
      await makeClient().post(path).send({ bookingCode: fixture.bookingCode }).expect(500);
      expect(await db(table).where({ booking_id: fixture.bookingId })).toHaveLength(0);
      expect(await db("core_outbox_events").where({ aggregate_id: fixture.bookingId })).toHaveLength(0);
    } finally {
      await db.raw("alter table core_outbox_events drop constraint reject_lookup_test");
    }
  });
});

describe("Core BKG-11 booking lookup OTP redemption", () => {
  const path = "/api/v1/booking-lookup/challenges";
  const table = "booking_lookup_challenges";
  const makeClient = (overrides = {}) => request(createApp({ db, logger, config: { ...config, ...overrides } }));

  async function issue(client, bookingCode) {
    const issued = await client.post(path).send({ bookingCode }).expect(202);
    const challengeId = issued.body.challengeId;
    await db(table).where({ id: challengeId }).update({
      otp_digest: hmacSha256Hex(config.RATE_LIMIT_HMAC_KEY, `booking-lookup-otp:${challengeId}:012345`),
    });
    return { challengeId, otp: "012345" };
  }

  it("consumes OTP once under concurrency and returns a ten-minute booking grant", async () => {
    const client = makeClient();
    const fixture = await createBookingFixture();
    const proof = await issue(client, fixture.bookingCode);
    const verify = () => client.post(`${path}/verify`).send(proof);
    const results = await Promise.all([verify(), verify()]);
    expect(results.map((res) => res.status).sort()).toEqual([200, 422]);
    const { body, headers } = results.find((res) => res.status === 200);
    expect(Object.keys(body).sort()).toEqual(["bookingAccessToken", "bookingId", "expiresAt"]);
    expect(headers["cache-control"]).toBe("no-store");
    expect(body.bookingId).toBe(fixture.bookingId);
    const row = await db(table).where({ id: proof.challengeId }).first();
    expect(row.grant_hash).toBe(sha256Hex(body.bookingAccessToken));
    expect(+new Date(body.expiresAt) - +row.used_at).toBe(600_000);
    await db(table).where({ id: row.id }).update({ created_at: db.raw("created_at - interval '60 seconds'") });
    await issue(client, fixture.bookingCode);
    const original = await db(table).where({ id: row.id }).first();
    expect(original.grant_expires_at).toEqual(row.grant_expires_at);
  });

  it("uses one safe failure for unknown, malformed, expired and replaced proof", async () => {
    const client = makeClient();
    const fixture = await createBookingFixture();
    const proof = await issue(client, fixture.bookingCode);
    await db(table).where({ id: proof.challengeId }).update({ otp_expires_at: db.raw("clock_timestamp()") });
    const expired = await client.post(`${path}/verify`).send(proof).expect(422);
    await db(table).where({ id: proof.challengeId }).update({ created_at: db.raw("created_at - interval '60 seconds'") });
    const replacement = await issue(client, fixture.bookingCode);
    const failures = await Promise.all([
      client.post(`${path}/verify`).send(proof).expect(422),
      client.post(`${path}/verify`).send({ ...replacement, otp: "111111" }).expect(422),
      client.post(`${path}/verify`).send({ ...replacement, otp: 12345 }).expect(422),
      client.post(`${path}/verify`).send({ ...replacement, challengeId: randomUUID() }).expect(422),
    ]);
    for (const { body } of [expired, ...failures]) {
      expect(body.code).toBe("VALIDATION_ERROR");
      expect(body.message).toBe(expired.body.message);
      expect(body.details).toBeUndefined();
    }
  });

  it("counts five failed attempts durably across replacement and reopens the budget after ten minutes", async () => {
    const client = makeClient();
    const fixture = await createBookingFixture();
    const proof = await issue(client, fixture.bookingCode);
    for (let i = 0; i < 3; i += 1) {
      await client.post(`${path}/verify`).send({ ...proof, otp: "111111" }).expect(422);
    }
    await db(table).where({ id: proof.challengeId }).update({ created_at: db.raw("created_at - interval '60 seconds'") });
    const replacement = await issue(client, fixture.bookingCode);
    for (let i = 0; i < 2; i += 1) {
      await client.post(`${path}/verify`).send({ ...replacement, otp: "111111" }).expect(422);
    }
    const limited = await client.post(`${path}/verify`).send(replacement).expect(429);
    expect(Number(limited.headers["retry-after"])).toBeGreaterThan(0);
    await db(table).where({ booking_id: fixture.bookingId }).update({ failed_attempts_at: [new Date(0)] });
    await client.post(`${path}/verify`).send(replacement).expect(200);
  });

  it("applies the verification IP budget to unknown challenge IDs", async () => {
    const client = makeClient({ RATE_LIMIT_BOOKING_OTP_VERIFY_IP_MAX: 1 });
    const proof = { challengeId: randomUUID(), otp: "012345" };
    await client.post(`${path}/verify`).send(proof).expect(422);
    await client.post(`${path}/verify`).send(proof).expect(429);
  });
});

describe("Core BKG-12 protected booking detail", () => {
  const makeClient = () => request(createApp({ db, config, logger }));
  const detail = (id) => `/api/v1/bookings/${id}/detail`;

  async function otpHeaders(client, bookingCode) {
    const issued = await client.post("/api/v1/booking-lookup/challenges").send({ bookingCode }).expect(202);
    const row = await db("core_outbox_events").where({ event_type: "booking_lookup_otp.requested" }).orderBy("created_at", "desc").first();
    const secret = decryptOutboxSecret(row.payload.encrypted, parseEncryptionKey(config.OUTBOX_ENCRYPTION_KEY), `${row.event_type}:${row.operation_id}`);
    const verified = await client.post("/api/v1/booking-lookup/challenges/verify").send(secret.data).expect(200);
    expect(verified.body.bookingId).toBe(row.aggregate_id);
    expect(issued.body.challengeId).toBe(secret.data.challengeId);
    return { "X-Booking-Access": verified.body.bookingAccessToken };
  }

  it("projects retained details and one Couple QR to the Customer owner", async () => {
    const client = makeClient();
    const fixture = await createBookingFixture();
    await confirmBooking(client, fixture);
    const res = await client.get(detail(fixture.bookingId)).set(fixture.headers).expect(200);
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(res.body).toMatchObject({
      bookingId: fixture.bookingId, bookingCode: fixture.bookingCode, status: "confirmed",
      movieTitle: "Biển Đêm", format: "2d", durationMinutes: 100, totalVnd: 290000,
      refundStatus: "none", emailStatus: "queued", cancellation: { eligible: true, reason: null },
      seats: expect.arrayContaining([{ seatLabels: ["H1", "H2"], seatType: "couple", amountVnd: 200000 }]),
    });
    expect(res.body.maskedName).toMatch(/\*/);
    expect(res.body.maskedEmail).toMatch(/\*/);
    expect(JSON.stringify(res.body)).not.toContain("Trần Thị B");
    expect(JSON.stringify(res.body)).not.toContain('"contact_email"');
    expect(res.body.tickets).toHaveLength(2);
    expect(res.body.tickets.filter((ticket) => ticket.seatType === "couple")).toEqual([
      expect.objectContaining({ status: "valid", seatLabels: ["H1", "H2"], qrPayload: expect.any(String) }),
    ]);
  });

  it("accepts a matching OTP grant and checkout cookie, and rejects failed explicit credentials without fallback", async () => {
    const client = makeClient();
    const first = await createBookingFixture({ guest: true });
    const second = await createBookingFixture({ guest: true });
    await client.get(detail(first.bookingId)).set(first.headers).expect(404);
    await confirmBooking(client, first);
    await confirmBooking(client, second);
    const proof = await otpHeaders(client, first.bookingCode);
    await client.get(detail(first.bookingId)).set(proof).expect(200);
    await client.get(detail(first.bookingId)).set(first.headers).expect(200);
    await client.get(detail(second.bookingId)).set(second.headers).set(proof).expect(404);
    await client.get(detail(first.bookingId)).set(first.headers).set("Authorization", "Bearer invalid").expect(401);
    await client.get(detail(first.bookingId)).set(proof).set("Authorization", "Bearer invalid").expect(400);
    await db("booking_lookup_challenges").where({ booking_id: first.bookingId })
      .update({ used_at: new Date(Date.now() - 120_000), grant_expires_at: new Date(Date.now() - 60_000) });
    await client.get(detail(first.bookingId)).set(first.headers).set(proof).expect(404);
    await db("guest_checkout_grants").where({ booking_id: first.bookingId }).update({ expires_at: new Date(0) });
    await client.get(detail(first.bookingId)).set(first.headers).expect(404);
    await client.get(detail(randomUUID())).expect(404);
  });

  it("rejects a signed-in non-owner or an operational role", async () => {
    const client = makeClient();
    const fixture = await createBookingFixture({ guest: true });
    const customer = await signAccessToken({ config, user });
    await client.get(detail(fixture.bookingId)).set("Authorization", `Bearer ${customer}`).expect(404);
    await db("roles").insert({ code: "admin", name: "Admin" }).onConflict("code").ignore();
    const admin = { ...user, id: randomUUID(), email: "lookup-admin@example.test", role_code: "admin", password_hash: "fixture-hash" };
    await db("users").insert(admin);
    const staff = await signAccessToken({ config, user: admin });
    await client.get(detail(fixture.bookingId)).set("Authorization", `Bearer ${staff}`).expect(403);
  });

  it("hides checked-in and cancelled QR while preserving ticket IDs and verified refund state", async () => {
    const client = makeClient();
    const fixture = await createBookingFixture();
    await confirmBooking(client, fixture);
    const ticket = await db("tickets").where({ booking_id: fixture.bookingId }).first("id");
    await db("tickets").where({ id: ticket.id }).update({ status: "checked_in" });
    const checked = await client.get(detail(fixture.bookingId)).set(fixture.headers).expect(200);
    expect(checked.body.cancellation).toEqual({ eligible: false, reason: "TICKET_CHECKED_IN" });
    expect(checked.body.tickets.find((item) => item.ticketId === ticket.id)).not.toHaveProperty("qrPayload");
    await db("bookings").where({ id: fixture.bookingId }).update({
      status: "cancelled", cancelled_at: new Date(), cancellation_source: "booking_code", refund_status: "required",
    });
    await db("tickets").where({ booking_id: fixture.bookingId }).update({ status: "cancelled", cancelled_at: new Date() });
    const cancelled = await client.get(detail(fixture.bookingId)).set(fixture.headers).expect(200);
    expect(cancelled.body).toMatchObject({ status: "cancelled", refundStatus: "required", cancellation: { eligible: false, reason: "BOOKING_NOT_CONFIRMED" } });
    expect(cancelled.body.tickets.every((item) => !Object.hasOwn(item, "qrPayload"))).toBe(true);
    expect(cancelled.body.tickets.map((item) => item.ticketId)).toContain(ticket.id);
    await db("bookings").where({ id: fixture.bookingId }).update({ refund_status: "completed" });
    const refunded = await client.get(detail(fixture.bookingId)).set(fixture.headers).expect(200);
    expect(refunded.body.refundStatus).toBe("completed");
  });

  it("reports absent contact as null and permits booking access preflight on the allowed origin", async () => {
    const client = makeClient();
    const fixture = await createBookingFixture();
    await db("bookings").where({ id: fixture.bookingId }).update({ contact_name: null, contact_email: null });
    const response = await client.get(detail(fixture.bookingId)).set(fixture.headers).expect(200);
    expect(response.body).toMatchObject({ maskedName: null, maskedEmail: null });
    const preflight = await client.options(detail(fixture.bookingId)).set({
      Origin: config.APP_ORIGIN,
      "Access-Control-Request-Method": "GET",
      "Access-Control-Request-Headers": "X-Booking-Access",
    }).expect(204);
    expect(preflight.headers["access-control-allow-headers"].toLowerCase()).toContain("x-booking-access");
  });
});

describe("Core BKG-13 whole-booking cancellation", () => {
  const makeClient = () => request(createApp({ db, config, logger }));
  const path = (id) => `/api/v1/bookings/${id}/cancel`;
  /** @param {ReturnType<typeof makeClient>} client @param {string} id @param {Record<string, string>} headers @param {string} [key] @param {object} [body] */
  const cancel = (client, id, headers, key = randomUUID(), body = { confirm: true }) =>
    client.post(path(id)).set(headers).set("Idempotency-Key", key).send(body);
  const readBooking = (id) => db("bookings").where({ id }).first();
  const refundJobs = (id) => db("core_outbox_events").where({ event_type: "payment_compensation.required" })
    .whereRaw("payload ->> 'bookingId' = ?", [id]);

  async function confirmed(client, guest = false) {
    const fixture = await createBookingFixture({ guest });
    await confirmBooking(client, fixture);
    return fixture;
  }

  async function guestProof(client, fixture) {
    const issued = await client.post("/api/v1/booking-lookup/challenges").send({ bookingCode: fixture.bookingCode }).expect(202);
    const row = await db("core_outbox_events").where({ aggregate_id: fixture.bookingId, event_type: "booking_lookup_otp.requested" }).orderBy("created_at", "desc").first();
    const secret = decryptOutboxSecret(row.payload.encrypted, parseEncryptionKey(config.OUTBOX_ENCRYPTION_KEY), `${row.event_type}:${row.operation_id}`);
    expect(secret.data.challengeId).toBe(issued.body.challengeId);
    const verified = await client.post("/api/v1/booking-lookup/challenges/verify").send(secret.data).expect(200);
    return { "X-Booking-Access": verified.body.bookingAccessToken };
  }

  async function lockedCheckIn(tx, fixture) {
    await tx("showtimes").where({ id: fixture.showtimeId }).forUpdate().first();
    const booking = await tx("bookings").where({ id: fixture.bookingId }).forUpdate().first();
    const ticket = await tx("tickets").where({ booking_id: fixture.bookingId }).orderBy("id").forUpdate().first();
    if (booking.status !== "confirmed" || ticket.status !== "valid") return false;
    await tx("tickets").where({ id: ticket.id }).update({ status: "checked_in" });
    return true;
  }

  const waitForBlockedSession = (blockerPid) => vi.waitFor(async () => {
    const { rows } = await db.raw("select pid from pg_stat_activity where ? = any(pg_blocking_pids(pid))", [blockerPid]);
    expect(rows).toHaveLength(1);
    return rows[0].pid;
  }, { timeout: 4000 });

  const replayTable = "booking_cancellation_replays";

  it("migrates a clean schema and upgrades an existing booking and its tickets without changing them", async () => {
    expect(await db.schema.hasTable(replayTable)).toBe(true);
    const client = makeClient();
    const fixture = await confirmed(client);
    const bookingBefore = await readBooking(fixture.bookingId);
    const ticketsBefore = await db("tickets").where({ booking_id: fixture.bookingId }).orderBy("id");
    await db.migrate.down({ name: "202612250001_create_booking_cancellation_replays.js" });
    expect(await db.schema.hasTable(replayTable)).toBe(false);
    await db.migrate.latest();
    expect(await db(replayTable)).toEqual([]);
    expect(await readBooking(fixture.bookingId)).toEqual(bookingBefore);
    expect(await db("tickets").where({ booking_id: fixture.bookingId }).orderBy("id")).toEqual(ticketsBefore);
  });

  it("atomically cancels Customer tickets and Couple seats, preserves prices and queues one full refund", async () => {
    const client = makeClient();
    const fixture = await confirmed(client);
    const comboId = randomUUID();
    await db("concession_combos").insert({ id: comboId, name: "Current combo", unit_price_vnd: 12000 });
    await db("concession_selections").insert({
      booking_id: fixture.bookingId, concession_combo_id: comboId, combo_name_snapshot: "Booked combo",
      quantity: 1, unit_price_vnd: 10000, subtotal_vnd: 10000,
    });
    await db("bookings").where({ id: fixture.bookingId }).update({ ticket_total_vnd: 280000, concession_total_vnd: 10000 });
    await db("seat_selections").where({ booking_id: fixture.bookingId, seat_type: "regular" }).update({ unit_price_vnd: 80000 });
    const original = await readBooking(fixture.bookingId);
    const before = await db("showtimes").where({ id: fixture.showtimeId }).first("seat_version");
    const previousTickets = await db("tickets").where({ booking_id: fixture.bookingId }).pluck("id");
    const response = await cancel(client, fixture.bookingId, fixture.headers).expect(200);
    expect(response.body).toEqual({ bookingId: fixture.bookingId, status: "cancelled", cancelledAt: expect.any(String), refundStatus: "required" });
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(await readBooking(fixture.bookingId)).toMatchObject({
      cancellation_source: "customer_owner", cancelled_by_user_id: user.id, confirming_payment_id: original.confirming_payment_id,
    });
    const seats = await db("showtime_seats").where({ showtime_id: fixture.showtimeId });
    expect(seats).toHaveLength(3);
    expect(seats.every((seat) => seat.status === "available" && seat.confirmed_booking_id === null)).toBe(true);
    const after = await db("showtimes").where({ id: fixture.showtimeId }).first("seat_version");
    expect(BigInt(after.seat_version) - BigInt(before.seat_version)).toBe(1n);
    const { body } = await client.get(`/api/v1/bookings/${fixture.bookingId}/detail`).set(fixture.headers).expect(200);
    expect(body).toMatchObject({ totalVnd: 290000, concessions: [{ name: "Booked combo", quantity: 1, unitPriceVnd: 10000 }] });
    expect(body.tickets.map((ticket) => ticket.ticketId).sort()).toEqual(previousTickets.sort());
    expect(body.tickets.every((ticket) => ticket.status === "cancelled" && !Object.hasOwn(ticket, "qrPayload"))).toBe(true);
    const [job, ...extraJobs] = await refundJobs(fixture.bookingId);
    expect(extraJobs).toHaveLength(0);
    const attempt = await db("booking_payments").where({ payment_id: original.confirming_payment_id }).first();
    expect(attempt).toMatchObject({ compensation_status: "required", compensation_reason: "user_cancellation" });
    expect(job.aggregate_id).toBe(attempt.id);
    expect(job.payload).toEqual({
      operationId: job.operation_id, paymentId: original.confirming_payment_id, bookingId: fixture.bookingId,
      kind: "refund", reason: "user_cancellation", amountVnd: 290000,
    });
  });

  it("checks the OTP scope and requires confirmation independently from checkout access", async () => {
    const client = makeClient();
    const fixture = await confirmed(client, true);
    const proof = await guestProof(client, fixture);
    await cancel(client, fixture.bookingId, fixture.headers).expect(404);
    const other = await confirmed(client, true);
    await cancel(client, other.bookingId, { ...other.headers, ...proof }).expect(404);
    const bearer = await signAccessToken({ config, user });
    await cancel(client, fixture.bookingId, { Authorization: `Bearer ${bearer}` }).expect(404);
    await cancel(client, fixture.bookingId, { Authorization: `Bearer ${bearer}`, ...proof }).expect(400);
    for (const body of [{}, { confirm: false }, { confirm: true, cancellationSource: "admin" }]) {
      await cancel(client, fixture.bookingId, proof, randomUUID(), body).expect(422);
    }
    const row = await db("booking_lookup_challenges").where({ booking_id: fixture.bookingId }).first("id", "used_at", "grant_expires_at");
    await db("booking_lookup_challenges").where({ id: row.id }).update({
      used_at: new Date(Date.now() - 120_000), grant_expires_at: new Date(Date.now() - 60_000),
    });
    await cancel(client, fixture.bookingId, { ...fixture.headers, ...proof }).expect(404);
    await db("booking_lookup_challenges").where({ id: row.id }).update({ used_at: row.used_at, grant_expires_at: row.grant_expires_at });
    await cancel(client, fixture.bookingId, proof).expect(200);
    expect(await readBooking(fixture.bookingId)).toMatchObject({ cancellation_source: "booking_code", cancelled_by_user_id: null });
  });

  it("rejects operational roles and prevents cancellation with inconsistent verified payment evidence", async () => {
    const client = makeClient();
    const fixture = await confirmed(client);
    await db("roles").insert({ code: "admin", name: "Admin" }).onConflict("code").ignore();
    const admin = { ...user, id: randomUUID(), email: "cancel-admin@example.test", role_code: "admin", password_hash: "fixture-hash" };
    await db("users").insert(admin);
    const bearer = await signAccessToken({ config, user: admin });
    await cancel(client, fixture.bookingId, { Authorization: `Bearer ${bearer}` }).expect(403);
    await db("booking_payments").where({ booking_id: fixture.bookingId }).update({ collected_amount_vnd: 1 });
    const conflict = await cancel(client, fixture.bookingId, fixture.headers).expect(409);
    expect(conflict.body.code).toBe("CONFLICT");
    expect(await refundJobs(fixture.bookingId)).toHaveLength(0);
  });

  it("reads cutoff time after waiting for the showtime lock and rejects a closed showtime", async () => {
    const client = makeClient();
    const fixture = await confirmed(client);
    await db("showtimes").where({ id: fixture.showtimeId }).update({
      scheduled_start: db.raw("clock_timestamp() + interval '1 second'"),
      scheduled_end: db.raw("clock_timestamp() + interval '101 minutes'"),
    });
    const blocker = await db.transaction();
    let pending;
    try {
      await blocker("showtimes").where({ id: fixture.showtimeId }).forUpdate().first();
      pending = cancel(client, fixture.bookingId, fixture.headers).then((res) => res);
      await blocker.raw("select pg_sleep(1.05)");
    } finally {
      await blocker.commit();
    }
    const cutoff = await pending;
    expect(cutoff.status).toBe(409);
    expect(cutoff.body.code).toBe("SHOWTIME_CLOSED");
    const other = await confirmed(client);
    await db("showtimes").where({ id: other.showtimeId }).update({ status: "started" });
    const closed = await cancel(client, other.bookingId, other.headers).expect(409);
    expect(closed.body.code).toBe("SHOWTIME_CLOSED");
    expect(await refundJobs(fixture.bookingId)).toHaveLength(0);
  });

  it("serializes both orderings with the check-in transaction", async () => {
    const client = makeClient();
    const first = await confirmed(client);
    const checker = await db.transaction();
    let pending;
    try {
      expect(await lockedCheckIn(checker, first)).toBe(true);
      pending = cancel(client, first.bookingId, first.headers).then((res) => res);
      await checker.raw("select pg_sleep(0.1)");
    } finally {
      await checker.commit();
    }
    const conflict = await pending;
    expect(conflict.status).toBe(409);
    expect(conflict.body.code).toBe("CONFLICT");
    expect(await readBooking(first.bookingId)).toMatchObject({ status: "confirmed" });
    expect(await refundJobs(first.bookingId)).toHaveLength(0);

    const second = await confirmed(client);
    const paymentBlocker = await db.transaction();
    let cancellation;
    let checkIn;
    try {
      await paymentBlocker("booking_payments").where({ booking_id: second.bookingId }).forUpdate().first();
      const { rows: [session] } = await paymentBlocker.raw("select pg_backend_pid() as pid");
      cancellation = cancel(client, second.bookingId, second.headers).then((response) => response);
      const cancellerPid = await waitForBlockedSession(session.pid);
      checkIn = db.transaction((tx) => lockedCheckIn(tx, second));
      await waitForBlockedSession(cancellerPid);
    } finally {
      await paymentBlocker.commit();
    }
    expect((await cancellation).status).toBe(200);
    expect(await checkIn).toBe(false);
  });

  it("rolls back the booking, tickets, seats and payment when the outbox rejects the refund write", async () => {
    const client = makeClient();
    const fixture = await confirmed(client);
    const before = await db("showtimes").where({ id: fixture.showtimeId }).first("seat_version");
    await db.raw("alter table core_outbox_events add constraint reject_cancel_test check (event_type <> 'payment_compensation.required') not valid");
    try {
      await cancel(client, fixture.bookingId, fixture.headers).expect(500);
      expect(await readBooking(fixture.bookingId)).toMatchObject({ status: "confirmed", refund_status: "none" });
      expect(await db("tickets").where({ booking_id: fixture.bookingId }).pluck("status")).toEqual(["valid", "valid"]);
      expect(await db("showtime_seats").where({ confirmed_booking_id: fixture.bookingId })).toHaveLength(3);
      expect(await db("showtimes").where({ id: fixture.showtimeId }).first("seat_version")).toEqual(before);
      expect(await db("booking_payments").where({ booking_id: fixture.bookingId }).first()).toMatchObject({ compensation_status: "none" });
      expect(await refundJobs(fixture.bookingId)).toHaveLength(0);
      expect(await db(replayTable).where({ booking_id: fixture.bookingId })).toHaveLength(0);
    } finally {
      await db.raw("alter table core_outbox_events drop constraint reject_cancel_test");
    }
  });

  it("recovers a lost reply after cutoff, rejects a changed intent and reads the verified refund result", async () => {
    const client = makeClient();
    const fixture = await confirmed(client);
    const key = `Cancel-${randomUUID()}`;
    const first = await cancel(client, fixture.bookingId, fixture.headers, key).expect(200);
    const changed = await cancel(client, fixture.bookingId, fixture.headers, key, { confirm: false }).expect(409);
    expect(changed.body.code).toBe("IDEMPOTENCY_CONFLICT");
    await cancel(client, fixture.bookingId, fixture.headers, key.toLowerCase(), { confirm: false }).expect(422);
    await db("showtimes").where({ id: fixture.showtimeId }).update({ status: "started" });
    const replay = await cancel(client, fixture.bookingId, fixture.headers, key).expect(200);
    expect(replay.body).toEqual(first.body);

    const [job] = await refundJobs(fixture.bookingId);
    await db("core_outbox_events").where({ id: job.id }).update({ next_retry_at: new Date(0) });
    const submitCompensation = vi.fn().mockResolvedValue({
      kind: "found", value: { ...job.payload, status: "required", completedAt: null },
    });
    const dispatcher = createCompensationDispatcher({
      db, logger, client: { submitCompensation, lookupCompensation: vi.fn() },
    });
    expect(await dispatcher.processNext()).toBe(true);
    expect(submitCompensation).toHaveBeenCalledExactlyOnceWith(job.payload, job.request_id);
    expect(await db("core_outbox_events").where({ id: job.id }).first()).toMatchObject({ status: "delivered" });
    expect(await readBooking(fixture.bookingId)).toMatchObject({ refund_status: "required" });

    const completedAt = new Date().toISOString();
    await deliverPaymentEvent(client, {
      type: "payment_compensation_result", eventId: randomUUID(), occurredAt: completedAt,
      operationId: job.operation_id, paymentId: job.payload.paymentId, bookingId: fixture.bookingId,
      kind: "refund", status: "completed", completedAt,
    });
    const renewed = await cancel(client, fixture.bookingId, fixture.headers, randomUUID()).expect(200);
    const current = { ...first.body, refundStatus: "completed" };
    expect(renewed.body).toEqual(current);
    expect((await cancel(client, fixture.bookingId, fixture.headers, key).expect(200)).body).toEqual(current);
    expect(await refundJobs(fixture.bookingId)).toHaveLength(1);
  });

  it("requires a live OTP for replay and accepts a renewal for the same code path", async () => {
    const client = makeClient();
    const fixture = await confirmed(client, true);
    const initialProof = await guestProof(client, fixture);
    const key = randomUUID();
    const first = await cancel(client, fixture.bookingId, initialProof, key).expect(200);
    const challenge = await db("booking_lookup_challenges").where({ booking_id: fixture.bookingId }).first("id");
    await db("booking_lookup_challenges").where({ id: challenge.id }).update({
      created_at: new Date(Date.now() - 180_000), used_at: new Date(Date.now() - 120_000),
      grant_expires_at: new Date(Date.now() - 60_000),
    });
    await cancel(client, fixture.bookingId, initialProof, key).expect(404);
    const renewedProof = await guestProof(client, fixture);
    const replay = await cancel(client, fixture.bookingId, renewedProof, key).expect(200);
    expect(replay.body).toEqual(first.body);
    expect(await db(replayTable).where({ booking_id: fixture.bookingId })).toHaveLength(1);
  });

  it("scopes the same case-sensitive key by verified actor path and booking", async () => {
    const client = makeClient();
    const first = await confirmed(client);
    const second = await confirmed(client);
    const codeProof = await guestProof(client, first);
    const key = randomUUID();
    await cancel(client, first.bookingId, first.headers, key).expect(200);
    await cancel(client, first.bookingId, codeProof, key, { confirm: false }).expect(422);
    await cancel(client, first.bookingId, codeProof, key).expect(200);
    await cancel(client, second.bookingId, second.headers, key, { confirm: false }).expect(422);
    await cancel(client, second.bookingId, second.headers, key).expect(200);
    expect(await db(replayTable).where({ booking_id: first.bookingId }).pluck("principal"))
      .toEqual(expect.arrayContaining([`customer:${user.id}`, "booking_code"]));
    expect(await db(replayTable).where({ booking_id: second.bookingId })).toHaveLength(1);
  });

  it("serializes duplicate and distinct keys with one refund obligation and one seat release", async () => {
    const client = makeClient();
    const fixture = await confirmed(client);
    const before = await db("showtimes").where({ id: fixture.showtimeId }).first("seat_version");
    const firstKey = randomUUID();
    const blocker = await db.transaction();
    let pending;
    try {
      await blocker("showtimes").where({ id: fixture.showtimeId }).forUpdate().first();
      pending = Promise.all([firstKey, firstKey, randomUUID()].map((key) => cancel(client, fixture.bookingId, fixture.headers, key)));
      await blocker.raw("select pg_sleep(0.1)");
    } finally {
      await blocker.commit();
    }
    const responses = await pending;
    expect(responses.map((response) => response.status)).toEqual([200, 200, 200]);
    expect(responses.every((response) => response.body.cancelledAt === responses[0].body.cancelledAt)).toBe(true);
    expect(await refundJobs(fixture.bookingId)).toHaveLength(1);
    expect(await db(replayTable).where({ booking_id: fixture.bookingId })).toHaveLength(2);
    const after = await db("showtimes").where({ id: fixture.showtimeId }).first("seat_version");
    expect(BigInt(after.seat_version) - BigInt(before.seat_version)).toBe(1n);
  });
});

describe("Operational booking reads (OPS-07/08)", () => {
  const path = "/api/v1/operations/bookings";
  const otherCluster = randomUUID();
  /** @type {ReturnType<typeof request>} */
  let client;
  /** @type {Awaited<ReturnType<typeof createBookingFixture>>} */
  let confirmed;
  const secondary = randomUUID();
  const operator = {
    admin: { id: randomUUID(), role_code: "admin", cinema_cluster_id: null },
    manager: { id: randomUUID(), role_code: "manager", cinema_cluster_id: cinemaId },
    staff: { id: randomUUID(), role_code: "staff", cinema_cluster_id: cinemaId },
  };
  /** @type {Record<string, {Authorization: string}>} */
  const headers = {};

  beforeAll(async () => {
    await db("cinema_clusters").insert({ id: otherCluster, name: "Other cluster", location: "Quận 4" });
    for (const [role, account] of Object.entries(operator)) {
      await db("roles").insert({ code: role, name: role }).onConflict("code").ignore();
      const row = { ...account, email: `ops-${role}@example.test`, full_name: role, password_hash: "test-fixture", session_version: 1, email_verified_at: new Date() };
      await db("users").insert(row);
      headers[role] = { Authorization: `Bearer ${await signAccessToken({ config, user: row })}` };
    }
    headers.customer = { Authorization: `Bearer ${await signAccessToken({ config, user })}` };
    client = request(createApp({ db, config, logger }));
    confirmed = await createBookingFixture();
    await confirmBooking(client, confirmed);
    await db("bookings").insert({
      id: secondary, booking_code: "OPS-SECOND", showtime_id: confirmed.showtimeId, user_id: user.id,
      created_at: db("bookings").where({ id: confirmed.bookingId }).select("created_at"),
    });
  });

  function search(role, body) {
    return client.post(path + "/search").set(headers[role] ?? {}).send(body);
  }

  it("enforces both read routes for every role before querying", async () => {
    for (const role of ["staff", "customer", "anonymous"]) {
      const status = role === "anonymous" ? 401 : 403;
      await search(role, {}).expect(status).expect("Cache-Control", "no-store");
      await client.get(`${path}/${confirmed.bookingId}`).set(headers[role] ?? {}).expect(status);
    }
  });

  it("returns stable scoped pages and applies Admin filter intersections", async () => {
    const result = await search("manager", { showtimeId: confirmed.showtimeId, pageSize: 1 }).expect(200);
    const next = await search("manager", { showtimeId: confirmed.showtimeId, pageSize: 1, page: 2 }).expect(200);
    expect(result.body.totalItems).toBe(2);
    expect(next.body.totalItems).toBe(2);
    expect([result.body.items[0].bookingId, next.body.items[0].bookingId]).toEqual([confirmed.bookingId, secondary].sort().reverse());
    const filtered = await search("admin", { cinemaClusterId: cinemaId, status: "confirmed", bookingCode: ` ${confirmed.bookingCode} ` }).expect(200);
    expect(filtered.body.items.map(({ bookingId }) => bookingId)).toEqual([confirmed.bookingId]);
    const empty = await search("admin", { cinemaClusterId: otherCluster, showtimeId: confirmed.showtimeId }).expect(200);
    expect(empty.body).toEqual({ items: [], totalItems: 0, page: 1, pageSize: 20 });
  });

  it("uses live Manager scope and conceals a booking after reassignment", async () => {
    await search("manager", { cinemaClusterId: otherCluster }).expect(403);
    await db("users").where({ id: operator.manager.id }).update({ cinema_cluster_id: otherCluster });
    try {
      const result = await search("manager", { showtimeId: confirmed.showtimeId }).expect(200);
      expect(result.body.totalItems).toBe(0);
      const outside = await client.get(`${path}/${confirmed.bookingId}`).set(headers.manager).expect(404);
      const missing = await client.get(`${path}/${randomUUID()}`).set(headers.manager).expect(404);
      expect(outside.body.code).toBe(missing.body.code);
    } finally {
      await db("users").where({ id: operator.manager.id }).update({ cinema_cluster_id: cinemaId });
    }
  });

  it("returns the stored check-in time to authorized booking readers", async () => {
    const booking = await createBookingFixture();
    await confirmBooking(client, booking);
    const [admitted, other] = await db("tickets").where({ booking_id: booking.bookingId }).orderBy("id");
    const instant = "2026-12-20T11:15:46.123Z";
    await db.transaction(async (tx) => {
      await tx("tickets").where({ id: admitted.id }).update({ status: "checked_in" });
      await tx("check_ins").insert({
        ticket_id: admitted.id, showtime_id: booking.showtimeId,
        checked_in_by: operator.staff.id, checked_in_at: new Date(instant),
      });
    });
    const detail = path + "/" + booking.bookingId;
    for (const role of ["admin", "manager"]) {
      const { body } = await client.get(detail).set(headers[role]).expect(200).expect("Cache-Control", "no-store");
      expect(body.tickets).toEqual([
        { ticketId: admitted.id, seatLabels: expect.any(Array), seatType: expect.any(String), status: "checked_in", checkedInAt: instant },
        { ticketId: other.id, seatLabels: expect.any(Array), seatType: expect.any(String), status: "valid", checkedInAt: null },
      ]);
      if (role === "admin") expect(body.cancellation).toEqual({ eligible: false, reason: "TICKET_CHECKED_IN" });
      else expect(body).not.toHaveProperty("cancellation");
    }
    await db("tickets").where({ id: other.id }).update({ status: "checked_in" });
    const historical = await client.get(detail).set(headers.manager).expect(200);
    expect(historical.body.tickets[1]).toMatchObject({ ticketId: other.id, status: "checked_in", checkedInAt: null });
    await client.get(detail).expect(401);
    await client.get(detail).set(headers.staff).expect(403);
    await client.get(detail).set(headers.customer).expect(403);
    await db("users").where({ id: operator.manager.id }).update({ cinema_cluster_id: otherCluster });
    try {
      const outside = await client.get(detail).set(headers.manager).expect(404);
      const missing = await client.get(path + "/" + randomUUID()).set(headers.manager).expect(404);
      expect(outside.body.code).toBe(missing.body.code);
      expect(outside.body).not.toHaveProperty("tickets");
    } finally {
      await db("users").where({ id: operator.manager.id }).update({ cinema_cluster_id: cinemaId });
    }
  });


  it("returns historical prices and tickets without exposing private fields", async () => {
    const response = await client.get(`${path}/${confirmed.bookingId}`).set(headers.manager).expect(200);
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(response.body).toMatchObject({
      bookingId: confirmed.bookingId, maskedName: "T*** T*** ***", maskedEmail: "***@example.test",
      refundStatus: "none", totalVnd: 290000,
      seats: [{ seatLabels: ["A1"], amountVnd: 90000 }, { seatLabels: ["H1", "H2"], amountVnd: 200000 }],
    });
    expect(response.body.tickets).toHaveLength(2);
    expect(response.body).not.toHaveProperty("cancellation");
    for (const ticket of response.body.tickets) {
      expect(ticket).not.toHaveProperty("qrPayload");
      expect(ticket.checkedInAt).toBeNull();
    }
    expect(JSON.stringify(response.body)).not.toContain("b@example.test");
    const admin = await client.get(`${path}/${confirmed.bookingId}`).set(headers.admin).expect(200);
    expect(admin.body.cancellation).toEqual({ eligible: true, reason: null });
    const pending = await client.get(`${path}/${secondary}`).set(headers.admin).expect(200);
    expect(pending.body).toMatchObject({ maskedName: null, maskedEmail: null, tickets: [], seats: [], totalVnd: 0 });
  });

  it.each([
    { page: 0 }, { page: 1.5 }, { page: "1" }, { pageSize: 101 },
    { bookingCode: " " }, { bookingCode: "<invalid>" }, { status: "unknown" },
    { showtimeId: "not-a-uuid" }, { sort: "status" },
  ])("rejects invalid search %j", async (body) => {
    await search("admin", body).expect(422);
  });
  /** @param {string} bookingId @param {unknown} reason @param {string} [key] @param {string} [role] */
  function adminCancel(bookingId, reason, key = randomUUID(), role = "admin") {
    return client.post(`${path}/${bookingId}/cancel`).set(headers[role] ?? {})
      .set("Idempotency-Key", key).send({ reason });
  }

  it("requires Admin authority, a valid reason and a key for OPS-09", async () => {
    for (const role of ["manager", "staff", "customer", "anonymous"]) {
      await adminCancel(confirmed.bookingId, "Khách yêu cầu", randomUUID(), role)
        .expect(role === "anonymous" ? 401 : 403);
    }
    for (const reason of [undefined, "", "   ", "a".repeat(256), 1]) {
      await adminCancel(confirmed.bookingId, reason).expect(422);
    }
    await adminCancel(confirmed.bookingId, "Khách yêu cầu", "invalid").expect(400);
    await adminCancel(randomUUID(), "Khách yêu cầu").expect(404);
  });

  it("cancels once and preserves the first Admin audit and locked amounts under replay and races", async () => {
    const fixture = await createBookingFixture();
    await confirmBooking(client, fixture);
    const key = randomUUID();
    const [first, repeat] = await Promise.all([
      adminCancel(fixture.bookingId, "  Khách yêu cầu  ", key),
      adminCancel(fixture.bookingId, "Khách yêu cầu", key),
    ]);
    expect(first.status).toBe(200);
    expect(repeat.status).toBe(200);
    expect(first.body).toEqual(repeat.body);
    expect(first.body).toMatchObject({ bookingId: fixture.bookingId, status: "cancelled", refundStatus: "required" });
    await adminCancel(fixture.bookingId, "Lý do khác", key).expect(409)
      .expect(({ body }) => expect(body.code).toBe("IDEMPOTENCY_CONFLICT"));
    await adminCancel(fixture.bookingId, "Lý do khác").expect(200);
    const booking = await db("bookings").where({ id: fixture.bookingId }).first();
    expect(booking).toMatchObject({
      cancellation_source: "admin", cancelled_by_user_id: operator.admin.id,
      cancellation_reason: "Khách yêu cầu", total_amount_vnd: "290000",
    });
    expect(await db("tickets").where({ booking_id: fixture.bookingId }).pluck("status"))
      .toEqual(["cancelled", "cancelled"]);
    expect(await db("showtime_seats").where({ showtime_id: fixture.showtimeId }).pluck("status"))
      .toEqual(["available", "available", "available"]);
    expect(await db("core_outbox_events").where({ event_type: "payment_compensation.required" })
      .whereRaw("payload->>'bookingId' = ?", [fixture.bookingId]))
      .toHaveLength(1);
  });

  it("rejects pending, closed and checked-in bookings without a refund obligation", async () => {
    await adminCancel(secondary, "Pending").expect(409).expect(({ body }) => expect(body.code).toBe("CONFLICT"));
    const closed = await createBookingFixture();
    await confirmBooking(client, closed);
    await db("showtimes").where({ id: closed.showtimeId })
      .update({ scheduled_start: new Date("2000-01-01T00:00:00Z"), scheduled_end: new Date("2000-01-01T01:00:00Z") });
    await adminCancel(closed.bookingId, "Closed").expect(409)
      .expect(({ body }) => expect(body.code).toBe("SHOWTIME_CLOSED"));

    const admitted = await createBookingFixture();
    await confirmBooking(client, admitted);
    await db("tickets").where({ booking_id: admitted.bookingId }).update({ status: "checked_in" });
    await adminCancel(admitted.bookingId, "Admitted").expect(409)
      .expect(({ body }) => expect(body.code).toBe("CONFLICT"));
    for (const { bookingId } of [closed, admitted]) {
      const booking = await db("bookings").where({ id: bookingId }).first();
      expect(booking).toMatchObject({ status: "confirmed", refund_status: "none", cancellation_reason: null });
    }
  });

  it("rolls back Admin audit and replay when refund outbox insertion fails", async () => {
    const fixture = await createBookingFixture();
    await confirmBooking(client, fixture);
    await db.raw("alter table core_outbox_events add constraint reject_admin_refund_test check (event_type <> 'payment_compensation.required') not valid");
    try {
      await adminCancel(fixture.bookingId, "Lỗi giao dịch").expect(500);
      const booking = await db("bookings").where({ id: fixture.bookingId }).first();
      expect(booking).toMatchObject({ status: "confirmed", refund_status: "none", cancellation_reason: null });
      expect(await db("booking_cancellation_replays").where({ booking_id: fixture.bookingId })).toHaveLength(0);
      expect(await db("tickets").where({ booking_id: fixture.bookingId }).pluck("status")).toEqual(["valid", "valid"]);
    } finally {
      await db.raw("alter table core_outbox_events drop constraint reject_admin_refund_test");
    }
  });

  it("serializes Admin cancellation behind a concurrent ticket admission", async () => {
    const fixture = await createBookingFixture();
    await confirmBooking(client, fixture);
    const checker = await db.transaction();
    let submitted;
    try {
      await checker("showtimes").where({ id: fixture.showtimeId }).forUpdate().first();
      await checker("bookings").where({ id: fixture.bookingId }).forUpdate().first();
      const ticket = await checker("tickets").where({ booking_id: fixture.bookingId }).forUpdate().first();
      await checker("tickets").where({ id: ticket.id }).update({ status: "checked_in" });
      const { rows: [session] } = await checker.raw("select pg_backend_pid() as pid");
      submitted = adminCancel(fixture.bookingId, "Yêu cầu đồng thời").then((response) => response);
      await vi.waitFor(async () => {
        const { rows } = await db.raw("select pid from pg_stat_activity where ? = any(pg_blocking_pids(pid))", [session.pid]);
        expect(rows).toHaveLength(1);
      }, { timeout: 4000 });
    } finally {
      await checker.commit();
    }
    expect((await submitted).status).toBe(409);
    expect(await db("bookings").where({ id: fixture.bookingId }).first()).toMatchObject({
      status: "confirmed", refund_status: "none", cancellation_reason: null,
    });
  });

  it("requires a correlated verified refund and preserves completion on duplicate delivery", async () => {
    const fixture = await createBookingFixture();
    await confirmBooking(client, fixture);
    const key = randomUUID();
    await adminCancel(fixture.bookingId, "Hoàn tiền", key).expect(200);
    const detailPath = `${path}/${fixture.bookingId}`;
    const awaiting = await client.get(detailPath).set(headers.admin).expect(200);
    expect(awaiting.body).toMatchObject({ status: "cancelled", refundStatus: "required" });

    const jobs = () => db("core_outbox_events").where({ event_type: "payment_compensation.required" })
      .whereRaw("payload->>'bookingId' = ?", [fixture.bookingId]);
    const job = await jobs().first();
    await db("core_outbox_events").where({ id: job.id }).update({ next_retry_at: new Date(0) });
    const submitCompensation = vi.fn();
    const lookupCompensation = vi.fn().mockResolvedValue({ kind: "missing" });
    submitCompensation.mockResolvedValueOnce({ kind: "retry", code: "timeout" })
      .mockResolvedValueOnce({ kind: "found", value: { ...job.payload, status: "required", completedAt: null } });
    const dispatcher = createCompensationDispatcher({
      db, logger, client: { submitCompensation, lookupCompensation },
    });
    expect(await dispatcher.processNext()).toBe(true);
    expect(submitCompensation).toHaveBeenCalledExactlyOnceWith(job.payload, job.request_id);
    const stillPending = await client.get(detailPath).set(headers.admin).expect(200);
    expect(stillPending.body.refundStatus).toBe("required");

    await db("core_outbox_events").where({ id: job.id }).update({ next_retry_at: new Date(0) });
    expect(await dispatcher.processNext()).toBe(true);
    expect(lookupCompensation).toHaveBeenCalledExactlyOnceWith(job.operation_id, job.request_id);
    expect(submitCompensation.mock.calls).toEqual([[job.payload, job.request_id], [job.payload, job.request_id]]);
    expect(await jobs().first()).toMatchObject({ status: "delivered", attempts: 2 });
    expect((await client.get(detailPath).set(headers.admin).expect(200)).body.refundStatus).toBe("required");

    const completedAt = new Date().toISOString();
    const verified = {
      type: "payment_compensation_result", eventId: randomUUID(), occurredAt: completedAt,
      operationId: job.operation_id, paymentId: job.payload.paymentId, bookingId: fixture.bookingId,
      kind: "refund", status: "completed", completedAt,
    };
    await deliverPaymentEvent(client, { ...verified, eventId: randomUUID(), paymentId: randomUUID() }, 409);
    expect((await client.get(detailPath).set(headers.admin).expect(200)).body.refundStatus).toBe("required");
    await deliverPaymentEvent(client, verified);
    await deliverPaymentEvent(client, verified);
    await deliverPaymentEvent(client, {
      ...verified, eventId: randomUUID(), status: "required", completedAt: null,
    });
    const replay = await adminCancel(fixture.bookingId, "Hoàn tiền", key).expect(200);
    expect(replay.body.refundStatus).toBe("completed");
    expect((await client.get(detailPath).set(headers.admin).expect(200)).body.refundStatus).toBe("completed");
    expect((await search("admin", { bookingCode: fixture.bookingCode }).expect(200)).body.items[0].refundStatus).toBe("completed");
    expect(await jobs()).toHaveLength(1);
  });

});
