import { notFoundError } from "../errors/auth-errors.js";
import {
  isScheduleEditable,
  nextActionByStatus,
  scheduleFields,
  showtimeAction,
} from "../services/showtime-lifecycle.js";

/** @param {import("knex").Knex} db */
function showtimeSummaries(db) {
  return db("showtimes as s")
    .join("movies as m", "m.id", "s.movie_id")
    .join("screening_rooms as r", "r.id", "s.screening_room_id")
    .join("cinema_clusters as c", "c.id", "r.cinema_cluster_id")
    .select(
      "s.id",
      "s.format",
      "s.status",
      "s.scheduled_start",
      "s.scheduled_end",
      "m.id as movie_id",
      "m.title as movie_title",
      "r.id as room_id",
      "r.name as room_name",
      "c.id as cinema_id",
      "c.name as cinema_name",
    );
}

function toSummary(row) {
  return {
    id: row.id,
    movie: { id: row.movie_id, title: row.movie_title },
    cinema: { id: row.cinema_id, name: row.cinema_name },
    room: { id: row.room_id, name: row.room_name },
    scheduledStart: row.scheduled_start.toISOString(),
    scheduledEnd: row.scheduled_end.toISOString(),
    format: row.format,
    status: row.status,
  };
}

/** @param {import("knex").Knex} db */
function usableLayouts(db, versionId) {
  const query = layoutsWithActiveSeats(db);
  return versionId
    ? query.where("v.id", versionId)
    : query.where("v.is_current", true);
}

/** @param {import("knex").Knex} db */
function layoutsWithActiveSeats(db) {
  return db("seat_maps as sm")
    .join("seat_map_versions as v", "v.seat_map_id", "sm.id")
    .whereExists(
      db("seats as seat")
        .whereRaw("?? = ??", ["seat.seat_map_version_id", "v.id"])
        .where("seat.is_active", true),
    );
}


/** @param {import("knex").Knex} db */
async function readDetail(db, showtimeId, clusterId, management) {
  const query = showtimeSummaries(db).where("s.id", showtimeId);
  if (clusterId) query.where("c.id", clusterId);
  if (!management) {
    const row = await query.first();
    if (!row) throw notFoundError();
    return { ...toSummary(row), canEdit: false, allowedActions: [] };
  }

  const seatIds = db("showtime_seats")
    .select("id")
    .where("showtime_id", showtimeId);
  const activeHold = db("seat_reservations")
    .select(1)
    .where({ showtime_id: showtimeId, status: "active" })
    .whereRaw("expires_at > business_clock.now");
  const confirmed = db("bookings")
    .select(1)
    .where({ showtime_id: showtimeId, status: "confirmed" });
  const heldHistory = db("seat_reservation_items")
    .select(1)
    .whereIn("showtime_seat_id", seatIds);
  const selectionHistory = db("seat_selection_items")
    .select(1)
    .whereIn("showtime_seat_id", seatIds);
  const layout = layoutsWithActiveSeats(db).whereRaw(
    "v.id = s.seat_map_version_id AND sm.screening_room_id = r.id",
  );
  const row = await query
    .crossJoin(db.raw("(select clock_timestamp() as now) as business_clock"))
    .select(
      db.raw("business_clock.now >= s.scheduled_start as reached_start"),
      db.raw("business_clock.now >= s.scheduled_end as reached_end"),
      db.raw("m.is_active AND r.is_active AND c.is_active as active_config"),
      db.raw("exists (?) as usable_layout", [layout.select(1)]),
      db.raw("exists (?) OR exists (?) as protected_booking", [
        confirmed,
        activeHold,
      ]),
      db.raw("exists (?) OR exists (?) as seat_history", [
        heldHistory,
        selectionHistory,
      ]),
    )
    .first();
  if (!row) throw notFoundError();

  const blocks = [];
  let editableFields = [...scheduleFields];
  if (!isScheduleEditable(row.status)) {
    editableFields = [];
    blocks.push({ target: "edit", reason: "invalid_state" });
  } else if (row.protected_booking) {
    editableFields = [];
    blocks.push({ target: "edit", reason: "protected_booking" });
  } else {
    if (row.seat_history) {
      editableFields = editableFields.filter((field) => field !== "roomId");
      blocks.push({ target: "edit", reason: "seat_history" });
    }
    if (!row.active_config)
      blocks.push({ target: "edit", reason: "archived_reference" });
    else if (!row.usable_layout)
      blocks.push({ target: "edit", reason: "invalid_layout" });
  }

  const allowedActions = [];
  const action = nextActionByStatus[row.status];
  if (action) {
    const { reason } = showtimeAction(action, {
      status: row.status,
      reachedStart: row.reached_start,
      reachedEnd: row.reached_end,
      active: row.active_config,
      usableLayout: row.usable_layout,
    });
    if (reason) blocks.push({ target: action, reason });
    else allowedActions.push(action);
  }
  return {
    ...toSummary(row),
    canEdit: editableFields.length > 0,
    allowedActions,
    editableFields,
    blocks,
  };
}

