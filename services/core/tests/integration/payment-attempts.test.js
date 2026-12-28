import { createHash, createHmac, generateKeyPairSync, randomBytes, randomUUID } from "node:crypto";
import knex from "knex";
import request from "supertest";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { decodeJwt, SignJWT } from "jose";
import { paymentAttemptSchema } from "@cinema-booking-system/shared/schemas";
import { createKnexConfig } from "../../knexfile.js";
import { createApp } from "../../src/app.js";
import { parseEnv } from "../../src/config/env.js";
import { createLogger } from "../../src/config/logger.js";
import { reapExpiredHolds } from "../../src/repositories/seat-hold-repository.js";
import { signAccessToken } from "../../src/services/access-token.js";
import { sha256Hex } from "../../src/services/payload-crypto.js";

const schema = "core_payment_" + randomUUID().replaceAll("-", "");
const db = knex({ ...createKnexConfig(), searchPath: [schema, "public"] });
const paymentEventKey = generateKeyPairSync("ed25519");
const resultApiKey = "test-core-payment-result-api-key";
const resultHmac = "test-core-payment-result-hmac-key";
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
  PAYMENT_EVENTS_API_KEY_HASH: createHash("sha256").update(resultApiKey).digest("hex"),
  PAYMENT_EVENTS_PUBLIC_KEY: paymentEventKey.publicKey.export({ type: "spki", format: "der" }).toString("base64"),
  PAYMENT_WEBHOOK_HMAC_SECRET: resultHmac,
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
  await db.schema.createTable("test_payment_tickets", (table) => {
    table.uuid("selection_id").primary();
    table.uuid("booking_id").notNullable();
  });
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
  return { id, hold, inventory, showtime, expiresAt, guestToken, headers };
}

