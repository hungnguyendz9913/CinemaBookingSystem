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
    await db.migrate.down();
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
