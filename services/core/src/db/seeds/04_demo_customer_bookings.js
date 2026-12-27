import { generateOpaqueQrToken } from "../../services/ticket-issuance.js";
import { DEMO_SHOWTIME_IDS } from "./03_venue_and_showtimes.js";

export const DEMO_CUSTOMER_BOOKINGS = Object.freeze([
  {
    id: "b1111111-1111-4111-8111-111111111111",
    bookingCode: "DEMO-HIST-CONFIRMED-01",
    showtimeId: DEMO_SHOWTIME_IDS[12], // Yesterday completed showtime (Room 1, Cinema Quận 1)
    reservationId: "b1111111-1111-4111-8111-222222222221",
    selectionId: "b1111111-1111-4111-8111-333333333331",
    confirmingPaymentId: "b1111111-1111-4111-8111-444444444441",
    status: "confirmed",
    ticketTotalVnd: 95000,
    concessionTotalVnd: 0,
    totalAmountVnd: 95000,
  },
  {
    id: "b2222222-2222-4222-8222-222222222222",
    bookingCode: "DEMO-HIST-CANCELLED-02",
    showtimeId: DEMO_SHOWTIME_IDS[7], // Same-day completed showtime (Room 3, Cinema Thủ Đức)
    reservationId: "b2222222-2222-4222-8222-222222222221",
    selectionId: "b2222222-2222-4222-8222-333333333331",
    confirmingPaymentId: "b2222222-2222-4222-8222-444444444441",
    status: "cancelled",
    ticketTotalVnd: 85000,
    concessionTotalVnd: 0,
    totalAmountVnd: 85000,
  },
]);

/**
 * Backfill ticket and confirming payment details without changing an issued QR or user edits.
 * @param {import("knex").Knex.Transaction} trx
 * @param {(typeof DEMO_CUSTOMER_BOOKINGS)[number]} spec
 * @param {string} customerId
 */
async function ensureDemoBookingDetails(trx, spec, customerId) {
  const booking = await trx("bookings")
    .where({
      id: spec.id,
      user_id: customerId,
      showtime_id: spec.showtimeId,
      status: spec.status,
    })
    .forUpdate()
    .first(
      "confirmed_at",
      "cancelled_at",
      "confirming_payment_id",
      "total_amount_vnd",
      "refund_status",
    );
  if (
    !booking?.confirmed_at ||
    (spec.status === "cancelled" && !booking.cancelled_at)
  )
    return;
  // BR-95 attributes cancellation refunds to the confirming payment only.
  const cancelled = spec.status === "cancelled";
  if (
    booking.confirming_payment_id === spec.confirmingPaymentId &&
    Number(booking.total_amount_vnd) === spec.totalAmountVnd &&
    booking.refund_status === (cancelled ? "completed" : "none")
  ) {
    await trx("booking_payments")
      .insert({
        booking_id: spec.id,
        operation_id: spec.confirmingPaymentId,
        payment_id: spec.confirmingPaymentId,
        execution_mode: "simulated",
        amount_vnd: spec.totalAmountVnd,
        collected_amount_vnd: spec.totalAmountVnd,
        attempt_status: "succeeded",
        compensation_status: cancelled ? "completed" : "none",
        compensation_reason: cancelled ? "user_cancellation" : null,
        compensation_completed_at: booking.cancelled_at,
      })
      .onConflict()
      .ignore();
  }
  const selection = await trx("seat_selections")
    .where({ id: spec.selectionId, booking_id: spec.id })
    .first("id");
  if (!selection) return;
  await trx("tickets")
    .insert({
      booking_id: spec.id,
      showtime_id: spec.showtimeId,
      seat_selection_id: selection.id,
      qr_token: generateOpaqueQrToken(),
      status: spec.status === "confirmed" ? "valid" : "cancelled",
      issued_at: booking.confirmed_at,
      cancelled_at: booking.cancelled_at,
    })
    .onConflict("seat_selection_id")
    .ignore();
}

/**
 * Idempotent local/test seed creating historical demo bookings for `customer@cinema.local`
 * on already-completed demo showtimes without touching upcoming `on_sale` seat inventory.
 * @param {import("knex").Knex} knex
 */
