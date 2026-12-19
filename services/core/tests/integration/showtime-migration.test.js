import { randomUUID } from "node:crypto";
import knex from "knex";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createKnexConfig } from "../../knexfile.js";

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
