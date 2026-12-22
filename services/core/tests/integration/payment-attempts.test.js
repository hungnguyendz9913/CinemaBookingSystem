import { generateKeyPairSync, randomBytes, randomUUID } from "node:crypto";
import knex from "knex";
import request from "supertest";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { decodeJwt } from "jose";
import { createKnexConfig } from "../../knexfile.js";
import { createApp } from "../../src/app.js";
import { parseEnv } from "../../src/config/env.js";
import { createLogger } from "../../src/config/logger.js";
import { signAccessToken } from "../../src/services/access-token.js";
import { sha256Hex } from "../../src/services/payload-crypto.js";

const schema = "core_payment_" + randomUUID().replaceAll("-", "");
const db = knex({ ...createKnexConfig(), searchPath: [schema, "public"] });
const config = parseEnv({
  NODE_ENV: "test",
  CORE_DATABASE_URL: process.env.CORE_DATABASE_URL,
  APP_ORIGIN: "http://localhost:3000",
  CORS_ALLOWED_ORIGINS: "http://localhost:3000",
  JWT_ACCESS_SECRET: "1".repeat(48),
  REFRESH_TOKEN_PEPPER: "2".repeat(48),
  RATE_LIMIT_HMAC_KEY: "3".repeat(48),
  OUTBOX_ENCRYPTION_KEY: `k1:${"ab".repeat(32)}`,
  S2S_ED25519_PRIVATE_KEY: generateKeyPairSync("ed25519")
    .privateKey.export({ type: "pkcs8", format: "der" })
    .toString("base64"),
  NOTIFICATION_SERVICE_URL: "http://notification:4002",
  NOTIFICATION_S2S_API_KEY: "4".repeat(32),
});
const logger = createLogger({ level: "silent" });
const api = () => request(createApp({ db, config, logger }));
const user = {
  id: randomUUID(),
  email: "core-payment-owner@example.test",
  full_name: "Owner",
  role_code: "customer",
  session_version: 1,
  email_verified_at: new Date(),
};
const cinema = randomUUID(),
  room = randomUUID(),
  movie = randomUUID();
const map = randomUUID(),
  layout = randomUUID(),
  seat = randomUUID();
const bookingPath = (id) => `/api/v1/bookings/${id}/payment-attempts`;
const mode = { mode: "simulated" };

beforeAll(async () => {
  await db.schema.createSchema(schema);
  await db.migrate.latest();
  await db("roles").insert({ code: "customer", name: "Customer" });
  await db("users").insert(user);
  await db("cinema_clusters").insert({
    id: cinema,
    name: "Payment Test",
    location: "Test",
  });
  await db("screening_rooms").insert({
    id: room,
    cinema_cluster_id: cinema,
    name: "Room",
  });
  await db("movies").insert({
    id: movie,
    title: "Payment Test",
    description: "Test",
    duration_minutes: 90,
  });
  await db("seat_maps").insert({ id: map, screening_room_id: room });
  await db("seat_map_versions").insert({
    id: layout,
    seat_map_id: map,
    version_number: 1,
    is_current: true,
  });
  await db("seats").insert({
    id: seat,
    seat_map_version_id: layout,
    row_label: "A",
    seat_number: 1,
    seat_label: "A1",
    segment_index: 0,
    segment_order: 0,
    grid_x: 0,
    grid_y: 0,
    seat_type: "regular",
  });
});

afterAll(async () => {
  try {
    await db.schema.dropSchemaIfExists(schema, true);
  } finally {
    await db.destroy();
  }
});