it.each([false, true])("returns the stored booking code only on authorized confirmed checkout reads (guest=%s)", async (guest) => {
  const { id, headers } = await fixture({ guest });
  const bookingCode = "Legacy-" + id.slice(0, 18);
  const version = randomUUID();
  const result = { id, status: "pending", checkoutLocked: true };
  await db("checkout_confirmations").insert({
    booking_id: id,
    key: version,
    expected_version: version,
    review_version: version,
    result,
    expires_at: new Date(Date.now() + 3600_000),
  });
  const client = api();
  const url = "/api/v1/bookings/" + id;
  const read = () => client.get(url).set(headers).expect("Cache-Control", "no-store").expect(200);
  expect((await read()).body).not.toHaveProperty("bookingCode");
  await db("bookings").where({ id }).update({ status: "expired", expired_at: new Date() });
  expect((await read()).body).toMatchObject({ status: "expired" });
  expect((await read()).body).not.toHaveProperty("bookingCode");
  await db("bookings").where({ id }).update({
    booking_code: bookingCode,
    status: "confirmed",
    confirmed_at: new Date(),
    confirming_payment_id: randomUUID(),
  });
  const confirmed = await read();
  const replay = await client.post(url + "/checkout-confirmation").set(headers)
    .set("Idempotency-Key", version)
    .send({ expectedVersion: version, reviewVersion: version }).expect(200);
  expect(replay.body).toEqual(result);
  expect((await client.get(url).expect(401)).body).not.toHaveProperty("bookingCode");
  if (guest) {
    const foreign = await fixture({ guest: true });
    expect((await client.get(url).set(foreign.headers).expect(404)).body).not.toHaveProperty("bookingCode");
    await db("guest_checkout_grants").where({ booking_id: id }).update({ expires_at: new Date(0) });
    expect((await client.get(url).set(headers).expect(401)).body).not.toHaveProperty("bookingCode");
    await db("guest_checkout_grants").where({ booking_id: id })
      .update({ expires_at: new Date(Date.now() + 3600_000) });
  } else {
    const other = { ...user, id: randomUUID(), email: "other-checkout-owner@example.test" };
    await db("users").insert(other);
    const token = await signAccessToken({ config, user: other });
    expect((await client.get(url).set("Authorization", "Bearer " + token).expect(404)).body)
      .not.toHaveProperty("bookingCode");
  }
  await db("bookings").where({ id }).update({
    status: "cancelled",
    cancelled_at: new Date(),
    cancellation_source: guest ? "booking_code" : "customer_owner",
    cancelled_by_user_id: guest ? null : user.id,
  });
  const cancelled = await read();
  expect(cancelled.body).toMatchObject({ status: "cancelled" });
  expect(cancelled.body).not.toHaveProperty("bookingCode");
  expect(confirmed.body).toMatchObject({ status: "confirmed", bookingCode });
});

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
  expect(jobs.map(({ event_type }) => event_type).sort()).toEqual([
    "payment_attempt.reconciliation_required", "payment_attempt.requested",
  ]);
  expect(jobs.find(({ event_type }) => event_type === "payment_attempt.reconciliation_required").payload)
    .toEqual({ originalOperationId: row.operation_id });
  expect(jobs.find(({ event_type }) => event_type === "payment_attempt.requested").payload).toMatchObject({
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
    .where({ aggregate_id: attempt.id, event_type: "payment_attempt.requested" })
    .first();
  return { owner, attempt, job };
}

function terminalEvent(job, overrides = {}) {
  return {
    type: "payment_attempt_result", eventId: randomUUID(), occurredAt: new Date().toISOString(),
    bookingId: job.payload.bookingId, operationId: job.operation_id, paymentId: randomUUID(),
    outcome: "failed", amountCollectedVnd: null, evidenceSource: "simulated", ...overrides,
  };
}

async function reportResult(event, client = api(), validProof = true) {
  const now = Math.floor(Date.now() / 1000);
  const payload = JSON.stringify(event);
  const proof = createHmac("sha256", resultHmac).update(`${now}\n${event.eventId}\n`).update(payload).digest("hex");
  const token = await new SignJWT({ scope: "payment-events:write" }).setProtectedHeader({ alg: "EdDSA" })
    .setIssuer("payment-service").setAudience("core-service").setIssuedAt(now)
    .setExpirationTime(now + 60).sign(paymentEventKey.privateKey);
  return client.post("/api/v1/internal/payment-events").type("json")
    .set("Authorization", `Bearer ${token}`).set("X-API-Key", resultApiKey).set("X-Request-Id", randomUUID())
    .set("X-Timestamp", String(now)).set("X-Event-Id", event.eventId).set("X-Signature", `sha256=${validProof ? proof : "0".repeat(64)}`)
    .send(payload);
}

it("binds a failed event before the acknowledgement and ignores a stale pending result", async () => {
  const { owner, attempt, job } = await relayFixture();
  const event = terminalEvent(job);
  expect((await reportResult(event)).status).toBe(204);
  const { createPaymentWorker } = await import("../../src/workers/payment-worker.js");
  await db("core_outbox_events").where({ id: job.id }).update({ attempts: 1 });
  const lookup = vi.fn().mockResolvedValue({ kind: "found", value: {
    ...job.payload, paymentId: event.paymentId, status: "pending",
    amountCollectedVnd: null, evidenceSource: null, redirectUrl: null,
  } });
  await createPaymentWorker({ db, logger, client: { lookup, submit: vi.fn() } }).processNext();
  expect(lookup).toHaveBeenCalledOnce();
  const result = await api().get(`${bookingPath(owner.id)}/${attempt.id}`).set(owner.headers).expect(200);
  expect(result.body).toMatchObject({ status: "failed", canStartNewAttempt: true });
  expect(await db("booking_payments").where({ id: attempt.id }).first("payment_id")).toEqual({ payment_id: event.paymentId });
});

it.each(["refund", "reversal"])("projects a verified %s before command ACK without regressing state", async (kind) => {
  const { owner, job, attempt } = await relayFixture();
  const lock = randomUUID();
  await db("checkout_confirmations").insert({
    booking_id: owner.id, key: lock, expected_version: lock, review_version: lock,
    result: { quote: { totalVnd: 90000 }, checkoutLocked: true, compensations: [], latestAttempt: null },
    expires_at: new Date(Date.now() + 3600_000),
  });
  const charge = successEvent(job, { amountCollectedVnd: kind === "refund" ? 90000 : 85500 });
  const client = request(createApp({ db, config, logger, writeTicketIntent: ticketWriterFixture }));
  expect((await reportResult(charge, client)).status).toBe(204);
  if (kind === "refund") {
    await db("bookings").where({ id: owner.id }).update({
      status: "cancelled", cancelled_at: new Date(), cancellation_source: "customer_owner",
      cancelled_by_user_id: user.id, refund_status: "required",
    });
    await db("booking_payments").where({ id: attempt.id }).update({
      compensation_status: "required", compensation_reason: "user_cancellation",
    });
    const operationId = randomUUID();
    await db("core_outbox_events").insert({
      operation_id: operationId, event_type: "payment_compensation.required", aggregate_id: attempt.id,
      target_service: "payment", request_id: job.request_id,
      payload: { operationId, bookingId: owner.id, paymentId: charge.paymentId,
        kind, reason: "user_cancellation", amountVnd: 90000 },
    });
  }
  const obligation = await reversalJobs(owner.id).first();
  expect(obligation.status).toBe("pending");
  const { operationId, bookingId, paymentId } = obligation.payload;
  const completedAt = new Date().toISOString();
  const event = { type: "payment_compensation_result", eventId: randomUUID(), operationId,
    bookingId, paymentId, kind, status: "completed", completedAt, occurredAt: completedAt };
  expect((await reportResult(event, client, false)).status).toBe(401);
  expect((await reportResult({ ...event, completedAt: null }, client)).status).toBe(422);
  expect((await reportResult(event, client)).status).toBe(204);
  expect((await reportResult(event, client)).status).toBe(204);
  expect((await reportResult({ ...event, occurredAt: new Date(1).toISOString() }, client)).status).toBe(409);
  expect((await reportResult({ ...event, eventId: randomUUID(), status: "required", completedAt: null }, client)).status).toBe(204);
  expect((await reportResult({ ...event, eventId: randomUUID(), completedAt: new Date(1).toISOString() }, client)).status).toBe(409);
  expect((await reportResult({ ...event, eventId: randomUUID(), bookingId: randomUUID() }, client)).status).toBe(409);
  const projected = await db("booking_payments").where({ id: attempt.id }).first();
  expect(projected).toMatchObject({
    compensation_status: "completed", compensation_completed_at: new Date(completedAt), attempt_status: "succeeded",
  });
  expect(await db("bookings").where({ id: owner.id }).first()).toMatchObject(kind === "refund"
    ? { status: "cancelled", refund_status: "completed" } : { status: "pending", refund_status: "none" });
  const view = await client.get(`${bookingPath(owner.id)}/${attempt.id}`).set(owner.headers).expect(200);
  expect(view.body.compensation).toBe("completed");
  const booking = await client.get(`/api/v1/bookings/${owner.id}`).set(owner.headers).expect(200);
  expect(booking.body.compensations).toEqual([
    { attemptId: attempt.id, kind, amountVnd: charge.amountCollectedVnd, status: "completed", completedAt },
  ]);
  expect(await db("test_payment_tickets").where({ booking_id: owner.id })).toHaveLength(kind === "refund" ? 1 : 0);
});

it.each(["booking", "payment", "terminal outcome"])("quarantines a conflicting %s without changing foreign state", async (kind) => {
  const local = await relayFixture();
  const foreign = await relayFixture();
  const event = terminalEvent(local.job);
  expect((await reportResult(event)).status).toBe(204);
  const conflict = { ...event, eventId: randomUUID() };
  if (kind === "booking") conflict.bookingId = foreign.owner.id;
  if (kind === "payment") conflict.paymentId = randomUUID();
  if (kind === "terminal outcome") {
    conflict.outcome = "succeeded";
    conflict.amountCollectedVnd = 90000;
  }
  const result = await reportResult(conflict);
  expect(result.status).toBe(409);
  expect(result.body.code).toBe("CONFLICT");
  expect((await reportResult(conflict)).status).toBe(409);
  expect(await db("payment_result_conflicts").where({ attempt_id: local.attempt.id }))
    .toHaveLength(1);
  expect(await db("booking_payments").where({ id: foreign.attempt.id }).first("payment_id", "attempt_status"))
    .toEqual({ payment_id: null, attempt_status: "pending" });
  expect((await api().get(`${bookingPath(local.owner.id)}/${local.attempt.id}`).set(local.owner.headers).expect(200)).body)
    .toMatchObject({ status: "failed", canStartNewAttempt: false });
  await api().post(bookingPath(local.owner.id)).set(local.owner.headers)
    .set("Idempotency-Key", randomUUID()).send(mode).expect(409);
});

it("preserves a foreign attempt when reporting an unknown initiation operation", async () => {
  const { attempt, job } = await relayFixture();
  const event = terminalEvent(job, { operationId: randomUUID() });
  expect((await reportResult(event)).status).toBe(409);
  expect(await db("booking_payments").where({ id: attempt.id }).first("attempt_status", "payment_id"))
    .toEqual({ attempt_status: "pending", payment_id: null });
  expect(await db("payment_result_conflicts").where({ reason: "unknown_operation" })
    .whereRaw("evidence ->> 'operationId' = ?", [event.operationId]).first("attempt_id"))
    .toEqual({ attempt_id: null });
});

it("checks a stored success awaiting disposition once per read and keeps it on unverifiable lookup", async () => {
  const { owner, attempt, job } = await relayFixture();
  await db("booking_payments").where({ id: attempt.id }).update({
    payment_id: randomUUID(), attempt_status: "succeeded", collected_amount_vnd: 90000,
  });
  const lookup = vi.fn().mockResolvedValue({ kind: "missing" });
  const client = request(createApp({ db, config, logger, paymentClient: { lookup, submit: vi.fn() } }));
  const response = await client.get(`${bookingPath(owner.id)}/${attempt.id}`).set(owner.headers).expect(200);
  expect(lookup).toHaveBeenCalledExactlyOnceWith(job.operation_id, expect.any(String));
  expect(response.body).toMatchObject({ status: "succeeded", confirmation: "pending", canStartNewAttempt: false });
});

/** @type {(tx: import('knex').Knex.Transaction, input: {booking: {id: string}, selectionIds: string[]}) => Promise<void>} */
async function ticketWriterFixture(tx, { booking, selectionIds }) {
  await tx("test_payment_tickets").insert(selectionIds.map((selectionId) => ({
    selection_id: selectionId, booking_id: booking.id,
  })));
  await tx("core_outbox_events").insert({
    operation_id: randomUUID(), target_service: "notification", event_type: "ticket_e_tickets",
    aggregate_id: booking.id, payload: {}, request_id: booking.id,
  });
}

const successEvent = (job, overrides = {}) => terminalEvent(job, {
  outcome: "succeeded", amountCollectedVnd: 90000, ...overrides,
});
const reversalJobs = (bookingId) => db("core_outbox_events")
  .where({ event_type: "payment_compensation.required" }).whereRaw("payload ->> 'bookingId' = ?", [bookingId]);

it("commits confirmation, seat ownership, a ticket and email intent once across event and lookup", async () => {
  const { owner, job, attempt } = await relayFixture();
  const event = successEvent(job);
  const lookup = vi.fn().mockResolvedValue({ kind: "found", value: {
    ...job.payload, paymentId: event.paymentId, status: "succeeded", evidenceSource: "simulated",
    amountCollectedVnd: 90000, redirectUrl: null,
  } });
  const client = request(createApp({ db, config, logger, writeTicketIntent: ticketWriterFixture,
    paymentClient: { lookup, submit: vi.fn() } }));
  const [result, view] = await Promise.all([
    reportResult(event, client),
    client.get(`${bookingPath(owner.id)}/${attempt.id}`).set(owner.headers).expect(200),
  ]);
  expect(result.status).toBe(204);
  expect(view.body).toMatchObject({ status: "succeeded", confirmation: "accepted" });
  expect((await reportResult({ ...event, eventId: randomUUID() }, client)).status).toBe(204);
  expect(await db("bookings").where({ id: owner.id }).first("status", "confirming_payment_id"))
    .toEqual({ status: "confirmed", confirming_payment_id: event.paymentId });
  expect(await db("seat_reservations").where({ id: owner.hold }).first("status")).toEqual({ status: "consumed" });
  expect(await db("showtime_seats").where({ id: owner.inventory }).first("status", "confirmed_booking_id"))
    .toEqual({ status: "booked", confirmed_booking_id: owner.id });
  expect(await db("test_payment_tickets").where({ booking_id: owner.id })).toHaveLength(1);
  expect(await db("core_outbox_events").where({ aggregate_id: owner.id, event_type: "ticket_e_tickets" })).toHaveLength(1);
  expect((await db("showtimes").where({ id: owner.showtime }).first("seat_version")).seat_version).toBe("1");
});

it("rolls back confirmation effects when the ticket writer is missing or fails", async () => {
  const { owner, job } = await relayFixture();
  const event = successEvent(job);
  const failingWriter = vi.fn(async (tx, input) => {
    await ticketWriterFixture(tx, input);
    throw new Error("test email intent failure");
  });
  const failed = request(createApp({ db, config, logger, writeTicketIntent: failingWriter }));
  expect((await reportResult(event, failed)).status).toBeGreaterThanOrEqual(500);
  expect((await reportResult(event)).status).toBeGreaterThanOrEqual(500);
  expect(await db("bookings").where({ id: owner.id }).first("status")).toEqual({ status: "pending" });
  expect(await db("showtime_seats").where({ id: owner.inventory }).first("status")).toEqual({ status: "held" });
  expect(await db("test_payment_tickets").where({ booking_id: owner.id })).toHaveLength(0);
  expect(await db("core_outbox_events").where({ aggregate_id: owner.id, event_type: "ticket_e_tickets" })).toHaveLength(0);
  expect(await db("core_inbox_events").where({ event_id: event.eventId })).toHaveLength(0);
  expect(failingWriter).toHaveBeenCalledOnce();
});

it.each(["hold", "showtime"])("reverses an unused charge while the %s cutoff and reaper race", async (cutoff) => {
  const { owner, job } = await relayFixture();
  if (cutoff === "hold") await db("seat_reservations").where({ id: owner.hold }).update({ expires_at: db.raw("clock_timestamp()") });
  else await db("showtimes").where({ id: owner.showtime }).update({
    scheduled_start: db.raw("clock_timestamp()"),
    scheduled_end: db.raw("clock_timestamp() + interval '90 minutes'"),
  });
  const event = successEvent(job);
  const [result] = await Promise.all([reportResult(event), reapExpiredHolds(db)]);
  expect(result.status).toBe(204);
  expect((await reportResult({ ...event, eventId: randomUUID() })).status).toBe(204);
  expect(await db("bookings").where({ id: owner.id }).first("status")).toEqual({ status: "expired" });
  expect(await db("showtime_seats").where({ id: owner.inventory }).first("status", "active_reservation_id"))
    .toEqual({ status: "available", active_reservation_id: null });
  expect(await reversalJobs(owner.id)).toHaveLength(1);
  expect((await reversalJobs(owner.id).first()).payload).toMatchObject({ kind: "reversal", reason: "late_payment", amountVnd: 90000 });
});

it("leaves a valid hold eligible when the collected amount is wrong", async () => {
  const { owner, job, attempt } = await relayFixture();
  const event = successEvent(job, { amountCollectedVnd: 85000 });
  expect((await reportResult(event)).status).toBe(204);
  expect(await db("bookings").where({ id: owner.id }).first("status", "total_amount_vnd"))
    .toEqual({ status: "pending", total_amount_vnd: "90000" });
  const { body } = await api().get(`${bookingPath(owner.id)}/${attempt.id}`).set(owner.headers).expect(200);
  expect(body).toMatchObject({ status: "succeeded", confirmation: "unusable", compensation: "required", canStartNewAttempt: true });
  const reversal = await reversalJobs(owner.id).first();
  expect(reversal.payload).toMatchObject({ reason: "amount_mismatch", amountVnd: 85000, paymentId: event.paymentId });
  expect(reversal.operation_id).not.toBe(job.operation_id);
});

it("preserves the original payment on repeat after cancellation and reverses a different charge", async () => {
  const { owner, job } = await relayFixture();
  const client = request(createApp({ db, config, logger, writeTicketIntent: ticketWriterFixture }));
  const original = successEvent(job);
  expect((await reportResult(original, client)).status).toBe(204);
  expect(await db("bookings").where({ id: owner.id }).first("status")).toEqual({ status: "confirmed" });
  await db("bookings").where({ id: owner.id }).update({
    status: "cancelled", cancelled_at: new Date(), cancellation_source: "customer_owner", refund_status: "required",
    cancelled_by_user_id: user.id,
  });
  expect((await reportResult({ ...original, eventId: randomUUID() })).status).toBe(204);
  const operationId = randomUUID();
  await db("booking_payments").insert({ booking_id: owner.id, operation_id: operationId, execution_mode: "simulated", amount_vnd: 90000 });
  const other = successEvent(job, { operationId });
  expect((await reportResult(other)).status).toBe(204);
  expect((await reportResult({ ...other, eventId: randomUUID() })).status).toBe(204);
  expect(await db("bookings").where({ id: owner.id }).first("status", "confirming_payment_id", "refund_status"))
    .toEqual({ status: "cancelled", confirming_payment_id: original.paymentId, refund_status: "required" });
  expect(await reversalJobs(owner.id)).toHaveLength(1);
  expect((await reversalJobs(owner.id).first()).payload).toMatchObject({ reason: "duplicate_payment", paymentId: other.paymentId });
  expect(await db("test_payment_tickets").where({ booking_id: owner.id })).toHaveLength(1);
});

it.each([false, true])("shows an earlier reversal in the authorized booking and attempt views (guest=%s)", async (guest) => {
  const { owner, job, attempt } = await relayFixture({ guest });
  const token = randomUUID();
  await db("checkout_confirmations").insert({
    booking_id: owner.id, key: token, expected_version: token, review_version: token,
    result: { quote: { totalVnd: 90000 }, checkoutLocked: true, compensations: [], latestAttempt: null },
    expires_at: new Date(Date.now() + 3600_000),
  });
  expect((await reportResult(successEvent(job, { amountCollectedVnd: 85500 }))).status).toBe(204);
  const client = api();
  const bookingUrl = `/api/v1/bookings/${owner.id}`;
  const path = `${bookingPath(owner.id)}/${attempt.id}`;
  const old = (await client.get(path).set(owner.headers).expect(200)).body;
  expect(paymentAttemptSchema.parse(old)).toEqual(old);
  expect(old).toMatchObject({ compensation: "required", confirmation: "unusable", canStartNewAttempt: true });
  const retry = (await client.post(bookingPath(owner.id)).set(owner.headers)
    .set("Idempotency-Key", randomUUID()).send(mode).expect(202)).body;
  const view = (await client.get(bookingUrl).set(owner.headers).expect(200)).body;
  expect(view).toMatchObject({ latestAttempt: { id: retry.id, status: "pending" }, canStartNewAttempt: false,
    compensations: [{ attemptId: attempt.id, kind: "reversal", amountVnd: 85500, status: "required", completedAt: null }] });
  expect((await client.get(path).set(owner.headers).expect(200)).body)
    .toMatchObject({ id: attempt.id, compensation: "required", canStartNewAttempt: false });
  await client.get(bookingUrl).expect(401);
  await client.get(path).expect(401);
  await client.post(bookingPath(owner.id)).set(owner.headers).set("Idempotency-Key", randomUUID()).send(mode).expect(409);
});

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
  const deps = { db, logger, client: { lookup, submit }, writeTicketIntent: ticketWriterFixture };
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
  ).toEqual({ status: "delivered", attempts: 2 });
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

