import { notFoundError } from "../errors/auth-errors.js";
import {
  readTicketProjection,
  resolvePostCommitTicketSummary,
} from "./checkout.js";
import { requireGuestGrant } from "./guest-checkout.js";
import { sha256Hex } from "./payload-crypto.js";
import { resolveTicketEmailStatus } from "./notification-client.js";
import { loadSelectionSeatGroups } from "./ticket-issuance.js";

/** @param {string | null} value */
function maskName(value) {
  const name = value?.trim();
  if (!name) return null;
  return name
    .split(/\s+/)
    .map((part) => {
      const letters = Array.from(part);
      return letters.length > 1 ? `${letters[0]}***` : "***";
    })
    .join(" ");
}

/** @param {string | null} value */
function maskEmail(value) {
  const at = value?.lastIndexOf("@") ?? -1;
  if (!value || at < 1 || at === value.length - 1) return null;
  return `${at > 1 ? Array.from(value)[0] : ""}***${value.slice(at)}`;
}

/** @param {import('knex').Knex} db @param {string} bookingId
 * @param {{userId?: string, otpGrant?: string, checkoutGrant?: string}} actor
 * @param {Parameters<typeof resolvePostCommitTicketSummary>[1]} options */
export async function readAuthorizedBookingDetail(
  db,
  bookingId,
  actor,
  options,
) {
  const { detail, projection } = await db.transaction(
    async (tx) => {
      const booking = await tx("bookings as booking")
        .join("showtimes as showtime", "showtime.id", "booking.showtime_id")
        .join("movies as movie", "movie.id", "showtime.movie_id")
        .join(
          "screening_rooms as room",
          "room.id",
          "showtime.screening_room_id",
        )
        .join(
          "cinema_clusters as cinema",
          "cinema.id",
          "room.cinema_cluster_id",
        )
        .where("booking.id", bookingId)
        .first(
          "booking.booking_code",
          "booking.status",
          "booking.user_id",
          "booking.contact_name",
          "booking.contact_email",
          "booking.total_amount_vnd",
          "booking.refund_status",
          "movie.title as movie_title",
          "room.name as room_name",
          "cinema.name as cinema_name",
          "showtime.format",
          "showtime.scheduled_start",
          "showtime.scheduled_end",
          "showtime.status as showtime_status",
          tx.raw(
            "clock_timestamp() < showtime.scheduled_start as before_start",
          ),
        );
      if (!booking) throw notFoundError();
      if (actor.userId) {
        if (booking.user_id !== actor.userId) throw notFoundError();
      } else if (actor.otpGrant) {
        const grant = await tx("booking_lookup_challenges")
          .where({
            booking_id: bookingId,
            grant_hash: sha256Hex(actor.otpGrant),
          })
          .where("grant_expires_at", ">", tx.raw("clock_timestamp()"))
          .first("id");
        if (!grant) throw notFoundError();
      } else {
        if (
          !actor.checkoutGrant ||
          booking.user_id ||
          booking.status !== "confirmed"
        )
          throw notFoundError();
        await requireGuestGrant(tx, sha256Hex(actor.checkoutGrant), bookingId);
      }

      const groups = await loadSelectionSeatGroups(tx, bookingId);
      const prices = await tx("seat_selections")
        .where({ booking_id: bookingId, is_active: true })
        .select("id", "unit_price_vnd");
      const priceBySelection = new Map(
        prices.map((row) => [row.id, row.unit_price_vnd]),
      );
      const groupBySelection = new Map(
        groups.map((group) => [group.selectionId, group]),
      );
      const concessions = await tx("concession_selections")
        .where({ booking_id: bookingId })
        .orderBy(["combo_name_snapshot", "id"])
        .select({
          name: "combo_name_snapshot",
          quantity: "quantity",
          unitPriceVnd: "unit_price_vnd",
        });
      const ticketRows = await tx("tickets")
        .where({ booking_id: bookingId })
        .orderBy("id")
        .select("id", "seat_selection_id", "status", "qr_token");
      const tickets = ticketRows.map((ticket) => {
        const group = groupBySelection.get(ticket.seat_selection_id);
        return {
          ticketId: ticket.id,
          seatLabels: group.seatLabels,
          seatType: group.seatType,
          status: ticket.status,
          ...(booking.status === "confirmed" && ticket.status === "valid"
            ? { qrPayload: ticket.qr_token }
            : {}),
        };
      });
      const reason =
        booking.status !== "confirmed"
          ? "BOOKING_NOT_CONFIRMED"
          : booking.showtime_status !== "on_sale" || !booking.before_start
            ? "SHOWTIME_CLOSED"
            : ticketRows.some((ticket) => ticket.status === "checked_in")
              ? "TICKET_CHECKED_IN"
              : null;
      return {
        projection: await readTicketProjection(tx, bookingId, booking.status),
        detail: {
          bookingId,
          bookingCode: booking.booking_code,
          status: booking.status,
          movieTitle: booking.movie_title,
          cinemaName: booking.cinema_name,
          roomName: booking.room_name,
          scheduledStart: booking.scheduled_start,
          format: booking.format,
          durationMinutes:
            (+booking.scheduled_end - +booking.scheduled_start) / 60_000,
          maskedName: maskName(booking.contact_name),
          maskedEmail: maskEmail(booking.contact_email),
          seats: groups.map(({ selectionId, seatLabels, seatType }) => ({
            seatLabels,
            seatType,
            amountVnd: Number(priceBySelection.get(selectionId)),
          })),
          concessions,
          totalVnd: Number(booking.total_amount_vnd),
          tickets,
          cancellation: { eligible: reason === null, reason },
          refundStatus: booking.refund_status,
        },
      };
    },
    { isolationLevel: "repeatable read", readOnly: true },
  );

  const emailStatus =
    projection.outboxStatus === "delivered" && projection.deliveryId
      ? (await resolvePostCommitTicketSummary(projection, options)).emailStatus
      : resolveTicketEmailStatus({ ...projection, peerResult: null });
  return { ...detail, emailStatus };
}
