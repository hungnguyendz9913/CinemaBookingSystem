export async function selectedSeats(trx, id, hold, lock = false) {
  const query = trx("seat_selections as sel")
    .join("seat_selection_items as item", "item.seat_selection_id", "sel.id")
    .join("showtime_seats as ss", "ss.id", "item.showtime_seat_id")
    .join("seats as seat", "seat.id", "ss.seat_id")
    .where({ "sel.booking_id": id, "sel.is_active": true })
    .select(
      "sel.id",
      "sel.seat_type",
      "seat.seat_label",
      "ss.id as unit_id",
      "ss.status",
      "ss.active_reservation_id",
      "ss.showtime_id",
    );
  const rows = await (lock
    ? query.orderBy("ss.id").forUpdate("ss")
    : query.orderBy(["seat.grid_y", "seat.grid_x", "ss.id"]));
  const groups = new Map();
  for (const row of rows) {
    if (!groups.has(row.id))
      groups.set(row.id, {
        unitId: row.unit_id,
        seatType: row.seat_type,
        seatLabels: [],
      });
    groups.get(row.id).seatLabels.push(row.seat_label);
  }
  const seats = Array.from(groups.values());
  const claims = await trx("seat_reservation_items")
    .where({ seat_reservation_id: hold.id })
    .pluck("showtime_seat_id");
  const held =
    rows.length > 0 &&
    claims.length === rows.length &&
    rows.every(
      (row) =>
        row.showtime_id === hold.showtime_id &&
        row.status === "held" &&
        row.active_reservation_id === hold.id &&
        claims.includes(row.unit_id),
    ) &&
    seats.every(
      (s) => s.seatLabels.length === (s.seatType === "couple" ? 2 : 1),
    );
  return { held, seats, selectionIds: Array.from(groups.keys()) };
}

export function reviewEligibility({ showtime: s, hold, held, status, now }) {
  const bookable =
    s?.status === "on_sale" &&
    s.movie_active &&
    s.room_active &&
    s.cinema_active &&
    now < s.scheduled_start;
  const eligible =
    bookable &&
    held &&
    hold?.status === "active" &&
    status === "pending" &&
    now < hold.expires_at;
  return { eligible, bookable };
}