it.each(["retry", "unusable acknowledgement"])(
  "bounds delivery rounds when Payment lookup returns %s",
  async (outcome) => {
    const { job } = await relayFixture({ holdDurationMs: 7_200_000 });
    const { createPaymentWorker } =
      await import("../../src/workers/payment-worker.js");
    const readJob = () => db("core_outbox_events").where({ id: job.id });
    const submit = vi.fn().mockResolvedValue({ kind: "retry", code: "http_503" });
    const lookup = vi.fn(async () => {
      expect((await readJob().first("attempts")).attempts).toBe(lookup.mock.calls.length + 1);
      return outcome === "retry"
        ? { kind: /** @type {const} */ ("retry"), code: "http_503" }
        : {
            kind: /** @type {const} */ ("found"),
            value: {
              ...job.payload,
              bookingId: randomUUID(),
              paymentId: randomUUID(),
              status: "pending",
              amountCollectedVnd: null,
              evidenceSource: null,
              redirectUrl: null,
            },
          };
    });
    const worker = createPaymentWorker({ db, logger, client: { lookup, submit } });

    const retryDelays = [15, 60, 300, 900, 3600];
    for (let round = 1; round <= 6; round++) {
      await readJob().update({ next_retry_at: new Date(0) });
      expect(await worker.processNext()).toBe(true);
      const row = await readJob().first(
        "status",
        "attempts",
        "last_error",
        db.raw("round(extract(epoch from next_retry_at - updated_at))::int AS delay"),
      );
      expect(row).toMatchObject({
        status: round < 6 ? "pending" : "failed_terminal",
        attempts: round,
      });
      if (round < 6) expect(row.delay).toBe(retryDelays[round - 1]);
    }
    expect((await readJob().first("last_error")).last_error).toBe(
      outcome === "retry" ? "http_503" : "execution_mismatch",
    );
    expect(await worker.processNext()).toBe(false);
    expect(submit).toHaveBeenCalledTimes(1);
    expect(lookup).toHaveBeenCalledTimes(5);
  },
);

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
    createApp({ db, config, logger, paymentClient: { lookup, submit }, writeTicketIntent: ticketWriterFixture }),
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
    confirmation: "accepted",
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
  ).toEqual({ status: "booked", active_reservation_id: null });
  expect(
    await db("bookings")
      .where({ id: owner.id })
      .first("status", "confirming_payment_id"),
  ).toEqual({ status: "confirmed", confirming_payment_id: value.paymentId });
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

