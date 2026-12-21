import { generateKeyPairSync, randomUUID } from "node:crypto";
import { once } from "node:events";
import knex from "knex";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { WebSocket } from "ws";
import { createKnexConfig } from "../../knexfile.js";
import { createApp } from "../../src/app.js";
import { parseEnv } from "../../src/config/env.js";
import { createLogger } from "../../src/config/logger.js";
import { signAccessToken } from "../../src/services/access-token.js";
import * as holdRepository from "../../src/repositories/seat-hold-repository.js";
import * as coreServer from "../../src/server.js";

const schema = `seat_snapshot_${randomUUID().replaceAll("-", "")}`;
const prices = { regularPriceVnd: 90000, vipPriceVnd: 120000, couplePriceVnd: 170000 };
const version = "9007199254740993";

describe("BKG-01 public seat snapshot", () => {
  const db = knex({ ...createKnexConfig(), searchPath: [schema, "public"] });
  const cinemaId = randomUUID();
  const roomId = randomUUID();
  const movieId = randomUUID();
  const adminId = randomUUID();
  const mapId = randomUUID();
  const layoutId = randomUUID();
  const showtimeId = randomUUID();
  const pastShowtimeId = randomUUID();
  const draftId = randomUUID();
  const raceShowtimeId = randomUUID();
  const replacementShowtimeId = randomUUID();
  const guestShowtimeId = randomUUID();
  const quotaShowtimeId = randomUUID();
  const expiryShowtimeId = randomUUID();
  const reapShowtimeId = randomUUID();
  const socketShowtimeId = randomUUID();
  const guestSecondShowtimeId = randomUUID();
  const cutoffShowtimeId = randomUUID();
  const secondQuotaShowtimeId = randomUUID();
  const invalidationShowtimeId = randomUUID();
  const invalidationLayoutId = randomUUID();
  const startShowtimeId = randomUUID();
  const httpGuestShowtimeId = randomUUID();
  const firstCustomer = { id: randomUUID(), role_code: "customer", email: "first-seat@example.test", full_name: "First", session_version: 1, email_verified_at: new Date() };
  const secondCustomer = { ...firstCustomer, id: randomUUID(), email: "second-seat@example.test", full_name: "Second" };
  const seatIds = Array.from({ length: 4 }, () => randomUUID());
  const path = (id) => `/api/v1/showtimes/${id}/seats`;
  const env = {
    NODE_ENV: "test",
    CORE_DATABASE_URL: process.env.CORE_DATABASE_URL,
    APP_ORIGIN: "http://localhost:3000",
    CORS_ALLOWED_ORIGINS: "http://localhost:3000",
    JWT_ACCESS_SECRET: "1".repeat(48),
    REFRESH_TOKEN_PEPPER: "2".repeat(48),
    RATE_LIMIT_HMAC_KEY: "3".repeat(48),
    OUTBOX_ENCRYPTION_KEY: `k1:${"ab".repeat(32)}`,
    S2S_ED25519_PRIVATE_KEY: generateKeyPairSync("ed25519").privateKey
      .export({ type: "pkcs8", format: "der" }).toString("base64"),
    NOTIFICATION_SERVICE_URL: "http://notification:4002",
    NOTIFICATION_S2S_API_KEY: "4".repeat(32),
  };
  const config = parseEnv(env);
  const logger = createLogger({ level: "silent" });
  const client = request(createApp({ db, config, logger }));

  async function hold(showtimeId, customer, input, key = randomUUID()) {
    const token = await signAccessToken({ config, user: customer });
    return client.post(`/api/v1/showtimes/${showtimeId}/holds`)
      .set("Authorization", `Bearer ${token}`).set("Idempotency-Key", key).send(input);
  }

  beforeAll(async () => {
    await db.schema.createSchema(schema);
    await db.migrate.latest();
    await db("roles").insert([{ code: "admin", name: "Admin" }, { code: "customer", name: "Customer" }]);
    await db("users").insert({ id: adminId, email: "seat-admin@example.test", full_name: "Admin", role_code: "admin",
      email_verified_at: new Date(), password_hash: "fixture" });
    await db("users").insert([firstCustomer, secondCustomer]);
    await db("cinema_clusters").insert({ id: cinemaId, name: "Riverside", location: "Test" });
    await db("screening_rooms").insert({ id: roomId, cinema_cluster_id: cinemaId, name: "Room 1" });
    await db("movies").insert({ id: movieId, title: "River", description: "Test film", duration_minutes: 90 });
    await db("seat_maps").insert({ id: mapId, screening_room_id: roomId });
    await db("seat_map_versions").insert({ id: layoutId, seat_map_id: mapId, version_number: 1, is_current: true });
    await db("seats").insert(seatIds.map((id, index) => ({
      id, seat_map_version_id: layoutId, row_label: "A", seat_number: index + 1,
      seat_label: `A${index + 1}`, segment_index: 0, segment_order: index,
      grid_x: index, grid_y: 0, seat_type: ["regular", "vip", "couple", "couple"][index],
      couple_group_key: index >= 2 ? "A-couple" : null,
    })));

    const showtimes = [[showtimeId, 1, "on_sale"], [pastShowtimeId, -1, "on_sale"], [draftId, 3, "draft"],
      [raceShowtimeId, 5, "on_sale"], [replacementShowtimeId, 7, "on_sale"], [guestShowtimeId, 9, "on_sale"],
      [quotaShowtimeId, 11, "on_sale"], [expiryShowtimeId, 13, "on_sale"], [reapShowtimeId, 15, "on_sale"],
      [socketShowtimeId, 17, "on_sale"], [guestSecondShowtimeId, 19, "on_sale"], [cutoffShowtimeId, 21, "on_sale"],
      [secondQuotaShowtimeId, 23, "on_sale"], [invalidationShowtimeId, 25, "on_sale"], [startShowtimeId, 27, "on_sale"],
      [httpGuestShowtimeId, 29, "on_sale"]];
    for (const [id, offset, status] of showtimes) {
      await db("showtimes").insert({
        id, movie_id: movieId, screening_room_id: roomId, seat_map_version_id: layoutId,
        scheduled_start: db.raw("clock_timestamp() + ? * interval '1 day'", [offset]),
        scheduled_end: db.raw("clock_timestamp() + ? * interval '1 day' + interval '90 minutes'", [offset]),
        format: "2d", status, created_by: adminId, seat_version: version,
      });
      await db("showtime_seats").insert(seatIds.map((seat_id) => ({ showtime_id: id, seat_id })));
    }
    const [booking] = await db("bookings").insert({ booking_code: "SEAT-SNAPSHOT", showtime_id: showtimeId, user_id: adminId }).returning("id");
    const [reservation] = await db("seat_reservations").insert({
      booking_id: booking.id, showtime_id: showtimeId,
      expires_at: db.raw("clock_timestamp() + interval '10 minutes'"),
    }).returning("id");
    await db("showtime_seats").where({ showtime_id: showtimeId }).whereIn("seat_id", seatIds.slice(2))
      .update({ status: "held", active_reservation_id: reservation.id });

    await db("seat_map_versions").where({ id: layoutId }).update({ is_current: false });
    await db("seat_map_versions").insert({ id: invalidationLayoutId, seat_map_id: mapId, version_number: 2, is_current: true });
    await db("seats").insert({
      seat_map_version_id: invalidationLayoutId, row_label: "B", seat_number: 1, seat_label: "B1",
      segment_index: 0, segment_order: 0, grid_x: 0, grid_y: 0, seat_type: "regular",
    });
  });

  afterAll(async () => {
    try {
      await db.schema.dropSchemaIfExists(schema, true);
    } finally {
      await db.destroy();
    }
  });

  it("returns pinned units and a lossless public version after the room republishes", async () => {
    const response = await client.get(path(showtimeId)).expect(200);
    expect(response.body).toMatchObject({
      showtime: { id: showtimeId, movieId, movieTitle: "River", roomName: "Room 1", cinema: { id: cinemaId, name: "Riverside" }, bookable: true },
      serverTime: expect.any(String), seatVersion: version, screenSide: "top", pricingStatus: "no_match", prices: null,
    });
    expect(response.body.units.map(({ seatType, status, slots }) => [seatType, status, slots.map(({ label }) => label)])).toEqual([
      ["regular", "available", ["A1"]], ["vip", "available", ["A2"]], ["couple", "held", ["A3", "A4"]],
    ]);
    expect(Object.keys(response.body.units[2]).sort()).toEqual(["seatType", "slots", "status", "unitId"]);
    expect((await db("bookings").count({ count: "*" }).first()).count).toBe("1");
  });

  it("uses server time to mark a visible showtime as closed", async () => {
    const response = await client.get(path(pastShowtimeId)).expect(200);
    expect(response.body.showtime.bookable).toBe(false);
    expect(Date.parse(response.body.serverTime)).toBeGreaterThan(Date.parse(response.body.showtime.scheduledStart));
  });

  it.each(/** @type {const} */ (["resolved", "ambiguous"]))("returns the approved %s pricing fields", async (pricingStatus) => {
    const pricingClient = request(createApp({ db, config, logger, resolveSeatPrices: async () => ({ pricingStatus, prices: pricingStatus === "resolved" ? prices : null }) }));
    const response = await pricingClient.get(path(showtimeId)).expect(200);
    expect(response.body).toMatchObject({ pricingStatus, prices: pricingStatus === "resolved" ? prices : null });
  });

  it("keeps draft and missing showtimes private", async () => {
    for (const id of [draftId, randomUUID()]) {
      const response = await client.get(path(id)).expect(404);
      expect(response.body.code).toBe("RESOURCE_NOT_FOUND");
      expect(response.body).not.toHaveProperty("units");
    }
  });

  it("rejects malformed showtime and checkout parameters", async () => {
    for (const url of [path("bad-id"), `${path(showtimeId)}?checkout=wrong`]) {
      const response = await client.get(url).expect(422);
      expect(response.body.code).toBe("VALIDATION_ERROR");
    }
  });

  it("commits a Couple hold for only one concurrent caller", async () => {
    const { body } = await client.get(path(raceShowtimeId)).expect(200);
    const unitIds = [body.units[2].unitId];
    const responses = await Promise.all([
      hold(raceShowtimeId, firstCustomer, { unitIds }), hold(raceShowtimeId, secondCustomer, { unitIds }),
    ]);
    expect(responses.map(({ status }) => status).sort()).toEqual([201, 409]);
    const winner = responses.find(({ status }) => status === 201).body;
    expect(responses.find(({ status }) => status === 409).body.code).toBe("SEAT_UNAVAILABLE");
    expect(Date.parse(winner.expiresAt) - Date.parse(winner.serverTime)).toBe(10 * 60 * 1000);
    expect(await db("showtime_seats").where({ active_reservation_id: winner.holdId }).pluck("seat_id"))
      .toEqual(expect.arrayContaining(seatIds.slice(2)));
    expect(winner.seatVersion).toBe("9007199254740994");
  });

  it("rejects split or isolating selections and preserves the hold on stale replacement", async () => {
    const { body } = await client.get(path(replacementShowtimeId)).expect(200);
    const [regular, vip, pair] = body.units;
    const otherHalf = await db("showtime_seats").where({ showtime_id: replacementShowtimeId, seat_id: seatIds[3] }).first("id");
    for (const unitId of [otherHalf.id, vip.unitId]) {
      const rejection = await hold(replacementShowtimeId, firstCustomer, { unitIds: [unitId] });
      expect(rejection.status).toBe(422);
      expect(rejection.body.code).toBe("INVALID_SEAT_SELECTION");
    }
    const created = await hold(replacementShowtimeId, firstCustomer, { unitIds: [regular.unitId] });
    expect(created.status).toBe(201);
    const { bookingId, bookingVersion, expiresAt, holdId } = created.body;
    const stale = await hold(replacementShowtimeId, firstCustomer, { bookingId, expectedVersion: "stale", unitIds: [pair.unitId] });
    expect(stale.status).toBe(409);
    expect(stale.body.code).toBe("BOOKING_VERSION_CONFLICT");
    expect(await db("seat_reservations").where({ id: holdId }).first("status")).toEqual({ status: "active" });
    const replaced = await hold(replacementShowtimeId, firstCustomer, { bookingId, expectedVersion: bookingVersion, unitIds: [pair.unitId] });
    expect(replaced.status).toBe(200);
    expect(replaced.body.expiresAt).toBe(expiresAt);
    expect(replaced.body.bookingVersion).not.toBe(bookingVersion);
    expect(await db("seat_reservations").where({ id: holdId }).first("status")).toEqual({ status: "released" });
  });

  it("bootstraps a scoped Guest cookie and replays the original accepted hold", async () => {
    const client = request(createApp({ db, config: parseEnv({ ...env, COOKIE_SECURE: "true" }), logger }));
    const snapshot = await client.get(`${path(guestShowtimeId)}?checkout=true`).expect(200);
    const [cookie] = snapshot.get("set-cookie") ?? [];
    expect(cookie).toMatch(/^guest_checkout=/);
    expect(cookie).toContain("Max-Age=600");
    expect(cookie).toContain("Path=/api/v1");
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("Secure");
    expect(cookie).toContain("SameSite=Strict");
    expect(cookie).not.toContain("Domain=");
    const cookieHeader = cookie.split(";")[0];
    const sameSession = await client.get(`${path(guestShowtimeId)}?checkout=true`).set("Cookie", cookieHeader).expect(200);
    expect(sameSession.get("set-cookie")).toBeUndefined();
    const key = randomUUID();
    const post = () => client.post(`/api/v1/showtimes/${guestShowtimeId}/holds`).set("Cookie", cookieHeader)
      .set("Origin", "http://localhost:3000").set("Idempotency-Key", key);
    const unitIds = snapshot.body.units.map(({ unitId }) => unitId);
    const [created, replay] = await Promise.all([post().send({ unitIds }), post().send({ unitIds: [...unitIds].reverse() })]);
    expect(created.status).toBe(201);
    expect(replay.status).toBe(201);
    expect(replay.body).toEqual(created.body);
    expect(created.get("set-cookie")[0]).toMatch(/Max-Age=17\d{2}|Max-Age=1800/);
    expect(created.get("set-cookie")[0]).toContain("; Secure");
    expect(replay.get("set-cookie")[0]).toContain("; Secure");
    const different = await post().send({ unitIds: [snapshot.body.units[2].unitId] });
    expect(different.status).toBe(409);
    expect(different.body.code).toBe("IDEMPOTENCY_CONFLICT");
    const next = await client.get(path(guestSecondShowtimeId)).expect(200);
    const other = await client.post(`/api/v1/showtimes/${guestSecondShowtimeId}/holds`)
      .set("Cookie", cookieHeader).set("Origin", "http://localhost:3000").set("Idempotency-Key", randomUUID())
      .send({ unitIds: [next.body.units[2].unitId] }).expect(201);
    const grants = await db("guest_checkout_grants").whereIn("booking_id", [created.body.bookingId, other.body.bookingId]);
    expect(grants).toHaveLength(2);
    expect(new Set(grants.map(({ token_hash }) => token_hash)).size).toBe(1);
    expect(grants.find(({ booking_id }) => booking_id === created.body.bookingId).expires_at.toISOString())
      .toBe(new Date(Date.parse(created.body.serverTime) + 30 * 60_000).toISOString());
    const foreign = await client.get(`${path(guestShowtimeId)}?checkout=true`).expect(200);
    await client.post(`/api/v1/showtimes/${guestShowtimeId}/holds`)
      .set("Cookie", foreign.get("set-cookie")[0].split(";")[0]).set("Origin", "http://localhost:3000")
      .set("Idempotency-Key", randomUUID())
      .send({ bookingId: created.body.bookingId, expectedVersion: created.body.bookingVersion, unitIds }).expect(404);
  });

  it("retains the Guest cookie across bootstrap and hold creation over HTTP", async () => {
    const guest = request.agent(createApp({ db, config: parseEnv({ ...env, COOKIE_SECURE: "false" }), logger }));
    const snapshot = await guest.get(`${path(httpGuestShowtimeId)}?checkout=true`).expect(200);
    const hold = await guest.post(`/api/v1/showtimes/${httpGuestShowtimeId}/holds`)
      .set("Origin", "http://localhost:3000").set("Idempotency-Key", randomUUID())
      .send({ unitIds: [snapshot.body.units[2].unitId] }).expect(201);
    for (const response of [snapshot, hold]) {
      const [cookie] = response.get("set-cookie");
      expect(cookie).toMatch(/^guest_checkout=/);
      expect(cookie).not.toContain("; Secure");
    }
  });

  it("rejects Guest writes from an untrusted Origin and never falls back from invalid bearer credentials", async () => {
    const snapshot = await client.get(`${path(guestShowtimeId)}?checkout=true`).expect(200);
    const [cookie] = snapshot.get("set-cookie") ?? [];
    const cookieHeader = cookie?.split(";")[0] ?? "guest_checkout=test";
    const post = () => client.post(`/api/v1/showtimes/${guestShowtimeId}/holds`).set("Cookie", cookieHeader)
      .set("Idempotency-Key", randomUUID()).send({ unitIds: [snapshot.body.units[2].unitId] });
    const badOrigin = await post().set("Origin", "https://outside.example.test");
    expect(badOrigin.status).toBe(403);
    expect(badOrigin.body.code).toBe("AUTH_ORIGIN_FORBIDDEN");
    await post().set("Origin", "http://localhost:3000").set("Authorization", "Bearer invalid-token").expect(401);
    const operatorToken = await signAccessToken({ config, user: { id: adminId, role_code: "admin", cinema_cluster_id: null, session_version: 1 } });
    await post().set("Origin", "http://localhost:3000").set("Authorization", `Bearer ${operatorToken}`).expect(403);
  });

  it("counts a Customer's active holds across showtimes", async () => {
    const capped = request(createApp({ db, config: { ...config, HOLD_ACTIVE_PRINCIPAL_MAX: 1 }, logger }));
    const token = await signAccessToken({ config, user: firstCustomer });
    const snapshot = await capped.get(path(quotaShowtimeId)).expect(200);
    const overQuota = await capped.post(`/api/v1/showtimes/${quotaShowtimeId}/holds`)
      .set("Authorization", `Bearer ${token}`).set("Idempotency-Key", randomUUID())
      .send({ unitIds: [snapshot.body.units[2].unitId] });
    expect(overQuota.status).toBe(429);
    expect(overQuota.body.code).toBe("RATE_LIMIT_EXCEEDED");
  });

  it("throttles repeated requests separately from transaction quotas", async () => {
    const capped = request(createApp({ db, config: { ...config, HOLD_REQUEST_PRINCIPAL_MAX: 1 }, logger }));
    const token = await signAccessToken({ config, user: firstCustomer });
    const post = () => capped.post(`/api/v1/showtimes/${quotaShowtimeId}/holds`)
      .set("Authorization", `Bearer ${token}`).set("Idempotency-Key", randomUUID()).send({ unitIds: [randomUUID()] });
    await post().expect(422);
    const throttled = await post().expect(429);
    expect(throttled.get("Retry-After")).toBeDefined();
  });

  it("serializes active-hold quotas even when the requests target different showtimes", async () => {
    const customer = { ...firstCustomer, id: randomUUID(), email: "concurrent-quota@example.test" };
    await db("users").insert(customer);
    const limited = request(createApp({ db, config: { ...config, HOLD_ACTIVE_PRINCIPAL_MAX: 1 }, logger }));
    const token = await signAccessToken({ config, user: customer });
    const responses = await Promise.all([quotaShowtimeId, secondQuotaShowtimeId].map(async (id) => {
      const snapshot = await limited.get(path(id)).expect(200);
      return limited.post(`/api/v1/showtimes/${id}/holds`).set("Authorization", `Bearer ${token}`)
        .set("Idempotency-Key", randomUUID()).send({ unitIds: [snapshot.body.units[2].unitId] });
    }));
    expect(responses.map(({ status }) => status).sort()).toEqual([201, 429]);
  });

  it("uses the database clock after waiting for the showtime lock", async () => {
    const { body } = await client.get(path(cutoffShowtimeId)).expect(200);
    const lock = await db.transaction();
    try {
      await lock("showtimes").where({ id: cutoffShowtimeId }).update({
        scheduled_start: lock.raw("clock_timestamp() + interval '250 milliseconds'"),
        scheduled_end: lock.raw("clock_timestamp() + interval '90 minutes'"),
      });
      const requestInFlight = hold(cutoffShowtimeId, secondCustomer, { unitIds: [body.units[2].unitId] });
      await lock.raw("select pg_sleep(0.4)");
      await lock.commit();
      const response = await requestInFlight;
      expect(response.status).toBe(409);
      expect(response.body.code).toBe("SHOWTIME_CLOSED");
    } finally {
      if (!lock.isCompleted()) await lock.rollback();
    }
  });

  it("rejects an expired edit and reclaims its seats for a new hold before the worker runs", async () => {
    const { body } = await client.get(path(expiryShowtimeId)).expect(200);
    const unitIds = [body.units[2].unitId];
    const old = await hold(expiryShowtimeId, firstCustomer, { unitIds });
    expect(old.status).toBe(201);
    await db("seat_reservations").where({ id: old.body.holdId }).update({ expires_at: db.raw("clock_timestamp()") });
    const revision = await hold(expiryShowtimeId, firstCustomer, { unitIds, bookingId: old.body.bookingId, expectedVersion: old.body.bookingVersion });
    expect(revision.body.code).toBe("HOLD_EXPIRED");
    const newer = await hold(expiryShowtimeId, secondCustomer, { unitIds });
    expect(newer.status).toBe(201);
    expect(await db("seat_reservations").where({ id: old.body.holdId }).first("status")).toEqual({ status: "expired" });
    expect(await db("showtime_seats").where({ active_reservation_id: newer.body.holdId }).pluck("seat_id")).toHaveLength(2);
  });

  it("reaps due holds and increments the public version only for changed seat rows", async () => {
    const { body } = await client.get(path(reapShowtimeId)).expect(200);
    const queued = await hold(reapShowtimeId, secondCustomer, { unitIds: [body.units[2].unitId] });
    expect(queued.status).toBe(201);
    await db("seat_reservations").where({ id: queued.body.holdId }).update({ expires_at: db.raw("clock_timestamp()") });
    await holdRepository.reapExpiredHolds(db);
    const after = await client.get(path(reapShowtimeId)).expect(200);
    expect(after.body.units[2].status).toBe("available");
    expect(after.body.seatVersion).toBe(String(BigInt(queued.body.seatVersion) + 1n));
    expect(await db("bookings").where({ id: queued.body.bookingId }).first("status")).toEqual({ status: "expired" });
  });

  it("serializes expiry with OPS-06 start without releasing an already booked seat", async () => {
    const { body } = await client.get(path(startShowtimeId)).expect(200);
    const [regular, , pair] = body.units;
    const queued = await hold(startShowtimeId, firstCustomer, { unitIds: [pair.unitId] });
    expect(queued.status).toBe(201);
    const [confirmed] = await db("bookings").insert({ booking_code: randomUUID().replaceAll("-", ""),
      showtime_id: startShowtimeId, user_id: secondCustomer.id, status: "confirmed", confirming_payment_id: randomUUID(),
      is_locked: true, locked_at: db.fn.now(), confirmed_at: db.fn.now() }).returning("id");
    await db("showtime_seats").where({ id: regular.unitId }).update({ status: "booked", confirmed_booking_id: confirmed.id });
    await db("showtimes").where({ id: startShowtimeId }).update({
      scheduled_start: db.raw("clock_timestamp() - interval '3 hours'"), scheduled_end: db.raw("clock_timestamp() - interval '90 minutes'"),
    });
    const token = await signAccessToken({ config, user: { id: adminId, role_code: "admin", cinema_cluster_id: null, session_version: 1 } });
    const transition = client.post(`/api/v1/operations/showtimes/${startShowtimeId}/transitions`)
      .set("Authorization", `Bearer ${token}`).set("Idempotency-Key", randomUUID()).send({ action: "start" });
    const [started] = await Promise.all([transition, holdRepository.reapExpiredHolds(db)]);
    expect(started.status).toBe(200);
    const after = await client.get(path(startShowtimeId)).expect(200);
    expect(after.body.units[0].status).toBe("booked");
    expect(after.body.units[2].status).toBe("available");
    expect(after.body.seatVersion).toBe(String(BigInt(queued.body.seatVersion) + 1n));
  });

  it("acknowledges subscriptions and pushes committed changes without publishing rollbacks", async () => {
    const app = createApp({ db, config, logger });
    const http = app.listen(0, "127.0.0.1");
    await once(http, "listening");
    const stop = await coreServer.attachSeatFeed(http, { db, config, logger });
    const address = http.address();
    const socket = new WebSocket(`ws://127.0.0.1:${typeof address === "object" ? address.port : 0}/ws`, { origin: "http://localhost:3000" });
    const message = async () => JSON.parse(String((await once(socket, "message"))[0]));
    try {
      await once(socket, "open");
      const malformed = message();
      socket.send("not JSON");
      expect(await malformed).toEqual({ type: "error", code: "INVALID_MESSAGE" });
      const privateTarget = message();
      socket.send(JSON.stringify({ type: "subscribe", showtimeId: draftId }));
      expect(await privateTarget).toEqual({ type: "error", code: "SHOWTIME_UNAVAILABLE" });
      const acknowledged = message();
      socket.send(JSON.stringify({ type: "subscribe", showtimeId: socketShowtimeId }));
      expect(await acknowledged).toEqual({ type: "subscribed", showtimeId: socketShowtimeId });

      const { body } = await client.get(path(socketShowtimeId)).expect(200);
      const rolledBack = await db.transaction();
      await rolledBack("showtimes").where({ id: socketShowtimeId }).increment("seat_version", 1);
      await rolledBack.rollback();
      const next = message();
      const created = await hold(socketShowtimeId, firstCustomer, { unitIds: [body.units[2].unitId] });
      expect(created.status).toBe(201);
      expect(await next).toEqual({ type: "seatAvailabilityChanged", showtimeId: socketShowtimeId,
        seatVersion: created.body.seatVersion, changes: [{ unitId: body.units[2].unitId, status: "held" }] });

      const nextSubscription = message();
      socket.send(JSON.stringify({ type: "subscribe", showtimeId: invalidationShowtimeId }));
      expect(await nextSubscription).toEqual({ type: "subscribed", showtimeId: invalidationShowtimeId });
      const invalidated = message();
      await db.transaction(async (trx) => {
        await trx("showtime_seats").where({ showtime_id: invalidationShowtimeId }).delete();
        const [newSeat] = await trx("seats").where({ seat_map_version_id: invalidationLayoutId }).pluck("id");
        await trx("showtime_seats").insert({ showtime_id: invalidationShowtimeId, seat_id: newSeat });
        await trx("showtimes").where({ id: invalidationShowtimeId }).update({ seat_map_version_id: invalidationLayoutId, seat_version: trx.raw("seat_version + 1") });
      });
      expect(await invalidated).toEqual({ type: "error", code: "RESYNC_REQUIRED" });
    } finally {
      socket.terminate();
      await stop();
      await new Promise((resolve) => http.close(resolve));
    }
  });

  it("rejects an untrusted WebSocket Origin and caps connections per IP", async () => {
    const http = createApp({ db, config, logger }).listen(0, "127.0.0.1");
    await once(http, "listening");
    const stop = await coreServer.attachSeatFeed(http, { db, config: { ...config, SEAT_FEED_IP_MAX: 1 }, logger });
    const address = http.address();
    const url = `ws://127.0.0.1:${typeof address === "object" ? address.port : 0}/ws`;
    const socket = new WebSocket(url, { origin: "https://outside.example.test" });
    try {
      await expect(once(socket, "open")).rejects.toThrow("403");
      const first = new WebSocket(url, { origin: "http://localhost:3000" });
      await once(first, "open");
      const overCap = new WebSocket(url, { origin: "http://localhost:3000" });
      await expect(once(overCap, "open")).rejects.toThrow("429");
    } finally {
      await stop();
      await new Promise((resolve) => http.close(resolve));
    }
  });
});
