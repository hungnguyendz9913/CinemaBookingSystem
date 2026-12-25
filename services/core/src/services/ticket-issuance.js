import { randomBytes, randomUUID } from "node:crypto";
import {
  NOTIFICATION_TEMPLATE_TYPES,
  S2S_CONTRACTS,
} from "@cinema-booking-system/shared/contracts";
import {
  emailSchema,
  ticketEmailJobDataSchema,
} from "@cinema-booking-system/shared/schemas";
import { showtimeSummaries } from "../repositories/showtime-repository.js";
import {
  encryptOutboxSecret,
  parseEncryptionKey,
} from "./payload-crypto.js";

const QR_TOKEN_PREFIX = "tkt_";
const QR_TOKEN_ENTROPY_BYTES = 24;

/**
 * Generate a cryptographically random opaque QR ticket token (192-bit CSPRNG, 36 ASCII chars <= 128).
 * Contains zero PII or predictable identifiers (BR-46, SEC-08).
 * @returns {string}
 */
export function generateOpaqueQrToken() {
  return `${QR_TOKEN_PREFIX}${randomBytes(QR_TOKEN_ENTROPY_BYTES).toString("base64url")}`;
}

/**
 * Build deterministic TicketEmail ticket items matching Regular (1 seat), VIP (1 seat),
 * and Couple (2 physical seats, 1 QR) cardinality (DEC-07).
 * @param {Array<{ selectionId: string, seatType: string, seatLabels: string[] }>} selections
 * @param {Array<{ id: string, seat_selection_id: string, qr_token: string }>} issuedTickets
 */
export function buildTicketEmailItems(selections, issuedTickets) {
  if (!Array.isArray(selections) || selections.length === 0) {
    throw new Error("Cannot issue tickets for empty seat selections");
  }
  const ticketBySelection = new Map(
    issuedTickets.map((ticket) => [ticket.seat_selection_id, ticket]),
  );

  return selections.map((selection) => {
    const expectedSeatCount = selection.seatType === "couple" ? 2 : 1;
    if (
      !Array.isArray(selection.seatLabels) ||
      selection.seatLabels.length !== expectedSeatCount
    ) {
      throw new Error(
        `Invalid seat cardinality for ${selection.seatType} selection ${selection.selectionId}`,
      );
    }
    const ticket = ticketBySelection.get(selection.selectionId);
    if (!ticket) {
      throw new Error(
        `Missing persisted ticket for selection ${selection.selectionId}`,
      );
    }
    return {
      ticketId: ticket.id,
      seatLabels: [...selection.seatLabels],
      qrPayload: ticket.qr_token,
    };
  });
}

/**
 * Assemble one encrypted core_outbox_events record for ticket_e_tickets delivery (AD-04, DEC-10, SEC-08).
 * @param {{
 *   deliveryId: string,
 *   requestId: string,
 *   keySpec: { keyId: string, key: Buffer },
 *   booking: { id: string, booking_code: string, user_id?: string | null, contact_email?: string | null },
 *   showtime: { movie_title: string, cinema_name: string, room_name: string, scheduled_start: Date | string },
 *   tickets: Array<{ ticketId: string, seatLabels: string[], qrPayload: string }>,
 * }} params
 */
export function buildTicketEmailOutboxRecord({
  deliveryId,
  requestId,
  keySpec,
  booking,
  showtime,
  tickets,
}) {
  const parsedEmail = emailSchema.safeParse(booking?.contact_email);
  if (!parsedEmail.success) {
    throw new Error("Confirmed booking is missing a valid contact_email");
  }
  if (!Array.isArray(tickets) || tickets.length === 0) {
    throw new Error("Ticket email requires at least one issued ticket");
  }

  const scheduledStartIso =
    showtime.scheduled_start instanceof Date
      ? showtime.scheduled_start.toISOString()
      : new Date(showtime.scheduled_start).toISOString();

  const data = ticketEmailJobDataSchema.parse({
    bookingId: booking.id,
    bookingCode: booking.booking_code,
    movieTitle: showtime.movie_title,
    cinemaName: showtime.cinema_name,
    roomName: showtime.room_name,
    scheduledStart: scheduledStartIso,
    tickets,
  });

  const aad = `${S2S_CONTRACTS.TICKET_E_TICKETS_EVENT_TYPE}:${deliveryId}`;
  const encrypted = encryptOutboxSecret(
    { recipientEmail: parsedEmail.data, data },
    keySpec,
    aad,
  );

  return {
    operation_id: deliveryId,
    target_service: "notification",
    event_type: S2S_CONTRACTS.TICKET_E_TICKETS_EVENT_TYPE,
    aggregate_id: booking.id,
    request_id: requestId,
    payload: {
      templateType: NOTIFICATION_TEMPLATE_TYPES.TICKET_E_TICKETS,
      bookingId: booking.id,
      userId: booking.user_id ?? null,
      sendBefore: scheduledStartIso,
      encrypted,
    },
  };
}

