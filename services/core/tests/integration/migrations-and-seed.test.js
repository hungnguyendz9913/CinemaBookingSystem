import knex from "knex";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createKnexConfig } from "../../knexfile.js";
import { DEMO_CLUSTERS, seed } from "../../src/db/seeds/01_roles_and_demo_users.js";
import {
  DEMO_GENRES,
  DEMO_MOVIES,
  seed as seedCatalog,
} from "../../src/db/seeds/02_catalog.js";
import {
  DEMO_CONCESSION_COMBOS,
  DEMO_HOLIDAY_DATES,
  DEMO_PRICE_TABLES,
  seed as seedPricingAndCombos,
} from "../../src/db/seeds/03_pricing_and_combos.js";

describe("Core DB migrations, seed idempotency & schema constraints", () => {
  /** @type {import("knex").Knex} */
  let db;

  beforeAll(async () => {
    db = knex(createKnexConfig(process.env.CORE_DATABASE_URL));
    await db.migrate.latest();
  });

  afterAll(async () => {
    await db.destroy();
  });

  it("enforces PostgreSQL statement_timeout = 5s on pooled connections", async () => {
    const result = await db.raw("SHOW statement_timeout");
    expect(result.rows[0].statement_timeout).toBe("5s");
  });

  it("creates all required auth, cluster, and outbox tables with exact cinema_clusters columns", async () => {
    const tables = await db("information_schema.tables")
      .select("table_name")
      .where({ table_schema: "public" });
    const names = tables.map((r) => r.table_name);
    expect(names).toEqual(
      expect.arrayContaining([
        "roles",
        "cinema_clusters",
        "users",
        "account_tokens",
        "refresh_tokens",
        "core_outbox_events",
        "genres",
        "movies",
        "movie_genres",
        "showtimes",
        "price_tables",
        "holiday_dates",
        "concession_combos",
      ]),
    );

    const clusterCols = await db("information_schema.columns")
      .select("column_name")
      .where({ table_schema: "public", table_name: "cinema_clusters" });
    expect(clusterCols.map((c) => c.column_name).sort()).toEqual([
      "created_at",
      "id",
      "is_active",
      "location",
      "name",
      "updated_at",
    ]);
  });

  it("runs seed twice consecutively with DEMO_SEED_ENABLED=true without duplicates", async () => {
    const prev = process.env.DEMO_SEED_ENABLED;
    process.env.DEMO_SEED_ENABLED = "true";
    try {
      await seed(db);
      await seed(db);

      const roles = await db("roles").select("code").orderBy("code");
      expect(roles.map((r) => r.code)).toEqual([
        "admin",
        "customer",
        "manager",
        "staff",
      ]);

      const clusters = await db("cinema_clusters").select("id");
      expect(clusters).toHaveLength(2);

      const users = await db("users")
        .whereIn("email", [
          "customer@cinema.local",
          "staff.q1@cinema.local",
          "manager.q1@cinema.local",
          "admin@cinema.local",
        ])
        .select("email", "role_code", "cinema_cluster_id");
      expect(users).toHaveLength(4);
    } finally {
      if (prev === undefined) delete process.env.DEMO_SEED_ENABLED;
      else process.env.DEMO_SEED_ENABLED = prev;
    }
  });

  it("enforces CHECK and FK constraints on users, account_tokens, and core_outbox_events", async () => {
    // staff with NULL cinema_cluster_id -> chk_users_cluster_scope
    await expect(
      db("users").insert({
        email: "bad.staff@cinema.local",
        full_name: "Bad Staff",
        role_code: "staff",
        cinema_cluster_id: null,
      }),
    ).rejects.toThrow(/chk_users_cluster_scope/);

    // customer with non-null cinema_cluster_id -> chk_users_cluster_scope
    await expect(
      db("users").insert({
        email: "bad.customer@cinema.local",
        full_name: "Bad Customer",
        role_code: "customer",
        cinema_cluster_id: DEMO_CLUSTERS[0].id,
      }),
    ).rejects.toThrow(/chk_users_cluster_scope/);

    // verified staff without password_hash -> chk_users_ops_password
    await expect(
      db("users").insert({
        email: "nopass.staff@cinema.local",
        full_name: "No Pass Staff",
        role_code: "staff",
        cinema_cluster_id: DEMO_CLUSTERS[0].id,
        email_verified_at: new Date(),
        password_hash: null,
      }),
    ).rejects.toThrow(/chk_users_ops_password/);

    // invalid role FK
    await expect(
      db("users").insert({
        email: "bad.role@cinema.local",
        full_name: "Bad Role",
        role_code: "superadmin",
      }),
    ).rejects.toThrow(/foreign key|chk_users_cluster_scope/);

    // password_reset token missing issued_session_version
    const [customer] = await db("users")
      .where({ email: "customer@cinema.local" })
      .select("id");
    await expect(
      db("account_tokens").insert({
        user_id: customer.id,
        token_type: "password_reset",
        token_hash: "reset-hash-missing-version",
        expires_at: new Date(Date.now() + 60_000),
      }),
    ).rejects.toThrow(/chk_account_tokens_reset_binding/);

    // invalid outbox status
    await expect(
      db("core_outbox_events").insert({
        operation_id: "33333333-3333-4333-8333-333333333333",
        target_service: "notification",
        event_type: "email_verification.requested",
        aggregate_id: customer.id,
        payload: {},
        request_id: "req-1",
        status: "unknown_status",
      }),
    ).rejects.toThrow(/chk_core_outbox_status/);
  });

  it("enforces catalog constraints (uq_genres_lower_name M-03, duration > 0, ON DELETE RESTRICT M-02) and idempotent 02_catalog seed", async () => {
    const prev = process.env.DEMO_SEED_ENABLED;
    process.env.DEMO_SEED_ENABLED = "true";
    try {
      await seedCatalog(db);
      await seedCatalog(db);

      const genres = await db("genres").select("id", "name").orderBy("name");
      expect(genres.length).toBeGreaterThanOrEqual(DEMO_GENRES.length);

      const movies = await db("movies").select("id", "title");
      expect(movies.length).toBeGreaterThanOrEqual(DEMO_MOVIES.length);
    } finally {
      if (prev === undefined) delete process.env.DEMO_SEED_ENABLED;
      else process.env.DEMO_SEED_ENABLED = prev;
    }

    const [drama] = await db("genres")
      .insert({ name: "TestCaseDrama" })
      .returning(["id", "name"]);
    expect(drama.name).toBe("TestCaseDrama");

    // M-03: case-insensitive duplicate blocked by uq_genres_lower_name
    await expect(
      db("genres").insert({ name: "testcasedrama" }),
    ).rejects.toThrow(/uq_genres_lower_name/);

    // duration_minutes > 0 check
    await expect(
      db("movies").insert({
        title: "Invalid Duration",
        description: "Desc",
        duration_minutes: 0,
      }),
    ).rejects.toThrow(/chk_movies_duration_positive/);

    // M-02: ON DELETE RESTRICT on both movies and genres referenced by movie_genres
    const [movie] = await db("movies")
      .insert({
        title: "Restrict Check Movie",
        description: "Desc",
        duration_minutes: 100,
      })
      .returning(["id"]);
    await db("movie_genres").insert({ movie_id: movie.id, genre_id: drama.id });

    await expect(db("movies").where({ id: movie.id }).del()).rejects.toThrow(
      /fk_movie_genres_movie/,
    );
    await expect(db("genres").where({ id: drama.id }).del()).rejects.toThrow(
      /fk_movie_genres_genre/,
    );
  });

  it("creates screening_rooms, seat_maps, seat_map_versions, and showtimes with DB-REV-02 constraints, ON DELETE RESTRICT, and clean down rollback", async () => {
    const tables = await db("information_schema.tables")
      .select("table_name")
      .where({ table_schema: "public" })
      .whereIn("table_name", [
        "screening_rooms",
        "seat_maps",
        "seat_map_versions",
        "showtimes",
      ]);
    expect(tables.map((r) => r.table_name).sort()).toEqual([
      "screening_rooms",
      "seat_map_versions",
      "seat_maps",
      "showtimes",
    ]);

    const prevSeed = process.env.DEMO_SEED_ENABLED;
    process.env.DEMO_SEED_ENABLED = "true";
    try {
      await seed(db);
    } finally {
      if (prevSeed === undefined) delete process.env.DEMO_SEED_ENABLED;
      else process.env.DEMO_SEED_ENABLED = prevSeed;
    }

    const [adminUser] = await db("users")
      .where({ email: "admin@cinema.local" })
      .select("id");

    /** @type {string | undefined} */
    let createdRoomId;
    /** @type {string | undefined} */
    let createdSeatMapId;
    /** @type {string | undefined} */
    let createdMovieId;

    try {
      const [room] = await db("screening_rooms")
        .insert({
          cinema_cluster_id: DEMO_CLUSTERS[0].id,
          name: "Migration Room 01",
        })
        .returning(["id"]);
      createdRoomId = room.id;

      await expect(
        db("screening_rooms").insert({
          cinema_cluster_id: DEMO_CLUSTERS[0].id,
          name: "Migration Room 01",
        }),
      ).rejects.toThrow(/uq_screening_rooms_cluster_name/);

      const [seatMap] = await db("seat_maps")
        .insert({ screening_room_id: room.id })
        .returning(["id"]);
      createdSeatMapId = seatMap.id;

      await expect(
        db("seat_maps").insert({ screening_room_id: room.id }),
      ).rejects.toThrow(/seat_maps_screening_room_id_key|unique/i);

      const [v1] = await db("seat_map_versions")
        .insert({
          seat_map_id: seatMap.id,
          version_number: 1,
          is_current: true,
          created_by: adminUser.id,
        })
        .returning(["id"]);

      // Multiple historical (is_current = false) versions allowed, second is_current = true rejected
      await db("seat_map_versions").insert({
        seat_map_id: seatMap.id,
        version_number: 2,
        is_current: false,
        created_by: adminUser.id,
      });

      await expect(
        db("seat_map_versions").insert({
          seat_map_id: seatMap.id,
          version_number: 3,
          is_current: true,
          created_by: adminUser.id,
        }),
      ).rejects.toThrow(/uq_seat_map_current_version/);

      const [movie] = await db("movies")
        .insert({
          title: "Showtime FK Movie",
          description: "For migration constraint test",
          duration_minutes: 120,
        })
        .returning(["id"]);
      createdMovieId = movie.id;

      await expect(
        db("showtimes").insert({
          movie_id: movie.id,
          screening_room_id: room.id,
          seat_map_version_id: v1.id,
          format: "4dx",
          scheduled_start: new Date("2026-12-20T10:00:00Z"),
          scheduled_end: new Date("2026-12-20T12:00:00Z"),
          status: "draft",
          created_by: adminUser.id,
        }),
      ).rejects.toThrow(/chk_showtimes_format/);

      await expect(
        db("showtimes").insert({
          movie_id: movie.id,
          screening_room_id: room.id,
          seat_map_version_id: v1.id,
          format: "2d",
          scheduled_start: new Date("2026-12-20T10:00:00Z"),
          scheduled_end: new Date("2026-12-20T12:00:00Z"),
          status: "cancelled",
          created_by: adminUser.id,
        }),
      ).rejects.toThrow(/chk_showtimes_status/);

      await expect(
        db("showtimes").insert({
          movie_id: movie.id,
          screening_room_id: room.id,
          seat_map_version_id: v1.id,
          format: "2d",
          scheduled_start: new Date("2026-12-20T12:00:00Z"),
          scheduled_end: new Date("2026-12-20T12:00:00Z"),
          status: "draft",
          created_by: adminUser.id,
        }),
      ).rejects.toThrow(/chk_showtimes_end_after_start/);

      await db("showtimes").insert({
        movie_id: movie.id,
        screening_room_id: room.id,
        seat_map_version_id: v1.id,
        format: "2d",
        scheduled_start: new Date("2026-12-20T10:00:00Z"),
        scheduled_end: new Date("2026-12-20T12:00:00Z"),
        status: "draft",
        created_by: adminUser.id,
      });

      // Overlapping [11:30, 13:30) in same room rejected by excl_showtimes_room_overlap
      await expect(
        db("showtimes").insert({
          movie_id: movie.id,
          screening_room_id: room.id,
          seat_map_version_id: v1.id,
          format: "3d",
          scheduled_start: new Date("2026-12-20T11:30:00Z"),
          scheduled_end: new Date("2026-12-20T13:30:00Z"),
          status: "draft",
          created_by: adminUser.id,
        }),
      ).rejects.toThrow(/excl_showtimes_room_overlap/);

      // Adjacent [12:00, 14:00) allowed because tstzrange uses '[)'
      await db("showtimes").insert({
        movie_id: movie.id,
        screening_room_id: room.id,
        seat_map_version_id: v1.id,
        format: "imax",
        scheduled_start: new Date("2026-12-20T12:00:00Z"),
        scheduled_end: new Date("2026-12-20T14:00:00Z"),
        status: "draft",
        created_by: adminUser.id,
      });

      // ON DELETE RESTRICT on showtimes.movie_id
      await expect(db("movies").where({ id: movie.id }).del()).rejects.toThrow(
        /fk_showtimes_movie|showtimes_movie_id_foreign|foreign key/i,
      );
    } finally {
      if (createdRoomId) {
        await db("showtimes").where({ screening_room_id: createdRoomId }).del();
      }
      if (createdSeatMapId) {
        await db("seat_map_versions")
          .where({ seat_map_id: createdSeatMapId })
          .del();
        await db("seat_maps").where({ id: createdSeatMapId }).del();
      }
      if (createdRoomId) {
        await db("screening_rooms").where({ id: createdRoomId }).del();
      }
      if (createdMovieId) {
        await db("movies").where({ id: createdMovieId }).del();
      }
    }

    // Verify clean down(knex) rollback for 202612190004_create_showtimes.js and restore via migrate.latest()
    try {
      await db.migrate.down({ name: "202612190006_create_showtime_transition_replays.js" });
      await db.migrate.down({ name: "202612190005_create_showtime_booking_tables.js" });
      await db.migrate.down({
        name: "202612190004_create_showtimes.js",
      });
      const showtimesExists = await db.schema.hasTable("showtimes");
      expect(showtimesExists).toBe(false);
      // Venue tables owned by #32 (202612170005-0006) remain intact
      expect(await db.schema.hasTable("screening_rooms")).toBe(true);
      expect(await db.schema.hasTable("seat_maps")).toBe(true);
      expect(await db.schema.hasTable("seat_map_versions")).toBe(true);
    } finally {
      await db.migrate.latest();
    }

    expect(await db.schema.hasTable("showtimes")).toBe(true);
  });

  it("seeds pricing tables, holidays, and concession combos idempotently without overwriting edited demo records and enforces CHECK constraints", async () => {
    const prev = process.env.DEMO_SEED_ENABLED;
    process.env.DEMO_SEED_ENABLED = "true";
    const samplePriceTableId = DEMO_PRICE_TABLES[0].id;
    const sampleComboId = DEMO_CONCESSION_COMBOS[0].id;
    const sampleHolidayDate = DEMO_HOLIDAY_DATES[0].holiday_date;
    try {
      await seed(db);
      await seedPricingAndCombos(db);

      // Simulate Admin editing seeded demo rows before a container restart / seed rerun.
      await db("price_tables").where({ id: samplePriceTableId }).update({
        name: "Giá tiêu chuẩn đã chỉnh",
        regular_price_vnd: 88000,
        priority: 7,
      });
      await db("concession_combos").where({ id: sampleComboId }).update({
        name: "Combo Solo đã chỉnh",
        unit_price_vnd: 79000,
        is_active: false,
      });
      await db("holiday_dates")
        .where({ holiday_date: sampleHolidayDate })
        .update({
          name: "Tết Dương lịch đã chỉnh",
          is_active: false,
        });

      await seedPricingAndCombos(db);

      const priceTables = await db("price_tables").select("id");
      expect(priceTables.length).toBeGreaterThanOrEqual(5);

      const holidays = await db("holiday_dates").select("holiday_date");
      expect(holidays.length).toBeGreaterThanOrEqual(5);

      const combos = await db("concession_combos").select("id");
      expect(combos.length).toBeGreaterThanOrEqual(5);

      const editedPriceTable = await db("price_tables")
        .where({ id: samplePriceTableId })
        .first("name", "regular_price_vnd", "priority");
      expect(editedPriceTable).toEqual({
        name: "Giá tiêu chuẩn đã chỉnh",
        regular_price_vnd: 88000,
        priority: 7,
      });

      const editedCombo = await db("concession_combos")
        .where({ id: sampleComboId })
        .first("name", "unit_price_vnd", "is_active");
      expect(editedCombo).toEqual({
        name: "Combo Solo đã chỉnh",
        unit_price_vnd: 79000,
        is_active: false,
      });

      const editedHoliday = await db("holiday_dates")
        .where({ holiday_date: sampleHolidayDate })
        .first("name", "is_active");
      expect(editedHoliday).toEqual({
        name: "Tết Dương lịch đã chỉnh",
        is_active: false,
      });
    } finally {
      await db("price_tables").where({ id: samplePriceTableId }).del();
      await db("concession_combos").where({ id: sampleComboId }).del();
      await db("holiday_dates")
        .where({ holiday_date: sampleHolidayDate })
        .del();
      await seedPricingAndCombos(db);
      if (prev === undefined) delete process.env.DEMO_SEED_ENABLED;
      else process.env.DEMO_SEED_ENABLED = prev;
    }

    await expect(
      db("price_tables").insert({
        name: "Invalid negative price",
        regular_price_vnd: -100,
        vip_price_vnd: 100000,
        couple_price_vnd: 180000,
        priority: 0,
      }),
    ).rejects.toThrow(/chk_price_tables_regular_price/);

    await expect(
      db("price_tables").insert({
        name: "Invalid date range",
        regular_price_vnd: 80000,
        vip_price_vnd: 100000,
        couple_price_vnd: 180000,
        priority: 0,
        valid_from: "2026-12-31",
        valid_to: "2026-12-01",
      }),
    ).rejects.toThrow(/chk_price_tables_valid_dates/);

    await expect(
      db("concession_combos").insert({
        name: "Invalid negative combo",
        unit_price_vnd: -50,
      }),
    ).rejects.toThrow(/chk_concession_combos_unit_price/);
  });
});
