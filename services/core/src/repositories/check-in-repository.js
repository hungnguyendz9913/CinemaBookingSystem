import { groupSelectionSeatLabels } from "../services/ticket-issuance.js";

/**
 * Load ordered physical seat labels for a batch of active seat selections across a showtime.
 * Avoids N+1 queries when rendering paginated audience lists (`PERF-01`, `DEC-07`).
 * @param {import("knex").Knex.Transaction} tx
 * @param {string[]} selectionIds
 * @returns {Promise<Map<string, { selectionId: string, seatType: string, seatLabels: string[] }>>}
 */
export async function loadShowtimeSelectionSeatGroups(tx, selectionIds) {
  if (!Array.isArray(selectionIds) || selectionIds.length === 0) {
    return new Map();
  }

  const rows = await tx("seat_selections as sel")
    .join("seat_selection_items as item", "item.seat_selection_id", "sel.id")
    .join("showtime_seats as ss", "ss.id", "item.showtime_seat_id")
    .join("seats as seat", "seat.id", "ss.seat_id")
    .whereIn("sel.id", selectionIds)
    .where("sel.is_active", true)
    .select("sel.id as selection_id", "sel.seat_type", "seat.seat_label")
    .orderBy(["seat.grid_y", "seat.grid_x", "seat.seat_label", "ss.id"]);

  const groups = groupSelectionSeatLabels(rows);
  return new Map(groups.map((group) => [group.selectionId, group]));
}

/**
 * Fetch the minimal showtime and cluster ownership record for scope checks (`BR-92`).
 * @param {import("knex").Knex.Transaction} tx
 * @param {string} showtimeId
 */
export async function findShowtimeScope(tx, showtimeId) {
  return tx("showtimes as s")
    .join("screening_rooms as sr", "sr.id", "s.screening_room_id")
    .where("s.id", showtimeId)
    .first("s.id", "sr.cinema_cluster_id", "s.status", "s.scheduled_start");
}

/**
 * Query paginated audience tickets for a scoped showtime without ever selecting `qr_token` (`SEC-08`).
 * @param {import("knex").Knex.Transaction} tx
 * @param {{
 *   showtimeId: string,
 *   offset: number,
 *   pageSize: number,
 *   status?: string,
 *   likePattern?: string,
 * }} params
 */
export async function queryAudiencePage(
  tx,
  { showtimeId, offset, pageSize, status, likePattern },
) {
  const baseQuery = tx("tickets as t")
    .join("bookings as b", "b.id", "t.booking_id")
    .join("seat_selections as sel", "sel.id", "t.seat_selection_id")
    .leftJoin("check_ins as ci", "ci.ticket_id", "t.id")
    .leftJoin("users as actor", "actor.id", "ci.checked_in_by")
    .where("t.showtime_id", showtimeId);

  if (status) {
    baseQuery.where("t.status", status);
  }

  if (likePattern) {
    baseQuery.where((qb) => {
      qb.whereRaw("t.id::text ILIKE ? ESCAPE '\\'", [likePattern])
        .orWhereRaw("sel.unit_label ILIKE ? ESCAPE '\\'", [likePattern])
        .orWhereRaw(
          `EXISTS (
            SELECT 1
            FROM seat_selection_items ssi
            JOIN showtime_seats ss ON ss.id = ssi.showtime_seat_id
            JOIN seats st ON st.id = ss.seat_id
            WHERE ssi.seat_selection_id = t.seat_selection_id
              AND st.seat_label ILIKE ? ESCAPE '\\'
          )`,
          [likePattern],
        )
        .orWhereRaw(
          `b.contact_email IS NOT NULL AND (
            (CASE WHEN position('@' IN b.contact_email) > 2 THEN left(b.contact_email, 1) ELSE '' END)
            || '***@'
            || split_part(b.contact_email, '@', 2)
          ) ILIKE ? ESCAPE '\\'`,
          [likePattern],
        )
        .orWhereRaw(
          `b.contact_name IS NOT NULL AND btrim(b.contact_name) <> '' AND
            regexp_replace(
              regexp_replace(
                regexp_replace(btrim(b.contact_name), '\\s+', ' ', 'g'),
                '([^\\s])[^\\s]+',
                '\\1***',
                'g'
              ),
              '(^| )[^\\s](?= |$)',
              '\\1***',
              'g'
            ) ILIKE ? ESCAPE '\\'`,
          [likePattern],
        );
    });
  }

  const countRow = await baseQuery
    .clone()
    .clearSelect()
    .count("t.id as total")
    .first();

  const rows = await baseQuery
    .select(
      "t.id as ticket_id",
      "t.booking_id",
      "t.seat_selection_id",
      "t.status",
      "t.issued_at",
      "b.contact_name",
      "b.contact_email",
      "ci.checked_in_at",
      "ci.checked_in_by as checked_in_by_id",
      "actor.full_name as checked_in_by_name",
    )
    .orderBy([
      { column: "t.issued_at", order: "asc" },
      { column: "t.id", order: "asc" },
    ])
    .limit(pageSize)
    .offset(offset);

  const seatGroupsBySelectionId = await loadShowtimeSelectionSeatGroups(
    tx,
    rows.map((row) => row.seat_selection_id),
  );

  return {
    totalItems: Number(countRow?.total ?? 0),
    rows,
    seatGroupsBySelectionId,
  };
}

export const checkInRepository = Object.freeze({
  findShowtimeScope,
  loadShowtimeSelectionSeatGroups,
  queryAudiencePage,
});
