import { randomUUID } from "node:crypto";
import knex from "knex";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createKnexConfig } from "../../knexfile.js";
import { createPublicDiscoveryRepository } from "../../src/repositories/public-discovery-repository.js";

const schema = `movie_snapshot_${randomUUID().replaceAll("-", "")}`;

describe("PUB-01 movie page snapshot (#99)", () => {
  const options = { ...createKnexConfig(), searchPath: [schema, "public"] };
  const writer = knex(options);
  /** @type {{ pattern: RegExp, run: () => Promise<unknown> } | null} */
  let afterQuery = null;
  // Run a write on another connection as soon as the matching read returns.
  class PausingClient extends /** @type {any} */ (writer.client.constructor) {
    async _query(connection, query) {
      const result = await super._query(connection, query);
      if (afterQuery?.pattern.test(query.sql)) {
        const { run } = afterQuery;
        afterQuery = null;
        await run();
      }
      return result;
    }
  }
  const reader = knex({ ...options, client: /** @type {any} */ (PausingClient) });
  const repository = createPublicDiscoveryRepository(reader);
  const movies = ["Alpha", "Bravo", "Charlie"].map((title) => ({ id: randomUUID(), title, description: "Test", duration_minutes: 90 }));
  const genre = { id: randomUUID(), name: "Snapshot genre" };

  beforeAll(async () => {
    await writer.schema.createSchema(schema);
    await writer.migrate.latest();
    await writer("genres").insert(genre);
    await writer("movies").insert(movies);
    await writer("movie_genres").insert(movies.map(({ id }) => ({ movie_id: id, genre_id: genre.id })));
  });
  beforeEach(async () => {
    afterQuery = null;
    await writer("movies").update({ is_active: true });
    await writer("genres").update({ name: genre.name });
  });
  afterAll(async () => {
    try { await writer.schema.dropSchemaIfExists(schema, true); } finally { await Promise.all([reader.destroy(), writer.destroy()]); }
  });

  const archive = (index) => () => writer("movies").where({ id: movies[index].id }).update({ is_active: false });

  it.each(["title", "nextShowtime"])("returns one snapshot when a movie is archived after the count (sort=%s)", async (sort) => {
    afterQuery = { pattern: /count\(\*\)/i, run: archive(2) };
    const during = await repository.listPublicMovies({ page: 1, pageSize: 20, sort });
    expect(afterQuery).toBeNull();
    expect(during.totalItems).toBe(3);
    expect(during.items).toHaveLength(3);
    const next = await repository.listPublicMovies({ page: 1, pageSize: 20, sort });
    expect(next.totalItems).toBe(2);
    expect(next.items).toHaveLength(2);
  });

  it("keeps the last page populated when it shrinks after the count", async () => {
    afterQuery = { pattern: /count\(\*\)/i, run: archive(0) };
    const page = await repository.listPublicMovies({ page: 2, pageSize: 2, sort: "title" });
    expect(page).toMatchObject({ totalItems: 3, items: [{ title: "Charlie" }] });
    // The write is committed, so the same page is now past the end.
    expect(await repository.listPublicMovies({ page: 2, pageSize: 2, sort: "title" })).toEqual({ totalItems: 2, items: [] });
  });

  it("reads related data from the same snapshot as the page", async () => {
    afterQuery = { pattern: /"m"\."poster_url"/, run: () => writer("genres").update({ name: "Renamed" }) };
    const { items } = await repository.listPublicMovies({ page: 1, pageSize: 20, sort: "title" });
    expect(afterQuery).toBeNull();
    expect(items.map((movie) => movie.genres[0].name)).toEqual(Array(3).fill(genre.name));
  });
});