async function fixture({
  guest = false,
  locked = true,
  holdExpired = false,
  closed = false,
  ownsSeat = true,
  holdDurationMs = 600_000,
} = {}) {
  const id = randomUUID(),
    showtime = randomUUID(),
    hold = randomUUID();
  const inventory = randomUUID(),
    selection = randomUUID();
  const guestToken = guest ? randomBytes(32).toString("base64url") : null;
  const offset =
    Number((await db("showtimes").count("* as count").first()).count) + 1;
  const start = new Date(Date.now() + offset * 86400_000);
  const {
    rows: [clock],
  } = await db.raw("SELECT clock_timestamp() AS now");
  const expiresAt = new Date(+clock.now + (holdExpired ? 0 : holdDurationMs));
  await db("showtimes").insert({
    id: showtime,
    movie_id: movie,
    screening_room_id: room,
    seat_map_version_id: layout,
    scheduled_start: start,
    scheduled_end: new Date(+start + 5400_000),
    format: "2d",
    status: closed ? "draft" : "on_sale",
    created_by: user.id,
  });
  await db("bookings").insert({
    id,
    showtime_id: showtime,
    booking_code: id.replaceAll("-", ""),
    user_id: guest ? null : user.id,
    checkout_token_hash: guestToken ? sha256Hex(guestToken) : null,
    is_locked: locked,
    locked_at: locked ? new Date() : null,
    ticket_total_vnd: 90000,
    total_amount_vnd: 90000,
  });
  if (guestToken) {
    await db("guest_checkout_sessions").insert({
      token_hash: sha256Hex(guestToken),
      bootstrap_expires_at: new Date(0),
    });
    await db("guest_checkout_grants").insert({
      token_hash: sha256Hex(guestToken),
      booking_id: id,
      expires_at: new Date(Date.now() + 1_800_000),
    });
  }
  await db("seat_reservations").insert({
    id: hold,
    booking_id: id,
    showtime_id: showtime,
    expires_at: expiresAt,
  });
  await db("showtime_seats").insert({
    id: inventory,
    showtime_id: showtime,
    seat_id: seat,
    status: ownsSeat ? "held" : "available",
    active_reservation_id: ownsSeat ? hold : null,
  });
  await db("seat_reservation_items").insert({
    seat_reservation_id: hold,
    showtime_seat_id: inventory,
  });
  await db("seat_selections").insert({
    id: selection,
    booking_id: id,
    seat_type: "regular",
    unit_label: "A1",
    unit_price_vnd: 90000,
  });
  await db("seat_selection_items").insert({
    seat_selection_id: selection,
    showtime_seat_id: inventory,
  });
  const headers = guestToken
    ? { Cookie: `guest_checkout=${guestToken}`, Origin: config.APP_ORIGIN }
    : { Authorization: `Bearer ${await signAccessToken({ config, user })}` };
  return { id, hold, inventory, expiresAt, guestToken, headers };
}

it("requires authorization and validates keys, request bodies, Origin and path IDs", async () => {
  const owner = await fixture();
  const guest = await fixture({ guest: true });
  const client = api();
  await client
    .get(bookingPath(owner.id) + "/" + randomUUID())
    .expect(401)
    .expect("Cache-Control", "no-store");
  await client
    .post(bookingPath(guest.id))
    .set(guest.headers)
    .set("Origin", "https://other.example.test")
    .set("Idempotency-Key", randomUUID())
    .send(mode)
    .expect(403);
  await client
    .post(bookingPath(owner.id))
    .set(owner.headers)
    .send(mode)
    .expect(400);
  await client
    .post(bookingPath(owner.id))
    .set(owner.headers)
    .set("Idempotency-Key", randomUUID())
    .send({ mode: "wrong" })
    .expect(422);
  await client
    .get(bookingPath(owner.id) + "/invalid")
    .set(owner.headers)
    .expect(422);
  await client
    .get(bookingPath(guest.id) + "/" + randomUUID())
    .set(owner.headers)
    .expect(404);
  await client
    .get(bookingPath(owner.id) + "/" + randomUUID())
    .set(owner.headers)
    .expect(404);
});

it("rate-limits authorized status polling", async () => {
  const guest = await fixture({ guest: true });
  const client = api();
  const path = bookingPath(guest.id) + "/" + randomUUID();
  for (let i = 0; i < 60; i++) {
    const response = await client.get(path).set(guest.headers);
    if (response.status === 429) {
      expect(response.body.code).toBe("RATE_LIMIT_EXCEEDED");
      expect(response.headers).toHaveProperty("retry-after");
      return;
    }
  }
  expect.fail("The polling budget permitted all 60 requests");
});

