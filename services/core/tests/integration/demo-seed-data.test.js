import { generateKeyPairSync, randomUUID } from "node:crypto";
import knex from "knex";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createKnexConfig } from "../../knexfile.js";
import { createApp } from "../../src/app.js";
import { parseEnv } from "../../src/config/env.js";
import { createLogger } from "../../src/config/logger.js";
import { DEMO_CLUSTERS, DEMO_USERS } from "../../src/db/seeds/01_roles_and_demo_users.js";
import {
  DEMO_ARCHIVED_CLUSTER, DEMO_SCREENING_ROOMS, DEMO_SHOWTIME_IDS,
} from "../../src/db/seeds/03_venue_and_showtimes.js";
import { signAccessToken } from "../../src/services/access-token.js";

const schema = `demo_seed_${randomUUID().replaceAll("-", "")}`;
const origin = "http://localhost:3000";

describe("Demo seed inventory and persistence (#99)", () => {
  const db = knex({ ...createKnexConfig(), searchPath: [schema, "public"] });
  const config = parseEnv({
    NODE_ENV: "test", CORE_DATABASE_URL: process.env.CORE_DATABASE_URL, APP_ORIGIN: origin, CORS_ALLOWED_ORIGINS: origin,
    JWT_ACCESS_SECRET: "1".repeat(48), REFRESH_TOKEN_PEPPER: "2".repeat(48), RATE_LIMIT_HMAC_KEY: "3".repeat(48),
    OUTBOX_ENCRYPTION_KEY: `k1:${"ab".repeat(32)}`,
    S2S_ED25519_PRIVATE_KEY: generateKeyPairSync("ed25519").privateKey.export({ type: "pkcs8", format: "der" }).toString("base64"),
    NOTIFICATION_SERVICE_URL: "http://notification:4002", NOTIFICATION_S2S_API_KEY: "4".repeat(32),
    RATE_LIMIT_GLOBAL_MAX: "1000", HOLD_ACTIVE_PRINCIPAL_MAX: "200", HOLD_ACTIVE_IP_MAX: "200", HOLD_REQUEST_PRINCIPAL_MAX: "200", HOLD_REQUEST_IP_MAX: "200",
  });
  const client = request(createApp({ db, config, logger: createLogger({ level: "silent" }) }));
  const previous = { seed: process.env.DEMO_SEED_ENABLED, node: process.env.NODE_ENV };

  beforeAll(async () => {
    process.env.NODE_ENV = "test";
    process.env.DEMO_SEED_ENABLED = "true";
    await db.schema.createSchema(schema);
    await db.migrate.latest();
    await db.seed.run();
  });

  afterAll(async () => {
    for (const [key, value] of [["DEMO_SEED_ENABLED", previous.seed], ["NODE_ENV", previous.node]]) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    try { await db.schema.dropSchemaIfExists(schema, true); } finally { await db.destroy(); }
  });

  /** Active seats of upcoming pinned layouts that have no inventory, plus inventory from any other layout. */
  async function inventoryMismatches() {
    const { rows } = await db.raw(`
      SELECT s.id AS showtime_id, seat.seat_label AS missing, NULL AS foreign_seat
      FROM showtimes s JOIN seats seat ON seat.seat_map_version_id = s.seat_map_version_id AND seat.is_active
      WHERE s.status IN ('draft', 'on_sale') AND s.scheduled_start > clock_timestamp()
        AND NOT EXISTS (SELECT 1 FROM showtime_seats ss WHERE ss.showtime_id = s.id AND ss.seat_id = seat.id)
      UNION ALL
      SELECT s.id, NULL, seat.seat_label
      FROM showtime_seats ss JOIN showtimes s ON s.id = ss.showtime_id JOIN seats seat ON seat.id = ss.seat_id
      WHERE seat.seat_map_version_id <> s.seat_map_version_id
    `);
    return rows;
  }

  const bookableShowtimes = () => db("showtimes as s")
    .join("movies as m", "m.id", "s.movie_id")
    .join("screening_rooms as r", "r.id", "s.screening_room_id")
    .join("cinema_clusters as c", "c.id", "r.cinema_cluster_id")
    .where({ "s.status": "on_sale", "m.is_active": true, "r.is_active": true, "c.is_active": true })
    .whereRaw("s.scheduled_start > clock_timestamp()")
    .orderBy("s.scheduled_start")
    .select("s.id", "s.seat_map_version_id");

  /** @param {"Guest" | "Customer"} kind @param {string} showtimeId */
  async function hold(kind, showtimeId) {
    const path = `/api/v1/showtimes/${showtimeId}`;
    const snapshot = await client.get(`${path}/seats?checkout=true`).expect(200);
    let credential = { Cookie: snapshot.get("set-cookie")[0].split(";")[0], Origin: origin };
    if (kind === "Customer") {
      const user = await db("users").where({ email: DEMO_USERS.find((row) => row.role_code === "customer").email }).first();
      credential = /** @type {any} */ ({ Authorization: `Bearer ${await signAccessToken({ config, user })}` });
    }
    const available = snapshot.body.units.filter((unit) => unit.status === "available");
    const single = available.find((unit) => unit.slots.length === 1);
    const couple = available.find((unit) => unit.slots.length === 2);
    const response = await client.post(`${path}/holds`).set(credential).set("Idempotency-Key", randomUUID())
      .send({ unitIds: [single, couple].filter(Boolean).map((unit) => unit.unitId) });
    return { response, credential };
  }

  it("fills every upcoming demo showtime from its pinned active layout", async () => {
    expect(await inventoryMismatches()).toEqual([]);
    const showtimes = await bookableShowtimes();
    expect(showtimes.length).toBeGreaterThanOrEqual(35);
    for (const { id, seat_map_version_id } of showtimes) {
      const { body } = await client.get(`/api/v1/showtimes/${id}/seats`).expect(200);
      const layout = await db("seats").where({ seat_map_version_id, is_active: true }).pluck("seat_label");
      expect(body.showtime.bookable).toBe(true);
      expect(body.units.flatMap((unit) => unit.slots).map((slot) => slot.label).sort()).toEqual(layout.sort());
    }
  });

  it("adds no capacity to past demo showtimes, which would change reported occupancy", async () => {
    const extra = await db("showtime_seats as ss").join("showtimes as s", "s.id", "ss.showtime_id")
      .whereIn("s.id", [...DEMO_SHOWTIME_IDS]).whereRaw("s.scheduled_start <= clock_timestamp()")
      .whereNotExists(db("seat_selection_items as i").select(1).whereRaw("i.showtime_seat_id = ss.id")).select("s.id");
    expect(extra).toEqual([]);
  });

  it("keeps fixture seats owned by their confirmed bookings", async () => {
    const { rows } = await db.raw(`
      SELECT b.booking_code, ss.status, ss.confirmed_booking_id = b.id AS owned
      FROM bookings b JOIN seat_selections sel ON sel.booking_id = b.id
      JOIN seat_selection_items item ON item.seat_selection_id = sel.id
      JOIN showtime_seats ss ON ss.id = item.showtime_seat_id
      WHERE b.status = 'confirmed'
    `);
    expect(rows.length).toBeGreaterThanOrEqual(15);
    expect(rows.filter((row) => row.status !== "booked" || !row.owned)).toEqual([]);
  });

  it("preserves administrator edits, seat ownership and fixtures when the seeds run again", async () => {
    await db("cinema_clusters").where({ id: DEMO_CLUSTERS[0].id }).update({ name: "Edited cinema", location: "Edited address" });
    await db("cinema_clusters").where({ id: DEMO_CLUSTERS[1].id }).update({ is_active: false });
    await db("cinema_clusters").where({ id: DEMO_ARCHIVED_CLUSTER.id }).update({ name: "Edited archive", is_active: true });
    await db("screening_rooms").where({ id: DEMO_SCREENING_ROOMS[0].id }).update({ name: "Edited room" });
    await db("screening_rooms").where({ id: DEMO_SCREENING_ROOMS[1].id }).update({ is_active: false });
    await db("roles").where({ code: "staff" }).update({ name: "Damaged" });
    const held = await hold("Guest", DEMO_SHOWTIME_IDS[2]);
    expect(held.response.status).toBe(201);

    const tables = ["cinema_clusters", "screening_rooms", "seat_maps", "seat_map_versions", "seats", "showtimes",
      "showtime_seats", "bookings", "seat_reservations", "seat_reservation_items", "seat_selections",
      "seat_selection_items", "tickets", "booking_payments", "concession_selections"];
    const state = async () => Object.fromEntries(await Promise.all(tables.map(async (table) => {
      const { rows } = await db.raw("SELECT to_jsonb(t) AS row FROM ?? t ORDER BY to_jsonb(t)::text", [table]);
      return [table, rows.map(({ row }) => row)];
    })));
    const before = await state();
    expect(before.showtime_seats.some((row) => row.status === "held")).toBe(true);
    await db.seed.run();
    const after = await state();
    for (const table of tables) expect(after[table], table).toEqual(before[table]);
    expect(await db("roles").where({ code: "staff" }).first("name")).toEqual({ name: "Staff" });
  });

  it("repairs an existing database without touching owned seats", async () => {
    // Recreate the state left by the earlier seeds: only seats used by fixtures exist.
    await db("showtime_seats as ss").where({ status: "available" })
      .whereNotExists(db("seat_selection_items as i").select(1).whereRaw("i.showtime_seat_id = ss.id"))
      .whereNotExists(db("seat_reservation_items as i").select(1).whereRaw("i.showtime_seat_id = ss.id")).del();
    const owned = await db("showtime_seats").orderBy("id");
    expect((await inventoryMismatches()).length).toBeGreaterThan(100);

    process.env.DEMO_SEED_ENABLED = "false";
    try {
      await db.seed.run();
    } finally {
      process.env.DEMO_SEED_ENABLED = "true";
    }
    expect(await db("showtime_seats").orderBy("id")).toEqual(owned);

    await db.seed.run();
    expect(await inventoryMismatches()).toEqual([]);
    expect(await db("showtime_seats").whereIn("id", owned.map(({ id }) => id)).orderBy("id")).toEqual(owned);
  });

  it("lets Guests and Customers hold and price seats on every bookable demo showtime", async () => {
    await db("screening_rooms").where({ id: DEMO_SCREENING_ROOMS[1].id }).update({ is_active: true });
    await db("cinema_clusters").where({ id: DEMO_CLUSTERS[1].id }).update({ is_active: true });
    const showtimes = await bookableShowtimes();
    expect(showtimes.map(({ id }) => id)).toContain(DEMO_SHOWTIME_IDS[1]);
    for (const [index, { id }] of showtimes.entries()) {
      const kind = index % 2 ? "Customer" : "Guest";
      const { response, credential } = await hold(kind, id);
      expect(response.status, `${kind} hold on ${id}`).toBe(201);
      const booking = await client.get(`/api/v1/bookings/${response.body.bookingId}`).set(credential).expect(200);
      expect(booking.body.quote.totalVnd, `${kind} price on ${id}`).toBeGreaterThan(0);
    }
  });
});
