import { DEMO_CLUSTERS } from "./01_roles_and_demo_users.js";
import { DEMO_MOVIES } from "./02_catalog.js";

const ICT_OFFSET_MS = 7 * 60 * 60 * 1000;

export const DEMO_ARCHIVED_CLUSTER = Object.freeze({
  id: "33333333-3333-4333-8333-333333333333",
  name: "Cinema Đã Đóng Cửa",
  location: "789 Đường Cũ, Quận 5, TP. Hồ Chí Minh",
  is_active: false,
});

export const DEMO_SCREENING_ROOMS = Object.freeze([
  {
    id: "d1111111-1111-4111-8111-111111111111",
    cinema_cluster_id: DEMO_CLUSTERS[0].id,
    name: "Phòng 01",
    is_active: true,
  },
  {
    id: "d2222222-2222-4222-8222-222222222222",
    cinema_cluster_id: DEMO_CLUSTERS[0].id,
    name: "Phòng IMAX 02",
    is_active: true,
  },
  {
    id: "d3333333-3333-4333-8333-333333333333",
    cinema_cluster_id: DEMO_CLUSTERS[1].id,
    name: "Phòng Thủ Đức 01",
    is_active: true,
  },
  {
    id: "d4444444-4444-4444-8444-444444444444",
    cinema_cluster_id: DEMO_CLUSTERS[0].id,
    name: "Phòng Bảo Trì",
    is_active: false,
  },
  {
    id: "d5555555-5555-4555-8555-555555555555",
    cinema_cluster_id: DEMO_ARCHIVED_CLUSTER.id,
    name: "Phòng Cụm Đã Đóng",
    is_active: true,
  },
]);

const EXTRA_SHOWTIME_IDS = Array.from({ length: 32 }, (_, idx) => {
  const suffix = String(idx + 1).padStart(2, "0");
  return `900000${suffix}-0000-4000-8000-0000000000${suffix}`;
});

export const DEMO_SHOWTIME_IDS = Object.freeze([
  "91111111-1111-4111-8111-111111111111",
  "92222222-2222-4222-8222-222222222222",
  "93333333-3333-4333-8333-333333333333",
  "94444444-4444-4444-8444-444444444444",
  "95555555-5555-4555-8555-555555555555",
  "96666666-6666-4666-8666-666666666666",
  "97777777-7777-4777-8777-777777777777",
  "98888888-8888-4888-8888-888888888888",
  "99999999-9999-4999-8999-999999999999",
  "9aaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  "9bbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
  "9ccccccc-cccc-4ccc-8ccc-cccccccccccc",
  "9ddddddd-dddd-4ddd-8ddd-dddddddddddd",
  ...EXTRA_SHOWTIME_IDS,
]);

/**
 * Clamp a same-day relative past offset so it never crosses `Asia/Ho_Chi_Minh` midnight into yesterday.
 * @param {Date} now
 * @param {Date} todayStartIct
 * @param {number} offsetMs
 * @param {number} durationMs
 * @returns {{ scheduled_start: Date, scheduled_end: Date }}
 */
function sameDayPastSlot(now, todayStartIct, offsetMs, durationMs) {
  const startMs = Math.max(todayStartIct.getTime(), now.getTime() - offsetMs);
  return {
    scheduled_start: new Date(startMs),
    scheduled_end: new Date(startMs + durationMs),
  };
}

/**
 * Compute a UTC Date matching a given `Asia/Ho_Chi_Minh` local date offset and clock time.
 * @param {Date} referenceNow
 * @param {number} daysFromToday
 * @param {number} hour
 * @param {number} minute
 * @returns {Date}
 */
function ictInstant(referenceNow, daysFromToday, hour, minute) {
  const shifted = new Date(referenceNow.getTime() + ICT_OFFSET_MS);
  return new Date(
    Date.UTC(
      shifted.getUTCFullYear(),
      shifted.getUTCMonth(),
      shifted.getUTCDate() + daysFromToday,
      hour - 7,
      minute,
      0,
      0,
    ),
  );
}

