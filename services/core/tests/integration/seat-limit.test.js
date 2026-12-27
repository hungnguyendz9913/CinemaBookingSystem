import { generateKeyPairSync, randomUUID } from "node:crypto";
import knex from "knex";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createKnexConfig } from "../../knexfile.js";
import { createApp } from "../../src/app.js";
import { parseEnv } from "../../src/config/env.js";
import { createLogger } from "../../src/config/logger.js";
import { signAccessToken } from "../../src/services/access-token.js";

const schema = `seat_limit_${randomUUID().replaceAll("-", "")}`;
const origin = "http://localhost:3000";

describe("BKG-02 physical seat limit", () => {
  const db = knex({ ...createKnexConfig(), searchPath: [schema, "public"] });
  const config = parseEnv({
    NODE_ENV: "test", CORE_DATABASE_URL: process.env.CORE_DATABASE_URL, APP_ORIGIN: origin, CORS_ALLOWED_ORIGINS: origin,
    JWT_ACCESS_SECRET: "1".repeat(48), REFRESH_TOKEN_PEPPER: "2".repeat(48), RATE_LIMIT_HMAC_KEY: "3".repeat(48),
    OUTBOX_ENCRYPTION_KEY: `k1:${"ab".repeat(32)}`,
    S2S_ED25519_PRIVATE_KEY: generateKeyPairSync("ed25519").privateKey.export({ type: "pkcs8", format: "der" }).toString("base64"),
    NOTIFICATION_SERVICE_URL: "http://notification:4002", NOTIFICATION_S2S_API_KEY: "4".repeat(32),
  });
  const client = request(createApp({ db, config, logger: createLogger({ level: "silent" }) }));
  const adminId = randomUUID();
  const movieId = randomUUID();
  const roomId = randomUUID();
  const layoutId = randomUUID();
  // Row A has eight Regular and two VIP seats. Row B has three Couple pairs.
  const seats = [
    ...Array.from({ length: 10 }, (_, x) => ({ row: "A", x, y: 0, type: x < 8 ? "regular" : "vip", pair: null })),
    ...Array.from({ length: 6 }, (_, x) => ({ row: "B", x, y: 1, type: "couple", pair: `B-${Math.floor(x / 2)}` })),
  ].map((seat) => ({ id: randomUUID(), ...seat }));
  let day = 0;

  beforeAll(async () => {
    const cinemaId = randomUUID();
    const mapId = randomUUID();
    await db.schema.createSchema(schema);
    await db.migrate.latest();
    await db("roles").insert([{ code: "admin", name: "Admin" }, { code: "customer", name: "Customer" }]);
    await db("users").insert({ id: adminId, email: "limit-admin@example.test", full_name: "Admin", role_code: "admin",
      email_verified_at: new Date(), password_hash: "fixture" });
    await db("cinema_clusters").insert({ id: cinemaId, name: "Riverside", location: "Test" });
    await db("screening_rooms").insert({ id: roomId, cinema_cluster_id: cinemaId, name: "Room 1" });
    await db("movies").insert({ id: movieId, title: "River", description: "Test film", duration_minutes: 90 });
    await db("seat_maps").insert({ id: mapId, screening_room_id: roomId });
    await db("seat_map_versions").insert({ id: layoutId, seat_map_id: mapId, version_number: 1, is_current: true });
    await db("seats").insert(seats.map(({ id, row, x, y, type, pair }) => ({
      id, seat_map_version_id: layoutId, row_label: row, seat_number: x + 1, seat_label: `${row}${x + 1}`,
      segment_index: 0, segment_order: x, grid_x: x, grid_y: y, seat_type: type, couple_group_key: pair,
    })));
  });

  afterAll(async () => {
    try { await db.schema.dropSchemaIfExists(schema, true); } finally { await db.destroy(); }
  });

  /** @param {"Customer" | "Guest"} kind */
  async function openCheckout(kind) {
    const showtimeId = randomUUID();
    day += 1;
    await db("showtimes").insert({
      id: showtimeId, movie_id: movieId, screening_room_id: roomId, seat_map_version_id: layoutId,
      scheduled_start: db.raw("clock_timestamp() + ? * interval '1 day'", [day]),
      scheduled_end: db.raw("clock_timestamp() + ? * interval '1 day' + interval '90 minutes'", [day]),
      format: "2d", status: "on_sale", created_by: adminId,
    });
    await db("showtime_seats").insert(seats.map(({ id }) => ({ showtime_id: showtimeId, seat_id: id })));
    const path = `/api/v1/showtimes/${showtimeId}`;
    const snapshot = await client.get(`${path}/seats?checkout=true`).expect(200);
    const id = randomUUID();
    let credential = { Cookie: snapshot.get("set-cookie")[0].split(";")[0], Origin: origin };
    if (kind === "Customer") {
      const user = { id, email: `${id}@example.test`, full_name: "Customer", role_code: "customer",
        email_verified_at: new Date(), password_hash: "fixture", session_version: 1, cinema_cluster_id: null };
      await db("users").insert(user);
      credential = /** @type {any} */ ({ Authorization: `Bearer ${await signAccessToken({ config, user })}` });
    }
    const units = snapshot.body.units;
    return {
      showtimeId,
      /** @param {number} singles @param {number} couples */
      pick: (singles, couples) => [...units.filter((unit) => unit.slots.length === 1).slice(0, singles),
        ...units.filter((unit) => unit.slots.length === 2).slice(0, couples)].map((unit) => unit.unitId),
      post: (body) => client.post(`${path}/holds`).set(credential).set("Idempotency-Key", randomUUID()).send(body),
    };
  }

  it.each(/** @type {const} */ (["Customer", "Guest"]))("accepts %s holds below and at eight seats and rejects nine", async (kind) => {
    for (const [singles, couples, status] of [[7, 0, 201], [8, 0, 201], [6, 1, 201], [2, 3, 201], [7, 1, 422], [10, 3, 422]]) {
      const checkout = await openCheckout(kind);
      const response = await checkout.post({ unitIds: checkout.pick(singles, couples) });
      expect(response.status, `${singles} singles and ${couples} couples`).toBe(status);
      if (status === 422) {
        expect(response.body.code).toBe("INVALID_SEAT_SELECTION");
        expect(await db("bookings").where({ showtime_id: checkout.showtimeId })).toEqual([]);
        expect(await db("showtime_seats").where({ showtime_id: checkout.showtimeId, status: "held" })).toEqual([]);
      }
    }
  });

  it.each(/** @type {const} */ (["Customer", "Guest"]))("keeps the previous %s hold when an update exceeds the limit", async (kind) => {
    const checkout = await openCheckout(kind);
    const created = await checkout.post({ unitIds: checkout.pick(6, 1) }).expect(201);
    const { bookingId, bookingVersion: expectedVersion, holdId, expiresAt } = created.body;
    const state = () => Promise.all([
      db("bookings").where({ id: bookingId }).first(), db("seat_reservations").where({ booking_id: bookingId }),
      db("showtime_seats").where({ showtime_id: checkout.showtimeId }).orderBy("id"),
      db("showtimes").where({ id: checkout.showtimeId }).first("seat_version"),
    ]);
    const before = await state();
    const rejected = await checkout.post({ bookingId, expectedVersion, unitIds: checkout.pick(7, 1) });
    expect(rejected.status).toBe(422);
    expect(rejected.body.code).toBe("INVALID_SEAT_SELECTION");
    expect(await state()).toEqual(before);
    expect(before[1]).toMatchObject([{ id: holdId, status: "active" }]);
    const replaced = await checkout.post({ bookingId, expectedVersion, unitIds: checkout.pick(8, 0) }).expect(200);
    expect(replaced.body.expiresAt).toBe(expiresAt);
  });
});
