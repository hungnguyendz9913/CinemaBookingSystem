import { ERROR_CODES } from "@cinema-booking-system/shared/contracts";
import { AppError } from "../errors/app-error.js";
import { notFoundError } from "../errors/auth-errors.js";
import {
  isScheduleEditable,
  nextActionByStatus,
  scheduleFields,
  showtimeAction,
} from "../services/showtime-lifecycle.js";

/** @param {import("knex").Knex} db */
export function showtimeSummaries(db) {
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

export function toSummary(row) {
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

/**
 * @typedef {{inventory_id: string, row_label: string, seat_number: number,
 * seat_label: string, segment_index: number, segment_order: number, grid_x: number,
 * grid_y: number, seat_type: string, couple_group_key: string | null,
 * seat_status: string}} InventorySeat
 */

/** @param {InventorySeat[]} rows */
export function groupSeatInventory(rows) {
  /** @type {Map<string, InventorySeat[]>} */
  const groups = new Map();
  for (const row of rows) {
    const key = row.seat_type === "couple" ? `couple:${row.couple_group_key}` : row.inventory_id;
    const group = groups.get(key);
    if (group) group.push(row);
    else groups.set(key, [row]);
  }

  return [...groups.values()].flatMap((group) => {
    const [first, second] = group;
    if (first.seat_type === "couple" && (group.length !== 2 ||
      first.row_label !== second.row_label || first.grid_y !== second.grid_y ||
      first.segment_index !== second.segment_index || Math.abs(first.grid_x - second.grid_x) !== 1)) {
      return [];
    }
    const status = group.some((seat) => seat.seat_status === "booked") ? "booked"
      : group.some((seat) => seat.seat_status === "held") ? "held" : "available";
    return [{
      unitId: first.inventory_id,
      inventoryIds: group.map((seat) => seat.inventory_id),
      seatType: first.seat_type,
      status,
      slots: group.map((seat) => ({
        rowLabel: seat.row_label,
        seatNumber: seat.seat_number,
        label: seat.seat_label,
        segmentIndex: seat.segment_index,
        segmentOrder: seat.segment_order,
        gridX: seat.grid_x,
        gridY: seat.grid_y,
        seatType: seat.seat_type,
        coupleGroup: seat.couple_group_key,
      })),
    }];
  });
}

/** @param {InventorySeat[]} rows */
export function toPublicSeatUnits(rows) {
  return groupSeatInventory(rows).map(({ unitId, seatType, status, slots }) => ({ unitId, seatType, status, slots }));
}

/** @param {import("knex").Knex} db */
export function publicShowtimeSummaries(db) {
  return showtimeSummaries(db)
    .whereNot("s.status", "draft")
    .where({ "m.is_active": true, "r.is_active": true, "c.is_active": true });
}

/** @param {import("knex").Knex} db @param {string} showtimeId */
export function showtimeSeatInventory(db, showtimeId) {
  return db("showtime_seats as ss")
    .join("seats as seat", "seat.id", "ss.seat_id")
    .where({ "ss.showtime_id": showtimeId, "seat.is_active": true })
    .select("seat.*", "ss.id as inventory_id", "ss.showtime_id", "ss.status as seat_status");
}

/** @param {import("knex").Knex} db @param {string} showtimeId */
export async function readPublicSeatSnapshot(db, showtimeId) {
  const inventory = showtimeSeatInventory(db, showtimeId);
  // One statement gives the version and inventory the same PostgreSQL snapshot.
  const rows = await publicShowtimeSummaries(db)
    .where("s.id", showtimeId)
    .leftJoin(inventory.as("i"), function () {
      this.on("i.showtime_id", "s.id").andOn("i.seat_map_version_id", "s.seat_map_version_id");
    })
    .select("i.inventory_id", "i.seat_status", "i.row_label", "i.seat_number", "i.seat_label",
      "i.segment_index", "i.segment_order", "i.grid_x", "i.grid_y", "i.seat_type", "i.couple_group_key",
      db.raw("s.seat_version::text as seat_version"),
      db.raw("statement_timestamp() as server_time"),
      db.raw("(s.status = 'on_sale' and statement_timestamp() < s.scheduled_start) as bookable"))
    .orderBy(["i.grid_y", "i.grid_x", "i.inventory_id"]);

  const [showtime] = rows;
  if (!showtime) throw notFoundError();
  return {
    showtime: {
      id: showtime.id,
      movieId: showtime.movie_id,
      movieTitle: showtime.movie_title,
      cinema: { id: showtime.cinema_id, name: showtime.cinema_name },
      roomName: showtime.room_name,
      scheduledStart: showtime.scheduled_start.toISOString(),
      format: showtime.format,
      bookable: showtime.bookable,
    },
    serverTime: showtime.server_time.toISOString(),
    seatVersion: showtime.seat_version,
    screenSide: "top",
    units: toPublicSeatUnits(rows.filter((row) => row.inventory_id !== null)),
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

/** @param {string} message @param {string} [code] */
function conflict(message, code = ERROR_CODES.CONFLICT) {
  return new AppError({ statusCode: 409, code, message });
}

/**
 * Lock catalog rows before any showtime row (system-architecture.md §4.3).
 * Room ownership is immutable under BR-107. Return locked rows for validation.
 * @param {import("knex").Knex.Transaction} trx
 * @param {string[]} movieIds
 * @param {string[]} roomIds
 * @param {string | undefined} clusterId
 */
async function lockCatalog(trx, movieIds, roomIds, clusterId) {
  const roomScope = trx("screening_rooms").whereIn("id", roomIds);
  if (clusterId) roomScope.where("cinema_cluster_id", clusterId);
  const parents = await roomScope.clone().pluck("cinema_cluster_id");
  if (parents.length !== new Set(roomIds).size) throw notFoundError();

  const movies = await trx("movies")
    .whereIn("id", movieIds)
    .orderBy("id")
    .forShare();
  const clusters = await trx("cinema_clusters")
    .whereIn("id", parents)
    .orderBy("id")
    .forShare();
  const rooms = await roomScope.orderBy("id").forNoKeyUpdate();
  if (
    movies.length !== new Set(movieIds).size ||
    rooms.length !== parents.length
  ) {
    throw notFoundError();
  }
  return { movies, rooms, clusters };
}

/** @param {import("knex").Knex.Transaction} trx */
async function requireSchedulingLayout(
  trx,
  catalog,
  movieId,
  roomId,
  versionId = undefined,
) {
  const movie = catalog.movies.find((movie) => movie.id === movieId);
  const room = catalog.rooms.find((room) => room.id === roomId);
  const cluster = catalog.clusters.find(
    (cluster) => cluster.id === room.cinema_cluster_id,
  );
  if (!movie.is_active || !room.is_active || !cluster?.is_active) {
    throw conflict(
      "Scheduling requires an active movie, cinema and room with a usable layout",
    );
  }
  const layout = await usableLayouts(trx, versionId)
    .where("sm.screening_room_id", room.id)
    .select("v.id")
    .first();
  if (!layout) {
    throw conflict(
      "Scheduling requires an active movie, cinema and room with a usable layout",
    );
  }
  return { movie, layout };
}

/** @param {import("knex").Knex.Transaction} trx */
async function initializeSeats(trx, showtimeId, versionId) {
  await trx.raw(
    `
    INSERT INTO showtime_seats (showtime_id, seat_id)
    SELECT ?, id FROM seats WHERE seat_map_version_id = ? AND is_active
  `,
    [showtimeId, versionId],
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

/** @param {import("knex").Knex.Transaction} trx @param {string} showtimeId @param {boolean} [dueOnly] */
export async function expirePendingBookings(trx, showtimeId, dueOnly = false) {
  const bookingIds = await trx("bookings")
    .where({ showtime_id: showtimeId, status: "pending" })
    .orderBy("id")
    .forUpdate()
    .pluck("id");
  if (!bookingIds.length) return [];
  const reservations = await trx("seat_reservations")
    .where({ showtime_id: showtimeId, status: "active" })
    .whereIn("booking_id", bookingIds)
    .orderBy("id")
    .forUpdate()
    .select("id", "booking_id");
  const seatIds = await trx("showtime_seats")
    .where({ showtime_id: showtimeId })
    .modify((query) => {
      if (!dueOnly) query.whereIn("active_reservation_id", reservations.map(({ id }) => id));
    })
    .orderBy("id")
    .forUpdate()
    .select("id", "active_reservation_id");
  if (!dueOnly) {
    return releaseExpiredReservations(trx, bookingIds, reservations.map(({ id }) => id), seatIds.map(({ id }) => id));
  }
  const due = await trx("seat_reservations as hold").join("showtimes as s", "s.id", "hold.showtime_id")
    .whereIn("hold.id", reservations.map(({ id }) => id))
    .whereRaw("least(hold.expires_at, s.scheduled_start) <= clock_timestamp()")
    .select("hold.id", "hold.booking_id");
  const dueIds = new Set(due.map(({ id }) => id));
  return releaseExpiredReservations(trx, due.map(({ booking_id }) => booking_id), [...dueIds],
    seatIds.filter(({ active_reservation_id }) => dueIds.has(active_reservation_id)).map(({ id }) => id));
}

/** @param {import("knex").Knex.Transaction} trx @param {string[]} bookingIds @param {string[]} reservationIds @param {string[]} seatIds */
export async function releaseExpiredReservations(trx, bookingIds, reservationIds, seatIds) {
  if (!bookingIds.length) return [];
  await trx("bookings")
    .whereIn("id", bookingIds)
    .update({
      status: "expired",
      expired_at: trx.raw("clock_timestamp()"),
      updated_at: trx.raw("clock_timestamp()"),
    });
  await trx("seat_reservations")
    .whereIn("id", reservationIds)
    .update({
      status: "expired",
      closed_at: trx.raw("clock_timestamp()"),
    });
  await trx("showtime_seats")
    .whereIn("id", seatIds)
    .update({
      status: "available",
      active_reservation_id: null,
      updated_at: trx.raw("clock_timestamp()"),
    });
  return seatIds;
}

/**
 * Read showtimes and scheduling options, and save scoped drafts under API design §§2 and 5.4.
 * @param {import("knex").Knex} db
 */
export function createShowtimeRepository(db) {
  /**
   * @template T
   * @param {(trx: import("knex").Knex.Transaction) => Promise<T>} write
   */
  async function writeSchedule(write) {
    try {
      return await db.transaction(write);
    } catch (error) {
      if (
        error.code !== "23P01" ||
        error.constraint !== "excl_showtimes_room_overlap"
      ) {
        throw error;
      }
      throw conflict(
        "The room already has a showtime during this interval",
        "SHOWTIME_OVERLAP",
      );
    }
  }

  /**
   * A concurrent edit may change the catalog references while locks are being acquired.
   * Release those locks and retry with the current references before deciding scope.
   */
  async function withLockedSchedule(showtimeId, clusterId, patch, work) {
    for (let attempt = 0; attempt < 3; attempt++) {
      const result = await writeSchedule(async (trx) => {
        const references = trx("showtimes as s")
          .join("screening_rooms as r", "r.id", "s.screening_room_id")
          .select("s.movie_id", "s.screening_room_id")
          .where("s.id", showtimeId);
        if (clusterId) references.where("r.cinema_cluster_id", clusterId);
        const beforeLock = await references.first();
        if (!beforeLock) throw notFoundError();
        const movieId = patch.movieId ?? beforeLock.movie_id;
        const roomId = patch.roomId ?? beforeLock.screening_room_id;
        const catalog = await lockCatalog(
          trx,
          [beforeLock.movie_id, movieId],
          [beforeLock.screening_room_id, roomId],
          clusterId,
        );
        const showtime = await trx("showtimes")
          .select(
            "*",
            trx.raw(
              "coalesce(?::timestamptz <> scheduled_start, false) as start_changed",
              [patch.scheduledStart ?? null],
            ),
          )
          .where("id", showtimeId)
          .forUpdate()
          .first();
        if (!showtime) throw notFoundError();
        if (
          showtime.movie_id !== beforeLock.movie_id ||
          showtime.screening_room_id !== beforeLock.screening_room_id
        ) {
          return null;
        }
        return work(trx, showtime, catalog, movieId, roomId);
      });
      if (result) return result;
    }
    throw conflict(
      "The showtime was edited concurrently. Refresh and try again",
    );
  }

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

    /**
     * Persist a validated OPS-02 draft. The caller supplies the authenticated actor and scope.
     * Lock active catalog references before reading the current layout (architecture §4.3).
     * @param {{movieId: string, roomId: string, scheduledStart: string, format: string}} input
     * @param {string} userId
     * @param {string | undefined} clusterId
     */
    async createDraft(input, userId, clusterId, management = false) {
      return writeSchedule(async (trx) => {
        const catalog = await lockCatalog(
          trx,
          [input.movieId],
          [input.roomId],
          clusterId,
        );
        const { movie, layout } = await requireSchedulingLayout(
          trx,
          catalog,
          input.movieId,
          input.roomId,
        );
        const [created] = await trx("showtimes")
          .insert({
            movie_id: movie.id,
            screening_room_id: input.roomId,
            seat_map_version_id: layout.id,
            created_by: userId,
            format: input.format,
            scheduled_start: input.scheduledStart,
            scheduled_end: trx.raw(
              "?::timestamptz + make_interval(mins => ?::integer)",
              [input.scheduledStart, movie.duration_minutes],
            ),
          })
          .returning("id");
        await initializeSeats(trx, created.id, layout.id);
        if (management) return readDetail(trx, created.id, clusterId, true);
        const row = await showtimeSummaries(trx)
          .where("s.id", created.id)
          .first();
        return toSummary(row);
      });
    },

    /**
     * Persist a validated OPS-04 patch using the booking lock order in database-design.md §6.1.
     * @param {string} showtimeId
     * @param {{movieId?: string, roomId?: string, scheduledStart?: string, format?: string}} patch
     * @param {string | undefined} clusterId
     */
    async editSchedule(showtimeId, patch, clusterId, management = false) {
      return withLockedSchedule(
        showtimeId,
        clusterId,
        patch,
        async (trx, showtime, catalog, movieId, roomId) => {
          if (!isScheduleEditable(showtime.status)) {
            throw conflict("This showtime can no longer be edited");
          }
          const roomChanged = roomId !== showtime.screening_room_id;
          const movieChanged = movieId !== showtime.movie_id;
          const format = patch.format ?? showtime.format;
          const timeChanged = movieChanged || showtime.start_changed;
          const changed =
            roomChanged || timeChanged || format !== showtime.format;
          const detail = await readDetail(trx, showtimeId, clusterId, true);
          const blocksEdit = (reason) =>
            "blocks" in detail &&
            detail.blocks.some(
              (block) => block.target === "edit" && block.reason === reason,
            );
          if (changed && blocksEdit("protected_booking")) {
            throw conflict(
              "Active reservations or confirmed bookings protect this schedule",
            );
          }
          if (roomChanged && blocksEdit("seat_history")) {
            throw conflict(
              "Moving this showtime would invalidate historical seat references",
              "SHOWTIME_SEAT_HISTORY",
            );
          }

          const { movie, layout } = await requireSchedulingLayout(
            trx,
            catalog,
            movieId,
            roomId,
            roomChanged ? undefined : showtime.seat_map_version_id,
          );
          if (changed) {
            await trx("showtimes")
              .where("id", showtimeId)
              .update({
                movie_id: movieId,
                screening_room_id: roomId,
                seat_map_version_id: layout.id,
                format,
                ...(showtime.start_changed
                  ? { scheduled_start: patch.scheduledStart }
                  : {}),
                ...(timeChanged
                  ? {
                      scheduled_end: trx.raw(
                        "coalesce(?::timestamptz, scheduled_start) + make_interval(mins => ?::integer)",
                        [patch.scheduledStart ?? null, movie.duration_minutes],
                      ),
                    }
                  : {}),
                ...(roomChanged
                  ? { seat_version: trx.raw("seat_version + 1") }
                  : {}),
                updated_at: trx.raw("clock_timestamp()"),
              });
          }
          if (roomChanged) {
            await trx("showtime_seats")
              .where("showtime_id", showtimeId)
              .delete();
            await initializeSeats(trx, showtimeId, layout.id);
          }
          if (management) return readDetail(trx, showtimeId, clusterId, true);
          const row = await showtimeSummaries(trx)
            .where("s.id", showtimeId)
            .first();
          return toSummary(row);
        },
      );
    },

    async findDetail(showtimeId, clusterId, management) {
      return readDetail(db, showtimeId, clusterId, management);
    },

    async transition(showtimeId, action, key, userId, clusterId) {
      return withLockedSchedule(showtimeId, clusterId, {}, async (trx) => {
        const scope = {
          showtime_id: showtimeId,
          user_id: userId,
          idempotency_key: key,
        };
        const replay = await trx("showtime_transition_replays")
          .where(scope)
          .whereRaw("expires_at > clock_timestamp()")
          .first();
        if (replay) {
          if (replay.action !== action)
            throw conflict(
              "This key is already used for a different showtime action",
              "IDEMPOTENCY_CONFLICT",
            );
          return replay.response_detail;
        }

        const detail = await readDetail(trx, showtimeId, clusterId, true);
        if (!detail.allowedActions.includes(action)) {
          throw conflict(
            "The current showtime state, timing or configuration disallows this action",
            "INVALID_SHOWTIME_TRANSITION",
          );
        }
        const releasedSeats = action === "start" && (await expirePendingBookings(trx, showtimeId)).length > 0;
        const targetStatus = {
          open_sales: "on_sale",
          start: "started",
          complete: "completed",
        }[action];
        await trx("showtimes")
          .where("id", showtimeId)
          .update({
            status: targetStatus,
            updated_at: trx.raw("clock_timestamp()"),
            ...(releasedSeats
              ? { seat_version: trx.raw("seat_version + 1") }
              : {}),
          });
        const updated = await readDetail(trx, showtimeId, clusterId, true);
        await trx("showtime_transition_replays")
          .insert({
            ...scope,
            action,
            response_detail: updated,
            expires_at: trx.raw("clock_timestamp() + interval '24 hours'"),
          })
          .onConflict(["showtime_id", "user_id", "idempotency_key"])
          .merge(["action", "response_detail", "expires_at"]);
        return updated;
      });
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
