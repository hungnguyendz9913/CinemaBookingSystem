import { generateKeyPairSync, randomUUID } from "node:crypto";
import knex from "knex";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createKnexConfig } from "../../knexfile.js";
import { createApp } from "../../src/app.js";
import { parseEnv } from "../../src/config/env.js";
import { createLogger } from "../../src/config/logger.js";
import { signAccessToken } from "../../src/services/access-token.js";

const clustersPath = "/api/v1/admin/cinema-clusters";
const roomsPath = "/api/v1/admin/rooms";
const showtimesPath = "/api/v1/operations/showtimes";
const slot = {
  rowLabel: "A", seatNumber: 1, label: "A1", segmentIndex: 0, segmentOrder: 0,
  gridX: 0, gridY: 0, seatType: "regular", coupleGroup: null,
};

describe("Venue and showtime integration on the migrated Core schema", () => {
  const schema = `venue_showtime_${randomUUID().replaceAll("-", "")}`;
  const movieId = randomUUID();
  const adminId = randomUUID();
  /** @type {import("knex").Knex} */
  let db;
  /** @type {import("express").Express} */
  let app;
  /** @type {ReturnType<typeof parseEnv>} */
  let config;
  let authorization = "";

  beforeAll(async () => {
    config = parseEnv({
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
    });
    db = knex({ ...createKnexConfig(config.CORE_DATABASE_URL), searchPath: [schema, "public"] });
    await db.schema.createSchema(schema);
    await db.migrate.latest();
    await db("roles").insert({ code: "admin", name: "Admin" });
    const [admin] = await db("users").insert({
      id: adminId, email: "venue-admin@example.test", full_name: "Venue Admin",
      role_code: "admin", email_verified_at: db.fn.now(), password_hash: "fixture-password-hash",
    }).returning("*");
    await db("movies").insert({
      id: movieId, title: "Venue test movie", description: "Test", duration_minutes: 100,
      is_active: true,
    });
    authorization = "Bearer " + await signAccessToken({ config, user: admin });
    app = createApp({ config, db, logger: createLogger({ level: "silent" }) });
  });

  afterAll(async () => {
    if (!db) return;
    try {
      await db.schema.dropSchemaIfExists(schema, true);
    } finally {
      await db.destroy();
    }
  });

  /** @param {string} roomId @param {number | null} expectedVersion @param {typeof slot[]} seats */
  function publish(roomId, expectedVersion, seats) {
    return request(app).post(`${roomsPath}/${roomId}/seat-map/versions`)
      .set("Authorization", authorization).set("Idempotency-Key", randomUUID())
      .send({ expectedVersion, seats }).expect(201);
  }

  async function createVenue(seats = [slot]) {
    const { body: cluster } = await request(app).post(clustersPath)
      .set("Authorization", authorization).send({ name: "Cinema " + randomUUID(), location: "Test" }).expect(201);
    const { body: room } = await request(app).post(`${clustersPath}/${cluster.id}/rooms`)
      .set("Authorization", authorization).send({ name: "Screen 1" }).expect(201);
    await publish(room.id, null, seats);
    return { cluster, room };
  }

  /** @param {string} roomId */
  async function schedule(roomId, hours = 3) {
    const { body } = await request(app).post(showtimesPath).set("Authorization", authorization)
      .send({ roomId, movieId, format: "2d", scheduledStart: new Date(Date.now() + hours * 3_600_000).toISOString() })
      .expect(201);
    return body;
  }

  /** @param {string} id @param {"open_sales" | "start"} [action] */
  function transition(id, action = "open_sales", target = app) {
    return request(target).post(`${showtimesPath}/${id}/transitions`)
      .set("Authorization", authorization).set("Idempotency-Key", randomUUID()).send({ action });
  }

  /** @param {string} showtimeId */
  function pinnedSeats(showtimeId) {
    return db("showtime_seats as ss").join("seats as s", "s.id", "ss.seat_id")
      .where("ss.showtime_id", showtimeId).orderBy("s.grid_x")
      .select("ss.id", "ss.seat_id", "s.seat_label", "s.couple_group_key", "s.seat_map_version_id");
  }

  describe.each(["cluster", "room"])("%s archive rules", (kind) => {
    it.each(["free", "draft", "on_sale", "started"])("handles %s references", async (state) => {
      const { cluster, room } = await createVenue();
      const showtime = state === "free" ? undefined : await schedule(room.id);
      if (state === "on_sale" || state === "started") await transition(showtime.id).expect(200);
      if (state === "started") {
        // Advance the test schedule into its start window without waiting on the wall clock.
        await db("showtimes").where({ id: showtime.id }).update({
          scheduled_start: db.raw("clock_timestamp() - interval '1 minute'"),
          scheduled_end: db.raw("clock_timestamp() + interval '99 minutes'"),
        });
        await transition(showtime.id, "start").expect(200);
      }
      const record = kind === "cluster" ? cluster : room;
      const url = `${kind === "cluster" ? clustersPath : roomsPath}/${record.id}`;
      const archive = request(app).patch(url).set("Authorization", authorization)
        .send({ name: "Rename with archive", status: "archived" });

      if (state === "on_sale" || state === "started") {
        const { body } = await archive.expect(409);
        expect(body.code).toBe("CATALOG_IN_USE");
        const { body: unchanged } = await request(app).get(url).set("Authorization", authorization).expect(200);
        expect(unchanged).toMatchObject({ name: record.name, status: "active" });
      } else {
        const { body } = await archive.expect(200);
        expect(body).toMatchObject({ name: "Rename with archive", status: "archived" });
        const { body: unavailable } = await request(app).get(`${roomsPath}/${room.id}`)
          .set("Authorization", authorization).expect(200);
        expect(unavailable).toMatchObject({ status: kind === "cluster" ? "active" : "archived", schedulable: false });
        await request(app).patch(url).set("Authorization", authorization).send({ status: "active" }).expect(200);
        const { body: restored } = await request(app).get(`${roomsPath}/${room.id}`)
          .set("Authorization", authorization).expect(200);
        expect(restored).toMatchObject({ status: "active", schedulable: true });
      }
      if (showtime) {
        const persisted = await db("showtimes").where({ id: showtime.id }).first();
        expect(persisted).toMatchObject({ status: state, screening_room_id: room.id });
      }
    });

    it.each(["archive", "open_sales"])("serializes the race when %s commits first", async (winner) => {
      const { cluster, room } = await createVenue();
      const showtime = await schedule(room.id);
      const unrelated = await createVenue();
      const unrelatedShowtime = await schedule(unrelated.room.id);
      await transition(unrelatedShowtime.id).expect(200);

      const record = kind === "cluster" ? cluster : room;
      const url = `${kind === "cluster" ? clustersPath : roomsPath}/${record.id}`;
      const pinned = await pinnedSeats(showtime.id);
      const archiveFirst = winner === "archive";
      /** @param {import("express").Express} target */
      const archive = (target) => request(target).patch(url).set("Authorization", authorization)
        .send({ name: "Rename with archive", status: "archived" });
      /** @param {import("express").Express} target */
      const openSales = (target) => transition(showtime.id, "open_sales", target);

      const logger = createLogger({ level: "silent" });
      const second = await db.transaction();
      /** @type {Promise<import("supertest").Response> | undefined} */
      let secondRequest;
      try {
        const { rows: [secondBackend] } = await second.raw("select pg_backend_pid() as pid");
        await db.transaction(async (first) => {
          const { rows: [firstBackend] } = await first.raw("select pg_backend_pid() as pid");
          expect(firstBackend.pid).not.toBe(secondBackend.pid);
          const firstApp = createApp({ config, db: first, logger });
          const secondApp = createApp({ config, db: second, logger });
          await (archiveFirst ? archive(firstApp) : openSales(firstApp)).expect(200);

          // The first route has finished its work but still holds its production locks.
          secondRequest = Promise.resolve(archiveFirst ? openSales(secondApp) : archive(secondApp));
          await expect.poll(async () => {
            const { rows: [result] } = await db.raw(
              "select ? = any(pg_blocking_pids(?)) as blocked",
              [firstBackend.pid, secondBackend.pid],
            );
            return result.blocked;
          }, { timeout: 3000, interval: 25 }).toBe(true);
        });

        const rejected = await secondRequest;
        expect(rejected?.status).toBe(409);
        expect(rejected?.body.code).toBe(archiveFirst ? "INVALID_SHOWTIME_TRANSITION" : "CATALOG_IN_USE");
        await second.commit();
      } finally {
        if (secondRequest) await Promise.allSettled([secondRequest]);
        if (!second.isCompleted()) await second.rollback();
      }

      const { body: finalVenue } = await request(app).get(url).set("Authorization", authorization).expect(200);
      expect(finalVenue).toMatchObject({
        name: archiveFirst ? "Rename with archive" : record.name,
        status: archiveFirst ? "archived" : "active",
      });
      expect(await db("showtimes").where({ id: showtime.id }).first("status"))
        .toEqual({ status: archiveFirst ? "draft" : "on_sale" });
      expect(await db("showtimes").where({ id: unrelatedShowtime.id }).first("status"))
        .toEqual({ status: "on_sale" });
      expect(await pinnedSeats(showtime.id)).toEqual(pinned);
    });
  });

  it("pins a new showtime to the new version while preserving existing seat references", async () => {
    const couple = { ...slot, seatType: "couple", coupleGroup: "C1" };
    const { room } = await createVenue([
      couple, { ...couple, seatNumber: 2, label: "A2", segmentOrder: 1, gridX: 1 },
    ]);
    const original = await schedule(room.id, 3);
    const previous = await db("showtimes").where({ id: original.id }).first("seat_map_version_id");
    const originalSeats = await pinnedSeats(original.id);
    expect(originalSeats).toMatchObject([
      { seat_label: "A1", couple_group_key: "C1", seat_map_version_id: previous.seat_map_version_id },
      { seat_label: "A2", couple_group_key: "C1", seat_map_version_id: previous.seat_map_version_id },
    ]);

    const replacement = await publish(room.id, 1, [{ ...slot, label: "VIP1", seatType: "vip" }]);
    expect(replacement.body.currentVersion).toBe(2);
    const map = await db("seat_maps").where({ screening_room_id: room.id }).first("id");
    const newVersion = await db("seat_map_versions").where({ seat_map_id: map.id, is_current: true }).first("id");
    const subsequent = await schedule(room.id, 6);

    expect(await db("showtimes").where({ id: original.id }).first("seat_map_version_id")).toEqual(previous);
    expect(await pinnedSeats(original.id)).toEqual(originalSeats);
    expect(await db("showtimes").where({ id: subsequent.id }).first("seat_map_version_id"))
      .toEqual({ seat_map_version_id: newVersion.id });
    expect(await pinnedSeats(subsequent.id)).toMatchObject([
      { seat_label: "VIP1", couple_group_key: null, seat_map_version_id: newVersion.id },
    ]);
  });
});
