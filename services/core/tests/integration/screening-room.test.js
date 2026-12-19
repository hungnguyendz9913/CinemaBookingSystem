import { generateKeyPairSync } from "node:crypto";
import request from "supertest";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../src/app.js";
import { parseEnv } from "../../src/config/env.js";
import { createLogger } from "../../src/config/logger.js";
import { createDb } from "../../src/db/knex.js";
import { DEMO_CLUSTERS, seed } from "../../src/db/seeds/01_roles_and_demo_users.js";
import { signAccessToken } from "../../src/services/access-token.js";

const TEST_ED25519_PRIVATE_KEY = generateKeyPairSync("ed25519").privateKey
  .export({ type: "pkcs8", format: "der" }).toString("base64");

const unknownId = "3f402a5f-292b-40d1-9bcd-1634695ee360";

const roomsPath = (clusterId = DEMO_CLUSTERS[0].id) =>
  "/api/v1/admin/cinema-clusters/" + clusterId + "/rooms";
const roomPath = (roomId = unknownId) => "/api/v1/admin/rooms/" + roomId;

/** @typedef {"get" | "post" | "patch"} HttpMethod */

describe("Screening room Core routes", () => {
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

  /** @param {HttpMethod} method @param {string} url @param {import("express").Express} [target] */
  function admin(method, url, target = app) {
    return request(target)[method](url).set("Authorization", "Bearer " + adminToken);
  }

  /** @param {import("knex").Knex} connection @param {string} label @param {string} [clusterId] @param {boolean} [active] */
  async function insertRoom(connection, label, clusterId = DEMO_CLUSTERS[0].id, active = true) {
    const [room] = await connection("screening_rooms").insert({
      cinema_cluster_id: clusterId, name: label, is_active: active,
    }).returning("*");
    return room;
  }

  afterEach(async () => {
    await db("seat_maps").delete();
    await db("screening_rooms").delete();
  });

  /** @type {[HttpMethod, string][]} */
  const operations = [
    ["get", roomsPath(unknownId)], ["post", roomsPath(unknownId)],
    ["get", roomPath()], ["patch", roomPath()],
  ];

  it.each(operations)("Access %s %s checks credentials before input and lookup", async (method, url) => {
    const existing = await insertRoom(db, "Access test");
    const existingPath = url === roomsPath(unknownId) ? roomsPath(existing.cinema_cluster_id) : roomPath(existing.id);
    const paths = [url, existingPath];
    const credentials = [
      { bearer: null, status: 401, code: "AUTH_UNAUTHORIZED" },
      { bearer: await tokenFor("admin@cinema.local", true), status: 401, code: "AUTH_SESSION_REVOKED" },
      ...await Promise.all(["customer@cinema.local", "staff.q1@cinema.local", "manager.q1@cinema.local"]
        .map(async (email) => ({ bearer: await tokenFor(email), status: 403, code: "AUTH_FORBIDDEN" }))),
    ];
    for (const path of paths) {
      for (const { bearer, status, code } of credentials) {
        const client = request(app)[method](path);
        if (method !== "get") client.send({ name: "Denied" });
        if (bearer) client.set("Authorization", "Bearer " + bearer);
        const response = await client;
        expect(response.status).toBe(status);
        expect(response.body).toEqual({
          code, message: expect.any(String), requestId: response.headers["x-request-id"],
        });
      }
    }
    expect(await db("screening_rooms")).toEqual([existing]);
  });

  it("ADM-05 scopes literal search and status with stable pagination", async () => {
    const first = await insertRoom(db, "A %_ auditorium");
    await insertRoom(db, "B %_ auditorium", DEMO_CLUSTERS[0].id, false);
    const third = await insertRoom(db, "C %_ auditorium");
    await insertRoom(db, "D ab auditorium");
    await insertRoom(db, "E %_ auditorium", DEMO_CLUSTERS[1].id);
    const list = () => admin("get", roomsPath());
    const defaults = await list();
    expect(defaults.status).toBe(200);
    expect(defaults.body).toMatchObject({ page: 1, pageSize: 20, totalItems: 4 });
    expect(defaults.body.items.map(/** @param {{name:string}} room */ room => room.name)).toEqual([
      "A %_ auditorium", "B %_ auditorium", "C %_ auditorium", "D ab auditorium",
    ]);
    for (const [page, id] of [[1, first.id], [2, third.id], [3, null]]) {
      const result = await list().query({ q: " %_ AUD ", status: "active", page, pageSize: 1 });
      expect(result.status).toBe(200);
      expect(result.body).toEqual({
        page, pageSize: 1, totalItems: 2, items: id ? [expect.objectContaining({ id })] : [],
      });
    }
    expect((await list().query({ q: "unmatched", pageSize: 100 })).body)
      .toEqual({ items: [], page: 1, pageSize: 100, totalItems: 0 });
  });

  it("ADM-05/07 validate UUID and queries and distinguish missing from archived", async () => {
    const room = await insertRoom(db, "Archived room", DEMO_CLUSTERS[1].id, false);
    const response = await admin("get", roomPath(room.id));
    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      id: room.id, cinemaClusterId: DEMO_CLUSTERS[1].id, name: "Archived room",
      status: "archived", currentLayoutVersion: null, schedulable: false,
    });
    for (const query of [{ q: " " }, { q: "a".repeat(101) }, { sort: "name" }, { unsupported: 1 },
      { status: "invalid" }, { pageSize: 101 }, { page: 0 }, { pageSize: 1.5 }]) {
      expect((await admin("get", roomsPath()).query(query)).body.code).toBe("VALIDATION_ERROR");
    }
    for (const path of [roomsPath("bad"), roomPath("bad")]) {
      expect((await admin("get", path)).status).toBe(422);
    }
    for (const path of [roomsPath(unknownId), roomPath()]) {
      expect((await admin("get", path)).status).toBe(404);
    }
  });

  it("ADM-06 creates an unpublished room with a stored UUID and accepts names up to 100 characters", async () => {
    const result = await admin("post", roomsPath()).send({ name: " " + "x".repeat(100) + " " });
    expect(result.status).toBe(201);
    expect(result.body).toEqual({
      id: expect.stringMatching(/^[a-f0-9-]{36}$/), cinemaClusterId: DEMO_CLUSTERS[0].id,
      name: "x".repeat(100), status: "active", currentLayoutVersion: null, schedulable: false,
    });
    expect((await admin("get", roomPath(result.body.id))).body).toEqual(result.body);
    expect(await db.schema.hasTable("seat_maps")).toBe(true);
    const maps = await db("seat_maps").where({ screening_room_id: result.body.id });
    expect(maps).toHaveLength(1);
    expect(await db("seat_map_versions").where({ seat_map_id: maps[0].id })).toHaveLength(0);
  });

  it("ADM-06 rejects invalid writes and duplicate archived names while allowing separate clusters", async () => {
    const post = () => admin("post", roomsPath());
    const existing = await insertRoom(db, "Reserved", DEMO_CLUSTERS[0].id, false);
    for (const body of [{}, { name: null }, { name: " " }, { name: "x".repeat(101) },
      { name: "valid", status: "active" }, { name: "valid", cinemaClusterId: existing.cinema_cluster_id },
      { name: "valid", id: existing.id }]) {
      expect((await post().send(body)).status).toBe(422);
    }
    expect((await post().type("json").send("{")).status).toBe(400);
    expect((await post().type("text").send("wrong media type")).status).toBe(400);
    expect((await admin("post", roomsPath(unknownId)).send({ name: "Valid" })).status).toBe(404);
    const duplicate = await post().send({ name: " Reserved " });
    expect(duplicate.status).toBe(409);
    expect(duplicate.body.code).toBe("CONFLICT");
    expect((await admin("post", roomsPath(DEMO_CLUSTERS[1].id)).send({ name: "Reserved" })).status).toBe(201);
    expect((await db("screening_rooms")).length).toBe(2);
  });

  it("ADM-06 gives exactly one winner for concurrent creates", async () => {
    const token = await tokenFor();
    const results = await Promise.all([1, 2].map(() => request(app)
      .post(roomsPath()).set("Authorization", "Bearer " + token).send({ name: "Contended" })));
    expect(results.map(({ status }) => status).sort()).toEqual([201, 409]);
    expect(results.find(({ status }) => status === 409)?.body.code).toBe("CONFLICT");
    expect(await db("screening_rooms").where({ name: "Contended" })).toHaveLength(1);
  });

  it("ADM-08 renames only the requested room and validates partial updates", async () => {
    const room = await insertRoom(db, "Before", DEMO_CLUSTERS[1].id, false);
    const patch = () => admin("patch", roomPath(room.id));
    const result = await patch().send({ name: " After " });
    expect(result.status).toBe(200);
    expect(result.body).toEqual({
      id: room.id, cinemaClusterId: room.cinema_cluster_id, name: "After", status: "archived",
      currentLayoutVersion: null, schedulable: false,
    });
    const snapshot = await db("screening_rooms").where({ id: room.id }).first();
    for (const body of [{}, { name: null }, { name: " " }, { name: "x".repeat(101) },
      { status: null }, { status: "deleted" }, { name: "Valid", cinemaClusterId: unknownId },
      { updatedAt: "spoofed" }]) {
      expect((await patch().send(body)).status).toBe(422);
    }
    expect((await patch().type("json").send("{")).status).toBe(400);
    expect((await patch().type("text").send("wrong")).status).toBe(400);
    expect((await admin("patch", roomPath("bad")).send({ name: "Valid" })).status).toBe(422);
    expect((await admin("patch", roomPath()).send({ name: "Valid" })).status).toBe(404);
    expect(await db("screening_rooms").where({ id: room.id }).first()).toEqual(snapshot);
  });

  it("ADM-08 gives exactly one winner for concurrent renames and leaves the losing row intact", async () => {
    const rooms = [await insertRoom(db, "Original A"), await insertRoom(db, "Original B")];
    const token = await tokenFor();
    const results = await Promise.all(rooms.map((room) => request(app).patch(roomPath(room.id))
      .set("Authorization", "Bearer " + token).send({ name: "Contended rename" })));
    expect(results.map(({ status }) => status).sort()).toEqual([200, 409]);
    const loser = results.findIndex(({ status }) => status === 409);
    expect(results[loser].body.code).toBe("CONFLICT");
    expect(await db("screening_rooms").where({ id: rooms[loser].id }).first()).toEqual(rooms[loser]);
  });

  it.each(["on_sale", "started", "draft", "completed"])("ADM-08 enforces BR-106 with a %s reference", async (status) => {
    await db.transaction(async (trx) => {
      const current = await insertRoom(trx, "Original");
      const other = await insertRoom(trx, "Other");
      await trx.raw(`CREATE TEMP TABLE showtimes (
        id integer PRIMARY KEY, screening_room_id uuid NOT NULL,
        status text NOT NULL, scheduled_start timestamptz NOT NULL DEFAULT '2000-01-01'
      ) ON COMMIT DROP`);
      await trx("showtimes").insert([
        { id: 1, screening_room_id: current.id, status },
        { id: 2, screening_room_id: current.id, status: "draft" },
        { id: 3, screening_room_id: other.id, status: "on_sale" },
      ]);
      const appOnTransaction = createApp({ config, db: trx, logger: createLogger({ level: "silent" }) });
      const result = await admin("patch", roomPath(current.id), appOnTransaction)
        .send({ name: "Renamed", status: "archived" });
      if (["on_sale", "started"].includes(status)) {
        expect(result.status).toBe(409);
        expect(result.body.code).toBe("CATALOG_IN_USE");
        expect(await trx("screening_rooms").where({ id: current.id }).first()).toEqual(current);
      } else {
        expect(result.status).toBe(200);
        expect(result.body).toMatchObject({ status: "archived", name: "Renamed", schedulable: false });
      }
      expect(await trx("showtimes").select("id")).toHaveLength(3);
      expect(await trx("screening_rooms").where({ id: other.id }).first()).toEqual(other);
      const clusterArchive = await admin("patch", "/api/v1/admin/cinema-clusters/" +
        current.cinema_cluster_id, appOnTransaction).send({ status: "archived" });
      expect(clusterArchive.status).toBe(409);
      expect(clusterArchive.body.code).toBe("CATALOG_IN_USE");
    });
  });

  it("ADM-08 archives an unreferenced room with a verified empty lookup", async () => {
    await db.transaction(async (trx) => {
      const room = await insertRoom(trx, "Unreferenced");
      await trx.raw("CREATE TEMP TABLE showtimes (screening_room_id uuid, status text) ON COMMIT DROP");
      const target = createApp({ config, db: trx, logger: createLogger({ level: "silent" }) });
      const result = await admin("patch", roomPath(room.id), target).send({ status: "archived" });
      expect(result.status).toBe(200);
      expect(result.body.status).toBe("archived");
    });
  });

  it("ADM-08 fails closed if the lookup is missing and restores independently from the parent", async () => {
    await db.transaction(async (trx) => {
      // Shadow public.showtimes inside trx to simulate a broken/missing lookup now that showtimes exists.
      await trx.raw("CREATE TEMP TABLE showtimes (invalid_lookup integer) ON COMMIT DROP");
      const [parent] = await trx("cinema_clusters").insert({ name: "Archived parent", location: "Local",
        is_active: false }).returning("*");
      const room = await insertRoom(trx, "Archived", parent.id, false);
      const target = createApp({ config, db: trx, logger: createLogger({ level: "silent" }) });
      const restored = await admin("patch", roomPath(room.id), target).send({ status: "active" });
      expect(restored.status).toBe(200);
      expect(restored.body).toMatchObject({ status: "active", schedulable: false });
      const archive = await admin("patch", roomPath(room.id), target)
        .send({ name: "No partial change", status: "archived" });
      expect(archive.status).toBe(500);
      expect(archive.body).toEqual({
        code: "INTERNAL_ERROR", message: "An unexpected internal error occurred", requestId: archive.headers["x-request-id"],
      });
      expect(await trx("screening_rooms").where({ id: room.id }).first())
        .toMatchObject({ name: "Archived", is_active: true });
      expect(await trx("cinema_clusters").where({ id: parent.id }).first()).toEqual(parent);
      await trx("screening_rooms").where({ id: room.id }).delete();
      await trx("cinema_clusters").where({ id: parent.id }).delete();
    });
  });
});
