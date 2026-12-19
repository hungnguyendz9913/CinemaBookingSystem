import knex from "knex";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createKnexConfig } from "../../knexfile.js";

describe("screening_rooms migration", () => {
  /** @type {import("knex").Knex} */
  let db;

  beforeAll(async () => {
    db = knex(createKnexConfig(process.env.CORE_DATABASE_URL));
    await db.migrate.latest();
  });

  afterAll(async () => {
    await db.destroy();
  });

  it("creates the required table, defaults, fixed parent and unique name scope", async () => {
    expect(await db.schema.hasTable("screening_rooms")).toBe(true);
    const columns = await db("screening_rooms").columnInfo();
    expect(Object.keys(columns).sort()).toEqual([
      "cinema_cluster_id", "created_at", "id", "is_active", "name", "updated_at",
    ]);
    expect(columns.cinema_cluster_id).toMatchObject({ type: "uuid", nullable: false });
    expect(columns.name).toMatchObject({ maxLength: 100, nullable: false });
    expect(columns.created_at).toMatchObject({ type: "timestamp with time zone", nullable: false });
    expect(columns.updated_at).toMatchObject({ type: "timestamp with time zone", nullable: false });
    await db.transaction(async (trx) => {
      const [first, second] = await trx("cinema_clusters").insert([
        { name: "Migration one", location: "A" },
        { name: "Migration two", location: "B" },
      ]).returning("id");
      const [room] = await trx("screening_rooms").insert({
        cinema_cluster_id: first.id, name: "Room 1",
      }).returning("*");
      expect(room).toMatchObject({
        id: expect.stringMatching(/^[a-f0-9-]{36}$/), is_active: true,
        created_at: expect.any(Date), updated_at: expect.any(Date),
      });
      await trx("screening_rooms").insert({ cinema_cluster_id: second.id, name: "Room 1" });
      await expect(trx.transaction((savepoint) => savepoint("screening_rooms")
        .insert({ cinema_cluster_id: first.id, name: "Room 1" })))
        .rejects.toMatchObject({ code: "23505" });
      await expect(trx.transaction((savepoint) => savepoint("cinema_clusters")
        .where({ id: first.id }).delete())).rejects.toMatchObject({ code: "23503" });
      await expect(trx.transaction((savepoint) => savepoint("screening_rooms")
        .insert({ cinema_cluster_id: room.id, name: "Missing parent" })))
        .rejects.toMatchObject({ code: "23503" });
      await trx("screening_rooms").whereIn("cinema_cluster_id", [first.id, second.id]).delete();
      await trx("cinema_clusters").whereIn("id", [first.id, second.id]).delete();
    });
  });
});