it("reconciles an acknowledged pending payment in the background without a status read or webhook", async () => {
  const { owner, job, attempt } = await relayFixture();
  const workers = await import("../../src/workers/payment-worker.js");
  const paymentId = randomUUID();
  const evidence = { ...job.payload, paymentId, redirectUrl: null };
  const submit = vi.fn().mockResolvedValue({ kind: "found", value: {
    ...evidence, status: "pending", amountCollectedVnd: null, evidenceSource: null,
  } });
  const lookup = vi.fn().mockResolvedValue({ kind: "found", value: {
    ...evidence, status: "succeeded", amountCollectedVnd: 90000, evidenceSource: "simulated",
  } });
  const deps = { db, logger, client: { lookup, submit, lookupCompensation: vi.fn() }, writeTicketIntent: ticketWriterFixture };
  const sender = workers.createPaymentWorker(deps);
  await sender.processNext();
  expect(await db("core_outbox_events").where({ id: job.id }).first("status")).toEqual({ status: "delivered" });
  expect(await db("booking_payments").where({ id: attempt.id }).first("attempt_status"))
    .toEqual({ attempt_status: "pending" });

  await workers.createPaymentReconciliationWorker(deps).processNext();

  expect(await db("bookings").where({ id: owner.id }).first("status", "confirming_payment_id"))
    .toEqual({ status: "confirmed", confirming_payment_id: paymentId });
  expect(await db("test_payment_tickets").where({ booking_id: owner.id })).toHaveLength(1);
  expect(await db("core_outbox_events").where({ aggregate_id: owner.id, event_type: "ticket_e_tickets" }))
    .toHaveLength(1);
  expect(lookup).toHaveBeenCalledExactlyOnceWith(job.operation_id, job.request_id);
  expect(submit).toHaveBeenCalledTimes(1);
});