/**
 * Read showtimes and scheduling options, and save scoped drafts under API design §§2 and 5.4.
 * @param {import("knex").Knex} db
 */
export function createShowtimeRepository(db) {
  /**
   * Fetch the page and count from the same PostgreSQL statement snapshot.
   * @param {import("knex").Knex.QueryBuilder} matches
   * @param {{page: number, pageSize: number}} pagination
   * @param {string[]} sort
   */
  async function readPage(matches, { page, pageSize }, sort) {
    const rows = await db
      .with("matches", matches)
      .with(
        "page",
        db("matches")
          .orderBy(sort)
          .limit(pageSize)
          .offset((page - 1) * pageSize),
      )
      .from(db("matches").count({ total_items: "*" }).as("totals"))
      .leftJoin("page", db.raw("true"))
      .select("page.*", "totals.total_items")
      .orderBy(sort.map((column) => `page.${column}`));
    return {
      items: rows.filter((row) => row.id !== null),
      page,
      pageSize,
      totalItems: Number(rows[0].total_items),
    };
  }

  return {
    /** @param {string} showtimeId @param {string | undefined} clusterId */
    async findSummary(showtimeId, clusterId) {
      const query = showtimeSummaries(db).where("s.id", showtimeId);
      if (clusterId) query.where("c.id", clusterId);
      const row = await query.first();
      return row ? toSummary(row) : null;
    },

    async findDetail(showtimeId, clusterId, management) {
      return readDetail(db, showtimeId, clusterId, management);
    },

    /**
     * @param {import("zod").output<typeof import("../routes/showtimes.js").showtimeListQuery>} filters
     * @param {string | undefined} clusterId
     */
    async listShowtimes(filters, clusterId) {
      const matches = showtimeSummaries(db);

      if (clusterId) matches.where("c.id", clusterId);
      if (filters.movieId) matches.where("m.id", filters.movieId);
      if (filters.roomId) matches.where("r.id", filters.roomId);
      if (filters.status) matches.where("s.status", filters.status);
      if (filters.dateFrom) {
        matches.whereRaw(
          "s.scheduled_start >= (?::date::timestamp AT TIME ZONE 'Asia/Ho_Chi_Minh')",
          [filters.dateFrom],
        );
      }
      if (filters.dateTo) {
        matches.whereRaw(
          "s.scheduled_start < ((?::date + 1)::timestamp AT TIME ZONE 'Asia/Ho_Chi_Minh')",
          [filters.dateTo],
        );
      }

      const result = await readPage(matches, filters, [
        "scheduled_start",
        "id",
      ]);
      return {
        ...result,
        items: result.items.map(toSummary),
      };
    },

    /**
     * @param {import("zod").output<typeof import("../routes/showtimes.js").showtimeOptionsQuery>} filters
     * @param {string | undefined} clusterId
     */
    async listOptions(filters, clusterId) {
      const rooms = filters.type === "room";
      const label = rooms ? "r.name" : "m.title";
      const matches = rooms
        ? db("screening_rooms as r")
            .join("cinema_clusters as c", "c.id", "r.cinema_cluster_id")
            .where({ "r.is_active": true, "c.is_active": true })
            .whereExists(
              usableLayouts(db).whereRaw("?? = ??", [
                "sm.screening_room_id",
                "r.id",
              ]),
            )
            .select("r.id", "r.name as label", "r.cinema_cluster_id")
        : db("movies as m")
            .where("m.is_active", true)
            .select(
              "m.id",
              "m.title as label",
              db.raw("NULL::uuid AS cinema_cluster_id"),
            );

      if (rooms && clusterId) matches.where("r.cinema_cluster_id", clusterId);
      if (filters.q) {
        matches.whereRaw("strpos(lower(??), lower(?)) > 0", [label, filters.q]);
      }

      const result = await readPage(matches, filters, ["label", "id"]);
      return {
        ...result,
        items: result.items.map((row) => ({
          id: row.id,
          label: row.label,
          cinemaClusterId: row.cinema_cluster_id,
        })),
      };
    },
  };
}
