import { randomUUID } from "node:crypto";
import { checkoutContactSchema } from "@cinema-booking-system/shared/schemas";
import { AppError } from "../errors/app-error.js";
import { notFoundError } from "../errors/auth-errors.js";
import { createPriceTableRepository } from "../repositories/price-table-repository.js";
import { createConcessionComboRepository } from "../repositories/concession-combo-repository.js";
import { showtimeSummaries } from "../repositories/showtime-repository.js";
import { createPricingService } from "./pricing-service.js";
import { requireGuestGrant } from "./guest-checkout.js";
import { sha256Hex } from "./payload-crypto.js";

export function bookingPricing(db) {
  return createPricingService({
    priceTableRepository: createPriceTableRepository(db),
    concessionComboRepository: createConcessionComboRepository(db),
  });
}

function reject(code, statusCode = 409) {
  throw new AppError({
    code,
    statusCode,
    message: "Checkout cannot proceed. Review the current booking.",
  });
}

async function options(trx, { q, page, pageSize }) {
  const query = trx("concession_combos").where({ is_active: true });
  if (q) query.whereRaw("strpos(lower(name), lower(?)) > 0", [q]);
  const { count } = await query.clone().count("* as count").first();
  const items = await query
    .select("id", "name", "description", "unit_price_vnd as unitPriceVnd")
    .orderBy(["name", "id"])
    .limit(pageSize)
    .offset((page - 1) * pageSize);
  return { items, page, pageSize, totalItems: Number(count) };
}

async function contactFor(trx, b) {
  const raw = b.contact_email
    ? {
        fullName: b.contact_name,
        email: b.contact_email,
        phone: b.contact_phone,
      }
    : b.user_id
      ? await trx("users")
          .where({ id: b.user_id })
          .first("full_name as fullName", "email", "phone")
      : null;
  if (!raw) return null;
  const normalized = checkoutContactSchema.safeParse(raw);
  return normalized.success ? normalized.data : raw;
}

async function selectedSeats(trx, id, hold) {
  const rows = await trx("seat_selections as sel")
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
    )
    .orderBy(["seat.grid_y", "seat.grid_x", "ss.id"]);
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

async function price(trx, booking, seats, concessions, contact, readOnly) {
  const active = await trx("concession_combos")
    .whereIn(
      "id",
      concessions.map((c) => c.comboId),
    )
    .where({ is_active: true })
    .pluck("id");
  const unavailableComboIds = concessions
    .map((c) => c.comboId)
    .filter((id) => !active.includes(id));
  if (unavailableComboIds.length)
    return {
      unavailableComboIds,
      quote: null,
      reviewStatus: "combo_unavailable",
      code: "COMBO_UNAVAILABLE",
    };
  try {
    const raw = await bookingPricing(trx).quoteBookingPricing({
      showtimeId: booking.showtime_id,
      seats,
      concessionRequests: concessions,
    });
    const { priceTableId, seatSubtotalVnd, concessionSubtotalVnd, totalVnd } =
      raw;
    const reviewVersion = sha256Hex(
      JSON.stringify([booking.id, booking.booking_version, contact, raw]),
    );
    const quote = {
      reviewVersion,
      seatSubtotalVnd,
      concessionSubtotalVnd,
      totalVnd,
      seats: raw.seats.map(({ unitId, seatLabels, unitPriceVnd }) => ({
        unitId,
        seatLabels,
        unitPriceVnd,
      })),
      concessions: raw.concessions.map(
        ({ comboId, name, quantity, unitPriceVnd }) => ({
          comboId,
          name,
          quantity,
          unitPriceVnd,
        }),
      ),
    };
    return {
      priceTableId,
      quote,
      unavailableComboIds,
      reviewStatus: checkoutContactSchema.safeParse(contact).success
        ? "ready"
        : "contact_required",
      code: null,
    };
  } catch (error) {
    // A catalog change can invalidate a previously valid line. Keep the
    // authorized selection/version readable for removal, never an invalid total.
    if (
      readOnly &&
      error.code === "VALIDATION_ERROR" &&
      error.details?.some((detail) => detail.field === "concessions")
    ) {
      return {
        quote: null,
        reviewStatus: "pricing_unavailable",
        unavailableComboIds,
      };
    }
    const status = {
      PRICE_TABLE_UNAVAILABLE: "pricing_unavailable",
      PRICE_TABLE_CONFLICT: "pricing_conflict",
    }[error.code];
    if (!status) throw error;
    return {
      quote: null,
      reviewStatus: status,
      code: error.code,
      unavailableComboIds,
    };
  }
}

