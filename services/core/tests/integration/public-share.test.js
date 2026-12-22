import { generateKeyPairSync } from "node:crypto";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ROLES } from "@cinema-booking-system/shared/contracts";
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

const APP_ORIGIN = "http://localhost:3000";
const CLOUD_NAME = "cinema-test";
const MISSING_UUID = "99999999-9999-4999-8999-999999999999";

describe("Core Public SSR Sharing integration & security (/share/movies/:id, /share/showtimes/:id)", () => {
  /** @type {import("knex").Knex} */
  let db;
  let config;
  let app;
  let adminUserId;
  let customerAccessToken;

  const createdClusterIds = [];
  const createdRoomIds = [];
  const createdSeatMapIds = [];
  const createdVersionIds = [];
  const createdShowtimeIds = [];
  const createdGenreIds = [];
  const createdMovieIds = [];

  const fixtures = {
    activeMovieId: "",
    archivedMovieId: "",
    xssMovieId: "",
    bookableShowtimeId: "",
    startedShowtimeId: "",
    pastOnSaleShowtimeId: "",
    draftShowtimeId: "",
    inactiveRoomShowtimeId: "",
    inactiveClusterShowtimeId: "",
    archivedMovieShowtimeId: "",
    xssShowtimeId: "",
  };

  beforeAll(async () => {
    config = parseEnv({
      ...process.env,
      NODE_ENV: "test",
      CORE_DATABASE_URL: process.env.CORE_DATABASE_URL,
      APP_ORIGIN,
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

    const adminUser = await db("users")
      .where({ email: "admin@cinema.local" })
      .first("id");
    adminUserId = adminUser.id;

    const customerUser = await db("users")
      .where({ email: "customer@cinema.local" })
      .first("id", "email", "session_version");
    customerAccessToken = await signAccessToken({
      user: {
        id: customerUser.id,
        role: ROLES.CUSTOMER,
        cinemaClusterId: null,
        sessionVersion: customerUser.session_version ?? 1,
      },
      config,
    });

    const [activeCluster] = await db("cinema_clusters")
      .insert({
        name: "Share Active Cinema",
        location: "District 1",
        is_active: true,
      })
      .returning("id");
    createdClusterIds.push(activeCluster.id);

    const [xssCluster] = await db("cinema_clusters")
      .insert({
        name: `Rạp <script>alert("cinema")</script> "XSS"`,
        location: "District 3",
        is_active: true,
      })
      .returning("id");
    createdClusterIds.push(xssCluster.id);

    const [archivedCluster] = await db("cinema_clusters")
      .insert({
        name: "Share Archived Cinema",
        location: "District 9",
        is_active: false,
      })
      .returning("id");
    createdClusterIds.push(archivedCluster.id);

    async function createRoomLayout(clusterId, name, isActive) {
      const [room] = await db("screening_rooms")
        .insert({ cinema_cluster_id: clusterId, name, is_active: isActive })
        .returning("id");
      createdRoomIds.push(room.id);

      const [seatMap] = await db("seat_maps")
        .insert({ screening_room_id: room.id })
        .returning("id");
      createdSeatMapIds.push(seatMap.id);

      const [version] = await db("seat_map_versions")
        .insert({
          seat_map_id: seatMap.id,
          version_number: 1,
          is_current: true,
          created_by: adminUserId,
        })
        .returning("id");
      createdVersionIds.push(version.id);
      return { roomId: room.id, versionId: version.id };
    }

    const activeRoom = await createRoomLayout(
      activeCluster.id,
      "Phòng Share 01",
      true,
    );
    const xssRoom = await createRoomLayout(
      xssCluster.id,
      `Phòng "><img src=x onerror=alert(1)>`,
      true,
    );
    const inactiveRoom = await createRoomLayout(
      activeCluster.id,
      "Phòng Share Inactive",
      false,
    );
    const inactiveClusterRoom = await createRoomLayout(
      archivedCluster.id,
      "Phòng Archived Cluster",
      true,
    );

    const [genreNormal] = await db("genres")
      .insert({ name: "Share Sci-Fi" })
      .returning("id");
    createdGenreIds.push(genreNormal.id);

    const [genreXss] = await db("genres")
      .insert({ name: `<b>Thể loại</b><script>alert(2)</script>` })
      .returning("id");
    createdGenreIds.push(genreXss.id);

    const [activeMovie] = await db("movies")
      .insert({
        title: "Hành Trình Không Gian",
        description: "Bộ phim khoa học viễn tưởng khám phá dải ngân hà.",
        duration_minutes: 135,
        poster_url: `https://res.cloudinary.com/${CLOUD_NAME}/image/upload/v1/movies/space.jpg`,
        is_active: true,
      })
      .returning("id");
    fixtures.activeMovieId = activeMovie.id;
    createdMovieIds.push(activeMovie.id);
    await db("movie_genres").insert({
      movie_id: activeMovie.id,
      genre_id: genreNormal.id,
    });

    const [archivedMovie] = await db("movies")
      .insert({
        title: "Phim Đã Lưu Trữ",
        description: "Không được phép hiển thị công khai.",
        duration_minutes: 100,
        poster_url: null,
        is_active: false,
      })
      .returning("id");
    fixtures.archivedMovieId = archivedMovie.id;
    createdMovieIds.push(archivedMovie.id);

    const [xssMovie] = await db("movies")
      .insert({
        title: `Phim <script>alert("title")</script> "Quote"`,
        description: `Mô tả "><img src=x onerror=alert("desc")> & <script>evil()</script>`,
        duration_minutes: 112,
        poster_url: `https://res.cloudinary.com/${CLOUD_NAME}/image/upload/v1/movies/xss.jpg`,
        is_active: true,
      })
      .returning("id");
    fixtures.xssMovieId = xssMovie.id;
    createdMovieIds.push(xssMovie.id);
    await db("movie_genres").insert({
      movie_id: xssMovie.id,
      genre_id: genreXss.id,
    });

    const futureStart = new Date(Date.now() + 48 * 60 * 60 * 1000);
    const futureEnd = new Date(futureStart.getTime() + 140 * 60 * 1000);
    const pastStart = new Date(Date.now() - 2 * 60 * 60 * 1000);
    const pastEnd = new Date(pastStart.getTime() + 140 * 60 * 1000);

    async function insertShowtime(overrides) {
      const [row] = await db("showtimes")
        .insert({
          movie_id: fixtures.activeMovieId,
          screening_room_id: activeRoom.roomId,
          seat_map_version_id: activeRoom.versionId,
          scheduled_start: futureStart,
          scheduled_end: futureEnd,
          format: "imax",
          status: "on_sale",
          created_by: adminUserId,
          ...overrides,
        })
        .returning("id");
      createdShowtimeIds.push(row.id);
      return row.id;
    }

    fixtures.bookableShowtimeId = await insertShowtime({});
    fixtures.startedShowtimeId = await insertShowtime({
      scheduled_start: new Date(futureStart.getTime() + 4 * 60 * 60 * 1000),
      scheduled_end: new Date(futureEnd.getTime() + 4 * 60 * 60 * 1000),
      status: "started",
      format: "3d",
    });
    fixtures.pastOnSaleShowtimeId = await insertShowtime({
      scheduled_start: pastStart,
      scheduled_end: pastEnd,
      status: "on_sale",
      format: "2d",
    });
    fixtures.draftShowtimeId = await insertShowtime({
      scheduled_start: new Date(futureStart.getTime() + 8 * 60 * 60 * 1000),
      scheduled_end: new Date(futureEnd.getTime() + 8 * 60 * 60 * 1000),
      status: "draft",
    });
    fixtures.inactiveRoomShowtimeId = await insertShowtime({
      screening_room_id: inactiveRoom.roomId,
      seat_map_version_id: inactiveRoom.versionId,
    });
    fixtures.inactiveClusterShowtimeId = await insertShowtime({
      screening_room_id: inactiveClusterRoom.roomId,
      seat_map_version_id: inactiveClusterRoom.versionId,
    });
    fixtures.archivedMovieShowtimeId = await insertShowtime({
      movie_id: fixtures.archivedMovieId,
      scheduled_start: new Date(futureStart.getTime() + 12 * 60 * 60 * 1000),
      scheduled_end: new Date(futureEnd.getTime() + 12 * 60 * 60 * 1000),
    });
    fixtures.xssShowtimeId = await insertShowtime({
      movie_id: fixtures.xssMovieId,
      screening_room_id: xssRoom.roomId,
      seat_map_version_id: xssRoom.versionId,
      format: "2d",
    });
  });

  afterAll(async () => {
    if (createdShowtimeIds.length > 0) {
      await db("showtimes").whereIn("id", createdShowtimeIds).del();
    }
    if (createdMovieIds.length > 0) {
      await db("movie_genres").whereIn("movie_id", createdMovieIds).del();
      await db("movies").whereIn("id", createdMovieIds).del();
    }
    if (createdGenreIds.length > 0) {
      await db("genres").whereIn("id", createdGenreIds).del();
    }
    if (createdVersionIds.length > 0) {
      await db("seat_map_versions").whereIn("id", createdVersionIds).del();
    }
    if (createdSeatMapIds.length > 0) {
      await db("seat_maps").whereIn("id", createdSeatMapIds).del();
    }
    if (createdRoomIds.length > 0) {
      await db("screening_rooms").whereIn("id", createdRoomIds).del();
    }
    if (createdClusterIds.length > 0) {
      await db("cinema_clusters").whereIn("id", createdClusterIds).del();
    }
    await db.destroy();
  });

  it("GET /share/movies/:id renders 200 zero-JS SSR HTML with Open Graph tags, canonical URL, and CSR deep link", async () => {
    const res = await request(app).get(
      `/share/movies/${fixtures.activeMovieId}`,
    );

    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toContain("text/html");
    expect(res.headers["cache-control"]).toContain("public");
    expect(res.headers["content-security-policy"]).toContain(
      "script-src 'none'",
    );

    const html = res.text;
    expect(html).not.toMatch(/<script\b/i);
    expect(html).toContain('class="brand-icon"');
    expect(html).toContain("Cinema Booking");
    expect(html).toContain("Hành Trình Không Gian");
    expect(html).toContain("Bộ phim khoa học viễn tưởng khám phá dải ngân hà.");
    expect(html).toContain("135 phút");
    expect(html).toContain("Share Sci-Fi");
    expect(html).toContain(
      `<link rel="canonical" href="${APP_ORIGIN}/share/movies/${fixtures.activeMovieId}">`,
    );
    expect(html).toContain(`property="og:title"`);
    expect(html).toContain(`property="og:description"`);
    expect(html).toContain(
      `property="og:url" content="${APP_ORIGIN}/share/movies/${fixtures.activeMovieId}"`,
    );
    expect(html).toContain(
      `property="og:image" content="https://res.cloudinary.com/${CLOUD_NAME}/image/upload/v1/movies/space.jpg"`,
    );
    expect(html).toContain(`href="/movies/${fixtures.activeMovieId}"`);
  });

  it("GET /share/showtimes/:id renders 200 zero-JS SSR HTML for a bookable showtime with seat-selection deep link", async () => {
    const res = await request(app).get(
      `/share/showtimes/${fixtures.bookableShowtimeId}`,
    );

    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toContain("text/html");
    expect(res.headers["cache-control"]).toContain("public");
    expect(res.headers["content-security-policy"]).toContain(
      "script-src 'none'",
    );

    const html = res.text;
    expect(html).not.toMatch(/<script\b/i);
    expect(html).toContain('class="brand-icon"');
    expect(html).toContain("Cinema Booking");
    expect(html).toContain("Hành Trình Không Gian");
    expect(html).toContain("Share Active Cinema");
    expect(html).toContain("Phòng Share 01");
    expect(html).toContain("IMAX");
    expect(html).toContain(
      `<link rel="canonical" href="${APP_ORIGIN}/share/showtimes/${fixtures.bookableShowtimeId}">`,
    );
    expect(html).toContain(
      `property="og:url" content="${APP_ORIGIN}/share/showtimes/${fixtures.bookableShowtimeId}"`,
    );
    expect(html).toContain(
      `href="/showtimes/${fixtures.bookableShowtimeId}/seats"`,
    );
    expect(html).toContain(`href="/movies/${fixtures.activeMovieId}"`);
  });

  it("GET /share/showtimes/:id omits direct booking CTA for started or past-cutoff visible showtimes", async () => {
    for (const id of [
      fixtures.startedShowtimeId,
      fixtures.pastOnSaleShowtimeId,
    ]) {
      const res = await request(app).get(`/share/showtimes/${id}`);
      expect(res.status).toBe(200);
      expect(res.text).toContain("ngừng mở bán");
      expect(res.text).not.toContain(`/showtimes/${id}/seats`);
      expect(res.text).toContain(`href="/movies/${fixtures.activeMovieId}"`);
    }
  });

  it("returns 404 HTML with Cache-Control: no-store for malformed, missing, archived, draft, and inactive-venue targets", async () => {
    const notFoundPaths = [
      "/share/movies/not-a-uuid",
      `/share/movies/${MISSING_UUID}`,
      `/share/movies/${fixtures.archivedMovieId}`,
      "/share/showtimes/not-a-uuid",
      `/share/showtimes/${MISSING_UUID}`,
      `/share/showtimes/${fixtures.draftShowtimeId}`,
      `/share/showtimes/${fixtures.inactiveRoomShowtimeId}`,
      `/share/showtimes/${fixtures.inactiveClusterShowtimeId}`,
      `/share/showtimes/${fixtures.archivedMovieShowtimeId}`,
      "/share/unknown/resource",
    ];

    for (const path of notFoundPaths) {
      const res = await request(app).get(path);
      expect(res.status, `Expected 404 for ${path}`).toBe(404);
      expect(res.headers["content-type"]).toContain("text/html");
      expect(res.headers["cache-control"]).toBe("no-store");
      expect(res.text).not.toMatch(/<script\b/i);
      expect(res.text).not.toContain("Phim Đã Lưu Trữ");
    }
  });

  it("escapes XSS payloads in movie and showtime HTML bodies and Open Graph meta attributes (SEC-04)", async () => {
    const movieRes = await request(app).get(
      `/share/movies/${fixtures.xssMovieId}`,
    );
    expect(movieRes.status).toBe(200);
    expect(movieRes.text).not.toMatch(/<script\b/i);
    expect(movieRes.text).not.toContain("<img src=x onerror=");
    expect(movieRes.text).toContain("&lt;script&gt;alert(");

    const showtimeRes = await request(app).get(
      `/share/showtimes/${fixtures.xssShowtimeId}`,
    );
    expect(showtimeRes.status).toBe(200);
    expect(showtimeRes.text).not.toMatch(/<script\b/i);
    expect(showtimeRes.text).not.toContain("<img src=x onerror=");
    expect(showtimeRes.text).toContain("&lt;script&gt;alert(");
  });

  it("remains stateless and exposes zero PII or session data when called with Cookie and Authorization headers (SEC-08)", async () => {
    const anonRes = await request(app).get(
      `/share/movies/${fixtures.activeMovieId}`,
    );
    const authRes = await request(app)
      .get(`/share/movies/${fixtures.activeMovieId}`)
      .set("Cookie", "refresh_token=super-secret-refresh-cookie")
      .set("Authorization", `Bearer ${customerAccessToken}`);

    expect(authRes.status).toBe(200);
    expect(authRes.text).toBe(anonRes.text);
    expect(authRes.text).not.toContain("customer@cinema.local");
    expect(authRes.text).not.toContain("super-secret-refresh-cookie");
    expect(authRes.text).not.toContain(customerAccessToken);
  });
});