it("keeps malformed checkout payment responses private before JSON parsing", async () => {
  const owner = await fixture();
  await api()
    .post(bookingPath(owner.id))
    .set(owner.headers)
    .set("Idempotency-Key", randomUUID())
    .type("json")
    .send("{")
    .expect(400)
    .expect("Cache-Control", "no-store");
});

it("keeps one attempt and one intent across concurrent submissions and replay", async () => {
  const owner = await fixture();
  const client = api();
  const key = randomUUID();
  const submit = (intent = key, input = mode) =>
    client
      .post(bookingPath(owner.id))
      .set(owner.headers)
      .set("Idempotency-Key", intent)
      .send(input);
  const [first, same] = await Promise.all([submit(), submit()]);
  expect(first.status).toBe(202);
  expect(same.status).toBe(202);
  expect(same.body).toEqual(first.body);
  const attempt = first.body;
  expect(attempt).toMatchObject({
    bookingId: owner.id,
    amountVnd: 90000,
    status: "pending",
    confirmation: "pending",
    expiresAt: owner.expiresAt.toISOString(),
  });
  expect((await submit(randomUUID())).body.code).toBe("PAYMENT_IN_PROGRESS");
  const [row] = await db("booking_payments").where({ booking_id: owner.id });
  const jobs = await db("core_outbox_events").where({
    aggregate_id: row.id,
    target_service: "payment",
  });
  expect(jobs).toHaveLength(1);
  expect(jobs[0].payload).toMatchObject({
    operationId: row.operation_id,
    bookingId: owner.id,
    expiresAt: owner.expiresAt.toISOString(),
  });
  expect(row.operation_id).not.toBe(row.id);
  expect((await submit().expect(202)).body).toEqual(attempt);
  expect((await submit(key, { mode: "vnpay_sandbox" })).body.code).toBe(
    "IDEMPOTENCY_CONFLICT",
  );
  const other = await fixture();
  const competing = (key) =>
    client
      .post(bookingPath(other.id))
      .set(other.headers)
      .set("Idempotency-Key", key)
      .send(mode);
  const responses = await Promise.all([
    competing(randomUUID()),
    competing(randomUUID()),
  ]);
  expect(responses.map(({ status }) => status).sort()).toEqual([202, 409]);
  expect(responses.find(({ status }) => status === 409).body.code).toBe(
    "PAYMENT_IN_PROGRESS",
  );
});

it("rolls back the entire acceptance when the outbox write fails", async () => {
  const owner = await fixture();
  await db.raw(
    "ALTER TABLE core_outbox_events ADD CONSTRAINT reject_payment_fixture CHECK (target_service <> 'payment') NOT VALID",
  );
  try {
    await api()
      .post(bookingPath(owner.id))
      .set(owner.headers)
      .set("Idempotency-Key", randomUUID())
      .send(mode)
      .expect(500);
    expect(
      await db("booking_payments").where({ booking_id: owner.id }),
    ).toEqual([]);
    expect(
      await db("booking_payment_replays").where({ booking_id: owner.id }),
    ).toEqual([]);
  } finally {
    await db.raw(
      "ALTER TABLE core_outbox_events DROP CONSTRAINT reject_payment_fixture",
    );
  }
});

it("replays a Guest intent after the hold expires while respecting grant expiry", async () => {
  const guest = await fixture({ guest: true });
  const client = api();
  const key = randomUUID();
  const submit = () =>
    client
      .post(bookingPath(guest.id))
      .set(guest.headers)
      .set("Idempotency-Key", key)
      .send(mode);
  const { body } = await submit().expect(202);
  await db("seat_reservations")
    .where({ id: guest.hold })
    .update({ expires_at: new Date(0) });
  expect((await submit().expect(202)).body).toEqual(body);
  await client
    .get(bookingPath(guest.id) + "/" + body.id)
    .set(guest.headers)
    .expect(200);
  await db("guest_checkout_grants")
    .where({ booking_id: guest.id })
    .update({ expires_at: new Date(0) });
  await submit().expect(401);
  await client
    .get(bookingPath(guest.id) + "/" + body.id)
    .set(guest.headers)
    .expect(401);
});