it("completes a late unused-charge reversal through lookups while preserving a reassigned seat", async () => {
  const { owner, job, attempt } = await relayFixture();
  const workers = await import("../../src/workers/payment-worker.js");
  const paymentId = randomUUID();
  const base = { ...job.payload, paymentId, redirectUrl: null };
  const submit = vi.fn().mockResolvedValue({ kind: "found", value: {
    ...base, status: "pending", amountCollectedVnd: null, evidenceSource: null,
  } });
  const lookup = vi.fn().mockResolvedValue({ kind: "found", value: {
    ...base, status: "succeeded", amountCollectedVnd: 90000, evidenceSource: "simulated",
  } });
  const submitCompensation = vi.fn().mockImplementation(async (command) => ({
    kind: "found", value: { ...command, status: "required", completedAt: null },
  }));
  const completedAt = new Date().toISOString();
  const lookupCompensation = vi.fn().mockImplementation(async () => {
    const obligation = await reversalJobs(owner.id).first();
    return { kind: "found", value: { ...obligation.payload, status: "completed", completedAt } };
  });
  const deps = { db, logger, client: { lookup, submit, submitCompensation, lookupCompensation },
    writeTicketIntent: ticketWriterFixture };
  const sender = workers.createPaymentWorker(deps);
  await sender.processNext();
  await db("seat_reservations").where({ id: owner.hold }).update({ expires_at: new Date() });
  await reapExpiredHolds(db);
  const replacement = randomUUID();
  const newHold = randomUUID();
  await db("bookings").insert({ id: replacement, showtime_id: owner.showtime, user_id: user.id,
    booking_code: randomUUID().replaceAll("-", "") });
  await db("seat_reservations").insert({ id: newHold, booking_id: replacement,
    showtime_id: owner.showtime, expires_at: new Date(Date.now() + 600_000) });
  await db("showtime_seats").where({ id: owner.inventory }).update({ status: "held", active_reservation_id: newHold });
  const reconciler = workers.createPaymentReconciliationWorker(deps);
  await reconciler.processNext();
  const reversals = await reversalJobs(owner.id);
  expect(reversals).toHaveLength(1);
  expect(reversals[0].payload).toMatchObject({ kind: "reversal", reason: "late_payment", paymentId, amountVnd: 90000 });
  await workers.createCompensationDispatcher(deps).processNext();
  expect(await db("booking_payments").where({ id: attempt.id }).first("compensation_status"))
    .toEqual({ compensation_status: "required" });

  await reconciler.processNext();
  expect(await db("booking_payments").where({ id: attempt.id }).first())
    .toMatchObject({ compensation_status: "completed", compensation_completed_at: new Date(completedAt) });
  expect(await db("showtime_seats").where({ id: owner.inventory }).first())
    .toMatchObject({ status: "held", active_reservation_id: newHold });
  expect(await db("test_payment_tickets").where({ booking_id: owner.id })).toHaveLength(0);
  expect(await db("core_outbox_events").where({ aggregate_id: owner.id, event_type: "ticket_e_tickets" }))
    .toHaveLength(0);
  expect(submit).toHaveBeenCalledTimes(1);
  expect(submitCompensation).toHaveBeenCalledTimes(1);
});