/**
 * Build deterministic non-overlapping demo showtimes covering all discovery/cutoff/visibility scenarios.
 * @param {Date} now
 * @param {string} createdBy
 * @param {Map<string, string>} versionByRoomId
 */
export function buildDemoShowtimes(now, createdBy, versionByRoomId) {
  const hourMs = 60 * 60 * 1000;
  const minuteMs = 60 * 1000;
  const room1 = DEMO_SCREENING_ROOMS[0].id;
  const room2 = DEMO_SCREENING_ROOMS[1].id;
  const room3 = DEMO_SCREENING_ROOMS[2].id;
  const room4 = DEMO_SCREENING_ROOMS[3].id;
  const room5 = DEMO_SCREENING_ROOMS[4].id;

  const activeMovie1 = DEMO_MOVIES[0].id;
  const activeMovie2 = DEMO_MOVIES[1].id;
  const archivedMovie = DEMO_MOVIES[2].id;
  const todayStartIct = ictInstant(now, 0, 0, 0);

  const specs = [
    // Room 1: yesterday completed, same-day past on_sale, future 2d morning, future 3d afternoon, future draft, archived movie
    {
      id: DEMO_SHOWTIME_IDS[12],
      movie_id: activeMovie1,
      screening_room_id: room1,
      format: "2d",
      scheduled_start: ictInstant(now, -1, 15, 0),
      scheduled_end: ictInstant(now, -1, 17, 0),
      status: "completed",
    },
    {
      id: DEMO_SHOWTIME_IDS[0],
      movie_id: activeMovie1,
      screening_room_id: room1,
      format: "2d",
      ...sameDayPastSlot(now, todayStartIct, 3 * hourMs, 2 * hourMs),
      status: "on_sale",
    },
    {
      id: DEMO_SHOWTIME_IDS[1],
      movie_id: activeMovie1,
      screening_room_id: room1,
      format: "2d",
      scheduled_start: ictInstant(now, 1, 9, 0),
      scheduled_end: ictInstant(now, 1, 11, 0),
      status: "on_sale",
    },
    {
      id: DEMO_SHOWTIME_IDS[2],
      movie_id: activeMovie2,
      screening_room_id: room1,
      format: "3d",
      scheduled_start: ictInstant(now, 1, 14, 0),
      scheduled_end: ictInstant(now, 1, 16, 15),
      status: "on_sale",
    },
    {
      id: DEMO_SHOWTIME_IDS[3],
      movie_id: activeMovie1,
      screening_room_id: room1,
      format: "2d",
      scheduled_start: ictInstant(now, 2, 10, 0),
      scheduled_end: ictInstant(now, 2, 12, 0),
      status: "draft",
    },
    {
      id: DEMO_SHOWTIME_IDS[4],
      movie_id: archivedMovie,
      screening_room_id: room1,
      format: "2d",
      scheduled_start: ictInstant(now, 2, 15, 0),
      scheduled_end: ictInstant(now, 2, 17, 0),
      status: "on_sale",
    },
    // Room 2: started (same-day non-bookable) and future imax evening
    {
      id: DEMO_SHOWTIME_IDS[5],
      movie_id: activeMovie2,
      screening_room_id: room2,
      format: "imax",
      ...sameDayPastSlot(now, todayStartIct, 30 * minuteMs, 2 * hourMs),
      status: "started",
    },
    {
      id: DEMO_SHOWTIME_IDS[6],
      movie_id: activeMovie1,
      screening_room_id: room2,
      format: "imax",
      scheduled_start: ictInstant(now, 1, 19, 30),
      scheduled_end: ictInstant(now, 1, 21, 30),
      status: "on_sale",
    },
    // Room 3: completed (same-day non-bookable), late 23:00 ICT, post-midnight 00:30 ICT
    {
      id: DEMO_SHOWTIME_IDS[7],
      movie_id: activeMovie1,
      screening_room_id: room3,
      format: "2d",
      ...sameDayPastSlot(now, todayStartIct, 6 * hourMs, 2 * hourMs),
      status: "completed",
    },
    {
      id: DEMO_SHOWTIME_IDS[8],
      movie_id: activeMovie1,
      screening_room_id: room3,
      format: "2d",
      scheduled_start: ictInstant(now, 1, 23, 0),
      scheduled_end: ictInstant(now, 2, 1, 0),
      status: "on_sale",
    },
    {
      id: DEMO_SHOWTIME_IDS[9],
      movie_id: activeMovie2,
      screening_room_id: room3,
      format: "3d",
      scheduled_start: ictInstant(now, 3, 0, 30),
      scheduled_end: ictInstant(now, 3, 2, 45),
      status: "on_sale",
    },
    // Room 4 (archived room) & Room 5 (room in archived cluster)
    {
      id: DEMO_SHOWTIME_IDS[10],
      movie_id: activeMovie1,
      screening_room_id: room4,
      format: "2d",
      scheduled_start: ictInstant(now, 1, 18, 0),
      scheduled_end: ictInstant(now, 1, 20, 0),
      status: "on_sale",
    },
    {
      id: DEMO_SHOWTIME_IDS[11],
      movie_id: activeMovie2,
      screening_room_id: room5,
      format: "2d",
      scheduled_start: ictInstant(now, 1, 18, 0),
      scheduled_end: ictInstant(now, 1, 20, 0),
      status: "on_sale",
    },
  ];

  // Pagination showtimes on daysFromToday >= 4 (zero overlap with day -1..+3 slots)
  let extraIdx = 0;
  for (let day = 4; day <= 8; day += 1) {
    specs.push(
      {
        id: EXTRA_SHOWTIME_IDS[extraIdx++],
        movie_id: activeMovie1,
        screening_room_id: room1,
        format: "2d",
        scheduled_start: ictInstant(now, day, 9, 0),
        scheduled_end: ictInstant(now, day, 11, 15),
        status: "on_sale",
      },
      {
        id: EXTRA_SHOWTIME_IDS[extraIdx++],
        movie_id: activeMovie1,
        screening_room_id: room1,
        format: "3d",
        scheduled_start: ictInstant(now, day, 14, 0),
        scheduled_end: ictInstant(now, day, 16, 15),
        status: "on_sale",
      },
      {
        id: EXTRA_SHOWTIME_IDS[extraIdx++],
        movie_id: activeMovie1,
        screening_room_id: room2,
        format: "imax",
        scheduled_start: ictInstant(now, day, 11, 30),
        scheduled_end: ictInstant(now, day, 13, 45),
        status: "on_sale",
      },
      {
        id: EXTRA_SHOWTIME_IDS[extraIdx++],
        movie_id: activeMovie1,
        screening_room_id: room2,
        format: "imax",
        scheduled_start: ictInstant(now, day, 18, 30),
        scheduled_end: ictInstant(now, day, 20, 45),
        status: "on_sale",
      },
    );
  }

  // Schedule upcoming showtimes for expanded active catalog movies (leaving last movie empty-schedule)
  const extraCatalogMovies = DEMO_MOVIES.slice(3, 15);
  extraCatalogMovies.forEach((movie, idx) => {
    const day = 4 + Math.floor(idx / 2);
    const startHour = idx % 2 === 0 ? 10 : 16;
    specs.push({
      id: EXTRA_SHOWTIME_IDS[extraIdx++],
      movie_id: movie.id,
      screening_room_id: room3,
      format: idx % 2 === 0 ? "2d" : "3d",
      scheduled_start: ictInstant(now, day, startHour, 0),
      scheduled_end: ictInstant(now, day, startHour + 2, 15),
      status: "on_sale",
    });
  });

  return specs.map((spec) => ({
    ...spec,
    seat_map_version_id: versionByRoomId.get(spec.screening_room_id),
    created_by: createdBy,
  }));
}