it.each([
  [{ locked: false }, mode, "CONFLICT"],
  [{ closed: true }, mode, "SHOWTIME_CLOSED"],
  [{ holdExpired: true }, mode, "HOLD_EXPIRED"],
  [{ ownsSeat: false }, mode, "HOLD_EXPIRED"],
  [{}, { mode: "vnpay_sandbox" }, "PAYMENT_MODE_UNAVAILABLE"],
])("rejects ineligible initiation (%j)", async (booking, input, expected) => {
  const owner = await fixture(booking);
  const result = await api()
    .post(bookingPath(owner.id))
    .set(owner.headers)
    .set("Idempotency-Key", randomUUID())
    .send(input)
    .expect(409);
  expect(result.body.code).toBe(expected);
  expect(await db("booking_payments").where({ booking_id: owner.id })).toEqual(
    [],
  );
});

it("returns HOLD_EXPIRED after Core has already reaped the original hold", async () => {
  const owner = await fixture({ holdExpired: true });
  await db("bookings")
    .where({ id: owner.id })
    .update({ status: "expired", expired_at: db.fn.now() });
  const result = await api()
    .post(bookingPath(owner.id))
    .set(owner.headers)
    .set("Idempotency-Key", randomUUID())
    .send(mode)
    .expect(409);
  expect(result.body.code).toBe("HOLD_EXPIRED");
});

async function relayFixture(options = {}) {
  await db("core_outbox_events")
    .where({ target_service: "payment" })
    .update({ status: "failed_terminal" });
  const owner = await fixture(options);
  const { body: attempt } = await api()
    .post(bookingPath(owner.id))
    .set(owner.headers)
    .set("Idempotency-Key", randomUUID())
    .send(mode)
    .expect(202);
  const job = await db("core_outbox_events")
    .where({ aggregate_id: attempt.id })
    .first();
  return { owner, attempt, job };
}

it("recovers a lost acknowledgement with one lookup and never touches Notification jobs", async () => {
  const { job, attempt } = await relayFixture();
  const notification = randomUUID();
  await db("core_outbox_events").insert({
    operation_id: notification,
    target_service: "notification",
    event_type: "test.notification",
    aggregate_id: attempt.id,
    payload: {},
    request_id: randomUUID(),
  });
  const key = randomUUID();
  const { createPaymentClient } =
    await import("../../src/services/payment-client.js");
  const { createPaymentWorker } =
    await import("../../src/workers/payment-worker.js");
  const paymentId = randomUUID();
  const fetchImpl = vi
    .fn()
    .mockRejectedValueOnce(Error("lost ACK"))
    .mockResolvedValueOnce(
      Response.json({
        ...job.payload,
        paymentId,
        status: "pending",
        amountCollectedVnd: null,
        evidenceSource: null,
        redirectUrl: null,
      }),
    );
  const cfg = {
    ...config,
    PAYMENT_SERVICE_URL: "http://payment:4001",
    PAYMENT_S2S_API_KEY: key,
  };
  const makeWorker = () =>
    createPaymentWorker({
      db,
      logger,
      client: createPaymentClient(cfg, fetchImpl),
    });
  await Promise.all([makeWorker().processNext(), makeWorker().processNext()]);
  expect(fetchImpl).toHaveBeenCalledTimes(1);
  await db("core_outbox_events")
    .where({ id: job.id })
    .update({ next_retry_at: new Date(0) });
  await makeWorker().processNext();
  expect(fetchImpl).toHaveBeenCalledTimes(2);
  expect(fetchImpl.mock.calls[1][0]).toContain(job.operation_id);
  expect(
    fetchImpl.mock.calls.map(
      ([, init]) => decodeJwt(init.headers.Authorization.slice(7)).scope,
    ),
  ).toEqual(["payment:write", "payment:read"]);
  expect(fetchImpl.mock.calls[0][1].headers["X-API-Key"]).toBe(key);
  expect(
    await db("core_outbox_events")
      .where({ operation_id: notification })
      .first("status"),
  ).toEqual({ status: "pending" });
  expect(
    await db("booking_payments").where({ id: attempt.id }).first("payment_id"),
  ).toEqual({ payment_id: paymentId });
});

