import { generateKeyPairSync, randomUUID } from "node:crypto";
import knex from "knex";
import request from "supertest";
import { createApp } from "../../src/app.js";
import { parseEnv } from "../../src/config/env.js";
import { createLogger } from "../../src/config/logger.js";
import { signAccessToken } from "../../src/services/access-token.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createKnexConfig } from "../../knexfile.js";
import { createShowtimeRepository } from "../../src/repositories/showtime-repository.js";

const showtimeMigration = "202612190004_create_showtimes.js";
const schema = `showtime_migration_${randomUUID().replaceAll("-", "")}`;
const config = createKnexConfig(process.env.CORE_DATABASE_URL);

describe("Showtime scheduling against the venue and catalog migrations", () => {
  /** @type {import("knex").Knex} */
  let db;
  /** @type {Record<string, string>} */
  let references;
  /** @type {string} */
  let secondRoom;
  const clusterId = randomUUID();

  beforeAll(async () => {
    db = knex({ ...config, searchPath: [schema, "public"] });
    await db.schema.createSchema(schema);
    await db.migrate.latest();

    references = {
      movie_id: randomUUID(),
      screening_room_id: randomUUID(),
      seat_map_version_id: randomUUID(),
      created_by: randomUUID(),
    };
    secondRoom = randomUUID();
    await db("roles").insert({ code: "admin", name: "Admin" });
    await db("users").insert({
      id: references.created_by,
      email: "migration@example.test",
      full_name: "Migration Test",
      role_code: "admin",
    });
    await db("cinema_clusters").insert({
      id: clusterId,
      name: "Cinema",
      location: "Test",
    });
    await db("movies").insert({
      id: references.movie_id,
      title: "Movie",
      description: "Scheduling test movie",
      duration_minutes: 105,
      is_active: true,
    });
    await db("screening_rooms").insert([
      {
        id: references.screening_room_id,
        cinema_cluster_id: clusterId,
        name: "Room 1",
        is_active: true,
      },
      {
        id: secondRoom,
        cinema_cluster_id: clusterId,
        name: "Room 2",
        is_active: true,
      },
    ]);
    await publishLayout(
      references.screening_room_id,
      references.seat_map_version_id,
    );
  });

  afterAll(async () => {
    if (db) {
      try {
        await db.schema.dropSchemaIfExists(schema, true);
      } finally {
        await db.destroy();
      }
    }
  });

  /** @param {string} roomId @param {string} versionId */
  async function publishLayout(roomId, versionId) {
    const mapId = randomUUID();
    const seatId = randomUUID();
    await db("seat_maps").insert({ id: mapId, screening_room_id: roomId });
    await db("seat_map_versions").insert({
      id: versionId,
      seat_map_id: mapId,
      version_number: 1,
      is_current: true,
    });
    await db("seats").insert({
      id: seatId,
      seat_map_version_id: versionId,
      row_label: "A",
      seat_number: 1,
      seat_label: "A1",
      segment_index: 0,
      segment_order: 0,
      grid_x: 0,
      grid_y: 0,
      seat_type: "regular",
    });
    return seatId;
  }

  /**
   * @param {string} start
   * @param {string} end
   * @param {Record<string, string | number>} [overrides]
   */
  function showtime(start, end, overrides = {}) {
    return {
      ...references,
      scheduled_start: `2026-12-20T${start}:00Z`,
      scheduled_end: `2026-12-20T${end}:00Z`,
      format: "2d",
      ...overrides,
    };
  }

  it("migrates the shared booking, reservation, and seat tables", async () => {
    for (const table of [
      "bookings",
      "seat_reservations",
      "showtime_seats",
      "seat_reservation_items",
      "seat_selections",
      "seat_selection_items",
    ]) {
      expect(await db.schema.hasTable(table), table).toBe(true);
    }
  });

  it("creates showtimes with draft status and initial seat version", async () => {
    expect(await db.schema.hasTable("showtimes")).toBe(true);
    const [row] = await db("showtimes")
      .insert(showtime("08:00", "09:00"))
      .returning("*");
    expect(row).toMatchObject({ status: "draft", seat_version: "0" });
  });

  it.each([
    "movie_id",
    "screening_room_id",
    "seat_map_version_id",
    "created_by",
  ])("rejects an unknown %s reference", async (column) => {
    await expect(
      db("showtimes").insert(
        showtime("10:00", "11:00", { [column]: randomUUID() }),
      ),
    ).rejects.toMatchObject({ code: "23503" });
  });

  it("accepts adjacent intervals and another room but rejects same-room overlaps", async () => {
    await db("showtimes").insert([
      showtime("12:00", "13:00"),
      showtime("13:00", "14:00"),
      showtime("12:30", "13:30", { screening_room_id: secondRoom }),
    ]);
    await expect(
      db("showtimes").insert(showtime("12:30", "13:30")),
    ).rejects.toMatchObject({
      code: "23P01",
      constraint: "excl_showtimes_room_overlap",
    });
  });

  it("allows only one concurrent writer for an overlapping room interval", async () => {
    const outcomes = await Promise.allSettled([
      db("showtimes").insert(showtime("15:00", "16:00")),
      db("showtimes").insert(showtime("15:30", "16:30")),
    ]);
    expect(
      outcomes.filter((outcome) => outcome.status === "fulfilled"),
    ).toHaveLength(1);
    expect(
      outcomes.find((outcome) => outcome.status === "rejected"),
    ).toMatchObject({
      reason: { code: "23P01" },
    });
  });

  it.each([
    { format: "4d" },
    { status: "cancelled" },
    { seat_version: -1 },
    { scheduled_end: "2026-12-20T17:00:00Z" },
  ])("rejects invalid values %j", async (overrides) => {
    await expect(
      db("showtimes").insert(showtime("17:00", "18:00", overrides)),
    ).rejects.toMatchObject({ code: "23514" });
  });

  function draftInput() {
    return {
      movieId: references.movie_id,
      roomId: references.screening_room_id,
      scheduledStart: "2026-12-21T00:00:00Z",
      format: "2d",
    };
  }

  it("creates and reads a scoped draft using the current layout and movie duration", async () => {
    const repository = createShowtimeRepository(db);
    const created = await repository.createDraft(
      draftInput(),
      references.created_by,
      clusterId,
    );
    expect(created).toMatchObject({
      status: "draft",
      scheduledStart: "2026-12-21T00:00:00.000Z",
      scheduledEnd: "2026-12-21T01:45:00.000Z",
      cinema: { id: clusterId },
      room: { id: references.screening_room_id },
    });
    const saved = await db("showtimes").where({ id: created.id }).first();
    expect(saved.seat_map_version_id).toBe(references.seat_map_version_id);
    const seats = await db("showtime_seats").where({ showtime_id: created.id });
    const layoutSeats = await db("seats").where({
      seat_map_version_id: references.seat_map_version_id,
    });
    expect(seats).toEqual([
      expect.objectContaining({
        showtime_id: created.id,
        seat_id: layoutSeats[0].id,
        status: "available",
      }),
    ]);
    expect(await repository.findSummary(created.id, clusterId)).toEqual(
      created,
    );
    expect(await repository.findSummary(created.id, randomUUID())).toBeNull();
  });

  it("rejects overlapping drafts through the repository with the contract error", async () => {
    const repository = createShowtimeRepository(db);
    const input = { ...draftInput(), scheduledStart: "2026-12-21T03:00:00Z" };
    await repository.createDraft(input, references.created_by, clusterId);
    await expect(
      repository.createDraft(input, references.created_by, clusterId),
    ).rejects.toMatchObject({ code: "SHOWTIME_OVERLAP", statusCode: 409 });
  });

  it("does not let a Manager schedule rooms from a foreign cluster", async () => {
    const repository = createShowtimeRepository(db);
    await expect(
      repository.createDraft(draftInput(), references.created_by, randomUUID()),
    ).rejects.toMatchObject({ code: "RESOURCE_NOT_FOUND", statusCode: 404 });
  });

  it("rejects a room without a usable layout", async () => {
    const repository = createShowtimeRepository(db);
    await expect(
      repository.createDraft(
        { ...draftInput(), roomId: secondRoom },
        references.created_by,
        clusterId,
      ),
    ).rejects.toMatchObject({ code: "CONFLICT", statusCode: 409 });
  });

  it("rejects an archived movie within the allowed cluster", async () => {
    const repository = createShowtimeRepository(db);
    const movieId = randomUUID();
    await db("movies").insert({
      id: movieId,
      title: "Archived",
      description: "Archived scheduling test movie",
      duration_minutes: 105,
      is_active: false,
    });
    await expect(
      repository.createDraft(
        { ...draftInput(), movieId },
        references.created_by,
        clusterId,
      ),
    ).rejects.toMatchObject({ code: "CONFLICT", statusCode: 409 });
  });

  it("rolls back draft creation when per-showtime seats cannot be initialized", async () => {
    await db.raw(
      "ALTER TABLE showtime_seats ADD CONSTRAINT force_seat_failure CHECK (false) NOT VALID",
    );
    try {
      const repository = createShowtimeRepository(db);
      const scheduledStart = "2026-12-21T05:00:00Z";
      await expect(
        repository.createDraft(
          { ...draftInput(), scheduledStart },
          references.created_by,
          clusterId,
        ),
      ).rejects.toMatchObject({ code: "23514" });
      expect(
        await db("showtimes")
          .where({ scheduled_start: scheduledStart })
          .first(),
      ).toBeUndefined();
    } finally {
      await db.raw(
        "ALTER TABLE showtime_seats DROP CONSTRAINT force_seat_failure",
      );
    }
  });

  describe("schedule drafts", () => {
    describe("operations HTTP routes", () => {
      const tokens = new Map();
      /** @type {import("express").Express} */
      let app;
      const base = "/api/v1/operations/showtimes";

      beforeAll(async () => {
        const config = parseEnv({
          NODE_ENV: "test",
          CORE_DATABASE_URL: process.env.CORE_DATABASE_URL,
          APP_ORIGIN: "http://localhost:3000",
          CORS_ALLOWED_ORIGINS: "http://localhost:3000",
          JWT_ACCESS_SECRET: "1".repeat(48),
          REFRESH_TOKEN_PEPPER: "2".repeat(48),
          RATE_LIMIT_HMAC_KEY: "3".repeat(48),
          OUTBOX_ENCRYPTION_KEY: `k1:${"ab".repeat(32)}`,
          S2S_ED25519_PRIVATE_KEY: generateKeyPairSync("ed25519")
            .privateKey.export({ type: "pkcs8", format: "der" })
            .toString("base64"),
          NOTIFICATION_SERVICE_URL: "http://notification:4002",
          NOTIFICATION_S2S_API_KEY: "4".repeat(32),
        });
        const foreignCluster = randomUUID();
        await db("cinema_clusters").insert({
          id: foreignCluster,
          name: "Foreign operations cinema",
          location: "Test",
        });
        await db("roles").insert([
          { code: "manager", name: "Manager" },
          { code: "staff", name: "Staff" },
        ]);
        const accounts = [
          ["manager", "manager", clusterId],
          ["staff", "staff", clusterId],
          ["foreign", "manager", foreignCluster],
        ];
        for (const [name, role, cinema] of accounts) {
          const [user] = await db("users")
            .insert({
              email: `${name}-showtime@example.test`,
              full_name: name,
              role_code: role,
              cinema_cluster_id: cinema,
              email_verified_at: db.fn.now(),
              password_hash: "fixture-password-hash",
            })
            .returning("*");
          tokens.set(name, await signAccessToken({ config, user }));
        }
        app = createApp({
          config,
          db,
          logger: createLogger({ level: "silent" }),
        });
      });

      function as(role, method, path = base) {
        const client = request(app);
        return client[method](path).set(
          "Authorization",
          "Bearer " + tokens.get(role),
        );
      }

      function schedule(hours) {
        return {
          ...draftInput(),
          scheduledStart: new Date(
            Date.now() + (hours < 0 ? hours : hours + 720) * 3_600_000,
          ).toISOString(),
        };
      }

      it("creates and reads a draft, keeping Staff read-only and Manager scoped", async () => {
        const input = schedule(100);
        await as("staff", "post").send(input).expect(403);
        await as("foreign", "post").send(input).expect(404);
        await as("manager", "post")
          .send({ ...input, scheduledStart: "2027-06-20T19:30" })
          .expect(422);
        await as("manager", "get", `${base}/invalid-id`).expect(422);
        const { body: draft } = await as("manager", "post")
          .send(input)
          .expect(201);
        expect(draft).toMatchObject({
          status: "draft",
          canEdit: true,
          allowedActions: ["open_sales"],
          blocks: [],
        });
        expect(
          await db("showtime_seats").where({ showtime_id: draft.id }),
        ).toHaveLength(1);
        const path = `${base}/${draft.id}`;
        const staff = await as("staff", "get", path).expect(200);
        expect(staff.body).toMatchObject({
          canEdit: false,
          allowedActions: [],
        });
        expect(staff.body).not.toHaveProperty("editableFields");
        expect(staff.body).not.toHaveProperty("blocks");
        await as("foreign", "get", path).expect(404);
      });

      it("accepts adjacent room intervals and returns SHOWTIME_OVERLAP to the concurrent loser", async () => {
        const input = schedule(120);
        const responses = await Promise.all([
          as("manager", "post").send(input),
          as("manager", "post").send(input),
        ]);
        expect(responses.map(({ status }) => status).sort()).toEqual([
          201, 409,
        ]);
        expect(responses.find(({ status }) => status === 409).body.code).toBe(
          "SHOWTIME_OVERLAP",
        );
        const created = responses.find(({ status }) => status === 201).body;
        await as("manager", "post")
          .send({ ...input, scheduledStart: created.scheduledEnd })
          .expect(201);
      });

    });
  });

  it("rolls back only the showtime migration and can apply it again", async () => {
    await db.migrate.down({
      name: "202612190005_create_showtime_booking_tables.js",
    });
    await db.migrate.down({ name: showtimeMigration });
    expect(await db.schema.hasTable("showtimes")).toBe(false);
    expect(await db.schema.hasTable("movies")).toBe(true);
    expect(await db.schema.hasTable("users")).toBe(true);

    await db.migrate.latest();
    expect(await db.schema.hasTable("showtimes")).toBe(true);
  });
});