export async function seed(knex) {
  const demoSeedEnabled =
    process.env.DEMO_SEED_ENABLED === "true" &&
    process.env.NODE_ENV !== "production";

  if (!demoSeedEnabled) {
    return;
  }

  const customer = await knex("users")
    .where({ id: "aaaa1111-1111-4111-8111-111111111111" })
    .first("id", "email", "full_name", "phone");
  if (!customer) {
    return;
  }

  for (const spec of DEMO_CUSTOMER_BOOKINGS) {
    const existing = await knex("bookings").where({ id: spec.id }).first("id");
    if (existing) {
      await knex.transaction((trx) =>
        ensureDemoBookingDetails(trx, spec, customer.id),
      );
      continue;
    }

    const showtime = await knex("showtimes")
      .where({ id: spec.showtimeId })
      .first("id", "seat_map_version_id", "scheduled_start");
    if (!showtime) {
      continue;
    }

    const seat = await knex("seats")
      .where({
        seat_map_version_id: showtime.seat_map_version_id,
        is_active: true,
      })
      .orderBy(["grid_y", "grid_x", "seat_label"])
      .first("id", "seat_label", "seat_type");
    if (!seat) {
      continue;
    }

    const showtimeStart = new Date(showtime.scheduled_start);
    const createdAt = new Date(showtimeStart.getTime() - 2 * 60 * 60 * 1000);
    const lockedAt = new Date(createdAt.getTime() + 2 * 60 * 1000);
    const confirmedAt = new Date(createdAt.getTime() + 3 * 60 * 1000);
    const cancelledAt =
      spec.status === "cancelled"
        ? new Date(createdAt.getTime() + 15 * 60 * 1000)
        : null;
    const holdExpiresAt = new Date(createdAt.getTime() + 10 * 60 * 1000);

    await knex.transaction(async (trx) => {
      const inserted = await trx("bookings")
        .insert({
          id: spec.id,
          booking_code: spec.bookingCode,
          showtime_id: showtime.id,
          user_id: customer.id,
          contact_name: customer.full_name,
          contact_email: customer.email,
          contact_phone: customer.phone,
          status: spec.status,
          is_locked: true,
          locked_at: lockedAt,
          ticket_total_vnd: spec.ticketTotalVnd,
          concession_total_vnd: spec.concessionTotalVnd,
          total_amount_vnd: spec.totalAmountVnd,
          confirming_payment_id: spec.confirmingPaymentId,
          refund_status: spec.status === "cancelled" ? "completed" : "none",
          cancellation_source:
            spec.status === "cancelled" ? "customer_owner" : null,
          cancelled_by_user_id:
            spec.status === "cancelled" ? customer.id : null,
          confirmed_at: confirmedAt,
          cancelled_at: cancelledAt,
          created_at: createdAt,
          updated_at: cancelledAt ?? confirmedAt,
        })
        .onConflict("id")
        .ignore()
        .returning("id");

      if (inserted.length === 0) {
        return;
      }

      await trx("seat_reservations")
        .insert({
          id: spec.reservationId,
          booking_id: spec.id,
          showtime_id: showtime.id,
          status: "consumed",
          expires_at: holdExpiresAt,
          closed_at: confirmedAt,
          created_at: createdAt,
        })
        .onConflict("id")
        .ignore();

      let showtimeSeat = await trx("showtime_seats")
        .where({ showtime_id: showtime.id, seat_id: seat.id })
        .first("id");

      if (!showtimeSeat) {
        const [createdSeat] = await trx("showtime_seats")
          .insert({
            showtime_id: showtime.id,
            seat_id: seat.id,
            status: spec.status === "confirmed" ? "booked" : "available",
            active_reservation_id: null,
            confirmed_booking_id: spec.status === "confirmed" ? spec.id : null,
          })
          .onConflict(["showtime_id", "seat_id"])
          .ignore()
          .returning("id");
        showtimeSeat =
          createdSeat ??
          (await trx("showtime_seats")
            .where({ showtime_id: showtime.id, seat_id: seat.id })
            .first("id"));
      }

      await trx("seat_selections")
        .insert({
          id: spec.selectionId,
          booking_id: spec.id,
          price_table_id: null,
          seat_type: seat.seat_type,
          unit_label: seat.seat_label,
          unit_price_vnd: spec.ticketTotalVnd,
          is_active: true,
          created_at: createdAt,
        })
        .onConflict("id")
        .ignore();

      if (showtimeSeat) {
        await trx("seat_reservation_items")
          .insert({
            seat_reservation_id: spec.reservationId,
            showtime_seat_id: showtimeSeat.id,
          })
          .onConflict(["seat_reservation_id", "showtime_seat_id"])
          .ignore();

        await trx("seat_selection_items")
          .insert({
            seat_selection_id: spec.selectionId,
            showtime_seat_id: showtimeSeat.id,
          })
          .onConflict(["seat_selection_id", "showtime_seat_id"])
          .ignore();
      }
      await ensureDemoBookingDetails(trx, spec, customer.id);
    });
  }
}