it("fences an expired worker lease and ignores a stale acknowledgement", async () => {
  const { job, attempt } = await relayFixture();
  const { createPaymentWorker } =
    await import("../../src/workers/payment-worker.js");
  let markStarted = () => {};
  const started = new Promise((resolve) => {
    markStarted = () => resolve(undefined);
  });
  const paymentId = randomUUID();
  const current = {
    ...job.payload,
    paymentId,
    status: "succeeded",
    amountCollectedVnd: 90000,
    evidenceSource: "simulated",
    redirectUrl: null,
  };
  const lookup = vi.fn().mockResolvedValue({ kind: "found", value: current });
  let releaseStale = () => {};
  /** @type {Promise<import("../../src/services/payment-client.js").PaymentResult>} */
  const stale = new Promise((resolve) => {
    releaseStale = () =>
      resolve({
        kind: "found",
        value: {
          ...current,
          status: "pending",
          amountCollectedVnd: null,
          evidenceSource: null,
        },
      });
  });
  const submit = vi.fn(() => {
    markStarted();
    return stale;
  });
  const deps = { db, logger, client: { lookup, submit } };
  const prior = createPaymentWorker(deps).processNext();
  await started;
  try {
    await db("core_outbox_events")
      .where({ id: job.id })
      .update({ locked_until: new Date(0) });
    await createPaymentWorker(deps).processNext();
  } finally {
    releaseStale();
    await prior;
  }
  expect(submit).toHaveBeenCalledTimes(1);
  expect(
    await db("booking_payments")
      .where({ id: attempt.id })
      .first("attempt_status", "payment_id"),
  ).toEqual({ attempt_status: "succeeded", payment_id: paymentId });
  expect(
    await db("core_outbox_events")
      .where({ id: job.id })
      .first("status", "attempts"),
  ).toEqual({ status: "delivered", attempts: 1 });
});

it("preserves the delivery budget and stops mutation at cutoff or after the sixth submission", async () => {
  const { job, owner } = await relayFixture({ holdDurationMs: 7_200_000 });
  const { createPaymentWorker } =
    await import("../../src/workers/payment-worker.js");
  const lookup = vi.fn().mockResolvedValue({ kind: "missing" });
  const submit = vi.fn().mockResolvedValue({ kind: "retry", code: "http_503" });
  const worker = createPaymentWorker({
    db,
    logger,
    client: { lookup, submit },
  });
  for (let round = 0; round < 7; round++) {
    await db("core_outbox_events")
      .where({ id: job.id })
      .update({ next_retry_at: new Date(0) });
    await worker.processNext();
  }
  expect(submit).toHaveBeenCalledTimes(6);
  expect(
    (await db("core_outbox_events").where({ id: job.id }).first()).attempts,
  ).toBe(6);
  const cutoff = await relayFixture();
  await db("seat_reservations")
    .where({ id: cutoff.owner.hold })
    .update({ expires_at: new Date(0) });
  await worker.processNext();
  expect(submit).toHaveBeenCalledTimes(6);
  expect(
    (await db("core_outbox_events").where({ id: cutoff.job.id }).first())
      .status,
  ).toBe("failed_terminal");
  expect((await db("bookings").where({ id: owner.id }).first()).status).toBe(
    "pending",
  );
});

