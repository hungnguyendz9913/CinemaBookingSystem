import { generateKeyPairSync, randomUUID } from "node:crypto";
import request from "supertest";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../src/app.js";
import { parseEnv } from "../../src/config/env.js";
import { createLogger } from "../../src/config/logger.js";
import { createDb } from "../../src/db/knex.js";
import { DEMO_CLUSTERS, seed } from "../../src/db/seeds/01_roles_and_demo_users.js";
import { signAccessToken } from "../../src/services/access-token.js";
import { rollBackThrough } from "./helpers/rollback-migrations.js";

const TEST_ED25519_PRIVATE_KEY = generateKeyPairSync("ed25519").privateKey
  .export({ type: "pkcs8", format: "der" }).toString("base64");

const unknownId = "3f402a5f-292b-40d1-9bcd-1634695ee360";

const roomsPath = (clusterId = DEMO_CLUSTERS[0].id) =>
  "/api/v1/admin/cinema-clusters/" + clusterId + "/rooms";
const layoutPath = (id) => "/api/v1/admin/rooms/" + id + "/seat-map";

const slot = { rowLabel: "A", seatNumber: 1, label: "A1", segmentIndex: 0, segmentOrder: 0,
  gridX: 0, gridY: 0, seatType: "regular", coupleGroup: null };