it("keeps unknown results unresolved with a durable lookup budget across restarts", async () => {
  const { owner, job, attempt } = await relayFixture();
  const workers = await import("../../src/workers/payment-worker.js");
  const lookup = vi.fn().mockResolvedValue({ kind: "missing" })
    .mockResolvedValueOnce({ kind: "retry", code: "peer_timeout" });
  const submit = vi.fn().mockResolvedValue({ kind: "found", value: {
    ...job.payload, paymentId: randomUUID(), status: "pending", evidenceSource: null,
    amountCollectedVnd: null, redirectUrl: null,
  } });
  const deps = { db, logger, client: { submit, lookup, lookupCompensation: vi.fn() } };
  const sender = workers.createPaymentWorker(deps);
  await sender.processNext();
  const scope = () => db("core_outbox_events").where({ aggregate_id: attempt.id,
    event_type: "payment_attempt.reconciliation_required" });
  for (let round = 0; round < 6; round++) {
    await scope().update({ next_retry_at: new Date(0) });
    await workers.createPaymentReconciliationWorker(deps).processNext();
  }
  await workers.createPaymentReconciliationWorker(deps).processNext();
  expect(lookup).toHaveBeenCalledTimes(6);
  expect(await scope().first()).toMatchObject({ attempts: 6, status: "failed_terminal" });
  expect(await db("bookings").where({ id: owner.id }).first("status")).toEqual({ status: "pending" });
  expect(await db("booking_payments").where({ id: attempt.id }).first("attempt_status"))
    .toEqual({ attempt_status: "pending" });
  expect(submit).toHaveBeenCalledTimes(1);
});