it("returns verified execution from status reads and preserves it on later uncertainty", async () => {
  const { job, owner, attempt } = await relayFixture();
  const path = bookingPath(owner.id) + "/" + attempt.id;
  const amount = job.payload.amountVnd;
  const value = {
    ...job.payload,
    paymentId: randomUUID(),
    status: "succeeded",
    amountCollectedVnd: amount,
    evidenceSource: "simulated",
    redirectUrl: null,
  };
  const lookup = vi
    .fn()
    .mockResolvedValueOnce({
      kind: "found",
      value: { ...value, bookingId: randomUUID() },
    })
    .mockResolvedValueOnce({ kind: "found", value })
    .mockResolvedValue({ kind: "retry", code: "network_error" });
  const submit = vi.fn();
  const client = request(
    createApp({ db, config, logger, paymentClient: { lookup, submit } }),
  );
  expect(
    (await client.get(path).set(owner.headers).expect(200)).body,
  ).toMatchObject({
    status: "pending",
    amountCollectedVnd: null,
    canStartNewAttempt: false,
  });
  const first = await client.get(path).set(owner.headers).expect(200);
  expect(first.body).toMatchObject({
    status: "succeeded",
    confirmation: "pending",
    amountCollectedVnd: amount,
    canStartNewAttempt: false,
  });
  expect((await client.get(path).set(owner.headers).expect(200)).body).toEqual(
    first.body,
  );
  expect(submit).not.toHaveBeenCalled();
  expect(
    await db("showtime_seats")
      .where({ id: owner.inventory })
      .first("status", "active_reservation_id"),
  ).toEqual({ status: "held", active_reservation_id: owner.hold });
  expect(
    await db("bookings")
      .where({ id: owner.id })
      .first("status", "confirming_payment_id"),
  ).toEqual({ status: "pending", confirming_payment_id: null });
});

it("shows the latest attempt on checkout reload and permits retry after verified failure", async () => {
  const { job, owner, attempt } = await relayFixture();
  const token = randomUUID();
  await db("checkout_confirmations").insert({
    booking_id: owner.id,
    key: token,
    expected_version: token,
    review_version: token,
    result: {
      quote: { totalVnd: 90000 },
      checkoutLocked: true,
      latestAttempt: null,
    },
    expires_at: new Date(Date.now() + 3600_000),
  });
  const startPath = bookingPath(owner.id);
  const bookingUrl = `/api/v1/bookings/${owner.id}`;
  const lookup = vi.fn().mockResolvedValue({
    kind: "found",
    value: {
      ...job.payload,
      paymentId: randomUUID(),
      status: "failed",
      amountCollectedVnd: null,
      evidenceSource: null,
      redirectUrl: null,
    },
  });
  const client = request(
    createApp({
      db,
      config,
      logger,
      paymentClient: { lookup, submit: vi.fn() },
    }),
  );
  expect(
    (await client.get(bookingUrl).set(owner.headers).expect(200)).body,
  ).toMatchObject({
    latestAttempt: { id: attempt.id, status: "pending" },
    canStartNewAttempt: false,
    quote: { totalVnd: 90000 },
  });
  const failure = await client
    .get(startPath + "/" + attempt.id)
    .set(owner.headers)
    .expect(200);
  expect(failure.body).toMatchObject({
    status: "failed",
    confirmation: "not_applicable",
    canStartNewAttempt: true,
  });
  // Simulate a database clock correction between two accepted intents.
  await db("booking_payments")
    .where({ id: attempt.id })
    .update({
      created_at: db.raw("clock_timestamp() + interval '1 second'"),
    });
  const later = await client
    .post(startPath)
    .set(owner.headers)
    .set("Idempotency-Key", randomUUID())
    .send(mode)
    .expect(202);
  expect(
    (await client.get(bookingUrl).set(owner.headers).expect(200)).body,
  ).toMatchObject({
    latestAttempt: { id: later.body.id, status: "pending" },
    canStartNewAttempt: false,
    quote: { totalVnd: 90000 },
  });
  expect(
    (
      await client
        .get(startPath + "/" + attempt.id)
        .set(owner.headers)
        .expect(200)
    ).body.status,
  ).toBe("failed");
});
