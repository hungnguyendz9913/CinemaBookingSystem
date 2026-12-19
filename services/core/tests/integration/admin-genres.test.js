import { generateKeyPairSync } from "node:crypto";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ERROR_CODES } from "@cinema-booking-system/shared/contracts";
import { createApp } from "../../src/app.js";
import { parseEnv } from "../../src/config/env.js";
import { createLogger } from "../../src/config/logger.js";
import { createDb } from "../../src/db/knex.js";
import { seed } from "../../src/db/seeds/01_roles_and_demo_users.js";
import { signAccessToken } from "../../src/services/access-token.js";

const { privateKey } = generateKeyPairSync("ed25519");
const TEST_ED25519_PRIVATE_KEY = privateKey
  .export({ type: "pkcs8", format: "der" })
  .toString("base64");

describe("Core Admin Genres API integration (ADM-11, ADM-12)", () => {
  /** @type {import("knex").Knex} */
  let db;
  let config;
  let app;
  let adminToken;
  let customerToken;
  let staffToken;
  let managerToken;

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
      CLOUDINARY_CLOUD_NAME: "cinema-test",
    });

    db = createDb(config.CORE_DATABASE_URL);
    await db.migrate.latest();
    process.env.DEMO_SEED_ENABLED = "true";
    await seed(db);

    app = createApp({
      config,
      db,
      logger: createLogger({ level: "silent" }),
    });

    const users = await db("users")
      .whereIn("email", [
        "admin@cinema.local",
        "customer@cinema.local",
        "staff.q1@cinema.local",
        "manager.q1@cinema.local",
      ])
      .select("id", "role_code", "cinema_cluster_id", "session_version");

    const byRole = Object.fromEntries(users.map((u) => [u.role_code, u]));
    adminToken = await signAccessToken({ user: byRole.admin, config });
    customerToken = await signAccessToken({ user: byRole.customer, config });
    staffToken = await signAccessToken({ user: byRole.staff, config });
    managerToken = await signAccessToken({ user: byRole.manager, config });
  });

  beforeEach(async () => {
    await db("movie_genres").del();
    await db("movies").del();
    await db("genres").del();
  });

  afterAll(async () => {
    await db("movie_genres").del();
    await db("movies").del();
    await db("genres").del();
    await db.destroy();
  });

  it("enforces Admin-only authorization (401 unauthenticated, 403 for customer/staff/manager)", async () => {
    const noAuthList = await request(app).get("/api/v1/admin/genres");
    expect(noAuthList.status).toBe(401);

    const noAuthCreate = await request(app)
      .post("/api/v1/admin/genres")
      .set("Content-Type", "application/json")
      .send({ name: "Drama" });
    expect(noAuthCreate.status).toBe(401);

    for (const token of [customerToken, staffToken, managerToken]) {
      const forbiddenGet = await request(app)
        .get("/api/v1/admin/genres")
        .set("Authorization", `Bearer ${token}`);
      expect(forbiddenGet.status).toBe(403);
      expect(forbiddenGet.body.code).toBe(ERROR_CODES.AUTH_FORBIDDEN);

      const forbiddenPost = await request(app)
        .post("/api/v1/admin/genres")
        .set("Authorization", `Bearer ${token}`)
        .set("Content-Type", "application/json")
        .send({ name: "Drama" });
      expect(forbiddenPost.status).toBe(403);
      expect(forbiddenPost.body.code).toBe(ERROR_CODES.AUTH_FORBIDDEN);

      const forbiddenPatch = await request(app)
        .patch("/api/v1/admin/genres/bbbb1111-1111-4111-8111-111111111111")
        .set("Authorization", `Bearer ${token}`)
        .set("Content-Type", "application/json")
        .send({ name: "Drama" });
      expect(forbiddenPatch.status).toBe(403);
      expect(forbiddenPatch.body.code).toBe(ERROR_CODES.AUTH_FORBIDDEN);
    }
  });

  it("ADM-11 lists, searches case-insensitively with escaped wildcards, sorts name/id, and rejects invalid query params", async () => {
    await db("genres").insert([
      { name: "Drama" },
      { name: "Action" },
      { name: "100% Real" },
    ]);

    const res = await request(app)
      .get("/api/v1/admin/genres")
      .set("Authorization", `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(res.body.items.map((g) => g.name)).toEqual([
      "100% Real",
      "Action",
      "Drama",
    ]);
    expect(Object.keys(res.body.items[0]).sort()).toEqual(["id", "name"]);

    const search = await request(app)
      .get("/api/v1/admin/genres?q=dra")
      .set("Authorization", `Bearer ${adminToken}`);
    expect(search.status).toBe(200);
    expect(search.body.items.map((g) => g.name)).toEqual(["Drama"]);

    const wildcard = await request(app)
      .get("/api/v1/admin/genres?q=100%25")
      .set("Authorization", `Bearer ${adminToken}`);
    expect(wildcard.status).toBe(200);
    expect(wildcard.body.items.map((g) => g.name)).toEqual(["100% Real"]);

    // Accent-insensitive Vietnamese FTS + relevance ranking (exact/prefix before substring; non-contiguous FTS tokens)
    await db("genres").insert([
      { name: "Phim hành động" },
      { name: "Hành động" },
      { name: "Hành trình" },
      { name: "Khoa học viễn tưởng" },
    ]);

    const viRank = await request(app)
      .get("/api/v1/admin/genres?q=hanh%20dong")
      .set("Authorization", `Bearer ${adminToken}`);
    expect(viRank.status).toBe(200);
    expect(viRank.body.items.map((g) => g.name)).toEqual([
      "Hành động",
      "Phim hành động",
    ]);

    const ftsTokens = await request(app)
      .get("/api/v1/admin/genres?q=khoa%20vien&pageSize=3")
      .set("Authorization", `Bearer ${adminToken}`);
    expect(ftsTokens.status).toBe(200);
    expect(ftsTokens.body.items.map((g) => g.name)).toEqual([
      "Khoa học viễn tưởng",
    ]);

    const empty = await request(app)
      .get("/api/v1/admin/genres?q=nonexistent")
      .set("Authorization", `Bearer ${adminToken}`);
    expect(empty.status).toBe(200);
    expect(empty.body).toEqual({
      items: [],
      page: 1,
      pageSize: 20,
      totalItems: 0,
    });

    for (const badQuery of [
      "pageSize=101",
      "foo=1",
      "q=",
      `q=${"a".repeat(101)}`,
    ]) {
      const bad = await request(app)
        .get(`/api/v1/admin/genres?${badQuery}`)
        .set("Authorization", `Bearer ${adminToken}`);
      expect(bad.status).toBe(422);
      expect(bad.body.code).toBe(ERROR_CODES.VALIDATION_ERROR);
    }
  });

  it("ADM-12 creates trimmed genres, blocks case-insensitive duplicates and parallel races (409), and validates payloads", async () => {
    const created = await request(app)
      .post("/api/v1/admin/genres")
      .set("Authorization", `Bearer ${adminToken}`)
      .set("Content-Type", "application/json")
      .send({ name: "  Drama  " });
    expect(created.status).toBe(201);
    expect(created.headers["cache-control"]).toBe("no-store");
    expect(created.body).toEqual({ id: expect.any(String), name: "Drama" });

    // M-03: case-insensitive duplicate blocked
    const dupCase = await request(app)
      .post("/api/v1/admin/genres")
      .set("Authorization", `Bearer ${adminToken}`)
      .set("Content-Type", "application/json")
      .send({ name: "drama" });
    expect(dupCase.status).toBe(409);
    expect(dupCase.body.code).toBe(ERROR_CODES.CONFLICT);

    // Concurrent create race: exactly one 201 and one 409
    const [raceA, raceB] = await Promise.all([
      request(app)
        .post("/api/v1/admin/genres")
        .set("Authorization", `Bearer ${adminToken}`)
        .set("Content-Type", "application/json")
        .send({ name: "Comedy" }),
      request(app)
        .post("/api/v1/admin/genres")
        .set("Authorization", `Bearer ${adminToken}`)
        .set("Content-Type", "application/json")
        .send({ name: "comedy" }),
    ]);
    expect([raceA.status, raceB.status].sort()).toEqual([201, 409]);

    // Invalid payloads -> 422
    for (const badBody of [
      { name: "   " },
      { name: "---" },
      { name: "!@#$" },
      { name: "x".repeat(101) },
      { name: "Sci-Fi", extra: 1 },
    ]) {
      const invalid = await request(app)
        .post("/api/v1/admin/genres")
        .set("Authorization", `Bearer ${adminToken}`)
        .set("Content-Type", "application/json")
        .send(badBody);
      expect(invalid.status).toBe(422);
      expect(invalid.body.code).toBe(ERROR_CODES.VALIDATION_ERROR);
    }

    // Output normalization on create (M-03 updated: Sentence case + whitespace/punctuation cleanup)
    const normalizedCreate = await request(app)
      .post("/api/v1/admin/genres")
      .set("Authorization", `Bearer ${adminToken}`)
      .set("Content-Type", "application/json")
      .send({ name: " , khoa   học VIỄN TƯỞNG - " });
    expect(normalizedCreate.status).toBe(201);
    expect(normalizedCreate.body.name).toBe("Khoa học viễn tưởng");

    // Missing Content-Type -> 400
    const badType = await request(app)
      .post("/api/v1/admin/genres")
      .set("Authorization", `Bearer ${adminToken}`)
      .send("name=Horror");
    expect(badType.status).toBe(400);

    // Oversized body -> 413
    const huge = await request(app)
      .post("/api/v1/admin/genres")
      .set("Authorization", `Bearer ${adminToken}`)
      .set("Content-Type", "application/json")
      .send({ name: "A".repeat(120 * 1024) });
    expect(huge.status).toBe(413);
    expect(huge.body.code).toBe(ERROR_CODES.PAYLOAD_TOO_LARGE);

    // SEC-04: XSS string stored literally
    const xss = await request(app)
      .post("/api/v1/admin/genres")
      .set("Authorization", `Bearer ${adminToken}`)
      .set("Content-Type", "application/json")
      .send({ name: "<script>alert(1)</script>" });
    expect(xss.status).toBe(201);
    expect(xss.body.name).toBe("<script>alert(1)</script>");
  });

  it("ADM-12B renames existing genre, updates search_text & linked movies, enforces 404/409/422, and allows self-casing updates", async () => {
    const [g1] = await db("genres")
      .insert({ name: "Hành động" })
      .returning(["id", "name"]);
    await db("genres").insert({ name: "Tâm lý" });
    const [movie] = await db("movies")
      .insert({
        title: "Test Rename Movie",
        description: "Desc",
        duration_minutes: 100,
      })
      .returning(["id"]);
    await db("movie_genres").insert({ movie_id: movie.id, genre_id: g1.id });

    const renamed = await request(app)
      .patch(`/api/v1/admin/genres/${g1.id}`)
      .set("Authorization", `Bearer ${adminToken}`)
      .set("Content-Type", "application/json")
      .send({ name: "  hành   động 3D " });
    expect(renamed.status).toBe(200);
    expect(renamed.headers["cache-control"]).toBe("no-store");
    expect(renamed.body).toEqual({ id: g1.id, name: "Hành động 3D" });

    // Linked movie detail automatically reflects renamed genre
    const movieRes = await request(app)
      .get(`/api/v1/admin/movies/${movie.id}`)
      .set("Authorization", `Bearer ${adminToken}`);
    expect(movieRes.status).toBe(200);
    expect(movieRes.body.genres).toEqual([
      { id: g1.id, name: "Hành động 3D" },
    ]);

    // Searchable via updated accent-folded FTS search_text
    const searchRes = await request(app)
      .get("/api/v1/admin/genres?q=3d")
      .set("Authorization", `Bearer ${adminToken}`);
    expect(searchRes.status).toBe(200);
    expect(searchRes.body.items.map((g) => g.name)).toEqual(["Hành động 3D"]);

    // Duplicate against another genre (case-insensitive) -> 409 CONFLICT
    const dup = await request(app)
      .patch(`/api/v1/admin/genres/${g1.id}`)
      .set("Authorization", `Bearer ${adminToken}`)
      .set("Content-Type", "application/json")
      .send({ name: "tâm lý" });
    expect(dup.status).toBe(409);
    expect(dup.body.code).toBe(ERROR_CODES.CONFLICT);

    // Nonexistent UUID -> 404 RESOURCE_NOT_FOUND
    const missing = await request(app)
      .patch("/api/v1/admin/genres/bbbb9999-9999-4999-8999-999999999999")
      .set("Authorization", `Bearer ${adminToken}`)
      .set("Content-Type", "application/json")
      .send({ name: "Kinh dị" });
    expect(missing.status).toBe(404);
    expect(missing.body.code).toBe(ERROR_CODES.RESOURCE_NOT_FOUND);

    // Invalid UUID or invalid body -> 422 VALIDATION_ERROR
    const badUuid = await request(app)
      .patch("/api/v1/admin/genres/not-a-uuid")
      .set("Authorization", `Bearer ${adminToken}`)
      .set("Content-Type", "application/json")
      .send({ name: "Kinh dị" });
    expect(badUuid.status).toBe(422);

    const badBody = await request(app)
      .patch(`/api/v1/admin/genres/${g1.id}`)
      .set("Authorization", `Bearer ${adminToken}`)
      .set("Content-Type", "application/json")
      .send({});
    expect(badBody.status).toBe(422);
  });
});
