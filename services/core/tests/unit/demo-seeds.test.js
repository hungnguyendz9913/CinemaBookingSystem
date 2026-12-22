import { describe, expect, it } from "vitest";
import { DEMO_GENRES, DEMO_MOVIES } from "../../src/db/seeds/02_catalog.js";
import {
  DEMO_ARCHIVED_CLUSTER,
  DEMO_SCREENING_ROOMS,
  DEMO_SHOWTIME_IDS,
  buildDemoShowtimes,
} from "../../src/db/seeds/03_venue_and_showtimes.js";

const UUID_V4_LIKE_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

describe("Demo seed data pagination & overlap invariants", () => {
  it("seeds >= 13 active movies with unique valid UUIDs to exercise SCR-PUB-01 pagination (pageSize=12)", () => {
    const movieIds = DEMO_MOVIES.map((m) => m.id);
    expect(new Set(movieIds).size).toBe(DEMO_MOVIES.length);
    for (const id of movieIds) {
      expect(id).toMatch(UUID_V4_LIKE_RE);
    }

    const genreIds = new Set(DEMO_GENRES.map((g) => g.id));
    for (const movie of DEMO_MOVIES) {
      expect(movie.title.trim().length).toBeGreaterThan(0);
      expect(movie.duration_minutes).toBeGreaterThan(0);
      expect(movie.genreIds.length).toBeGreaterThan(0);
      for (const genreId of movie.genreIds) {
        expect(genreIds.has(genreId)).toBe(true);
      }
    }

    const activeMovies = DEMO_MOVIES.filter((m) => m.is_active);
    const archivedMovies = DEMO_MOVIES.filter((m) => !m.is_active);
    expect(activeMovies.length).toBeGreaterThanOrEqual(15);
    expect(archivedMovies.length).toBeGreaterThanOrEqual(1);
    expect(DEMO_MOVIES[0].title).toBe("Dòng Sông Ký Ức");
    expect(DEMO_MOVIES[0].description.length).toBeGreaterThan(400);
    expect(DEMO_MOVIES[1].title).toBe("Biệt Đội Ánh Sáng");
    expect(DEMO_MOVIES[2].is_active).toBe(false);
  });

  it("seeds >= 21 public showtimes for DEMO_MOVIES[0] (SCR-PUB-02 pageSize=20) with zero room overlaps at any clock time", () => {
    const idSet = new Set(DEMO_SHOWTIME_IDS);
    expect(idSet.size).toBe(DEMO_SHOWTIME_IDS.length);
    for (const id of DEMO_SHOWTIME_IDS) {
      expect(id).toMatch(UUID_V4_LIKE_RE);
    }

    const versionByRoomId = new Map(
      DEMO_SCREENING_ROOMS.map((r, idx) => [
        r.id,
        `e${String(idx + 1).repeat(7)}-0000-4000-8000-00000000000${idx + 1}`,
      ]),
    );
    const activeRoomIds = new Set(
      DEMO_SCREENING_ROOMS.filter(
        (r) => r.is_active && r.cinema_cluster_id !== DEMO_ARCHIVED_CLUSTER.id,
      ).map((r) => r.id),
    );

    // Verify across early morning, midday, and late-night ICT reference instants
    const testClocks = [
      new Date("2026-12-20T17:15:00.000Z"), // 00:15 ICT
      new Date("2026-12-20T05:00:00.000Z"), // 12:00 ICT
      new Date("2026-12-20T16:45:00.000Z"), // 23:45 ICT
    ];

    for (const now of testClocks) {
      const rows = buildDemoShowtimes(
        now,
        "aaaa1111-1111-4111-8111-111111111111",
        versionByRoomId,
      );
      expect(rows).toHaveLength(DEMO_SHOWTIME_IDS.length);

      // Assert zero [start, end) overlaps in the same screening room
      /** @type {Map<string, Array<{ id: string, start: number, end: number }>>} */
      const byRoom = new Map();
      for (const row of rows) {
        const start = row.scheduled_start.getTime();
        const end = row.scheduled_end.getTime();
        expect(end).toBeGreaterThan(start);
        const list = byRoom.get(row.screening_room_id) ?? [];
        for (const prev of list) {
          const overlaps = start < prev.end && prev.start < end;
          expect(
            overlaps,
            `Showtime ${row.id} overlaps ${prev.id} in room ${row.screening_room_id}`,
          ).toBe(false);
        }
        list.push({ id: row.id, start, end });
        byRoom.set(row.screening_room_id, list);
      }

      const movie1PublicShowtimes = rows.filter(
        (r) =>
          r.movie_id === DEMO_MOVIES[0].id &&
          r.status !== "draft" &&
          activeRoomIds.has(r.screening_room_id),
      );
      expect(movie1PublicShowtimes.length).toBeGreaterThanOrEqual(25);

      const shifted = new Date(now.getTime() + 7 * 60 * 60 * 1000);
      const todayStartIct = new Date(
        Date.UTC(
          shifted.getUTCFullYear(),
          shifted.getUTCMonth(),
          shifted.getUTCDate(),
          -7,
          0,
          0,
          0,
        ),
      );

      // Same-day non-bookable fixtures (0: past on_sale, 5: started, 7: completed) must never slip before todayStartIct
      for (const idx of [0, 5, 7]) {
        const row = rows.find((r) => r.id === DEMO_SHOWTIME_IDS[idx]);
        expect(row).toBeDefined();
        expect(row.scheduled_start.getTime()).toBeGreaterThanOrEqual(
          todayStartIct.getTime(),
        );
      }

      // Includes a deterministic yesterday completed showtime on DEMO_MOVIES[0] to verify past-day filtering
      const hasYesterdayCompleted = rows.some(
        (r) =>
          r.movie_id === DEMO_MOVIES[0].id &&
          r.status === "completed" &&
          r.scheduled_start.getTime() < todayStartIct.getTime(),
      );
      expect(hasYesterdayCompleted).toBe(true);
    }
  });
});