async function save(trx, view, selectionIds, priceTableId) {
  const { id, quote, contact, checkoutLocked } = view;
  await trx("concession_selections").where({ booking_id: id }).delete();
  if (quote.concessions.length)
    await trx("concession_selections").insert(
      quote.concessions.map((c) => ({
        booking_id: id,
        concession_combo_id: c.comboId,
        combo_name_snapshot: c.name,
        unit_price_vnd: c.unitPriceVnd,
        quantity: c.quantity,
        subtotal_vnd: c.unitPriceVnd * c.quantity,
      })),
    );
  for (const [index, seat] of quote.seats.entries()) {
    await trx("seat_selections").where({ id: selectionIds[index] }).update({
      unit_price_vnd: seat.unitPriceVnd,
      price_table_id: priceTableId,
    });
  }
  const updated = await trx("bookings")
    .where({ id, is_locked: false, status: "pending" })
    .whereRaw("clock_timestamp() < least(?::timestamptz, ?::timestamptz)", [
      view.holdExpiresAt,
      view.showtime.scheduledStart,
    ])
    .update({
      booking_version: view.bookingVersion,
      contact_name: contact?.fullName ?? null,
      contact_email: contact?.email ?? null,
      contact_phone: contact?.phone ?? null,
      is_locked: checkoutLocked,
      locked_at: checkoutLocked ? trx.raw("clock_timestamp()") : null,
      updated_at: trx.raw("clock_timestamp()"),
      ticket_total_vnd: quote.seatSubtotalVnd,
      concession_total_vnd: quote.concessionSubtotalVnd,
      total_amount_vnd: quote.totalVnd,
    });
  if (!updated) reject("HOLD_EXPIRED");
}

export function reviewEligibility({ showtime: s, hold, held, status, now }) {
  const bookable =
    s.status === "on_sale" &&
    s.movie_active &&
    s.room_active &&
    s.cinema_active &&
    now < s.scheduled_start;
  const eligible =
    bookable &&
    held &&
    hold.status === "active" &&
    status === "pending" &&
    now < hold.expires_at;
  return { eligible, bookable };
}

