import { generateKeyPairSync, randomUUID } from "node:crypto";
import knex from "knex";
import request from "supertest";
import { createApp } from "../../src/app.js";
import { parseEnv } from "../../src/config/env.js";
import { createLogger } from "../../src/config/logger.js";
import { signAccessToken } from "../../src/services/access-token.js";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createKnexConfig } from "../../knexfile.js";
import { createShowtimeRepository } from "../../src/repositories/showtime-repository.js";
import { rollBackThrough } from "./helpers/rollback-migrations.js";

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

  async function insertBooking(showtimeId, overrides = {}) {
    const [booking] = await db("bookings")
      .insert({
        booking_code: randomUUID().replaceAll("-", ""),
        showtime_id: showtimeId,
        user_id: references.created_by,
        ...overrides,
      })
      .returning("id");
    return booking.id;
  }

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

  describe("schedule edits", () => {
    let repository;
    let destinationLayout;
    let destinationSeat;

    beforeAll(async () => {
      repository = createShowtimeRepository(db);
      destinationLayout = randomUUID();
      destinationSeat = await publishLayout(secondRoom, destinationLayout);
    });

    describe("operations HTTP routes", () => {
      const tokens = new Map();
      /** @type {import("express").Express} */
      let app;
      let operationsRoomId;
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

      beforeEach(async () => {
        operationsRoomId = randomUUID();
        await db("screening_rooms").insert({
          id: operationsRoomId,
          cinema_cluster_id: clusterId,
          name: `Test Room ${operationsRoomId}`,
          is_active: true,
        });
        await publishLayout(operationsRoomId, randomUUID());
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
          roomId: operationsRoomId,
          scheduledStart: new Date(
            Date.now() + (hours < 0 ? hours : hours + 720) * 3_600_000,
          ).toISOString(),
        };
      }

      /** @param {string} key */
      function transition(id, action, key = randomUUID(), role = "manager") {
        return as(role, "post", `${base}/${id}/transitions`)
          .set("Idempotency-Key", key)
          .send({ action });
      }

      it("creates, reads and updates a draft, keeping Staff read-only and Manager scoped", async () => {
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
        await as("foreign", "patch", path).send({ format: "imax" }).expect(404);
        await as("staff", "patch", path).send({ format: "imax" }).expect(403);
        await as("manager", "patch", path).send({}).expect(422);
        await as("manager", "patch", path)
          .send({ status: "on_sale" })
          .expect(422);
        expect(
          (
            await as("manager", "patch", path)
              .send({ format: "imax" })
              .expect(200)
          ).body.format,
        ).toBe("imax");
      });

      it("creates a draft when the same interval is occupied in another room", async () => {
        const occupied = showtime("19:00", "20:45");
        await db("showtimes").insert(occupied);
        await as("manager", "post")
          .send({ ...schedule(0), scheduledStart: occupied.scheduled_start })
          .expect(201);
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

      it("applies transitions once, expires only pending reservations, and replays the original result", async () => {
        const { body: draft } = await as("manager", "post")
          .send(schedule(140))
          .expect(201);
        await transition(draft.id, "start").expect(409);
        await transition(draft.id, "open_sales", "short").expect(422);
        await transition(draft.id, "open_sales", randomUUID(), "staff").expect(
          403,
        );
        const opened = await transition(draft.id, "open_sales").expect(200);
        expect(opened.body).toMatchObject({
          status: "on_sale",
          blocks: [{ target: "start", reason: "too_early" }],
        });
        await transition(draft.id, "start").expect(409);
        const bookingId = await insertBooking(draft.id);
        const [hold] = await db("seat_reservations")
          .insert({
            booking_id: bookingId,
            showtime_id: draft.id,
            expires_at: db.raw("clock_timestamp() + interval '1 minute'"),
          })
          .returning("id");
        await db("showtime_seats")
          .where({ showtime_id: draft.id })
          .update({ status: "held", active_reservation_id: hold.id });
        await db("showtimes")
          .where({ id: draft.id })
          .update({
            scheduled_start: db.raw("clock_timestamp() - interval '1 minute'"),
            scheduled_end: db.raw("clock_timestamp() + interval '30 minutes'"),
          });
        const key = randomUUID();
        await db.raw(
          "ALTER TABLE showtime_seats ADD CONSTRAINT force_release_failure CHECK (status <> 'available') NOT VALID",
        );
        try {
          await transition(draft.id, "start", key).expect(500);
          expect(
            await db("bookings").where({ id: bookingId }).first(),
          ).toMatchObject({ status: "pending" });
          expect(
            await db("seat_reservations").where({ id: hold.id }).first(),
          ).toMatchObject({ status: "active" });
          expect(
            await db("showtime_seats").where({ showtime_id: draft.id }).first(),
          ).toMatchObject({ status: "held" });
          expect(
            await db("showtimes").where({ id: draft.id }).first(),
          ).toMatchObject({ status: "on_sale", seat_version: "0" });
        } finally {
          await db.raw(
            "ALTER TABLE showtime_seats DROP CONSTRAINT force_release_failure",
          );
        }
        const [started, concurrentReplay] = await Promise.all([
          transition(draft.id, "start", key).expect(200),
          transition(draft.id, "start", key).expect(200),
        ]);
        expect(concurrentReplay.body).toEqual(started.body);
        expect(started.body).toMatchObject({
          status: "started",
          canEdit: false,
        });
        expect(
          await db("bookings").where({ id: bookingId }).first(),
        ).toMatchObject({ status: "expired" });
        expect(
          await db("seat_reservations").where({ id: hold.id }).first(),
        ).toMatchObject({ status: "expired" });
        expect(
          await db("showtime_seats").where({ showtime_id: draft.id }).first(),
        ).toMatchObject({
          status: "available",
          active_reservation_id: null,
        });
        await transition(draft.id, "complete").expect(409);
        await db("showtimes")
          .where({ id: draft.id })
          .update({ scheduled_end: db.raw("clock_timestamp()") });
        expect(
          (await transition(draft.id, "complete").expect(200)).body.status,
        ).toBe("completed");
        expect(
          (await transition(draft.id, "start", key).expect(200)).body,
        ).toEqual(started.body);
        expect(
          (await transition(draft.id, "complete", key).expect(409)).body.code,
        ).toBe("IDEMPOTENCY_CONFLICT");
        await transition(draft.id, "start", key, "foreign").expect(404);
        expect(
          await db("showtimes").where({ id: draft.id }).first(),
        ).toMatchObject({ status: "completed", seat_version: "1" });
      });

      it("blocks opening sales for a missed or archived draft and preserves the status", async () => {
        const { body: missed } = await as("manager", "post")
          .send(schedule(-720))
          .expect(201);
        expect(missed.blocks).toContainEqual({
          target: "open_sales",
          reason: "cutoff",
        });
        await transition(missed.id, "open_sales").expect(409);
        const { body: archived } = await as("manager", "post")
          .send(schedule(160))
          .expect(201);
        await db("movies")
          .where({ id: references.movie_id })
          .update({ is_active: false });
        try {
          const result = await as(
            "manager",
            "get",
            `${base}/${archived.id}`,
          ).expect(200);
          expect(result.body.blocks).toContainEqual({
            target: "open_sales",
            reason: "archived_reference",
          });
          await transition(archived.id, "open_sales").expect(409);
        } finally {
          await db("movies")
            .where({ id: references.movie_id })
            .update({ is_active: true });
        }
        expect(
          await db("showtimes").where({ id: archived.id }).first(),
        ).toMatchObject({ status: "draft" });
      });
    });

    function createAt(day) {
      return repository.createDraft(
        {
          ...draftInput(),
          scheduledStart: `2026-12-${day}T08:00:00Z`,
        },
        references.created_by,
        clusterId,
      );
    }

    it("keeps a pinned layout and the stored interval when only the format changes", async () => {
      const showtime = await createAt(22);
      const prior = await db("showtimes").where({ id: showtime.id }).first();
      await db("movies")
        .where({ id: references.movie_id })
        .update({ duration_minutes: 130 });
      try {
        const updated = await repository.editSchedule(
          showtime.id,
          { format: "3d" },
          clusterId,
        );
        expect(updated).toEqual({ ...showtime, format: "3d" });
        expect(
          await db("showtimes").where({ id: showtime.id }).first(),
        ).toMatchObject({
          seat_map_version_id: prior.seat_map_version_id,
          seat_version: prior.seat_version,
        });
      } finally {
        await db("movies")
          .where({ id: references.movie_id })
          .update({ duration_minutes: 105 });
      }
    });

    it("recalculates the end when a showtime is rescheduled", async () => {
      const showtime = await createAt(23);
      const updated = await repository.editSchedule(
        showtime.id,
        {
          scheduledStart: "2026-12-23T09:00:00Z",
        },
        clusterId,
      );
      expect(updated).toMatchObject({
        scheduledStart: "2026-12-23T09:00:00.000Z",
        scheduledEnd: "2026-12-23T10:45:00.000Z",
      });
    });

    it("moves a showtime to the current destination layout and replaces seats atomically", async () => {
      const showtime = await createAt(24);
      const updated = await repository.editSchedule(
        showtime.id,
        { roomId: secondRoom },
        clusterId,
      );
      expect(updated.room.id).toBe(secondRoom);
      expect(
        await db("showtimes").where({ id: showtime.id }).first(),
      ).toMatchObject({
        seat_map_version_id: destinationLayout,
        seat_version: "1",
      });
      expect(
        await db("showtime_seats").where({ showtime_id: showtime.id }),
      ).toEqual([
        expect.objectContaining({
          seat_id: destinationSeat,
          status: "available",
        }),
      ]);
    });

    it("rejects a foreign source and destination without changing the schedule", async () => {
      const showtime = await createAt(25);
      const foreignCluster = randomUUID();
      const foreignRoom = randomUUID();
      await db("cinema_clusters").insert({
        id: foreignCluster,
        name: "Foreign cinema",
        location: "Test",
      });
      await db("screening_rooms").insert({
        id: foreignRoom,
        cinema_cluster_id: foreignCluster,
        name: "Foreign",
        is_active: true,
      });
      await expect(
        repository.editSchedule(showtime.id, { format: "3d" }, foreignCluster),
      ).rejects.toMatchObject({ code: "RESOURCE_NOT_FOUND", statusCode: 404 });
      await expect(
        repository.editSchedule(
          showtime.id,
          { roomId: foreignRoom },
          clusterId,
        ),
      ).rejects.toMatchObject({ code: "RESOURCE_NOT_FOUND", statusCode: 404 });
      expect(await repository.findSummary(showtime.id, clusterId)).toEqual(
        showtime,
      );
    });

    it("preserves seat history and the schedule when a move is rejected", async () => {
      const showtime = await createAt(26);
      const seats = await db("showtime_seats").where({
        showtime_id: showtime.id,
      });
      const bookingId = await insertBooking(showtime.id);
      const [selection] = await db("seat_selections")
        .insert({
          booking_id: bookingId,
          seat_type: "regular",
          unit_label: "A1",
        })
        .returning("id");
      await db("seat_selection_items").insert({
        seat_selection_id: selection.id,
        showtime_seat_id: seats[0].id,
      });
      await expect(
        repository.editSchedule(showtime.id, { roomId: secondRoom }, clusterId),
      ).rejects.toMatchObject({
        code: "SHOWTIME_SEAT_HISTORY",
        statusCode: 409,
      });
      expect(await repository.findSummary(showtime.id, clusterId)).toEqual(
        showtime,
      );
      expect(
        await db("showtime_seats").where({ showtime_id: showtime.id }),
      ).toEqual(seats);
    });

    it("protects format and schedule from live holds and confirmed bookings", async () => {
      const showtime = await createAt(27);
      const holdId = randomUUID();
      await db("seat_reservations").insert({
        id: holdId,
        booking_id: await insertBooking(showtime.id),
        showtime_id: showtime.id,
        status: "active",
        expires_at: db.raw("clock_timestamp() + interval '1 day'"),
      });
      await expect(
        repository.editSchedule(showtime.id, { format: "3d" }, clusterId),
      ).rejects.toMatchObject({ code: "CONFLICT", statusCode: 409 });
      await db("seat_reservations")
        .where({ id: holdId })
        .update({ expires_at: db.raw("clock_timestamp() - interval '1 second'") });
      await expect(
        repository.editSchedule(showtime.id, { format: "3d" }, clusterId),
      ).resolves.toMatchObject({ format: "3d" });
      await insertBooking(showtime.id, {
        status: "confirmed",
        confirming_payment_id: randomUUID(),
        confirmed_at: db.fn.now(),
        is_locked: true,
        locked_at: db.fn.now(),
      });
      await expect(
        repository.editSchedule(showtime.id, { format: "imax" }, clusterId),
      ).rejects.toMatchObject({ code: "CONFLICT", statusCode: 409 });
    });

    it("rejects a started showtime edit", async () => {
      const showtime = await createAt(28);
      await db("showtimes")
        .where({ id: showtime.id })
        .update({ status: "started" });
      await expect(
        repository.editSchedule(showtime.id, { format: "3d" }, clusterId),
      ).rejects.toMatchObject({ code: "CONFLICT", statusCode: 409 });
    });

    it("leaves the layout version and seats unchanged when the destination overlaps", async () => {
      const showtime = await createAt(29);
      await repository.createDraft(
        {
          ...draftInput(),
          scheduledStart: showtime.scheduledStart,
          roomId: secondRoom,
        },
        references.created_by,
        clusterId,
      );
      const seats = await db("showtime_seats").where({
        showtime_id: showtime.id,
      });
      await expect(
        repository.editSchedule(showtime.id, { roomId: secondRoom }, clusterId),
      ).rejects.toMatchObject({ code: "SHOWTIME_OVERLAP", statusCode: 409 });
      expect(await repository.findSummary(showtime.id, clusterId)).toEqual(
        showtime,
      );
      expect(
        await db("showtime_seats").where({ showtime_id: showtime.id }),
      ).toEqual(seats);
    });
  });

  it("rolls back only the showtime migration and can apply it again", async () => {
    await rollBackThrough(db, "202612210001_checkout.js");
    const holdVersionMigration = "202612200001_add_booking_hold_versions_and_replays.js";
    await db.migrate.down({ name: "202612200003_notify_seat_availability_changes.js" });
    await db.migrate.down({ name: "202612200002_create_guest_checkout_sessions.js" });
    await db.migrate.down({ name: holdVersionMigration });
    const existingShowtime = await db("showtimes").first("id");
    const existingBookingId = await insertBooking(existingShowtime.id);
    await db.migrate.up({ name: holdVersionMigration });
    expect(await db("bookings").where({ id: existingBookingId }).first("booking_version")).toEqual({
      booking_version: expect.stringMatching(/^[0-9a-f-]{36}$/),
    });
    await db.migrate.down({ name: holdVersionMigration });
    await db.migrate.down({
      name: "202612190006_create_showtime_transition_replays.js",
    });
    await db.migrate.down({ name: "202612190007_create_pricing_and_combos.js" });
    await db.migrate.down({
      name: "202612190005_create_showtime_booking_tables.js",
    });
    await db.migrate.down({ name: showtimeMigration });
    expect(await db.schema.hasTable("showtimes")).toBe(false);
    expect(await db.schema.hasTable("movies")).toBe(true);
    expect(await db.schema.hasTable("users")).toBe(true);

    await db.migrate.latest();
    expect(await db.schema.hasTable("showtimes")).toBe(true);
  }, 15_000);
});