it("applies concurrent background lookup and webhook evidence only once", async () => {
  const { owner, job } = await relayFixture();
  const workers = await import("../../src/workers/payment-worker.js");
  const event = successEvent(job);
  const submit = vi.fn().mockResolvedValue({ kind: "found", value: {
    ...job.payload, paymentId: event.paymentId, status: "pending", evidenceSource: null,
    amountCollectedVnd: null, redirectUrl: null,
  } });
  let observed = () => {};
  const started = new Promise((resolve) => { observed = () => resolve(undefined); });
  const apiWithTickets = request(createApp({ db, config, logger, writeTicketIntent: ticketWriterFixture }));
  const lookup = vi.fn().mockImplementation(async () => {
    observed();
    return { kind: "found", value: { ...job.payload, paymentId: event.paymentId, status: "succeeded",
      amountCollectedVnd: 90000, evidenceSource: "simulated", redirectUrl: null } };
  });
  const deps = { db, logger, client: { submit, lookup, lookupCompensation: vi.fn() }, writeTicketIntent: ticketWriterFixture };
  const sender = workers.createPaymentWorker(deps);
  await sender.processNext();
  const running = workers.createPaymentReconciliationWorker(deps).processNext();
  await Promise.race([started, running]);
  const [eventResponse] = await Promise.all([reportResult(event, apiWithTickets), running]);
  expect(eventResponse.status).toBe(204);
  expect(lookup).toHaveBeenCalledTimes(1);
  expect(await db("test_payment_tickets").where({ booking_id: owner.id })).toHaveLength(1);
  expect(await db("core_outbox_events").where({ aggregate_id: owner.id, event_type: "ticket_e_tickets" }))
    .toHaveLength(1);
  expect(await reversalJobs(owner.id)).toHaveLength(0);
});

