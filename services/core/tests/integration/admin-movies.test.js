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

const CLOUD_NAME = "cinema-test";
const VALID_POSTER = `https://res.cloudinary.com/${CLOUD_NAME}/image/upload/v1734567890/posters/river.jpg`;
const MISSING_UUID = "99999999-9999-4999-8999-999999999999";

describe("Core Admin Movies API integration (ADM-13..ADM-16)", () => {
  /** @type {import("knex").Knex} */
  let db;
  let config;
  let app;
  let adminToken;
  let adminUserId;
  let customerToken;
  let staffToken;
  let managerToken;
  let genreDrama;
  let genreAction;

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
      CLOUDINARY_CLOUD_NAME: CLOUD_NAME,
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
    adminUserId = byRole.admin.id;
    adminToken = await signAccessToken({ user: byRole.admin, config });
    customerToken = await signAccessToken({ user: byRole.customer, config });
    staffToken = await signAccessToken({ user: byRole.staff, config });
    managerToken = await signAccessToken({ user: byRole.manager, config });
  });

  /** @type {Set<string>} */
  const createdRoomIds = new Set();
  /** @type {Set<string>} */
  const createdSeatMapIds = new Set();

  /**
   * Delete showtimes, test-owned venue rows, and catalog tables in reverse FK order
   * without touching venue rows/seats left by other suites.
   */
  async function cleanupVenueAndCatalog() {
    if (createdRoomIds.size > 0) {
      await db("showtimes")
        .whereIn("screening_room_id", [...createdRoomIds])
        .del();
    }
    if (createdSeatMapIds.size > 0) {
      await db("seat_map_versions")
        .whereIn("seat_map_id", [...createdSeatMapIds])
        .del();
      await db("seat_maps").whereIn("id", [...createdSeatMapIds]).del();
      createdSeatMapIds.clear();
    }
    if (createdRoomIds.size > 0) {
      await db("screening_rooms").whereIn("id", [...createdRoomIds]).del();
      createdRoomIds.clear();
    }
    await db("movie_genres").del();
    await db("movies").del();
    await db("genres").del();
  }

  /**
   * Provision a screening room, 1:1 seat map, and current layout version for showtime tests.
   * @param {string} roomName
   */
  async function createRoomWithLayout(roomName) {
    const [cluster] = await db("cinema_clusters")
      .select("id")
      .orderBy("created_at", "asc")
      .limit(1);
    const [room] = await db("screening_rooms")
      .insert({ cinema_cluster_id: cluster.id, name: roomName })
      .returning(["id"]);
    createdRoomIds.add(room.id);
    const [seatMap] = await db("seat_maps")
      .insert({ screening_room_id: room.id })
      .returning(["id"]);
    createdSeatMapIds.add(seatMap.id);
    const [layout] = await db("seat_map_versions")
      .insert({
        seat_map_id: seatMap.id,
        version_number: 1,
        is_current: true,
        created_by: adminUserId,
      })
      .returning(["id"]);
    return { room, seatMap, layout };
  }

  beforeEach(async () => {
    await cleanupVenueAndCatalog();

    [genreDrama, genreAction] = await db("genres")
      .insert([{ name: "Drama" }, { name: "Action" }])
      .returning(["id", "name"]);
  });

  afterAll(async () => {
    await cleanupVenueAndCatalog();
    await db.destroy();
  });

  it("enforces Admin-only authorization across ADM-13..ADM-16 (401/403)", async () => {
    const unauthRoutes = [
      request(app).get("/api/v1/admin/movies"),
      request(app).post("/api/v1/admin/movies").send({}),
      request(app).get(`/api/v1/admin/movies/${MISSING_UUID}`),
      request(app).patch(`/api/v1/admin/movies/${MISSING_UUID}`).send({}),
    ];
    for (const reqPromise of unauthRoutes) {
      const res = await reqPromise;
      expect(res.status).toBe(401);
    }

    for (const token of [customerToken, staffToken, managerToken]) {
      const forbidden = await request(app)
        .get("/api/v1/admin/movies")
        .set("Authorization", `Bearer ${token}`);
      expect(forbidden.status).toBe(403);
      expect(forbidden.body.code).toBe(ERROR_CODES.AUTH_FORBIDDEN);

      const forbiddenPatch = await request(app)
        .patch(`/api/v1/admin/movies/${MISSING_UUID}`)
        .set("Authorization", `Bearer ${token}`)
        .set("Content-Type", "application/json")
        .send({ title: "X" });
      expect(forbiddenPatch.status).toBe(403);
      expect(forbiddenPatch.body.code).toBe(ERROR_CODES.AUTH_FORBIDDEN);
    }
  });

  it("ADM-14 validates inputs (M-04 description, M-07 posterUrl, unique/existing genreIds, int32 duration) and creates movies", async () => {
    const validRes = await request(app)
      .post("/api/v1/admin/movies")
      .set("Authorization", `Bearer ${adminToken}`)
      .set("Content-Type", "application/json")
      .send({
        title: "River",
        description: "A return to the river",
        durationMinutes: 105,
        genreIds: [genreDrama.id],
        posterUrl: VALID_POSTER,
      });

    expect(validRes.status).toBe(201);
    expect(validRes.headers["cache-control"]).toBe("no-store");
    expect(validRes.body).toEqual({
      id: expect.any(String),
      title: "River",
      posterUrl: VALID_POSTER,
      genres: [{ id: genreDrama.id, name: "Drama" }],
      description: "A return to the river",
      durationMinutes: 105,
      status: "active",
    });
    expect("genreIds" in validRes.body).toBe(false);

    // Empty genreIds and XSS title stored safely
    const noGenresRes = await request(app)
      .post("/api/v1/admin/movies")
      .set("Authorization", `Bearer ${adminToken}`)
      .set("Content-Type", "application/json")
      .send({
        title: "<script>alert(1)</script>",
        description: "No genre movie",
        durationMinutes: 90,
        genreIds: [],
      });
    expect(noGenresRes.status).toBe(201);
    expect(noGenresRes.body.title).toBe("<script>alert(1)</script>");
    expect(noGenresRes.body.genres).toEqual([]);
    expect(noGenresRes.body.posterUrl).toBeNull();

    // Invalid cases -> 422
    const invalidPayloads = [
      { title: "   ", description: "D", durationMinutes: 90, genreIds: [] },
      { title: "T", description: "   ", durationMinutes: 90, genreIds: [] }, // M-04
      { title: "T", description: "D", durationMinutes: 0, genreIds: [] },
      { title: "T", description: "D", durationMinutes: 2147483648, genreIds: [] },
      { title: "T", description: "D", durationMinutes: 90.5, genreIds: [] },
      { title: "T", description: "D", durationMinutes: 90, genreIds: [MISSING_UUID] },
      {
        title: "T",
        description: "D",
        durationMinutes: 90,
        genreIds: [genreDrama.id, genreDrama.id],
      },
      {
        title: "T",
        description: "D",
        durationMinutes: 90,
        genreIds: [],
        posterUrl: `https://res.cloudinary.com/${CLOUD_NAME}/image/upload/c_fill,w_300/v1734567890/posters/river.jpg`, // M-07
      },
      {
        title: "T",
        description: "D",
        durationMinutes: 90,
        genreIds: [],
        extraField: true,
      },
    ];
    for (const payload of invalidPayloads) {
      const bad = await request(app)
        .post("/api/v1/admin/movies")
        .set("Authorization", `Bearer ${adminToken}`)
        .set("Content-Type", "application/json")
        .send(payload);
      expect(bad.status).toBe(422);
      expect(bad.body.code).toBe(ERROR_CODES.VALIDATION_ERROR);
    }
  });

  it("ADM-13 lists, filters by q/genreId/status, sorts by title/id, and ADM-15 returns active/archived detail without extra genreIds (M-05)", async () => {
    const [activeMovie] = await db("movies")
      .insert({
        title: "Alpha",
        description: "Active movie",
        duration_minutes: 100,
        is_active: true,
      })
      .returning(["id"]);
    const [archivedMovie] = await db("movies")
      .insert({
        title: "Beta",
        description: "Archived movie",
        duration_minutes: 110,
        is_active: false,
      })
      .returning(["id"]);
    await db("movie_genres").insert([
      { movie_id: activeMovie.id, genre_id: genreAction.id },
      { movie_id: archivedMovie.id, genre_id: genreDrama.id },
    ]);

    // Omitted status returns both active and archived
    const allRes = await request(app)
      .get("/api/v1/admin/movies")
      .set("Authorization", `Bearer ${adminToken}`);
    expect(allRes.status).toBe(200);
    expect(allRes.body.items.map((m) => m.title)).toEqual(["Alpha", "Beta"]);

    // Filter by genreId & status=archived
    const filtered = await request(app)
      .get(`/api/v1/admin/movies?genreId=${genreDrama.id}&status=archived&q=be`)
      .set("Authorization", `Bearer ${adminToken}`);
    expect(filtered.status).toBe(200);
    expect(filtered.body.items).toHaveLength(1);
    expect(filtered.body.items[0].id).toBe(archivedMovie.id);

    // Accent-insensitive Vietnamese FTS + relevance ranking on movies.title
    await db("movies").insert([
      {
        title: "Chuyện Phố Phở",
        description: "Middle match",
        duration_minutes: 95,
        is_active: true,
      },
      {
        title: "Đào, Phở và Piano",
        description: "Prefix match",
        duration_minutes: 100,
        is_active: true,
      },
      {
        title: "Đào",
        description: "Exact match",
        duration_minutes: 90,
        is_active: true,
      },
    ]);
    const ftsRes = await request(app)
      .get("/api/v1/admin/movies?q=dao")
      .set("Authorization", `Bearer ${adminToken}`);
    expect(ftsRes.status).toBe(200);
    expect(ftsRes.body.items.map((m) => m.title)).toEqual([
      "Đào",
      "Đào, Phở và Piano",
    ]);

    const multiTokenRes = await request(app)
      .get("/api/v1/admin/movies?q=pho%20piano")
      .set("Authorization", `Bearer ${adminToken}`);
    expect(multiTokenRes.status).toBe(200);
    expect(multiTokenRes.body.items.map((m) => m.title)).toEqual([
      "Đào, Phở và Piano",
    ]);

    // Invalid filter/sort -> 422
    for (const badQuery of ["genreId=not-a-uuid", "status=deleted", "sort=title", "pageSize=101"]) {
      const bad = await request(app)
        .get(`/api/v1/admin/movies?${badQuery}`)
        .set("Authorization", `Bearer ${adminToken}`);
      expect(bad.status).toBe(422);
    }

    // ADM-15 detail works for archived and omits genreIds (M-05)
    const detail = await request(app)
      .get(`/api/v1/admin/movies/${archivedMovie.id}`)
      .set("Authorization", `Bearer ${adminToken}`);
    expect(detail.status).toBe(200);
    expect(detail.body).toEqual({
      id: archivedMovie.id,
      title: "Beta",
      posterUrl: null,
      genres: [{ id: genreDrama.id, name: "Drama" }],
      description: "Archived movie",
      durationMinutes: 110,
      status: "archived",
    });
    expect("genreIds" in detail.body).toBe(false);

    const missing = await request(app)
      .get(`/api/v1/admin/movies/${MISSING_UUID}`)
      .set("Authorization", `Bearer ${adminToken}`);
    expect(missing.status).toBe(404);
    expect(missing.body.code).toBe(ERROR_CODES.RESOURCE_NOT_FOUND);

    const badUuid = await request(app)
      .get("/api/v1/admin/movies/not-a-uuid")
      .set("Authorization", `Bearer ${adminToken}`);
    expect(badUuid.status).toBe(422);
  });

  it("ADM-16 supports partial update, posterUrl clear, genre replacement, and idempotent archive/restore (M-06) preserving history", async () => {
    const createRes = await request(app)
      .post("/api/v1/admin/movies")
      .set("Authorization", `Bearer ${adminToken}`)
      .set("Content-Type", "application/json")
      .send({
        title: "River",
        description: "Original description",
        durationMinutes: 105,
        genreIds: [genreDrama.id],
        posterUrl: VALID_POSTER,
      });
    const movieId = createRes.body.id;

    // Partial patch clears posterUrl & replaces genreIds while preserving title/description/duration
    const patchRes = await request(app)
      .patch(`/api/v1/admin/movies/${movieId}`)
      .set("Authorization", `Bearer ${adminToken}`)
      .set("Content-Type", "application/json")
      .send({ posterUrl: null, genreIds: [genreAction.id] });
    expect(patchRes.status).toBe(200);
    expect(patchRes.body).toMatchObject({
      id: movieId,
      title: "River",
      description: "Original description",
      durationMinutes: 105,
      posterUrl: null,
      genres: [{ id: genreAction.id, name: "Action" }],
      status: "active",
    });

    // Empty PATCH -> 422
    const emptyPatch = await request(app)
      .patch(`/api/v1/admin/movies/${movieId}`)
      .set("Authorization", `Bearer ${adminToken}`)
      .set("Content-Type", "application/json")
      .send({});
    expect(emptyPatch.status).toBe(422);

    // M-06: Idempotent restore when already active -> 200
    const repeatRestore = await request(app)
      .patch(`/api/v1/admin/movies/${movieId}`)
      .set("Authorization", `Bearer ${adminToken}`)
      .set("Content-Type", "application/json")
      .send({ status: "active" });
    expect(repeatRestore.status).toBe(200);
    expect(repeatRestore.body.status).toBe("active");

    // Archive -> 200, then repeated archive -> 200 (idempotent M-06), historical rows retained
    const archiveRes = await request(app)
      .patch(`/api/v1/admin/movies/${movieId}`)
      .set("Authorization", `Bearer ${adminToken}`)
      .set("Content-Type", "application/json")
      .send({ status: "archived" });
    expect(archiveRes.status).toBe(200);
    expect(archiveRes.body.status).toBe("archived");

    const repeatArchive = await request(app)
      .patch(`/api/v1/admin/movies/${movieId}`)
      .set("Authorization", `Bearer ${adminToken}`)
      .set("Content-Type", "application/json")
      .send({ status: "archived" });
    expect(repeatArchive.status).toBe(200);
    expect(repeatArchive.body.status).toBe("archived");

    const storedLinks = await db("movie_genres").where({ movie_id: movieId });
    expect(storedLinks).toHaveLength(1);

    // Restore back to active
    const restoreRes = await request(app)
      .patch(`/api/v1/admin/movies/${movieId}`)
      .set("Authorization", `Bearer ${adminToken}`)
      .set("Content-Type", "application/json")
      .send({ status: "active" });
    expect(restoreRes.status).toBe(200);
    expect(restoreRes.body.status).toBe("active");
  });

  it("ADM-16 blocks archiving with 409 CATALOG_IN_USE for on_sale/started showtimes and allows draft/completed-only archiving", async () => {
    const { room, layout } = await createRoomWithLayout(
      "ADM16 Status Check Room",
    );

    const [movieLive] = await db("movies")
      .insert({
        title: "Movie With Live Showtime",
        description: "Live showtime guard",
        duration_minutes: 110,
        is_active: true,
      })
      .returning(["id"]);

    const [movieNonLive] = await db("movies")
      .insert({
        title: "Movie With Draft And Completed",
        description: "Non-live showtime guard",
        duration_minutes: 95,
        is_active: true,
      })
      .returning(["id"]);

    const [liveShowtime] = await db("showtimes")
      .insert({
        movie_id: movieLive.id,
        screening_room_id: room.id,
        seat_map_version_id: layout.id,
        format: "2d",
        scheduled_start: new Date("2026-12-21T10:00:00Z"),
        scheduled_end: new Date("2026-12-21T12:00:00Z"),
        status: "on_sale",
        created_by: adminUserId,
      })
      .returning(["id"]);

    // on_sale blocks archive with 409 CATALOG_IN_USE and rolls back sibling fields
    const onSaleArchive = await request(app)
      .patch(`/api/v1/admin/movies/${movieLive.id}`)
      .set("Authorization", `Bearer ${adminToken}`)
      .set("Content-Type", "application/json")
      .send({ status: "archived", title: "Should Not Persist" });
    expect(onSaleArchive.status).toBe(409);
    expect(onSaleArchive.body.code).toBe(ERROR_CODES.CATALOG_IN_USE);

    const movieAfterOnSale = await db("movies")
      .where({ id: movieLive.id })
      .first("title", "is_active");
    expect(movieAfterOnSale).toEqual({
      title: "Movie With Live Showtime",
      is_active: true,
    });

    // started also blocks archive with 409 CATALOG_IN_USE
    await db("showtimes")
      .where({ id: liveShowtime.id })
      .update({ status: "started" });

    const startedArchive = await request(app)
      .patch(`/api/v1/admin/movies/${movieLive.id}`)
      .set("Authorization", `Bearer ${adminToken}`)
      .set("Content-Type", "application/json")
      .send({ status: "archived" });
    expect(startedArchive.status).toBe(409);
    expect(startedArchive.body.code).toBe(ERROR_CODES.CATALOG_IN_USE);

    const movieAfterStarted = await db("movies")
      .where({ id: movieLive.id })
      .first("is_active");
    expect(movieAfterStarted?.is_active).toBe(true);

    // draft and completed-only showtimes allow archiving and remain preserved
    await db("showtimes").insert([
      {
        movie_id: movieNonLive.id,
        screening_room_id: room.id,
        seat_map_version_id: layout.id,
        format: "2d",
        scheduled_start: new Date("2026-12-21T13:00:00Z"),
        scheduled_end: new Date("2026-12-21T15:00:00Z"),
        status: "draft",
        created_by: adminUserId,
      },
      {
        movie_id: movieNonLive.id,
        screening_room_id: room.id,
        seat_map_version_id: layout.id,
        format: "3d",
        scheduled_start: new Date("2026-12-21T15:00:00Z"),
        scheduled_end: new Date("2026-12-21T17:00:00Z"),
        status: "completed",
        created_by: adminUserId,
      },
    ]);

    const nonLiveArchive = await request(app)
      .patch(`/api/v1/admin/movies/${movieNonLive.id}`)
      .set("Authorization", `Bearer ${adminToken}`)
      .set("Content-Type", "application/json")
      .send({ status: "archived" });
    expect(nonLiveArchive.status).toBe(200);
    expect(nonLiveArchive.body.status).toBe("archived");

    const retainedShowtimes = await db("showtimes")
      .where({ movie_id: movieNonLive.id })
      .select("status")
      .orderBy("scheduled_start", "asc");
    expect(retainedShowtimes.map((s) => s.status)).toEqual([
      "draft",
      "completed",
    ]);
  });

  it("ADM-16 serializes concurrent open_sales vs archive race on movies FOR UPDATE lock (§4.3)", async () => {
    const { room, layout } = await createRoomWithLayout("ADM16 Race Room");

    const [movieRace] = await db("movies")
      .insert({
        title: "Race Condition Movie",
        description: "Concurrent open_sales vs archive",
        duration_minutes: 100,
        is_active: true,
      })
      .returning(["id"]);

    const [draftShowtime] = await db("showtimes")
      .insert({
        movie_id: movieRace.id,
        screening_room_id: room.id,
        seat_map_version_id: layout.id,
        format: "2d",
        scheduled_start: new Date("2026-12-22T10:00:00Z"),
        scheduled_end: new Date("2026-12-22T12:00:00Z"),
        status: "draft",
        created_by: adminUserId,
      })
      .returning(["id"]);

    /** @type {() => void} */
    let markMovieLocked;
    const movieLockedPromise = new Promise((resolve) => {
      markMovieLocked = () => resolve(undefined);
    });

    // Simulated open_sales transaction following §4.3: lock movie row FOR UPDATE before opening sales
    const openSalesTx = db.transaction(async (trx) => {
      const lockedMovie = await trx("movies")
        .where({ id: movieRace.id })
        .forUpdate()
        .first("id", "is_active");
      markMovieLocked();

      // Give the concurrent archive HTTP request time to block on the movies row lock
      await new Promise((resolve) => setTimeout(resolve, 100));

      if (!lockedMovie?.is_active) {
        return "rejected_archived";
      }
      await trx("showtimes")
        .where({ id: draftShowtime.id })
        .update({ status: "on_sale", updated_at: trx.fn.now() });
      return "opened_sales";
    });

    await movieLockedPromise;

    const archivePromise = request(app)
      .patch(`/api/v1/admin/movies/${movieRace.id}`)
      .set("Authorization", `Bearer ${adminToken}`)
      .set("Content-Type", "application/json")
      .send({ status: "archived" });

    const [openResult, archiveRes] = await Promise.all([
      openSalesTx,
      archivePromise,
    ]);

    expect(openResult).toBe("opened_sales");
    expect(archiveRes.status).toBe(409);
    expect(archiveRes.body.code).toBe(ERROR_CODES.CATALOG_IN_USE);

    const finalMovie = await db("movies")
      .where({ id: movieRace.id })
      .first("is_active");
    const finalShowtime = await db("showtimes")
      .where({ id: draftShowtime.id })
      .first("status");
    expect(finalMovie?.is_active).toBe(true);
    expect(finalShowtime?.status).toBe("on_sale");
  });
});