/**
 * Idempotent venue & showtime demo seed (`P-04`, OPS-04).
 * Seeds rooms, seat maps, current versions, sample seats, and showtimes only when DEMO_SEED_ENABLED=true outside production.
 * @param {import("knex").Knex} knex
 */
export async function seed(knex) {
  const demoSeedEnabled =
    process.env.DEMO_SEED_ENABLED === "true" &&
    process.env.NODE_ENV !== "production";

  if (!demoSeedEnabled) {
    return;
  }

  const adminUser = await knex("users")
    .where({ role_code: "admin" })
    .orderBy("created_at", "asc")
    .first("id");
  if (!adminUser) {
    return;
  }

  const requiredClusterIds = DEMO_CLUSTERS.map((c) => c.id);
  const existingClusters = await knex("cinema_clusters")
    .whereIn("id", requiredClusterIds)
    .select("id");
  const existingMovies = await knex("movies")
    .whereIn(
      "id",
      DEMO_MOVIES.map((m) => m.id),
    )
    .select("id");
  if (
    existingClusters.length < requiredClusterIds.length ||
    existingMovies.length < DEMO_MOVIES.length
  ) {
    return;
  }

  await knex("cinema_clusters")
    .insert(DEMO_ARCHIVED_CLUSTER)
    .onConflict("id")
    .merge(["name", "location", "is_active"]);

  await knex("screening_rooms")
    .insert([...DEMO_SCREENING_ROOMS])
    .onConflict("id")
    .merge(["cinema_cluster_id", "name", "is_active"]);

  const roomIds = DEMO_SCREENING_ROOMS.map((room) => room.id);

  await knex("seat_maps")
    .insert(roomIds.map((screening_room_id) => ({ screening_room_id })))
    .onConflict("screening_room_id")
    .ignore();

  const seatMaps = await knex("seat_maps")
    .whereIn("screening_room_id", roomIds)
    .select("id", "screening_room_id");

  const existingVersions = await knex("seat_map_versions")
    .whereIn(
      "seat_map_id",
      seatMaps.map((m) => m.id),
    )
    .where({ is_current: true })
    .select("id", "seat_map_id");

  const existingMapIds = new Set(existingVersions.map((v) => v.seat_map_id));
  const missingVersionMaps = seatMaps.filter((m) => !existingMapIds.has(m.id));
  if (missingVersionMaps.length > 0) {
    await knex("seat_map_versions")
      .insert(
        missingVersionMaps.map((m) => ({
          seat_map_id: m.id,
          version_number: 1,
          is_current: true,
          created_by: adminUser.id,
        })),
      )
      .onConflict(["seat_map_id", "version_number"])
      .ignore();
  }

  const currentVersions = await knex("seat_map_versions")
    .whereIn(
      "seat_map_id",
      seatMaps.map((m) => m.id),
    )
    .where({ is_current: true })
    .select("id", "seat_map_id");

  const versionIds = currentVersions.map((v) => v.id);
  const existingSeats = await knex("seats")
    .whereIn("seat_map_version_id", versionIds)
    .distinct("seat_map_version_id");
  const seatedVersionIds = new Set(
    existingSeats.map((s) => s.seat_map_version_id),
  );

  const missingSeatRows = currentVersions
    .filter((v) => !seatedVersionIds.has(v.id))
    .map((v) => ({
      seat_map_version_id: v.id,
      row_label: "A",
      seat_number: 1,
      seat_label: "A1",
      segment_index: 0,
      segment_order: 0,
      grid_x: 0,
      grid_y: 0,
      seat_type: "regular",
      couple_group_key: null,
      is_active: true,
    }));

  if (missingSeatRows.length > 0) {
    await knex("seats").insert(missingSeatRows);
  }

  const roomByMapId = new Map(
    seatMaps.map((m) => [m.id, m.screening_room_id]),
  );
  const versionByRoomId = new Map(
    currentVersions.map((v) => [roomByMapId.get(v.seat_map_id), v.id]),
  );

  const seededShowtimes = buildDemoShowtimes(
    new Date(),
    adminUser.id,
    versionByRoomId,
  );
  await knex("showtimes")
    .insert(seededShowtimes)
    .onConflict("id")
    .ignore();
}