export async function checkout(db, { id, actor, input, key, query }) {
  return db.transaction(
    async (trx) => {
      const owner = actor.userId
        ? { user_id: actor.userId }
        : { user_id: null, checkout_token_hash: actor.guestHash };
      const target = await trx("bookings")
        .where({ id, ...owner })
        .first("showtime_id");
      if (!target) throw notFoundError();
      // Match reserveSeats and expiry workers: showtime before booking.
      if (input)
        await trx("showtimes")
          .where({ id: target.showtime_id })
          .forUpdate()
          .first();
      const b = await trx("bookings")
        .where({ id, ...owner })
        .first();
      if (!b) throw notFoundError();
      if (actor.guestHash) await requireGuestGrant(trx, actor.guestHash, id);
      if (query) return options(trx, query);
      const confirmation = await trx("checkout_confirmations")
        .where({ booking_id: id })
        .first("*", trx.raw("expires_at > clock_timestamp() as live"));
      if (key && confirmation?.key === key && confirmation.live) {
        if (
          input.expectedVersion !== confirmation.expected_version ||
          input.reviewVersion !== confirmation.review_version
        )
          reject("IDEMPOTENCY_CONFLICT");
        return confirmation.result;
      }
      if (input && b.is_locked) reject("CHECKOUT_LOCKED");
      if (input && b.booking_version !== input.expectedVersion)
        reject("BOOKING_VERSION_CONFLICT");
      // Prevent inserts, archives and calendar changes between repricing and lock.
      if (input)
        await trx.raw(
          "LOCK TABLE price_tables, holiday_dates, concession_combos IN SHARE MODE",
        );
      const s = await showtimeSummaries(trx)
        .where("s.id", b.showtime_id)
        .first(
          "m.is_active as movie_active",
          "r.is_active as room_active",
          "c.is_active as cinema_active",
        );
      const hold = await trx("seat_reservations")
        .where({ booking_id: id })
        .orderBy("created_at", "desc")
        .first();
      if (!hold) throw notFoundError();
      const { held, seats, selectionIds } = await selectedSeats(trx, id, hold);
      const {
        rows: [clock],
      } = await trx.raw("select clock_timestamp() as now");
      const { bookable, eligible } = reviewEligibility({
        showtime: s,
        hold,
        held,
        status: b.status,
        now: clock.now,
      });
      if (input && !eligible)
        reject(bookable ? "HOLD_EXPIRED" : "SHOWTIME_CLOSED");
      const showtime = {
        id: s.id,
        movieId: s.movie_id,
        movieTitle: s.movie_title,
        cinema: { id: s.cinema_id, name: s.cinema_name },
        roomName: s.room_name,
        scheduledStart: s.scheduled_start.toISOString(),
        format: s.format,
        bookable,
      };
      const current = {
        status: b.status,
        serverTime: clock.now.toISOString(),
        showtime,
        holdExpiresAt: hold.expires_at.toISOString(),
        heldUnitIds: eligible ? seats.map((u) => u.unitId) : [],
      };
      if (b.is_locked && !confirmation) reject("CHECKOUT_LOCKED");
      if (confirmation)
        return {
          ...confirmation.result,
          ...current,
          showtime: { ...confirmation.result.showtime, bookable },
          canStartNewAttempt: eligible,
          reviewStatus: eligible ? "locked" : "ineligible",
        };
      const rawContact = input?.contact ?? (await contactFor(trx, b));
      const contact = key ? checkoutContactSchema.parse(rawContact) : rawContact;
      const concessions =
        input?.concessions
          ?.filter((c) => c.quantity > 0)
          .sort((a, b) => a.comboId.localeCompare(b.comboId)) ??
        (await trx("concession_selections")
          .where({ booking_id: id })
          .select("concession_combo_id as comboId", "quantity")
          .orderBy("concession_combo_id"));
      if (input && !key) b.booking_version = randomUUID();
      const pricing = await price(trx, b, seats, concessions, contact, !input);
      if (input && pricing.code) reject(pricing.code);
      if (key && input.reviewVersion !== pricing.quote.reviewVersion)
        reject("QUOTE_CHANGED");
      const view = {
        ...current,
        id,
        bookingVersion: key ? randomUUID() : b.booking_version,
        seatLabels: seats.flatMap((u) => u.seatLabels),
        contact,
        concessions,
        checkoutLocked: Boolean(key),
        reviewStatus: !eligible
          ? "ineligible"
          : key
            ? "locked"
            : pricing.reviewStatus,
        quote: pricing.quote,
        unavailableComboIds: pricing.unavailableComboIds,
        allowedPaymentModes: ["simulated"],
        latestAttempt: null,
        canStartNewAttempt: Boolean(key),
        compensations: [],
        tickets: { available: false, count: 0, emailStatus: "not_queued" },
      };
      if (input) await save(trx, view, selectionIds, pricing.priceTableId);
      if (key)
        await trx("checkout_confirmations").insert({
          booking_id: id,
          key,
          expected_version: input.expectedVersion,
          review_version: input.reviewVersion,
          result: JSON.stringify(view),
          expires_at: trx.raw("clock_timestamp()+interval '24 hours'"),
        });
      return view;
    },
    input ? {} : { isolationLevel: "repeatable read", readOnly: true },
  );
}
