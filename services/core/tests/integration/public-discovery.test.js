import { generateKeyPairSync } from "node:crypto";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ERROR_CODES, ROLES } from "@cinema-booking-system/shared/contracts";
import {
  cinemaOptionSchema,
  discoveryMovieSchema,
  movieDetailSchema,
  pageSchema,
  showtimeCardSchema,
  suggestionSchema,
} from "@cinema-booking-system/shared/schemas";
import { z } from "zod";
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

describe("Core Public Discovery API integration (PUB-01..PUB-05)", () => {
  /** @type {import("knex").Knex} */
  let db;
  let config;
  let app;
  let adminUserId;

  const createdClusterIds = [];
  const createdRoomIds = [];
  const createdSeatMapIds = [];
  const createdVersionIds = [];
  const createdShowtimeIds = [];
  const createdGenreIds = [];
  const createdMovieIds = [];

  /** @type {{ beta: string, alpha: string, tie1: string, tie2: string, noShow: string, archived: string }} */
  const movies = {
    beta: "",
    alpha: "",
    tie1: "",
    tie2: "",
    noShow: "",
    archived: "",
  };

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

    const adminUser = await db("users")
      .where({ email: "admin@cinema.local" })
      .first("id");
    adminUserId = adminUser.id;

    // Clean leftover catalog rows if any earlier test created uncleaned genres/movies
    await db("movie_genres").del();
    await db("movies").del();
    await db("genres").del();

    const [activeCluster] = await db("cinema_clusters")
      .insert({
        name: "Discovery Active Cinema",
        location: "District 1",
        is_active: true,
      })
      .returning("id");
    createdClusterIds.push(activeCluster.id);

    const [archivedCluster] = await db("cinema_clusters")
      .insert({
        name: "Discovery Archived Cinema",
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
      "Room Discovery 1",
      true,
    );
    const activeRoom2 = await createRoomLayout(
      activeCluster.id,
      "Room Discovery 2",
      true,
    );
    const archivedRoom = await createRoomLayout(
      activeCluster.id,
      "Room Discovery Archived",
      false,
    );
    const archivedClusterRoom = await createRoomLayout(
      archivedCluster.id,
      "Room In Archived Cluster",
      true,
    );

    const [genreDrama] = await db("genres")
      .insert({ name: "Tâm lý" })
      .returning("id");
    createdGenreIds.push(genreDrama.id);

    const [insertedBeta] = await db("movies")
      .insert({
        title: "Beta River",
        description: "Beta description",
        duration_minutes: 100,
        poster_url: null,
        is_active: true,
      })
      .returning("id");
    const [insertedAlpha] = await db("movies")
      .insert({
        title: "Alpha Mountain",
        description: "Alpha description",
        duration_minutes: 120,
        poster_url: `https://res.cloudinary.com/${CLOUD_NAME}/image/upload/v1/posters/alpha.jpg`,
        is_active: true,
      })
      .returning("id");
    const [insertedTie1] = await db("movies")
      .insert({
        id: "00000000-0000-4000-8000-000000000101",
        title: "No Showtime Zeta",
        description: "Active movie without showtimes 1",
        duration_minutes: 95,
        poster_url: null,
        is_active: true,
      })
      .returning("id");
    const [insertedTie2] = await db("movies")
      .insert({
        id: "00000000-0000-4000-8000-000000000102",
        title: "No Showtime Zeta",
        description: "Active movie without showtimes 2",
        duration_minutes: 98,
        poster_url: null,
        is_active: true,
      })
      .returning("id");
    const [insertedNoShow] = await db("movies")
      .insert({
        title: "Gamma Empty",
        description: "Only draft/past/archived showtimes",
        duration_minutes: 90,
        poster_url: null,
        is_active: true,
      })
      .returning("id");
    const [insertedArchived] = await db("movies")
      .insert({
        title: "Archived Shadow",
        description: "Archived movie",
        duration_minutes: 110,
        poster_url: null,
        is_active: false,
      })
      .returning("id");

    movies.beta = insertedBeta.id;
    movies.alpha = insertedAlpha.id;
    movies.tie1 = insertedTie1.id;
    movies.tie2 = insertedTie2.id;
    movies.noShow = insertedNoShow.id;
    movies.archived = insertedArchived.id;
    createdMovieIds.push(
      movies.beta,
      movies.alpha,
      movies.tie1,
      movies.tie2,
      movies.noShow,
      movies.archived,
    );

    await db("movie_genres").insert([
      { movie_id: movies.beta, genre_id: genreDrama.id },
      { movie_id: movies.alpha, genre_id: genreDrama.id },
    ]);

    const now = Date.now();
    const hour = 60 * 60 * 1000;
    const ictShifted = new Date(now + 7 * hour);
    const todayStartIctMs = Date.UTC(
      ictShifted.getUTCFullYear(),
      ictShifted.getUTCMonth(),
      ictShifted.getUTCDate(),
      -7,
      0,
      0,
      0,
    );
    const noShowPastOnSaleStartMs = Math.max(todayStartIctMs, now - 3 * hour);
    const insertShowtimes = [
      // Beta has earliest upcoming showtime (+1h)
      {
        movie_id: movies.beta,
        screening_room_id: activeRoom.roomId,
        seat_map_version_id: activeRoom.versionId,
        format: "2d",
        scheduled_start: new Date(now + 1 * hour),
        scheduled_end: new Date(now + 3 * hour),
        status: "on_sale",
        created_by: adminUserId,
      },
      // Alpha has 4 upcoming on_sale showtimes (+4h, +8h, +12h, +16h) -> capped at 3
      {
        movie_id: movies.alpha,
        screening_room_id: activeRoom.roomId,
        seat_map_version_id: activeRoom.versionId,
        format: "2d",
        scheduled_start: new Date(now + 4 * hour),
        scheduled_end: new Date(now + 6 * hour),
        status: "on_sale",
        created_by: adminUserId,
      },
      {
        movie_id: movies.alpha,
        screening_room_id: activeRoom.roomId,
        seat_map_version_id: activeRoom.versionId,
        format: "3d",
        scheduled_start: new Date(now + 8 * hour),
        scheduled_end: new Date(now + 10 * hour),
        status: "on_sale",
        created_by: adminUserId,
      },
      {
        movie_id: movies.alpha,
        screening_room_id: activeRoom.roomId,
        seat_map_version_id: activeRoom.versionId,
        format: "imax",
        scheduled_start: new Date(now + 12 * hour),
        scheduled_end: new Date(now + 14 * hour),
        status: "on_sale",
        created_by: adminUserId,
      },
      {
        movie_id: movies.alpha,
        screening_room_id: activeRoom.roomId,
        seat_map_version_id: activeRoom.versionId,
        format: "2d",
        scheduled_start: new Date(now + 16 * hour),
        scheduled_end: new Date(now + 18 * hour),
        status: "on_sale",
        created_by: adminUserId,
      },
      // Gamma Empty has only draft, past on_sale, started, archived room, archived cluster showtimes
      {
        movie_id: movies.noShow,
        screening_room_id: activeRoom2.roomId,
        seat_map_version_id: activeRoom2.versionId,
        format: "2d",
        scheduled_start: new Date(now + 2 * hour),
        scheduled_end: new Date(now + 4 * hour),
        status: "draft",
        created_by: adminUserId,
      },
      {
        movie_id: movies.noShow,
        screening_room_id: activeRoom2.roomId,
        seat_map_version_id: activeRoom2.versionId,
        format: "2d",
        scheduled_start: new Date(noShowPastOnSaleStartMs),
        scheduled_end: new Date(noShowPastOnSaleStartMs + 2 * hour),
        status: "on_sale",
        created_by: adminUserId,
      },
      {
        movie_id: movies.noShow,
        screening_room_id: activeRoom2.roomId,
        seat_map_version_id: activeRoom2.versionId,
        format: "2d",
        scheduled_start: new Date(now + 5 * hour),
        scheduled_end: new Date(now + 7 * hour),
        status: "started",
        created_by: adminUserId,
      },
      {
        movie_id: movies.noShow,
        screening_room_id: archivedRoom.roomId,
        seat_map_version_id: archivedRoom.versionId,
        format: "2d",
        scheduled_start: new Date(now + 2 * hour),
        scheduled_end: new Date(now + 4 * hour),
        status: "on_sale",
        created_by: adminUserId,
      },
      {
        movie_id: movies.noShow,
        screening_room_id: archivedClusterRoom.roomId,
        seat_map_version_id: archivedClusterRoom.versionId,
        format: "2d",
        scheduled_start: new Date(now + 2 * hour),
        scheduled_end: new Date(now + 4 * hour),
        status: "on_sale",
        created_by: adminUserId,
      },
      // Archived movie with on_sale future showtime -> still excluded
      {
        movie_id: movies.archived,
        screening_room_id: activeRoom2.roomId,
        seat_map_version_id: activeRoom2.versionId,
        format: "2d",
        scheduled_start: new Date(now + 10 * hour),
        scheduled_end: new Date(now + 12 * hour),
        status: "on_sale",
        created_by: adminUserId,
      },
    ];

    const insertedShowtimes = await db("showtimes")
      .insert(insertShowtimes)
      .returning("id");
    createdShowtimeIds.push(...insertedShowtimes.map((s) => s.id));
  });

  afterAll(async () => {
    if (createdShowtimeIds.length > 0) {
      await db("showtimes").whereIn("id", createdShowtimeIds).del();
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
    if (createdMovieIds.length > 0) {
      await db("movie_genres").whereIn("movie_id", createdMovieIds).del();
      await db("movies").whereIn("id", createdMovieIds).del();
    }
    if (createdGenreIds.length > 0) {
      await db("genres").whereIn("id", createdGenreIds).del();
    }
    await db?.destroy();
  });

  it("B1: GET /api/v1/movies defaults to sort=nextShowtime, caps upcomingShowtimes at 3, excludes archived/draft, and sets Cache-Control: no-store", async () => {
    const res = await request(app).get("/api/v1/movies").expect(200);

    expect(res.headers["cache-control"]).toBe("no-store");
    expect(res.body.page).toBe(1);
    expect(res.body.pageSize).toBe(20);
    expect(res.body.totalItems).toBe(5);

    const ids = res.body.items.map((m) => m.id);
    expect(ids).not.toContain(movies.archived);
    // Movies with upcoming showtimes come first ordered by earliest upcoming showtime (Beta before Alpha)
    expect(ids.slice(0, 2)).toEqual([movies.beta, movies.alpha]);
    // Movies without upcoming showtimes appear after, ordered stably by id ASC among ties
    expect(ids.slice(2)).toContain(movies.noShow);
    expect(ids.indexOf(movies.tie1)).toBeLessThan(ids.indexOf(movies.tie2));

    const alpha = res.body.items.find((m) => m.id === movies.alpha);
    expect(alpha.upcomingShowtimes).toHaveLength(3);
    expect(alpha.upcomingShowtimes.map((s) => s.format)).toEqual([
      "2d",
      "3d",
      "imax",
    ]);
    expect("durationMinutes" in alpha).toBe(false);
    expect("description" in alpha).toBe(false);

    const noShow = res.body.items.find((m) => m.id === movies.noShow);
    expect(noShow.upcomingShowtimes).toEqual([]);
  });

  it("B1: GET /api/v1/movies supports sort=title with id tie-breaker, pagination, and rejects invalid queries with 422", async () => {
    const page1 = await request(app)
      .get("/api/v1/movies?sort=title&page=1&pageSize=3")
      .expect(200);
    expect(page1.body.totalItems).toBe(5);
    expect(page1.body.items.map((m) => m.id)).toEqual([
      movies.alpha,
      movies.beta,
      movies.noShow,
    ]);

    const page2 = await request(app)
      .get("/api/v1/movies?sort=title&page=2&pageSize=3")
      .expect(200);
    expect(page2.body.items.map((m) => m.id)).toEqual([
      movies.tie1,
      movies.tie2,
    ]);

    const badSize = await request(app)
      .get("/api/v1/movies?pageSize=101")
      .expect(422);
    expect(badSize.body.code).toBe(ERROR_CODES.VALIDATION_ERROR);

    const badSort = await request(app)
      .get("/api/v1/movies?sort=popular")
      .expect(422);
    expect(badSort.body.code).toBe(ERROR_CODES.VALIDATION_ERROR);

    const unknownField = await request(app)
      .get(`/api/v1/movies?movieId=${movies.alpha}`)
      .expect(422);
    expect(unknownField.body.code).toBe(ERROR_CODES.VALIDATION_ERROR);
  });

  describe("B2: PUB-01 combined showtime filters, late timeSlot boundary, and Vietnamese FTS", () => {
    const b2ClusterIds = [];
    const b2RoomIds = [];
    const b2SeatMapIds = [];
    const b2VersionIds = [];
    const b2ShowtimeIds = [];
    const b2MovieIds = [];

    let primaryClusterId;
    let secondaryClusterId;
    let vietMovieId;
    let targetDate;

    /**
     * Compute a UTC Date for a given ICT (`Asia/Ho_Chi_Minh`) calendar date string and local clock time.
     * @param {string} dateStr
     * @param {number} hour
     * @param {number} minute
     */
    function ictInstantOn(dateStr, hour, minute) {
      const [y, m, d] = dateStr.split("-").map(Number);
      return new Date(Date.UTC(y, m - 1, d, hour - 7, minute, 0, 0));
    }

    beforeAll(async () => {
      primaryClusterId = createdClusterIds[0];

      const [secondCluster] = await db("cinema_clusters")
        .insert({
          name: "Discovery Secondary Cinema",
          location: "District 3",
          is_active: true,
        })
        .returning("id");
      secondaryClusterId = secondCluster.id;
      b2ClusterIds.push(secondaryClusterId);

      const [room1] = await db("screening_rooms")
        .insert({
          cinema_cluster_id: primaryClusterId,
          name: "Room B2 Primary",
          is_active: true,
        })
        .returning("id");
      const [room2] = await db("screening_rooms")
        .insert({
          cinema_cluster_id: secondaryClusterId,
          name: "Room B2 Secondary",
          is_active: true,
        })
        .returning("id");
      b2RoomIds.push(room1.id, room2.id);

      const seatMaps = await db("seat_maps")
        .insert([
          { screening_room_id: room1.id },
          { screening_room_id: room2.id },
        ])
        .returning(["id", "screening_room_id"]);
      b2SeatMapIds.push(...seatMaps.map((m) => m.id));

      const versions = await db("seat_map_versions")
        .insert(
          seatMaps.map((m) => ({
            seat_map_id: m.id,
            version_number: 1,
            is_current: true,
            created_by: adminUserId,
          })),
        )
        .returning(["id", "seat_map_id"]);
      b2VersionIds.push(...versions.map((v) => v.id));

      const versionByRoom = new Map(
        versions.map((v) => {
          const map = seatMaps.find((m) => m.id === v.seat_map_id);
          return [map.screening_room_id, v.id];
        }),
      );

      const [vietMovie] = await db("movies")
        .insert({
          title: "Đào, Phở và Piano",
          description: "Vietnamese historical drama",
          duration_minutes: 100,
          poster_url: null,
          is_active: true,
        })
        .returning("id");
      vietMovieId = vietMovie.id;
      b2MovieIds.push(vietMovieId);

      // Pick +5 days in Asia/Ho_Chi_Minh so dates are strictly in the future and never overlap B1 fixtures
      const futureIct = new Date(Date.now() + 7 * 60 * 60 * 1000 + 5 * 24 * 60 * 60 * 1000);
      targetDate = futureIct.toISOString().slice(0, 10);
      const nextIct = new Date(futureIct.getTime() + 24 * 60 * 60 * 1000);
      const nextDate = nextIct.toISOString().slice(0, 10);

      const insertedShowtimes = await db("showtimes")
        .insert([
          // Primary cluster on targetDate: late [00:00, 05:00) 2d
          {
            movie_id: vietMovieId,
            screening_room_id: room1.id,
            seat_map_version_id: versionByRoom.get(room1.id),
            format: "2d",
            scheduled_start: ictInstantOn(targetDate, 0, 30),
            scheduled_end: ictInstantOn(targetDate, 2, 10),
            status: "on_sale",
            created_by: adminUserId,
          },
          // Primary cluster on targetDate: late [22:00, 24:00) imax
          {
            movie_id: vietMovieId,
            screening_room_id: room1.id,
            seat_map_version_id: versionByRoom.get(room1.id),
            format: "imax",
            scheduled_start: ictInstantOn(targetDate, 23, 0),
            scheduled_end: ictInstantOn(nextDate, 0, 45),
            status: "on_sale",
            created_by: adminUserId,
          },
          // Primary cluster on nextDate 01:30 ICT (must NOT match date=targetDate&timeSlot=late)
          {
            movie_id: vietMovieId,
            screening_room_id: room1.id,
            seat_map_version_id: versionByRoom.get(room1.id),
            format: "2d",
            scheduled_start: ictInstantOn(nextDate, 1, 30),
            scheduled_end: ictInstantOn(nextDate, 3, 15),
            status: "on_sale",
            created_by: adminUserId,
          },
          // Secondary cluster on targetDate: evening 3d
          {
            movie_id: vietMovieId,
            screening_room_id: room2.id,
            seat_map_version_id: versionByRoom.get(room2.id),
            format: "3d",
            scheduled_start: ictInstantOn(targetDate, 19, 30),
            scheduled_end: ictInstantOn(targetDate, 21, 15),
            status: "on_sale",
            created_by: adminUserId,
          },
        ])
        .returning("id");
      b2ShowtimeIds.push(...insertedShowtimes.map((s) => s.id));
    });

    afterAll(async () => {
      if (b2ShowtimeIds.length > 0) {
        await db("showtimes").whereIn("id", b2ShowtimeIds).del();
      }
      if (b2VersionIds.length > 0) {
        await db("seat_map_versions").whereIn("id", b2VersionIds).del();
      }
      if (b2SeatMapIds.length > 0) {
        await db("seat_maps").whereIn("id", b2SeatMapIds).del();
      }
      if (b2RoomIds.length > 0) {
        await db("screening_rooms").whereIn("id", b2RoomIds).del();
      }
      if (b2ClusterIds.length > 0) {
        await db("cinema_clusters").whereIn("id", b2ClusterIds).del();
      }
      if (b2MovieIds.length > 0) {
        await db("movies").whereIn("id", b2MovieIds).del();
      }
    });

    it("B2: combined showtime filters match only when a single showtime satisfies all criteria and late spans [00:00,05:00) U [22:00,24:00) ICT (M-01, M-02)", async () => {
      // Cross-showtime combination must NOT match (primaryCluster + 3d + evening are on different showings)
      const crossMismatch = await request(app)
        .get(
          `/api/v1/movies?cinemaClusterId=${primaryClusterId}&date=${targetDate}&format=3d&timeSlot=evening`,
        )
        .expect(200);
      expect(crossMismatch.body).toEqual({
        items: [],
        page: 1,
        pageSize: 20,
        totalItems: 0,
      });

      // Late split window on targetDate in primaryCluster must return BOTH 00:30 and 23:00 on targetDate, excluding nextDate 01:30 & secondaryCluster 19:30
      const lateRes = await request(app)
        .get(
          `/api/v1/movies?cinemaClusterId=${primaryClusterId}&date=${targetDate}&timeSlot=late`,
        )
        .expect(200);
      expect(lateRes.body.totalItems).toBe(1);
      expect(lateRes.body.items[0].id).toBe(vietMovieId);
      expect(
        lateRes.body.items[0].upcomingShowtimes.map((s) => s.scheduledStart),
      ).toEqual([
        ictInstantOn(targetDate, 0, 30).toISOString(),
        ictInstantOn(targetDate, 23, 0).toISOString(),
      ]);

      // Narrowing by format=imax filters upcomingShowtimes down to the single matching imax showing
      const imaxLateRes = await request(app)
        .get(
          `/api/v1/movies?cinemaClusterId=${primaryClusterId}&date=${targetDate}&format=imax&timeSlot=late`,
        )
        .expect(200);
      expect(imaxLateRes.body.totalItems).toBe(1);
      expect(imaxLateRes.body.items[0].upcomingShowtimes).toHaveLength(1);
      expect(imaxLateRes.body.items[0].upcomingShowtimes[0].format).toBe("imax");
    });

    it("B2: supports accented and unaccented Vietnamese FTS search combined with showtime filters (M-05)", async () => {
      const unaccented = await request(app)
        .get(`/api/v1/movies?q=${encodeURIComponent("dao pho")}`)
        .expect(200);
      expect(unaccented.body.totalItems).toBe(1);
      expect(unaccented.body.items[0].id).toBe(vietMovieId);

      const accented = await request(app)
        .get(`/api/v1/movies?q=${encodeURIComponent("Đào")}&format=3d&cinemaClusterId=${secondaryClusterId}`)
        .expect(200);
      expect(accented.body.totalItems).toBe(1);
      expect(accented.body.items[0].upcomingShowtimes).toHaveLength(1);
      expect(accented.body.items[0].upcomingShowtimes[0].cinema.id).toBe(
        secondaryClusterId,
      );
    });
  });

  describe("B3: PUB-02 GET /api/v1/movies/suggestions autocomplete & rate-limit", () => {
    it("B3: prioritizes matching movies before upcoming on_sale showtimes (matching title or cinema) within limit and active filters", async () => {
      const byTitle = await request(app)
        .get(`/api/v1/movies/suggestions?q=${encodeURIComponent("Beta")}&limit=5`)
        .expect(200);

      expect(byTitle.headers["cache-control"]).toBe("no-store");
      expect(byTitle.body.items.length).toBeGreaterThanOrEqual(2);
      expect(byTitle.body.items[0]).toEqual({
        kind: "movie",
        id: movies.beta,
        movieId: movies.beta,
        label: "Beta River",
        showtime: null,
      });
      expect(byTitle.body.items[1]).toMatchObject({
        kind: "showtime",
        movieId: movies.beta,
        showtime: {
          movieId: movies.beta,
          movieTitle: "Beta River",
          bookable: true,
        },
      });
      expect(byTitle.body.items[1].label).toContain("Beta River");

      // Match by cinema cluster name, capped by limit=2, excluding archived/draft/past
      const byCinema = await request(app)
        .get(
          `/api/v1/movies/suggestions?q=${encodeURIComponent("Discovery Active")}&limit=2`,
        )
        .expect(200);
      expect(byCinema.body.items).toHaveLength(2);
      expect(byCinema.body.items.every((i) => i.kind === "showtime")).toBe(
        true,
      );
      expect(
        byCinema.body.items.every(
          (i) =>
            i.showtime?.cinema?.name === "Discovery Active Cinema" &&
            i.showtime?.bookable === true,
        ),
      ).toBe(true);

      // Archived movie must never appear in suggestions
      const archivedRes = await request(app)
        .get(
          `/api/v1/movies/suggestions?q=${encodeURIComponent("Archived Shadow")}`,
        )
        .expect(200);
      expect(archivedRes.body.items).toEqual([]);
    });

    it("B3: validates q (2-100 trimmed), limit (1-10), and rejects unsupported query fields with 422", async () => {
      const missingQ = await request(app)
        .get("/api/v1/movies/suggestions")
        .expect(422);
      expect(missingQ.body.code).toBe(ERROR_CODES.VALIDATION_ERROR);

      const shortQ = await request(app)
        .get(`/api/v1/movies/suggestions?q=${encodeURIComponent(" a ")}`)
        .expect(422);
      expect(shortQ.body.code).toBe(ERROR_CODES.VALIDATION_ERROR);

      const longQ = await request(app)
        .get(`/api/v1/movies/suggestions?q=${"a".repeat(101)}`)
        .expect(422);
      expect(longQ.body.code).toBe(ERROR_CODES.VALIDATION_ERROR);

      const badLimit = await request(app)
        .get("/api/v1/movies/suggestions?q=Beta&limit=11")
        .expect(422);
      expect(badLimit.body.code).toBe(ERROR_CODES.VALIDATION_ERROR);

      const withSort = await request(app)
        .get("/api/v1/movies/suggestions?q=Beta&sort=title")
        .expect(422);
      expect(withSort.body.code).toBe(ERROR_CODES.VALIDATION_ERROR);
    });

    it("B3: enforces dedicated suggestionsIpLimiter returning 429 RATE_LIMIT_EXCEEDED with Retry-After (M-04)", async () => {
      const limitedConfig = parseEnv({
        ...config,
        CORS_ALLOWED_ORIGINS: config.CORS_ALLOWED_ORIGINS.join(","),
        COOKIE_SECURE: String(config.COOKIE_SECURE),
        DEMO_SEED_ENABLED: String(config.DEMO_SEED_ENABLED),
        RATE_LIMIT_SUGGESTIONS_MAX: "2",
      });
      const limitedApp = createApp({
        config: limitedConfig,
        db,
        logger: createLogger({ level: "silent" }),
      });

      await request(limitedApp)
        .get("/api/v1/movies/suggestions?q=Beta")
        .expect(200);
      await request(limitedApp)
        .get("/api/v1/movies/suggestions?q=Alpha")
        .expect(200);

      const blocked = await request(limitedApp)
        .get("/api/v1/movies/suggestions?q=Gamma")
        .expect(429);
      expect(blocked.body.code).toBe(ERROR_CODES.RATE_LIMIT_EXCEEDED);
      expect(Number(blocked.headers["retry-after"])).toBeGreaterThanOrEqual(1);
    });
  });

  describe("B4: PUB-03 GET /api/v1/cinema-clusters", () => {
    const b4ClusterIds = [];
    let specialClusterId;

    beforeAll(async () => {
      const [special] = await db("cinema_clusters")
        .insert({
          name: "Discovery 100%_Special",
          location: "Hidden Street",
          is_active: true,
        })
        .returning("id");
      specialClusterId = special.id;
      b4ClusterIds.push(specialClusterId);
    });

    afterAll(async () => {
      if (b4ClusterIds.length > 0) {
        await db("cinema_clusters").whereIn("id", b4ClusterIds).del();
      }
    });

    it("B4: returns active cinema clusters sorted by name ASC, id ASC with allowlisted { id, name } DTOs and wildcard-escaped q (M-05, SEC-08)", async () => {
      const res = await request(app)
        .get("/api/v1/cinema-clusters?page=1&pageSize=50")
        .expect(200);

      expect(res.headers["cache-control"]).toBe("no-store");
      expect(res.body.items.length).toBeGreaterThanOrEqual(3);

      const names = res.body.items.map((c) => c.name);
      expect(names).not.toContain("Discovery Archived Cinema");
      expect(names).toContain("Discovery Active Cinema");
      expect(names).toContain("Discovery 100%_Special");

      // Sorted by name ASC, id ASC
      expect(names.indexOf("Cinema Quận 1")).toBeLessThan(
        names.indexOf("Cinema Thủ Đức"),
      );
      expect(names.indexOf("Discovery 100%_Special")).toBeLessThan(
        names.indexOf("Discovery Active Cinema"),
      );

      // Strict allowlist { id, name } only
      for (const item of res.body.items) {
        expect(Object.keys(item).sort()).toEqual(["id", "name"]);
      }

      // Wildcard characters % and _ in q are escaped literally (M-05)
      const escapedSearch = await request(app)
        .get(`/api/v1/cinema-clusters?q=${encodeURIComponent("100%_")}`)
        .expect(200);
      expect(escapedSearch.body.totalItems).toBe(1);
      expect(escapedSearch.body.items).toEqual([
        { id: specialClusterId, name: "Discovery 100%_Special" },
      ]);
    });

    it("B4: rejects unsupported filters, sort, or pageSize > 100 with 422", async () => {
      const badSize = await request(app)
        .get("/api/v1/cinema-clusters?pageSize=101")
        .expect(422);
      expect(badSize.body.code).toBe(ERROR_CODES.VALIDATION_ERROR);

      const withStatus = await request(app)
        .get("/api/v1/cinema-clusters?status=active")
        .expect(422);
      expect(withStatus.body.code).toBe(ERROR_CODES.VALIDATION_ERROR);

      const withSort = await request(app)
        .get("/api/v1/cinema-clusters?sort=name")
        .expect(422);
      expect(withSort.body.code).toBe(ERROR_CODES.VALIDATION_ERROR);
    });
  });

  describe("B5: PUB-04 GET /api/v1/movies/:movieId", () => {
    it("B5: returns 200 MovieDetail for active movies with allowlisted fields and no-store header", async () => {
      const res = await request(app)
        .get(`/api/v1/movies/${movies.alpha}`)
        .expect(200);

      expect(res.headers["cache-control"]).toBe("no-store");
      expect(Object.keys(res.body).sort()).toEqual([
        "description",
        "durationMinutes",
        "genres",
        "id",
        "posterUrl",
        "title",
      ]);
      expect(res.body).toEqual({
        id: movies.alpha,
        title: "Alpha Mountain",
        posterUrl: `https://res.cloudinary.com/${CLOUD_NAME}/image/upload/v1/posters/alpha.jpg`,
        genres: [{ id: createdGenreIds[0], name: "Tâm lý" }],
        description: "Alpha description",
        durationMinutes: 120,
      });
      expect(res.body.status).toBeUndefined();
      expect(res.body.isActive).toBeUndefined();

      const noShowRes = await request(app)
        .get(`/api/v1/movies/${movies.noShow}`)
        .expect(200);
      expect(noShowRes.headers["cache-control"]).toBe("no-store");
      expect(noShowRes.body).toEqual({
        id: movies.noShow,
        title: "Gamma Empty",
        posterUrl: null,
        genres: [],
        description: "Only draft/past/archived showtimes",
        durationMinutes: 90,
      });
    });

    it("B5: returns 404 RESOURCE_NOT_FOUND for archived or missing movie and 422 VALIDATION_ERROR for malformed movieId", async () => {
      const archivedRes = await request(app)
        .get(`/api/v1/movies/${movies.archived}`)
        .expect(404);
      expect(archivedRes.headers["cache-control"]).toBe("no-store");
      expect(archivedRes.body.code).toBe(ERROR_CODES.RESOURCE_NOT_FOUND);

      const missingRes = await request(app)
        .get("/api/v1/movies/00000000-0000-4000-8000-000000009999")
        .expect(404);
      expect(missingRes.body.code).toBe(ERROR_CODES.RESOURCE_NOT_FOUND);

      const malformedRes = await request(app)
        .get("/api/v1/movies/not-a-uuid")
        .expect(422);
      expect(malformedRes.body.code).toBe(ERROR_CODES.VALIDATION_ERROR);
    });
  });

  describe("B6: PUB-05 GET /api/v1/showtimes & bookable cutoff", () => {
    const b6ClusterIds = [];
    const b6RoomIds = [];
    const b6SeatMapIds = [];
    const b6VersionIds = [];
    const b6MovieIds = [];
    const b6ShowtimeIds = [];

    let primaryClusterId;
    let secondaryClusterId;
    let b6MovieId;
    let targetDate;
    let pastCutoffShowtimeId;
    let completedShowtimeId;
    let lateMorningShowtimeId;
    let lateNightShowtimeId;

    /**
     * @param {string} dateStr
     * @param {number} hour
     * @param {number} minute
     */
    function ictInstantOn(dateStr, hour, minute) {
      const [y, m, d] = dateStr.split("-").map(Number);
      return new Date(Date.UTC(y, m - 1, d, hour - 7, minute, 0, 0));
    }

    beforeAll(async () => {
      primaryClusterId = createdClusterIds[0];

      const [secondCluster] = await db("cinema_clusters")
        .insert({
          name: "Discovery B6 Secondary",
          location: "District 5",
          is_active: true,
        })
        .returning("id");
      secondaryClusterId = secondCluster.id;
      b6ClusterIds.push(secondaryClusterId);

      const [room1] = await db("screening_rooms")
        .insert({
          cinema_cluster_id: primaryClusterId,
          name: "Room B6 Primary",
          is_active: true,
        })
        .returning("id");
      const [room2] = await db("screening_rooms")
        .insert({
          cinema_cluster_id: secondaryClusterId,
          name: "Room B6 Secondary",
          is_active: true,
        })
        .returning("id");
      b6RoomIds.push(room1.id, room2.id);

      const seatMaps = await db("seat_maps")
        .insert([
          { screening_room_id: room1.id },
          { screening_room_id: room2.id },
        ])
        .returning(["id", "screening_room_id"]);
      b6SeatMapIds.push(...seatMaps.map((m) => m.id));

      const versions = await db("seat_map_versions")
        .insert(
          seatMaps.map((m) => ({
            seat_map_id: m.id,
            version_number: 1,
            is_current: true,
            created_by: adminUserId,
          })),
        )
        .returning(["id", "seat_map_id"]);
      b6VersionIds.push(...versions.map((v) => v.id));

      const versionByRoom = new Map(
        versions.map((v) => {
          const map = seatMaps.find((m) => m.id === v.seat_map_id);
          return [map.screening_room_id, v.id];
        }),
      );

      const [feature] = await db("movies")
        .insert({
          title: "B6 Schedule Feature",
          description: "Showtime filtering test movie",
          duration_minutes: 105,
          poster_url: null,
          is_active: true,
        })
        .returning("id");
      b6MovieId = feature.id;
      b6MovieIds.push(b6MovieId);

      const futureIct = new Date(
        Date.now() + 7 * 60 * 60 * 1000 + 10 * 24 * 60 * 60 * 1000,
      );
      targetDate = futureIct.toISOString().slice(0, 10);
      const nextIct = new Date(futureIct.getTime() + 24 * 60 * 60 * 1000);
      const nextDate = nextIct.toISOString().slice(0, 10);
      const now = Date.now();
      const b6IctShifted = new Date(now + 7 * 60 * 60 * 1000);
      const b6TodayStartIctMs = Date.UTC(
        b6IctShifted.getUTCFullYear(),
        b6IctShifted.getUTCMonth(),
        b6IctShifted.getUTCDate(),
        -7,
        0,
        0,
        0,
      );
      const b6PastCutoffStartMs = Math.max(b6TodayStartIctMs, now - 500);

      const rowsToInsert = [
        // 0: same-day on_sale right past cutoff -> bookable: false
        {
          movie_id: b6MovieId,
          screening_room_id: room1.id,
          seat_map_version_id: versionByRoom.get(room1.id),
          format: "2d",
          scheduled_start: new Date(b6PastCutoffStartMs),
          scheduled_end: new Date(b6PastCutoffStartMs + 2 * 60 * 60 * 1000),
          status: "on_sale",
          created_by: adminUserId,
        },
        // 1: completed -> bookable: false
        {
          movie_id: b6MovieId,
          screening_room_id: room1.id,
          seat_map_version_id: versionByRoom.get(room1.id),
          format: "2d",
          scheduled_start: ictInstantOn(targetDate, 14, 0),
          scheduled_end: ictInstantOn(targetDate, 15, 50),
          status: "completed",
          created_by: adminUserId,
        },
        // 2: targetDate late early-morning [00:00, 05:00) -> 01:15 ICT, 3d, bookable: true
        {
          movie_id: b6MovieId,
          screening_room_id: room1.id,
          seat_map_version_id: versionByRoom.get(room1.id),
          format: "3d",
          scheduled_start: ictInstantOn(targetDate, 1, 15),
          scheduled_end: ictInstantOn(targetDate, 3, 0),
          status: "on_sale",
          created_by: adminUserId,
        },
        // 3: targetDate late night [22:00, 24:00) -> 22:45 ICT, imax, bookable: true
        {
          movie_id: b6MovieId,
          screening_room_id: room1.id,
          seat_map_version_id: versionByRoom.get(room1.id),
          format: "imax",
          scheduled_start: ictInstantOn(targetDate, 22, 45),
          scheduled_end: ictInstantOn(nextDate, 0, 30),
          status: "on_sale",
          created_by: adminUserId,
        },
        // 4: secondary cluster targetDate morning -> 09:00 ICT, 2d, bookable: true
        {
          movie_id: b6MovieId,
          screening_room_id: room2.id,
          seat_map_version_id: versionByRoom.get(room2.id),
          format: "2d",
          scheduled_start: ictInstantOn(targetDate, 9, 0),
          scheduled_end: ictInstantOn(targetDate, 10, 45),
          status: "on_sale",
          created_by: adminUserId,
        },
        // 5: secondary cluster nextDate 01:15 ICT -> excluded when date=targetDate
        {
          movie_id: b6MovieId,
          screening_room_id: room2.id,
          seat_map_version_id: versionByRoom.get(room2.id),
          format: "3d",
          scheduled_start: ictInstantOn(nextDate, 1, 15),
          scheduled_end: ictInstantOn(nextDate, 3, 0),
          status: "on_sale",
          created_by: adminUserId,
        },
      ];

      const inserted = await db("showtimes")
        .insert(rowsToInsert)
        .returning("id");
      [
        pastCutoffShowtimeId,
        completedShowtimeId,
        lateMorningShowtimeId,
        lateNightShowtimeId,
      ] = inserted.map((r) => r.id);
      b6ShowtimeIds.push(...inserted.map((r) => r.id));
    });

    afterAll(async () => {
      if (b6ShowtimeIds.length > 0) {
        await db("showtimes").whereIn("id", b6ShowtimeIds).del();
      }
      if (b6VersionIds.length > 0) {
        await db("seat_map_versions").whereIn("id", b6VersionIds).del();
      }
      if (b6SeatMapIds.length > 0) {
        await db("seat_maps").whereIn("id", b6SeatMapIds).del();
      }
      if (b6RoomIds.length > 0) {
        await db("screening_rooms").whereIn("id", b6RoomIds).del();
      }
      if (b6MovieIds.length > 0) {
        await db("movies").whereIn("id", b6MovieIds).del();
      }
      if (b6ClusterIds.length > 0) {
        await db("cinema_clusters").whereIn("id", b6ClusterIds).del();
      }
    });

    it("B6: filters showtimes individually/combined (including late M-02), orders scheduledStart ASC, id ASC, and sets bookable cutoff", async () => {
      // Unfiltered for b6MovieId -> all 6 sorted chronologically
      const allForMovie = await request(app)
        .get(`/api/v1/showtimes?movieId=${b6MovieId}`)
        .expect(200);

      expect(allForMovie.headers["cache-control"]).toBe("no-store");
      expect(allForMovie.body.totalItems).toBe(6);
      expect(allForMovie.body.items[0].id).toBe(pastCutoffShowtimeId);
      expect(allForMovie.body.items[0].bookable).toBe(false);

      const completedItem = allForMovie.body.items.find(
        (s) => s.id === completedShowtimeId,
      );
      expect(completedItem?.bookable).toBe(false);

      // Verify chronological scheduledStart ASC order
      const starts = allForMovie.body.items.map((s) =>
        new Date(s.scheduledStart).getTime(),
      );
      for (let i = 1; i < starts.length; i += 1) {
        expect(starts[i]).toBeGreaterThanOrEqual(starts[i - 1]);
      }

      // Verify strict ShowtimeCard DTO allowlist
      expect(Object.keys(allForMovie.body.items[0]).sort()).toEqual([
        "bookable",
        "cinema",
        "format",
        "id",
        "movieId",
        "movieTitle",
        "roomName",
        "scheduledStart",
      ]);

      // Combined date + timeSlot=late + cinemaClusterId matches [00:00,05:00) U [22:00,24:00) ICT on targetDate only
      const lateCombined = await request(app)
        .get(
          `/api/v1/showtimes?movieId=${b6MovieId}&cinemaClusterId=${primaryClusterId}&date=${targetDate}&timeSlot=late`,
        )
        .expect(200);
      expect(lateCombined.body.totalItems).toBe(2);
      expect(lateCombined.body.items.map((s) => s.id)).toEqual([
        lateMorningShowtimeId,
        lateNightShowtimeId,
      ]);
      expect(lateCombined.body.items.every((s) => s.bookable === true)).toBe(
        true,
      );

      // Combined with format=imax narrows to 22:45 showtime only
      const lateImax = await request(app)
        .get(
          `/api/v1/showtimes?movieId=${b6MovieId}&cinemaClusterId=${primaryClusterId}&date=${targetDate}&timeSlot=late&format=imax`,
        )
        .expect(200);
      expect(lateImax.body.totalItems).toBe(1);
      expect(lateImax.body.items[0].id).toBe(lateNightShowtimeId);

      // Secondary cluster filter
      const secondaryRes = await request(app)
        .get(
          `/api/v1/showtimes?movieId=${b6MovieId}&cinemaClusterId=${secondaryClusterId}&date=${targetDate}&timeSlot=morning`,
        )
        .expect(200);
      expect(secondaryRes.body.totalItems).toBe(1);
      expect(secondaryRes.body.items[0].cinema).toEqual({
        id: secondaryClusterId,
        name: "Discovery B6 Secondary",
      });
    });

    it("B6: excludes draft and archived entities while keeping past on_sale and started showtimes visible with bookable=false", async () => {
      const noShowRes = await request(app)
        .get(`/api/v1/showtimes?movieId=${movies.noShow}`)
        .expect(200);

      // Only past on_sale (-3h) and future started (+5h) are visible; draft, archived room, archived cluster excluded
      expect(noShowRes.body.totalItems).toBe(2);
      expect(noShowRes.body.items.every((s) => s.bookable === false)).toBe(
        true,
      );

      const archivedMovieRes = await request(app)
        .get(`/api/v1/showtimes?movieId=${movies.archived}`)
        .expect(200);
      expect(archivedMovieRes.body.totalItems).toBe(0);
      expect(archivedMovieRes.body.items).toEqual([]);
    });

    it("B6: rejects malformed query parameters, unsupported sort/q, or pageSize > 100 with 422", async () => {
      for (const qs of [
        "movieId=not-a-uuid",
        "cinemaClusterId=bad",
        "date=2026-02-30",
        "format=4dx",
        "timeSlot=midnight",
        "sort=scheduledStart",
        "q=test",
        "pageSize=101",
      ]) {
        const res = await request(app)
          .get(`/api/v1/showtimes?${qs}`)
          .expect(422);
        expect(res.headers["cache-control"]).toBe("no-store");
        expect(res.body.code).toBe(ERROR_CODES.VALIDATION_ERROR);
      }
    });
  });

  describe("B7: Public access (BR-99), security (SEC-04/SEC-08) & Cache-Control: no-store (M-08)", () => {
    it("B7: allows anonymous Guest and all authenticated roles (customer, staff, manager, admin) across PUB-01..PUB-05 with strict DTO allowlists and no-store headers", async () => {
      const roles = [
        null,
        { id: "aaaa1111-1111-4111-8111-111111111111", role: ROLES.CUSTOMER },
        {
          id: "bbbb1111-1111-4111-8111-111111111111",
          role: ROLES.STAFF,
          cinemaClusterId: createdClusterIds[0],
        },
        {
          id: "cccc1111-1111-4111-8111-111111111111",
          role: ROLES.MANAGER,
          cinemaClusterId: createdClusterIds[0],
        },
        { id: adminUserId, role: ROLES.ADMIN },
      ];

      const moviesPageSchema = pageSchema(discoveryMovieSchema);
      const suggestionsListSchema = z.strictObject({
        items: z.array(suggestionSchema),
      });
      const clustersPageSchema = pageSchema(cinemaOptionSchema);
      const showtimesPageSchema = pageSchema(showtimeCardSchema);

      for (const caller of roles) {
        const headers = caller
          ? {
              Authorization: `Bearer ${await signAccessToken({
                user: {
                  id: caller.id,
                  role: caller.role,
                  cinemaClusterId: caller.cinemaClusterId ?? null,
                  sessionVersion: 1,
                },
                config,
              })}`,
            }
          : {};

        const moviesRes = await request(app)
          .get("/api/v1/movies")
          .set(headers)
          .expect(200);
        expect(moviesRes.headers["cache-control"]).toBe("no-store");
        expect(moviesPageSchema.safeParse(moviesRes.body).success).toBe(true);

        const suggestionsRes = await request(app)
          .get("/api/v1/movies/suggestions?q=Alpha")
          .set(headers)
          .expect(200);
        expect(suggestionsRes.headers["cache-control"]).toBe("no-store");
        expect(
          suggestionsListSchema.safeParse(suggestionsRes.body).success,
        ).toBe(true);

        const clustersRes = await request(app)
          .get("/api/v1/cinema-clusters")
          .set(headers)
          .expect(200);
        expect(clustersRes.headers["cache-control"]).toBe("no-store");
        expect(clustersPageSchema.safeParse(clustersRes.body).success).toBe(
          true,
        );

        const detailRes = await request(app)
          .get(`/api/v1/movies/${movies.alpha}`)
          .set(headers)
          .expect(200);
        expect(detailRes.headers["cache-control"]).toBe("no-store");
        expect(movieDetailSchema.safeParse(detailRes.body).success).toBe(true);

        const showtimesRes = await request(app)
          .get(`/api/v1/showtimes?movieId=${movies.alpha}`)
          .set(headers)
          .expect(200);
        expect(showtimesRes.headers["cache-control"]).toBe("no-store");
        expect(showtimesPageSchema.safeParse(showtimesRes.body).success).toBe(
          true,
        );
      }
    });

    it("B7: neutralizes SQL injection payloads in q and rejects disallowed sort with 422 without stack/DB error leakage (SEC-04)", async () => {
      const payloads = [
        "'; DROP TABLE movies; --",
        "Alpha' OR '1'='1",
        "%_) UNION SELECT NULL--",
      ];

      for (const payload of payloads) {
        for (const path of [
          `/api/v1/movies?q=${encodeURIComponent(payload)}`,
          `/api/v1/movies/suggestions?q=${encodeURIComponent(payload)}`,
          `/api/v1/cinema-clusters?q=${encodeURIComponent(payload)}`,
        ]) {
          const res = await request(app).get(path).expect(200);
          expect(res.headers["cache-control"]).toBe("no-store");
          expect(Array.isArray(res.body.items)).toBe(true);
        }
      }

      const badSort = await request(app)
        .get(`/api/v1/movies?sort=${encodeURIComponent("title; DROP TABLE movies")}`)
        .expect(422);
      expect(badSort.headers["cache-control"]).toBe("no-store");
      expect(badSort.body.code).toBe(ERROR_CODES.VALIDATION_ERROR);
      expect(JSON.stringify(badSort.body)).not.toMatch(/select |postgres|knex|stack/i);

      // Verify movies table remains intact after injection attempts
      const verifyAlpha = await request(app)
        .get(`/api/v1/movies/${movies.alpha}`)
        .expect(200);
      expect(verifyAlpha.body.id).toBe(movies.alpha);
    });

    it("B7: uses expected PostgreSQL indexes and Index Cond range pruning on PUB-01 and PUB-05 queries under EXPLAIN ANALYZE (PERF-01, PERF-06)", async () => {
      const explainLines = async (trx, sql, bindings = []) => {
        const res = await trx.raw(`EXPLAIN (ANALYZE, BUFFERS false) ${sql}`, bindings);
        return res.rows.map((row) => row["QUERY PLAN"]).join("\n");
      };

      const trx = await db.transaction();
      try {
        // Seed representative historical showtimes in an isolated rollback-only transaction
        const refShowtime = await trx("showtimes")
          .where({ movie_id: movies.alpha })
          .first("screening_room_id", "seat_map_version_id");
        const dayMs = 24 * 60 * 60 * 1000;
        const baseNow = Date.now();
        const historicalRows = Array.from({ length: 12 }, (_, idx) => {
          const daysAgo = idx + 2;
          const start = new Date(baseNow - daysAgo * dayMs);
          return {
            movie_id: movies.alpha,
            screening_room_id: refShowtime.screening_room_id,
            seat_map_version_id: refShowtime.seat_map_version_id,
            format: "2d",
            scheduled_start: start,
            scheduled_end: new Date(start.getTime() + 2 * 60 * 60 * 1000),
            status: idx % 2 === 0 ? "completed" : "on_sale",
            created_by: adminUserId,
          };
        });
        await trx("showtimes").insert(historicalRows);
        await trx.raw("ANALYZE showtimes");
        await trx.raw("SET LOCAL enable_seqscan = off");

        const boundaryRes = await trx.raw(
          "SELECT ((date_trunc('day', clock_timestamp() AT TIME ZONE 'Asia/Ho_Chi_Minh')) AT TIME ZONE 'Asia/Ho_Chi_Minh') AS start_of_today",
        );
        const startOfTodayIct = boundaryRes.rows[0].start_of_today;

        const ftsPlan = await explainLines(
          trx,
          `SELECT id, title FROM movies
           WHERE to_tsvector('simple', search_text) @@ to_tsquery('simple', ?)`,
          ["alpha:*"],
        );
        expect(ftsPlan).toMatch(/idx_movies_search_tsv/);

        const titleSortPlan = await explainLines(
          trx,
          `SELECT id, title FROM movies
           WHERE is_active = TRUE
           ORDER BY title ASC, id ASC
           LIMIT 20`,
        );
        expect(titleSortPlan).toMatch(/idx_movies_active_title_id/);

        const showtimeByMoviePlan = await explainLines(
          trx,
          `SELECT s.id, s.scheduled_start
           FROM showtimes s
           WHERE s.movie_id = ?::uuid
             AND s.status IN ('on_sale', 'started', 'completed')
             AND s.scheduled_start >= ?
           ORDER BY s.scheduled_start ASC, s.id ASC
           LIMIT 20`,
          [movies.alpha, startOfTodayIct],
        );
        expect(showtimeByMoviePlan).toMatch(/idx_showtimes_movie_start/);
        expect(showtimeByMoviePlan).toMatch(
          /Index Cond:[^\n]*scheduled_start\s*>=/,
        );
        expect(showtimeByMoviePlan).not.toMatch(
          /Filter:[^\n]*scheduled_start\s*>=/,
        );

        const showtimeStatusWindowPlan = await explainLines(
          trx,
          `SELECT s.id, s.scheduled_start
           FROM showtimes s
           WHERE s.status IN ('on_sale', 'started', 'completed')
             AND s.scheduled_start >= ?
           ORDER BY s.scheduled_start ASC, s.id ASC
           LIMIT 20`,
          [startOfTodayIct],
        );
        expect(showtimeStatusWindowPlan).toMatch(/idx_showtimes_status_start/);
        expect(showtimeStatusWindowPlan).toMatch(
          /Index Cond:[^\n]*scheduled_start\s*>=/,
        );
        expect(showtimeStatusWindowPlan).not.toMatch(
          /Filter:[^\n]*scheduled_start\s*>=/,
        );
      } finally {
        await trx.rollback();
      }
    });
  });

  describe("B8 (hide-past-showtimes): ICT today-onwards lower bound for PUB-05, PUB-01, and PUB-02", () => {
    const hpsClusterIds = [];
    const hpsRoomIds = [];
    const hpsSeatMapIds = [];
    const hpsVersionIds = [];
    const hpsMovieIds = [];
    const hpsShowtimeIds = [];

    let hpsClusterId;
    let hpsMovieId;
    let yesterdayOnlyMovieId;
    let yesterdayIctDate;
    let todayIctDate;
    let yesterdayLateShowtimeId;
    let yesterdayOnSaleShowtimeId;
    let todayPastOnSaleId;
    let todayStartedId;
    let todayCompletedId;
    let futureBookableId;

    function ictInstantOn(dateStr, hour, minute) {
      const [y, m, d] = dateStr.split("-").map(Number);
      return new Date(Date.UTC(y, m - 1, d, hour - 7, minute, 0, 0));
    }

    beforeAll(async () => {
      const [cluster] = await db("cinema_clusters")
        .insert({
          name: "Hide Past Showtimes Cinema",
          location: "District 7",
          is_active: true,
        })
        .returning("id");
      hpsClusterId = cluster.id;
      hpsClusterIds.push(hpsClusterId);

      const [room] = await db("screening_rooms")
        .insert({
          cinema_cluster_id: hpsClusterId,
          name: "Room HPS 01",
          is_active: true,
        })
        .returning("id");
      hpsRoomIds.push(room.id);

      const [seatMap] = await db("seat_maps")
        .insert({ screening_room_id: room.id })
        .returning("id");
      hpsSeatMapIds.push(seatMap.id);

      const [version] = await db("seat_map_versions")
        .insert({
          seat_map_id: seatMap.id,
          version_number: 1,
          is_current: true,
          created_by: adminUserId,
        })
        .returning("id");
      hpsVersionIds.push(version.id);

      const [hpsMovie] = await db("movies")
        .insert({
          title: "Midnight Boundary Feature",
          description: "Tests ICT midnight boundary across yesterday and today",
          duration_minutes: 110,
          poster_url: null,
          is_active: true,
        })
        .returning("id");
      hpsMovieId = hpsMovie.id;
      hpsMovieIds.push(hpsMovieId);

      const [yesterdayOnlyMovie] = await db("movies")
        .insert({
          title: "Yesterday Only Horizon",
          description: "Only had showtimes prior to today ICT",
          duration_minutes: 95,
          poster_url: null,
          is_active: true,
        })
        .returning("id");
      yesterdayOnlyMovieId = yesterdayOnlyMovie.id;
      hpsMovieIds.push(yesterdayOnlyMovieId);

      const todayIct = new Date(Date.now() + 7 * 60 * 60 * 1000);
      todayIctDate = todayIct.toISOString().slice(0, 10);
      const yesterdayIct = new Date(todayIct.getTime() - 24 * 60 * 60 * 1000);
      yesterdayIctDate = yesterdayIct.toISOString().slice(0, 10);
      const futureIct = new Date(todayIct.getTime() + 2 * 24 * 60 * 60 * 1000);
      const futureIctDate = futureIct.toISOString().slice(0, 10);

      const inserted = await db("showtimes")
        .insert([
          // Yesterday 14:00 ICT past on_sale (excluded by default)
          {
            movie_id: hpsMovieId,
            screening_room_id: room.id,
            seat_map_version_id: version.id,
            format: "3d",
            scheduled_start: ictInstantOn(yesterdayIctDate, 14, 0),
            scheduled_end: ictInstantOn(yesterdayIctDate, 15, 50),
            status: "on_sale",
            created_by: adminUserId,
          },
          // Yesterday 23:59 ICT completed (excluded by default)
          {
            movie_id: hpsMovieId,
            screening_room_id: room.id,
            seat_map_version_id: version.id,
            format: "2d",
            scheduled_start: ictInstantOn(yesterdayIctDate, 23, 59),
            scheduled_end: ictInstantOn(todayIctDate, 0, 0),
            status: "completed",
            created_by: adminUserId,
          },
          // Today 00:00 ICT on_sale past cutoff -> included with bookable: false
          {
            movie_id: hpsMovieId,
            screening_room_id: room.id,
            seat_map_version_id: version.id,
            format: "2d",
            scheduled_start: ictInstantOn(todayIctDate, 0, 0),
            scheduled_end: ictInstantOn(todayIctDate, 0, 1),
            status: "on_sale",
            created_by: adminUserId,
          },
          // Today 00:01 ICT started -> included with bookable: false
          {
            movie_id: hpsMovieId,
            screening_room_id: room.id,
            seat_map_version_id: version.id,
            format: "2d",
            scheduled_start: ictInstantOn(todayIctDate, 0, 1),
            scheduled_end: ictInstantOn(todayIctDate, 0, 2),
            status: "started",
            created_by: adminUserId,
          },
          // Today 00:02 ICT completed -> included with bookable: false
          {
            movie_id: hpsMovieId,
            screening_room_id: room.id,
            seat_map_version_id: version.id,
            format: "2d",
            scheduled_start: ictInstantOn(todayIctDate, 0, 2),
            scheduled_end: ictInstantOn(todayIctDate, 1, 50),
            status: "completed",
            created_by: adminUserId,
          },
          // Future +2d 19:00 ICT on_sale -> included with bookable: true
          {
            movie_id: hpsMovieId,
            screening_room_id: room.id,
            seat_map_version_id: version.id,
            format: "imax",
            scheduled_start: ictInstantOn(futureIctDate, 19, 0),
            scheduled_end: ictInstantOn(futureIctDate, 21, 0),
            status: "on_sale",
            created_by: adminUserId,
          },
          // Yesterday-only movie showing (18:00 ICT yesterday)
          {
            movie_id: yesterdayOnlyMovieId,
            screening_room_id: room.id,
            seat_map_version_id: version.id,
            format: "3d",
            scheduled_start: ictInstantOn(yesterdayIctDate, 18, 0),
            scheduled_end: ictInstantOn(yesterdayIctDate, 19, 45),
            status: "on_sale",
            created_by: adminUserId,
          },
        ])
        .returning("id");

      [
        yesterdayOnSaleShowtimeId,
        yesterdayLateShowtimeId,
        todayPastOnSaleId,
        todayStartedId,
        todayCompletedId,
        futureBookableId,
      ] = inserted.map((r) => r.id);
      hpsShowtimeIds.push(...inserted.map((r) => r.id));
    });

    afterAll(async () => {
      if (hpsShowtimeIds.length > 0) {
        await db("showtimes").whereIn("id", hpsShowtimeIds).del();
      }
      if (hpsVersionIds.length > 0) {
        await db("seat_map_versions").whereIn("id", hpsVersionIds).del();
      }
      if (hpsSeatMapIds.length > 0) {
        await db("seat_maps").whereIn("id", hpsSeatMapIds).del();
      }
      if (hpsRoomIds.length > 0) {
        await db("screening_rooms").whereIn("id", hpsRoomIds).del();
      }
      if (hpsMovieIds.length > 0) {
        await db("movies").whereIn("id", hpsMovieIds).del();
      }
      if (hpsClusterIds.length > 0) {
        await db("cinema_clusters").whereIn("id", hpsClusterIds).del();
      }
    });

    it("B8: default PUB-05 excludes yesterday ICT showtimes (23:59) while preserving same-day (>= 00:00 ICT) bookable=false showtimes and explicit date queries", async () => {
      const defaultRes = await request(app)
        .get(`/api/v1/showtimes?movieId=${hpsMovieId}`)
        .expect(200);

      const returnedIds = defaultRes.body.items.map((s) => s.id);
      expect(returnedIds).not.toContain(yesterdayOnSaleShowtimeId);
      expect(returnedIds).not.toContain(yesterdayLateShowtimeId);
      expect(returnedIds).toEqual([
        todayPastOnSaleId,
        todayStartedId,
        todayCompletedId,
        futureBookableId,
      ]);
      expect(defaultRes.body.items[0].bookable).toBe(false);
      expect(defaultRes.body.items[1].bookable).toBe(false);
      expect(defaultRes.body.items[2].bookable).toBe(false);
      expect(defaultRes.body.items[3].bookable).toBe(true);

      // Explicit date query preserves yesterday lookup contract
      const explicitYesterdayRes = await request(app)
        .get(
          `/api/v1/showtimes?movieId=${hpsMovieId}&date=${yesterdayIctDate}`,
        )
        .expect(200);
      expect(explicitYesterdayRes.body.items.map((s) => s.id)).toEqual([
        yesterdayOnSaleShowtimeId,
        yesterdayLateShowtimeId,
      ]);
      expect(
        explicitYesterdayRes.body.items.every((s) => s.bookable === false),
      ).toBe(true);
    });

    it("B8: filtered PUB-01 and PUB-02 without date exclude movies with only past-day showtimes while unfiltered PUB-01 keeps M-01 empty-schedule behavior", async () => {
      for (const query of [
        `cinemaClusterId=${hpsClusterId}&q=${encodeURIComponent("Yesterday Only Horizon")}`,
        `format=3d&q=${encodeURIComponent("Yesterday Only Horizon")}`,
        `timeSlot=evening&q=${encodeURIComponent("Yesterday Only Horizon")}`,
      ]) {
        const res = await request(app).get(`/api/v1/movies?${query}`).expect(200);
        expect(res.body.totalItems).toBe(0);
        expect(res.body.items).toEqual([]);
      }

      // Unfiltered PUB-01 preserves active movie with upcomingShowtimes: [] (M-01)
      const unfiltered = await request(app)
        .get(`/api/v1/movies?q=${encodeURIComponent("Yesterday Only Horizon")}`)
        .expect(200);
      expect(unfiltered.body.totalItems).toBe(1);
      expect(unfiltered.body.items[0].id).toBe(yesterdayOnlyMovieId);
      expect(unfiltered.body.items[0].upcomingShowtimes).toEqual([]);

      // Filtered PUB-02 without date excludes yesterday-only movie
      const suggestions = await request(app)
        .get(
          `/api/v1/movies/suggestions?q=${encodeURIComponent("Yesterday Only")}&cinemaClusterId=${hpsClusterId}`,
        )
        .expect(200);
      expect(suggestions.body.items).toEqual([]);
    });
  });
});