describe("Seat-map Core routes", () => {
  /** @type {ReturnType<typeof createDb>} */
  let db;
  /** @type {ReturnType<typeof parseEnv>} */
  let config;
  /** @type {ReturnType<typeof createApp>} */
  let app;
  let adminToken = "";

  beforeAll(async () => {
    config = parseEnv({
      ...process.env,
      NODE_ENV: "test",
      CORE_DATABASE_URL: process.env.CORE_DATABASE_URL,
      APP_ORIGIN: "http://localhost:3000",
      CORS_ALLOWED_ORIGINS: "http://localhost:3000,http://web:3000",
      TRUST_PROXY_HOPS: "1",
      COOKIE_SECURE: "false",
      DEMO_SEED_ENABLED: "true",
      LOG_LEVEL: "silent",
      JWT_ISSUER: "cinema-core",
      JWT_AUDIENCE: "cinema-web",
      JWT_ACCESS_TTL_SECONDS: "900",
      JWT_ACCESS_SECRET: "1".repeat(48),
      REFRESH_TOKEN_PEPPER: "2".repeat(48),
      RATE_LIMIT_HMAC_KEY: "3".repeat(48),
      OUTBOX_ENCRYPTION_KEY: `k1:${"ab".repeat(32)}`,
      S2S_ED25519_PRIVATE_KEY: TEST_ED25519_PRIVATE_KEY,
      NOTIFICATION_SERVICE_URL: "http://notification:4002",
      NOTIFICATION_S2S_API_KEY: "4".repeat(32),
    });
    db = createDb(config.CORE_DATABASE_URL);
    await db.migrate.latest();
    const previousSeedFlag = process.env.DEMO_SEED_ENABLED;
    process.env.DEMO_SEED_ENABLED = "true";
    try {
      await seed(db);
    } finally {
      if (previousSeedFlag === undefined) delete process.env.DEMO_SEED_ENABLED;
      else process.env.DEMO_SEED_ENABLED = previousSeedFlag;
    }
    app = createApp({ config, db, logger: createLogger({ level: "silent" }) });
    adminToken = await tokenFor();
  });

  afterAll(async () => { await db?.destroy(); });

  async function tokenFor(email = "admin@cinema.local", revoked = false) {
    const user = await db("users").where({ email }).first();
    return signAccessToken({
      config,
      user: {
        id: user.id, role: user.role_code, cinemaClusterId: user.cinema_cluster_id,
        sessionVersion: user.session_version + Number(revoked),
      },
    });
  }

  /** @param {string} [name] @param {string} [clusterId] */
  async function createRoom(name = "Auditorium", clusterId = DEMO_CLUSTERS[0].id) {
    const result = await request(app).post(roomsPath(clusterId))
      .set("Authorization", "Bearer " + adminToken).send({ name });
    expect(result.status).toBe(201);
    return result.body.id;
  }

  /** @param {string} id @param {import("express").Express} [target] */
  const read = (id, target = app) => request(target).get(layoutPath(id)).set("Authorization", "Bearer " + adminToken);

  /** @param {string} id @param {string} [key] @param {import("express").Express} [target] @param {string} [token] */
  function publish(id, key = randomUUID(), target = app, token = adminToken) {
    return request(target).post(layoutPath(id) + "/versions")
      .set("Authorization", "Bearer " + token).set("Idempotency-Key", key);
  }

  afterEach(async () => {
    if (await db.schema.hasTable("seat_map_publication_replays")) await db("seat_map_publication_replays").delete();
    await db("seats").delete();
    await db("seat_map_versions").delete();
    await db("seat_maps").delete();
    await db("screening_rooms").delete();
  });

  it.each(/** @type {const} */ (["get", "post"]))("checks Admin authentication on %s", async (method) => {
    const id = await createRoom();
    const path = layoutPath(id) + (method === "post" ? "/versions" : "");
    const credentials = [
      { token: null, status: 401, code: "AUTH_UNAUTHORIZED" },
      { token: await tokenFor("admin@cinema.local", true), status: 401, code: "AUTH_SESSION_REVOKED" },
      ...await Promise.all(["customer@cinema.local", "staff.q1@cinema.local", "manager.q1@cinema.local"]
        .map(async (email) => ({ token: await tokenFor(email), status: 403, code: "AUTH_FORBIDDEN" }))),
    ];
    for (const { token, status, code } of credentials) {
      const query = request(app)[method](path);
      if (token) query.set("Authorization", "Bearer " + token);
      if (method === "post") query.set("Idempotency-Key", randomUUID()).send({ expectedVersion: null, seats: [slot] });
      const result = await query;
      expect(result.status).toBe(status);
      expect(result.body.code).toBe(code);
      expect(result.headers["cache-control"]).toBe("no-store");
    }
    expect(await db("seat_map_versions")).toHaveLength(0);
  });

  it("ADM-09 reads empty, missing, invalid and current-only layouts with physical ordering", async () => {
    const id = await createRoom();
    const empty = await read(id);
    expect(empty.status).toBe(200);
    expect(empty.headers["cache-control"]).toBe("no-store");
    expect(empty.body).toEqual({ roomId: id, currentVersion: null, seats: [] });
    expect((await read(unknownId)).body.code).toBe("RESOURCE_NOT_FOUND");
    expect((await read("invalid")).status).toBe(422);
    const map = await db("seat_maps").where({ screening_room_id: id }).first();
    const [old, current] = await db("seat_map_versions").insert([
      { seat_map_id: map.id, version_number: 1 }, { seat_map_id: map.id, version_number: 2, is_current: true },
    ]).returning("id");
    const row = { row_label: "A", seat_number: 1, segment_index: 0, segment_order: 0, grid_x: 0, grid_y: 0, seat_type: "regular" };
    await db("seats").insert([
      { ...row, seat_map_version_id: old.id, seat_label: "Old" },
      { ...row, seat_map_version_id: current.id, seat_label: "A2", seat_number: 2, segment_order: 1, grid_x: 1 },
      { ...row, seat_map_version_id: current.id, seat_label: "A1" },
    ]);
    const result = await read(id);
    expect(result.body).toEqual({ roomId: id, currentVersion: 2, seats: [slot, {
      ...slot, label: "A2", seatNumber: 2, segmentOrder: 1, gridX: 1,
    }] });
    expect(await db("seat_map_versions")).toHaveLength(2);
  });

  it("ADM-10 rejects malformed fields, geometry and Couple pairing without writes", async () => {
    const id = await createRoom();
    for (const body of [
      { seats: [slot] }, { expectedVersion: 0, seats: [slot] }, { expectedVersion: null, seats: [] },
      { expectedVersion: null, seats: [slot, slot] }, { expectedVersion: null, seats: [{ ...slot, segmentOrder: 1 }] },
      { expectedVersion: null, seats: [{ ...slot, gridX: -1 }] },
      { expectedVersion: null, seats: [{ ...slot, seatType: "couple", coupleGroup: "Only one" }] },
    ]) {
      const result = await publish(id).send(body);
      expect(result.status).toBe(422);
      expect(result.body.code).toBe("VALIDATION_ERROR");
    }
    expect((await publish(id).type("json").send("{")).status).toBe(400);
    expect((await publish(id).type("text").send("wrong")).status).toBe(400);
    expect(await db("seat_map_versions")).toHaveLength(0);
  });

  it("ADM-10 rejects a segment across physical rows and leaves the current layout intact", async () => {
    const id = await createRoom();
    const first = await publish(id).send({ expectedVersion: null, seats: [slot] });
    expect(first.status).toBe(201);
    const diagonal = { ...slot, seatNumber: 2, label: "A2", segmentOrder: 1, gridX: 1, gridY: 1 };

    const result = await publish(id).send({ expectedVersion: 1, seats: [slot, diagonal] });

    expect(result.status).toBe(422);
    expect(result.body.code).toBe("VALIDATION_ERROR");
    expect((await read(id)).body).toEqual(first.body);
    expect(await db("seat_map_versions")).toHaveLength(1);
  });

  it("ADM-10 publishes first and replacement versions, rejecting stale and missing room requests", async () => {
    const id = await createRoom();
    const first = await publish(id).send({ expectedVersion: null, seats: [slot] });
    expect(first.status).toBe(201);
    expect(first.body).toEqual({ roomId: id, currentVersion: 1, seats: [slot] });
    const old = await db("seat_map_versions").where({ version_number: 1 }).first();
    const readFirst = await read(id);
    expect(readFirst.body).toEqual(first.body);
    const replacement = { ...slot, label: "VIP1", seatType: "vip" };
    const next = await publish(id).send({ expectedVersion: 1, seats: [replacement] });
    expect(next.status).toBe(201);
    expect(next.body).toEqual({ roomId: id, currentVersion: 2, seats: [replacement] });
    expect((await read(id)).body).toEqual(next.body);
    expect(await db("seats").where({ seat_map_version_id: old.id }).first("seat_label"))
      .toEqual({ seat_label: "A1" });
    const stale = await publish(id).send({ expectedVersion: 1, seats: [slot] });
    expect(stale.status).toBe(409);
    expect(stale.body.code).toBe("LAYOUT_VERSION_CONFLICT");
    expect((await publish(unknownId).send({ expectedVersion: null, seats: [slot] })).status).toBe(404);
    expect((await publish("bad").send({ expectedVersion: null, seats: [slot] })).status).toBe(422);
  });

  it("persists both Couple members, VIP and Regular seats and returns them in physical order", async () => {
    const id = await createRoom();
    const ordered = [
      { ...slot, label: "A1", seatType: "couple", coupleGroup: "Pair A" },
      { ...slot, label: "A2", gridX: 1, seatNumber: 2, segmentOrder: 1, seatType: "couple", coupleGroup: "Pair A" },
      { ...slot, label: "A3", gridX: 2, seatNumber: 3, segmentOrder: 2, seatType: "vip" },
      { ...slot, label: "A5", gridX: 4, seatNumber: 5, segmentIndex: 1 },
    ];
    const response = await publish(id).send({ expectedVersion: null, seats: [...ordered].reverse() });
    expect(response.status).toBe(201);
    expect(response.body.seats).toEqual(ordered);
    expect((await read(id)).body).toEqual(response.body);
    const members = await db("seats").where({ couple_group_key: "Pair A" }).orderBy("grid_x").pluck("seat_label");
    expect(members).toEqual(["A1", "A2"]);
  });

  it("ADM-10 serializes independent concurrent writers and leaves just one current version", async () => {
    const id = await createRoom();
    const requests = [publish(id), publish(id)].map((client) => client.send({ expectedVersion: null, seats: [slot] }));
    const results = await Promise.all(requests);
    expect(results.map(({ status }) => status).sort()).toEqual([201, 409]);
    expect(results.find(({ status }) => status === 409)?.body.code).toBe("LAYOUT_VERSION_CONFLICT");
    expect(await db("seat_map_versions").where({ is_current: true })).toHaveLength(1);
    expect(await db("seat_map_versions")).toHaveLength(1);
  });

  it("ADM-10 rolls back a failed replacement and allows retry with the same key", async () => {
    const id = await createRoom();
    const first = await publish(id).send({ expectedVersion: null, seats: [slot] });
    expect(first.status).toBe(201);
    const failedKey = randomUUID();
    const next = { expectedVersion: 1, seats: [{ ...slot, label: "Reject" }] };
    await db.transaction(async (trx) => {
      await trx.raw("ALTER TABLE seats ADD CONSTRAINT test_reject_slot CHECK (seat_label <> 'Reject')");
      const target = createApp({ config, db: trx, logger: createLogger({ level: "silent" }) });
      const failure = await publish(id, failedKey, target).send(next);
      expect(failure.status).toBe(500);
      expect((await read(id, target)).body).toEqual(first.body);
      expect(await trx("seat_map_versions")).toHaveLength(1);
      await trx.raw("ALTER TABLE seats DROP CONSTRAINT test_reject_slot");
    });
    expect((await publish(id, failedKey).send(next)).status).toBe(201);
  });

  it("replays an identical success after a newer publication and rejects altered input", async () => {
    const id = await createRoom();
    const key = randomUUID();
    const body = { expectedVersion: null, seats: [slot] };
    const first = await publish(id, key).send(body);
    expect(first.status).toBe(201);
    expect((await publish(id).send({ expectedVersion: 1, seats: [slot] })).status).toBe(201);
    const reordered = Object.fromEntries(Object.entries(slot).reverse());
    const recreated = createApp({ config, db, logger: createLogger({ level: "silent" }) });
    const replay = await publish(id, key, recreated).send({ seats: [reordered], expectedVersion: null });
    expect(replay.status).toBe(201);
    expect(replay.body).toEqual(first.body);
    const changed = await publish(id, key).send({ ...body, expectedVersion: 2 });
    expect(changed.status).toBe(409);
    expect(changed.body.code).toBe("IDEMPOTENCY_CONFLICT");
    expect(await db("seat_map_versions")).toHaveLength(2);
    const revoked = await tokenFor("admin@cinema.local", true);
    expect((await publish(id, key, app, revoked).send(body)).status).toBe(401);
  });

  it("deduplicates concurrent identical retries and isolates room and principal scopes", async () => {
    const id = await createRoom();
    const otherId = await createRoom("Other");
    const key = randomUUID();
    const payload = { expectedVersion: null, seats: [slot] };
    const outcomes = await Promise.all([publish(id, key).send(payload), publish(id, key).send(payload)]);
    expect(outcomes.map(({ status }) => status)).toEqual([201, 201]);
    expect(outcomes[0].body).toEqual(outcomes[1].body);
    expect((await publish(otherId, key).send(payload)).status).toBe(201);
    await db.transaction(async (trx) => {
      const [second] = await trx("users").insert({
        email: "seat-map.alt@cinema.local", full_name: "Second Admin", role_code: "admin",
        email_verified_at: trx.fn.now(), password_hash: "test-only",
      }).returning("*");
      const target = createApp({ config, db: trx, logger: createLogger({ level: "silent" }) });
      const token = await signAccessToken({
        config, user: { id: second.id, role: "admin", cinemaClusterId: null, sessionVersion: second.session_version },
      });
      const next = await publish(id, key, target, token).send({ expectedVersion: 1, seats: [slot] });
      expect(next.status).toBe(201);
      expect(next.body.currentVersion).toBe(2);
      await trx("seat_map_publication_replays").where({ admin_id: second.id }).delete();
      await trx("seat_map_versions").where({ created_by: second.id }).update({ created_by: null });
      await trx("users").where({ id: second.id }).delete();
    });
  });

  it("honors key syntax, ignores expired results and preserves admitted stale outcomes", async () => {
    const id = await createRoom();
    const payload = { expectedVersion: null, seats: [slot] };
    expect((await request(app).post(layoutPath(id) + "/versions").set("Authorization", "Bearer " + adminToken)
      .send(payload)).body.code).toBe("BAD_REQUEST");
    for (const key of ["short", "a".repeat(129), "invalid!xxxxxxxx"]) {
      expect((await publish(id, key).send(payload)).status).toBe(400);
    }
    const key = randomUUID();
    expect((await publish(id, key).send(payload)).status).toBe(201);
    await db("seat_map_publication_replays").where({ idempotency_key: key })
      .update({ expires_at: db.raw("clock_timestamp() - interval '1 second'") });
    const second = await publish(id, key).send({ expectedVersion: 1, seats: [slot] });
    expect(second.status).toBe(201);
    const staleKey = randomUUID();
    const stale = await publish(id, staleKey).send({ expectedVersion: 3, seats: [slot] });
    expect(stale.status).toBe(409);
    expect(stale.body.code).toBe("LAYOUT_VERSION_CONFLICT");
    expect((await publish(id).send({ expectedVersion: 2, seats: [slot] })).status).toBe(201);
    const replay = await publish(id, staleKey).send({ expectedVersion: 3, seats: [slot] });
    expect(replay.status).toBe(409);
    expect(replay.body.code).toBe("LAYOUT_VERSION_CONFLICT");
  });

  it("room readiness follows real publications for backfilled and newly created rooms", async () => {
    const clusterId = DEMO_CLUSTERS[0].id;
    const migration = "202612170006_create_seat_maps.js";
    await rollBackThrough(db, migration);
    let existing;
    try {
      [existing] = await db("screening_rooms")
        .insert({ cinema_cluster_id: clusterId, name: "Existing before migration" }).returning("id");
    } finally {
      await db.migrate.latest();
    }
    const latestId = await createRoom("New after migration");
    const list = () => request(app).get(roomsPath(clusterId)).set("Authorization", "Bearer " + adminToken);
    const room = (id) => request(app).get("/api/v1/admin/rooms/" + id).set("Authorization", "Bearer " + adminToken);
    expect((await room(existing.id)).body).toMatchObject({ currentLayoutVersion: null, schedulable: false });
    for (const id of [existing.id, latestId]) {
      expect((await publish(id).send({ expectedVersion: null, seats: [slot] })).status).toBe(201);
      expect((await room(id)).body).toMatchObject({ currentLayoutVersion: 1, schedulable: true });
    }
    const second = await publish(existing.id).send({ expectedVersion: 1, seats: [slot] });
    expect(second.status).toBe(201);
    const rename = await request(app).patch("/api/v1/admin/rooms/" + existing.id)
      .set("Authorization", "Bearer " + adminToken).send({ name: "Renamed after publication" });
    expect(rename.body).toMatchObject({ currentLayoutVersion: 2, schedulable: true });
    expect((await room(existing.id)).body).toEqual(rename.body);
    const page = await list();
    expect(page.body.totalItems).toBe(2);
    expect(page.body.items).toHaveLength(2);
    expect(page.body.items).toContainEqual(rename.body);

    await db("screening_rooms").where({ id: existing.id }).update({ is_active: false });
    expect((await room(existing.id)).body).toMatchObject({
      currentLayoutVersion: 2, status: "archived", schedulable: false,
    });
    await db("cinema_clusters").where({ id: clusterId }).update({ is_active: false });
    try {
      expect((await room(latestId)).body).toMatchObject({
        currentLayoutVersion: 1, status: "active", schedulable: false,
      });
      expect((await list()).body.items).toEqual(expect.arrayContaining([
        expect.objectContaining({ id: latestId, currentLayoutVersion: 1, schedulable: false }),
        expect.objectContaining({ id: existing.id, currentLayoutVersion: 2, schedulable: false }),
      ]));
    } finally {
      await db("cinema_clusters").where({ id: clusterId }).update({ is_active: true });
    }
  });
});
