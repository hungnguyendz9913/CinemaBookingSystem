import { notFoundError } from "../errors/auth-errors.js";
import { showtimeSummaries, toSummary } from "../repositories/showtime-repository.js";
import { maskEmail, maskName } from "./booking-detail.js";
import { loadSelectionSeatGroups } from "./ticket-issuance.js";

/** @param {import("knex").Knex} db @param {string | undefined} cinemaClusterId */
function scopedBookings(db, cinemaClusterId) {
  const query = showtimeSummaries(db).join("bookings as booking", "booking.showtime_id", "s.id");
  if (cinemaClusterId) query.where("c.id", cinemaClusterId);
  return query;
}

const bookingColumns = [
  "booking.id as booking_id", "booking.booking_code", "booking.status as booking_status",
  "booking.total_amount_vnd", "booking.contact_name", "booking.contact_email", "booking.refund_status",
];

function projectSummary(row) {
  return {
    bookingId: row.booking_id,
    bookingCode: row.booking_code,
    status: row.booking_status,
    showtime: toSummary(row),
    totalVnd: Number(row.total_amount_vnd),
    maskedName: maskName(row.contact_name),
    maskedEmail: maskEmail(row.contact_email),
    refundStatus: row.refund_status,
  };
}

/**
 * @param {import("knex").Knex} db
 * @param {import("zod").output<typeof import("../routes/operational-bookings.js").bookingSearchInput>} filters
 * @param {string | undefined} cinemaClusterId
 */
export function searchOperationalBookings(db, filters, cinemaClusterId) {
  return db.transaction(async (tx) => {
    const query = scopedBookings(tx, cinemaClusterId);
    if (filters.bookingCode) query.where("booking.booking_code", filters.bookingCode);
    if (filters.showtimeId) query.where("s.id", filters.showtimeId);
    if (filters.status) query.where("booking.status", filters.status);
    const { page, pageSize } = filters;
    const count = await query.clone().clearSelect().count("booking.id as total").first();
    const rows = await query.select(bookingColumns)
      .orderBy([{ column: "booking.created_at", order: "desc" }, { column: "booking.id", order: "desc" }])
      .limit(pageSize).offset((page - 1) * pageSize);
    return { items: rows.map(projectSummary), page, pageSize, totalItems: Number(count.total) };
  }, { isolationLevel: "repeatable read", readOnly: true });
}

/** @param {import("knex").Knex} db @param {string} bookingId
 * @param {string | undefined} cinemaClusterId @param {boolean} includeCancellation */
export function readOperationalBooking(db, bookingId, cinemaClusterId, includeCancellation) {
  return db.transaction(async (tx) => {
    const booking = await scopedBookings(tx, cinemaClusterId)
      .where("booking.id", bookingId).first(...bookingColumns, "booking.cancelled_at",
        tx.raw("clock_timestamp() < s.scheduled_start as before_start"));
    if (!booking) throw notFoundError();

    const groups = await loadSelectionSeatGroups(tx, bookingId);
    const groupsById = new Map(groups.map((group) => [group.selectionId, group]));
    const prices = await tx("seat_selections").where({ booking_id: bookingId, is_active: true })
      .select("id", "unit_price_vnd");
    const priceById = new Map(prices.map((row) => [row.id, Number(row.unit_price_vnd)]));
    const concessions = await tx("concession_selections").where({ booking_id: bookingId })
      .orderBy(["combo_name_snapshot", "id"])
      .select({ name: "combo_name_snapshot", quantity: "quantity", unitPriceVnd: "unit_price_vnd" });
    const ticketRows = await tx("tickets as t")
      .leftJoin("check_ins as ci", "ci.ticket_id", "t.id")
      .where("t.booking_id", bookingId)
      .orderBy("t.id").select("t.id", "t.seat_selection_id", "t.status", "ci.checked_in_at");
    const hasAdmission = ticketRows.some(({ status }) => status === "checked_in");
    const reason = booking.booking_status !== "confirmed" ? "BOOKING_NOT_CONFIRMED"
      : booking.status !== "on_sale" || !booking.before_start ? "SHOWTIME_CLOSED"
        : hasAdmission ? "TICKET_CHECKED_IN" : null;

    return {
      ...projectSummary(booking),
      seats: groups.map(({ selectionId, seatLabels, seatType }) => ({
        seatLabels, seatType, amountVnd: priceById.get(selectionId),
      })),
      concessions,
      tickets: ticketRows.map(({ id, seat_selection_id: selectionId, status, checked_in_at: checkedInAt }) => {
        const group = groupsById.get(selectionId);
        return { ticketId: id, seatLabels: group.seatLabels, seatType: group.seatType, status, checkedInAt: checkedInAt?.toISOString() ?? null };
      }),
      cancelledAt: booking.cancelled_at?.toISOString() ?? null,
      ...(includeCancellation && { cancellation: { eligible: reason === null, reason } }),
    };
  }, { isolationLevel: "repeatable read", readOnly: true });
}