/**
 * Group ordered seat selection query rows into per-unit seat-label arrays.
 * @param {Array<{ selection_id: string, seat_type: string, seat_label: string }>} rows
 * @returns {Array<{ selectionId: string, seatType: string, seatLabels: string[] }>}
 */
export function groupSelectionSeatLabels(rows) {
  const grouped = new Map();
  for (const row of rows) {
    if (!grouped.has(row.selection_id)) {
      grouped.set(row.selection_id, {
        selectionId: row.selection_id,
        seatType: row.seat_type,
        seatLabels: [],
      });
    }
    grouped.get(row.selection_id).seatLabels.push(row.seat_label);
  }
  return Array.from(grouped.values());
}

/**
 * Load ordered active seat selections with physical seat labels for ticket issuance.
 * @param {import("knex").Knex.Transaction} tx
 * @param {string} bookingId
 * @param {string[]} [selectionIds]
 */
export async function loadSelectionSeatGroups(tx, bookingId, selectionIds) {
  const query = tx("seat_selections as sel")
    .join("seat_selection_items as item", "item.seat_selection_id", "sel.id")
    .join("showtime_seats as ss", "ss.id", "item.showtime_seat_id")
    .join("seats as seat", "seat.id", "ss.seat_id")
    .where({ "sel.booking_id": bookingId, "sel.is_active": true })
    .select("sel.id as selection_id", "sel.seat_type", "seat.seat_label")
    .orderBy(["seat.grid_y", "seat.grid_x", "seat.seat_label", "ss.id"]);
  if (selectionIds) query.whereIn("sel.id", selectionIds);
  const rows = await query;

  return groupSelectionSeatLabels(rows);
}

/**
 * Create the transactional confirmation writer invoked inside settleSuccessfulPayment (AD-02, FR-08, DEC-07).
 * Persists unique opaque tickets once per SeatSelection and records one encrypted ticket_e_tickets outbox job.
 * @param {{ config: { OUTBOX_ENCRYPTION_KEY: string } }} deps
 * @returns {import("./payment-disposition.js").WriteTicketIntent}
 */
export function createTicketIntentWriter({ config }) {
  const keySpec = parseEncryptionKey(config.OUTBOX_ENCRYPTION_KEY);

  return async function writeTicketIntent(tx, { booking, selectionIds, requestId }) {
    if (!booking?.id || !booking?.showtime_id || !booking?.booking_code) {
      throw new Error("Missing confirmed booking reference for ticket issuance");
    }
    if (!Array.isArray(selectionIds) || selectionIds.length === 0) {
      throw new Error("Cannot confirm booking with zero seat selections");
    }

    const selections = await loadSelectionSeatGroups(
      tx,
      booking.id,
      selectionIds,
    );
    if (selections.length !== selectionIds.length) {
      throw new Error("Seat selections could not be resolved for ticket issuance");
    }

    const showtime = await showtimeSummaries(tx)
      .where("s.id", booking.showtime_id)
      .first();
    if (!showtime) {
      throw new Error("Showtime metadata missing during ticket issuance");
    }

    const ticketRows = selections.map((selection) => ({
      booking_id: booking.id,
      showtime_id: booking.showtime_id,
      seat_selection_id: selection.selectionId,
      qr_token: generateOpaqueQrToken(),
      status: "valid",
    }));

    await tx("tickets")
      .insert(ticketRows)
      .onConflict("seat_selection_id")
      .ignore();

    const issuedTickets = await tx("tickets")
      .where({ booking_id: booking.id })
      .whereIn("seat_selection_id", selectionIds)
      .select("id", "seat_selection_id", "qr_token");

    const ticketItems = buildTicketEmailItems(selections, issuedTickets);

    const existingOutbox = await tx("core_outbox_events")
      .where({
        aggregate_id: booking.id,
        target_service: "notification",
        event_type: S2S_CONTRACTS.TICKET_E_TICKETS_EVENT_TYPE,
      })
      .first("id");

    if (!existingOutbox) {
      const outboxRecord = buildTicketEmailOutboxRecord({
        deliveryId: randomUUID(),
        requestId: requestId || randomUUID(),
        keySpec,
        booking: {
          id: booking.id,
          booking_code: booking.booking_code,
          user_id: booking.user_id ?? null,
          contact_email: booking.contact_email ?? null,
        },
        showtime,
        tickets: ticketItems,
      });
      await tx("core_outbox_events").insert(outboxRecord);
    }
  };
}
