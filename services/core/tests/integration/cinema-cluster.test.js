import { generateKeyPairSync } from "node:crypto";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../src/app.js";
import { parseEnv } from "../../src/config/env.js";
import { createLogger } from "../../src/config/logger.js";
import { createDb } from "../../src/db/knex.js";
import { DEMO_CLUSTERS, seed } from "../../src/db/seeds/01_roles_and_demo_users.js";
import { signAccessToken } from "../../src/services/access-token.js";

const TEST_ED25519_PRIVATE_KEY = generateKeyPairSync("ed25519").privateKey
  .export({ type: "pkcs8", format: "der" }).toString("base64");
const collection = "/api/v1/admin/cinema-clusters";
const detail = (id = DEMO_CLUSTERS[0].id) => collection + "/" + id;
const unknownId = "3f402a5f-292b-40d1-9bcd-1634695ee360";

describe("Cinema cluster Core routes", () => {
  /** @type {ReturnType<typeof createDb>} */
  let db;
  /** @type {ReturnType<typeof parseEnv>} */
  let config;
  /** @type {ReturnType<typeof createApp>} */
  let app;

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

  async function asAdmin(target = app) {
    const bearer = "Bearer " + await tokenFor();
    return {
      get: (url) => request(target).get(url).set("Authorization", bearer),
      post: () => request(target).post(collection).set("Authorization", bearer),
      patch: (id) => request(target).patch(detail(id)).set("Authorization", bearer),
    };
  }

  it.each([
    ["get", collection], ["get", detail()],
    ["post", collection], ["patch", detail()],
  ])("Admin access for %s %s rejects absent, revoked and wrong-role credentials", async (method, url) => {
    const snapshot = await db("cinema_clusters").orderBy("id");
    const roles = ["customer@cinema.local", "staff.q1@cinema.local", "manager.q1@cinema.local"];
    const credentials = [
      { token: null, status: 401, code: "AUTH_UNAUTHORIZED" },
      { token: await tokenFor("admin@cinema.local", true), status: 401, code: "AUTH_SESSION_REVOKED" },
      ...await Promise.all(roles.map(async (email) => ({
        token: await tokenFor(email), status: 403, code: "AUTH_FORBIDDEN",
      }))),
    ];
    for (const { token, status, code } of credentials) {
      const client = request(app);
      const response = method === "get" ? client.get(url) :
        method === "post" ? client.post(url).send({ name: "Denied", location: "Denied" }) :
          client.patch(url).send({ name: "Denied" });
      if (token) response.set("Authorization", "Bearer " + token);
      const result = await response;
      expect(result.status).toBe(status);
      expect(result.body).toEqual({ code, message: expect.any(String), requestId: result.headers["x-request-id"] });
    }
    expect(await db("cinema_clusters").orderBy("id")).toEqual(snapshot);
  });

  it("ADM-01 pages stable results, filters statuses and matches literal search", async () => {
    const admin = await asAdmin();
    const rows = await db("cinema_clusters").insert([
      { name: "Cluster QA %_", location: "A", is_active: false },
      { name: "Cluster QA %_", location: "B" },
      { name: "Cluster QA xy", location: "C" },
    ]).returning("id");
    try {
      const ids = rows.slice(0, 2).map(({ id }) => id).sort();
      const page = await admin.get(collection).query({ q: " cluster qa %_ ", page: 2, pageSize: 1 });
      expect(page.status).toBe(200);
      expect(page.headers["cache-control"]).toBe("no-store");
      expect(page.body).toEqual({
        items: [{ id: ids[1], name: "Cluster QA %_", location: expect.any(String), status: expect.any(String) }],
        page: 2, pageSize: 1, totalItems: 2,
      });
      const archived = await admin.get(collection).query({ q: "%_", status: "archived" });
      expect(archived.body).toEqual({
        items: [{ id: rows[0].id, name: "Cluster QA %_", location: "A", status: "archived" }],
        page: 1, pageSize: 20, totalItems: 1,
      });
      const empty = await admin.get(collection).query({ q: "%_", page: 99, pageSize: 100 });
      expect(empty.body).toEqual({ items: [], page: 99, pageSize: 100, totalItems: 2 });
      expect((await admin.get(detail(rows[0].id))).body).toEqual(archived.body.items[0]);
    } finally {
      await db("cinema_clusters").whereIn("id", rows.map(({ id }) => id)).del();
    }
  });

  it("ADM-01 and ADM-03 validate input and distinguish missing clusters", async () => {
    const admin = await asAdmin();
    for (const query of [{ sort: "name" }, { pageSize: "101" }, { q: " " }, { status: "invalid" }]) {
      expect((await admin.get(collection).query(query)).body.code).toBe("VALIDATION_ERROR");
    }
    expect((await admin.get(detail("invalid"))).status).toBe(422);
    expect((await admin.get(detail(unknownId))).status).toBe(404);
  });

  it("ADM-02 persists a trimmed active cluster and ADM-03 reads it", async () => {
    const admin = await asAdmin();
    const created = await admin.post().send({ name: " Riverside ", location: " District 7 " });
    expect(created.status).toBe(201);
    try {
      expect(created.body).toEqual({
        id: expect.any(String), name: "Riverside", location: "District 7", status: "active",
      });
      expect((await admin.get(detail(created.body.id))).body).toEqual(created.body);
    } finally {
      await db("cinema_clusters").where({ id: created.body.id }).del();
    }
  });

  it("ADM-02 rejects invalid and malformed writes", async () => {
    const admin = await asAdmin();
    for (const body of [
      { name: " " }, { name: "A", location: "x".repeat(256) },
      { name: "A", location: "B", status: "archived" },
    ]) expect((await admin.post().send(body)).status).toBe(422);
    expect((await admin.post().type("text").send("bad")).status).toBe(400);
    expect((await admin.post().type("json").send("{")).status).toBe(400);
  });

  it("ADM-04 edits supplied fields and preserves omitted fields", async () => {
    const admin = await asAdmin();
    const [row] = await db("cinema_clusters").insert({ name: "Before", location: "Original" }).returning("id");
    try {
      expect((await admin.patch(row.id).send({ name: " After " })).body).toEqual({
        id: row.id, name: "After", location: "Original", status: "active",
      });
      expect((await admin.patch(row.id).send({ location: "Updated" })).body).toEqual({
        id: row.id, name: "After", location: "Updated", status: "active",
      });
      for (const body of [{}, { name: null }, { status: "invalid" }, { unknown: true }]) {
        expect((await admin.patch(row.id).send(body)).status).toBe(422);
      }
      expect((await admin.patch(unknownId).send({ name: "Valid" })).status).toBe(404);
      expect((await db("cinema_clusters").where({ id: row.id }).first()).location).toBe("Updated");
    } finally {
      await db("cinema_clusters").where({ id: row.id }).del();
    }
  });

  it("ADM-04 enforces BR-106 and preserves room flags, user assignments and history", async () => {
    const cluster = DEMO_CLUSTERS[0].id;
    await db.transaction(async (trx) => {
      // These transaction-local reference tables model the approved join until scheduling lands.
      await trx.raw("CREATE TEMP TABLE screening_rooms (id integer PRIMARY KEY, cinema_cluster_id uuid, is_active boolean) ON COMMIT DROP");
      await trx.raw("CREATE TEMP TABLE showtimes (screening_room_id integer, status text, scheduled_start timestamptz) ON COMMIT DROP");
      await trx("screening_rooms").insert([
        { id: 1, cinema_cluster_id: cluster, is_active: false },
        { id: 2, cinema_cluster_id: DEMO_CLUSTERS[1].id, is_active: true },
      ]);
      const admin = await asAdmin(createApp({ config, db: trx, logger: createLogger({ level: "silent" }) }));
      await trx("showtimes").insert({ screening_room_id: 2, status: "on_sale" });
      const references = ["on_sale", "started", "draft", "completed"];
      await trx("showtimes").insert(references.map((status) => ({
        screening_room_id: 1, status, scheduled_start: "2020-01-01T00:00:00Z",
      })));
      for (const status of ["on_sale", "started"]) {
        const blocked = await admin.patch(cluster).send({ name: "Uncommitted", status: "archived" });
        expect(blocked.status).toBe(409);
        expect(blocked.body.code).toBe("CATALOG_IN_USE");
        expect((await trx("cinema_clusters").where({ id: cluster }).first()).name).toBe(DEMO_CLUSTERS[0].name);
        await trx("showtimes").where({ screening_room_id: 1, status }).del();
      }
      expect((await admin.patch(cluster).send({ status: "archived" })).body.status).toBe("archived");
      expect(await trx("showtimes").where({ screening_room_id: 1 }).orderBy("status").pluck("status"))
        .toEqual(["completed", "draft"]);
      expect((await admin.patch(cluster).send({ status: "active" })).body.status).toBe("active");
      await trx("showtimes").where({ screening_room_id: 1 }).del();
      expect((await admin.patch(cluster).send({ status: "archived" })).body.status).toBe("archived");
      expect((await admin.patch(cluster).send({ status: "active" })).body.status).toBe("active");
      expect((await trx("showtimes").count({ count: "*" }).first()).count).toBe("1");
      expect((await trx("screening_rooms").where({ id: 1 }).first()).is_active).toBe(false);
      expect((await trx("users").where({ email: "staff.q1@cinema.local" }).first()).cinema_cluster_id).toBe(cluster);
    });
  });

  it("ADM-04 fails closed with a sanitized error if the archive lookup fails", async () => {
    const cluster = DEMO_CLUSTERS[0].id;
    await db.transaction(async (trx) => {
      await trx.raw("CREATE TEMP TABLE screening_rooms (id integer PRIMARY KEY, cinema_cluster_id uuid) ON COMMIT DROP");
      await trx.raw("CREATE TEMP TABLE showtimes (screening_room_id integer) ON COMMIT DROP");
      const admin = await asAdmin(createApp({ config, db: trx, logger: createLogger({ level: "silent" }) }));
      const result = await admin.patch(cluster).send({ name: "Uncommitted", status: "archived" });
      expect(result.status).toBe(500);
      expect(result.body).toEqual({
        code: "INTERNAL_ERROR", message: "An unexpected internal error occurred", requestId: expect.any(String),
      });
      expect(await trx("cinema_clusters").where({ id: cluster }).first()).toMatchObject({
        name: DEMO_CLUSTERS[0].name, is_active: true,
      });
    });
  });
});