it("prepares delivered legacy attempts for lookup without adding duplicate jobs", async () => {
  const { job, attempt } = await relayFixture();
  const scope = () => db("core_outbox_events").where({ aggregate_id: attempt.id,
    event_type: "payment_attempt.reconciliation_required" });
  await scope().delete();
  await db("core_outbox_events").where({ id: job.id }).update({ status: "delivered", attempts: 1 });
  const migration = await import("../../src/db/migrations/202612270001_payment_reconciliation_jobs.js");
  await migration.up(db);
  await migration.up(db);
  const jobs = await scope();
  expect(jobs).toHaveLength(1);
  expect(jobs[0].payload).toEqual({ originalOperationId: job.operation_id });
  expect(jobs[0].operation_id).not.toBe(job.operation_id);
});

it("fences a result obtained by a worker whose lookup lease has expired", async () => {
  const { job, owner, attempt } = await relayFixture();
  await db("core_outbox_events").where({ id: job.id }).update({ status: "delivered", attempts: 1 });
  const scope = () => db("core_outbox_events").where({ aggregate_id: attempt.id,
    event_type: "payment_attempt.reconciliation_required" });
  const lookup = vi.fn().mockImplementation(async () => {
    await scope().update({ locked_until: new Date(0) });
    return { kind: "found", value: { ...job.payload, paymentId: randomUUID(), status: "succeeded",
      amountCollectedVnd: 90000, evidenceSource: "simulated", redirectUrl: null } };
  });
  const { createPaymentReconciliationWorker } = await import("../../src/workers/payment-worker.js");
  const reconciler = createPaymentReconciliationWorker({ db, logger, client: { lookup, lookupCompensation: vi.fn() },
    writeTicketIntent: ticketWriterFixture });
  await reconciler.processNext();
  expect(await scope().first()).toMatchObject({ attempts: 1, status: "processing" });
  expect(await db("bookings").where({ id: owner.id }).first("status")).toEqual({ status: "pending" });
  expect(await db("test_payment_tickets").where({ booking_id: owner.id })).toHaveLength(0);
  await reconciler.processNext();
  expect(await scope().first()).toMatchObject({ attempts: 2, status: "processing" });
});
