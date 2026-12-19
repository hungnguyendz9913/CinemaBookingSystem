import { createDb } from "../../src/db/knex.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

describe("seat-map migrations", () => {
  const migration = "202612170006_create_seat_maps.js";
  /** @type {ReturnType<typeof createDb>} */
  let db;

  beforeAll(async () => {
    db = createDb(process.env.CORE_DATABASE_URL);
    await db.migrate.latest();
  });

  afterAll(async () => db.destroy());

  it("creates the layout schema and enforces ownership, version and seat constraints", async () => {
    expect(await db.schema.hasTable("seat_maps")).toBe(true);
    await db.transaction(async (trx) => {
      const [cluster] = await trx("cinema_clusters").insert({ name: "Schema", location: "Schema" }).returning("id");
      const [room] = await trx("screening_rooms").insert({ cinema_cluster_id: cluster.id, name: "Schema" }).returning("id");
      const [map] = await trx("seat_maps").insert({ screening_room_id: room.id }).returning("*");
      expect(map).toMatchObject({ id: expect.any(String), created_at: expect.any(Date), updated_at: expect.any(Date) });
      await expect(trx.transaction((sp) => sp("seat_maps").insert({ screening_room_id: room.id })))
        .rejects.toMatchObject({ code: "23505" });
      await expect(trx.transaction((sp) => sp("screening_rooms").where({ id: room.id }).delete()))
        .rejects.toMatchObject({ code: "23503" });
      const [version] = await trx("seat_map_versions").insert({
        seat_map_id: map.id, version_number: 1, is_current: true,
      }).returning("*");
      await expect(trx.transaction((sp) => sp("seat_map_versions").insert({
        seat_map_id: map.id, version_number: 1,
      }))).rejects.toMatchObject({ code: "23505" });
      await expect(trx.transaction((sp) => sp("seat_map_versions").insert({
        seat_map_id: map.id, version_number: 0,
      }))).rejects.toMatchObject({ code: "23514" });
      await expect(trx.transaction((sp) => sp("seat_map_versions").insert({
        seat_map_id: map.id, version_number: 2, is_current: true,
      }))).rejects.toMatchObject({ code: "23505" });
      const slot = {
        seat_map_version_id: version.id, row_label: "A", seat_number: 1, seat_label: "A1",
        segment_index: 0, segment_order: 0, grid_x: 0, grid_y: 0, seat_type: "regular",
      };
      await trx("seats").insert(slot);
      for (const duplicate of [{ ...slot, grid_x: 1 }, { ...slot, seat_label: "A2" }]) {
        await expect(trx.transaction((sp) => sp("seats").insert(duplicate)))
          .rejects.toMatchObject({ code: "23505" });
      }
      await expect(trx.transaction((sp) => sp("seats").insert({
        ...slot, seat_label: "A2", grid_x: 1, seat_type: "couple",
      }))).rejects.toMatchObject({ code: "23514" });
      await expect(trx.transaction((sp) => sp("seat_map_versions").where({ id: version.id }).delete()))
        .rejects.toMatchObject({ code: "23503" });
      await trx("seats").where({ seat_map_version_id: version.id }).delete();
      await trx("seat_map_versions").where({ id: version.id }).delete();
      await trx("seat_maps").where({ id: map.id }).delete();
      await trx("screening_rooms").where({ id: room.id }).delete();
      await trx("cinema_clusters").where({ id: cluster.id }).delete();
    });
  });

  it("backfills existing rooms on upgrade and can reverse and reapply in a disposable DB", async () => {
    expect(await db.schema.hasTable("seat_maps")).toBe(true);
    const showtimesMigration = "202612190004_create_showtimes.js";
    const [cluster] = await db("cinema_clusters").insert({ name: "Backfill", location: "Backfill" }).returning("id");
    try {
      if (await db.schema.hasTable("showtimes")) {
        await db.migrate.down({ name: "202612190006_create_showtime_transition_replays.js" });
      await db.migrate.down({ name: "202612190005_create_showtime_booking_tables.js" });
      await db.migrate.down({ name: showtimesMigration });
      }
      await db.migrate.down({ name: migration });
      expect(await db.schema.hasTable("seat_maps")).toBe(false);
      const [room] = await db("screening_rooms")
        .insert({ cinema_cluster_id: cluster.id, name: "Existing room" }).returning("id");
      await db.migrate.up({ name: migration });
      const [map] = await db("seat_maps").where({ screening_room_id: room.id });
      expect(map).toBeDefined();
      expect(await db("seat_map_versions").where({ seat_map_id: map.id })).toHaveLength(0);
    } finally {
      await db.migrate.latest();
      const rooms = db("screening_rooms").select("id").where({ cinema_cluster_id: cluster.id });
      await db("seat_maps").whereIn("screening_room_id", rooms).delete();
      await db("screening_rooms").where({ cinema_cluster_id: cluster.id }).delete();
      await db("cinema_clusters").where({ id: cluster.id }).delete();
    }
  });
});
