import { randomUUID } from "node:crypto";
import { countPhysicalSeats, createsIsolatedSeat, ERROR_CODES, MAX_PHYSICAL_SEATS_PER_BOOKING } from "@cinema-booking-system/shared";
import { AppError } from "../errors/app-error.js";
import { notFoundError, unauthorizedError } from "../errors/auth-errors.js";
import { liveGuestSession, requireGuestGrant } from "../services/guest-checkout.js";
import { expirePendingBookings, groupSeatInventory, publicShowtimeSummaries, showtimeSeatInventory } from "./showtime-repository.js";

/** @param {string} code @param {string} message @param {number} [statusCode] */
function holdError(code, message, statusCode = 409) {
  return new AppError({ code, message, statusCode });
}

/** @typedef {{userId: string, guestHash?: never} | {userId?: never, guestHash: string}} CheckoutActor */

/** @param {import("knex").Knex} trx @param {string} guestHash */
async function remainingGuestCookieMs(trx, guestHash) {
  const { rows } = await trx.raw(`
    select greatest(0, floor(extract(epoch from (max(expires_at) - clock_timestamp())) * 1000))::int as remaining_ms
    from guest_checkout_grants where token_hash = ?`, [guestHash]);
  return rows[0].remaining_ms;
}

/**
 * @param {import("knex").Knex} trx @param {CheckoutActor} actor @param {string} ipHash
 * @param {{principal: number, ip: number}} limits
 */
async function enforceActiveHoldQuota(trx, actor, ipHash, limits) {
  const active = trx("seat_reservations as hold")
    .join("bookings as booking", "booking.id", "hold.booking_id")
    .join("showtimes as showtime", "showtime.id", "hold.showtime_id")
    .where({ "hold.status": "active", "booking.status": "pending", "showtime.status": "on_sale" })
    .where("hold.expires_at", ">", trx.raw("clock_timestamp()"))
    .where("showtime.scheduled_start", ">", trx.raw("clock_timestamp()"));
  const ownership = actor.userId ? { "booking.user_id": actor.userId } : { "booking.checkout_token_hash": actor.guestHash };
  const principal = await active.clone().where(ownership).count({ count: "*" }).first();
  const ip = await active.where("booking.client_key_hash", ipHash).count({ count: "*" }).first();
  if (Number(principal.count) >= limits.principal || Number(ip.count) >= limits.ip) {
    throw holdError(ERROR_CODES.RATE_LIMIT_EXCEEDED, "Too many active seat holds", 429);
  }
}

/**
 * Write a hold against the locked showtime inventory (API design §§2.1 and 6).
 * @param {import("knex").Knex} db
 * @param {{showtimeId: string, actor: CheckoutActor, ipHash: string, limits: {principal: number, ip: number}, key: string, input: {unitIds: string[], bookingId?: string, expectedVersion?: string}}} command
 */
export async function reserveSeats(db, { showtimeId, actor, ipHash, limits, key, input }) {
  const { bookingId, expectedVersion, unitIds } = input;
  const principal = actor.userId ? `customer:${actor.userId}` : `guest:${actor.guestHash}`;
  const replayKey = { showtime_id: showtimeId, principal, key };
  const canonicalInput = [bookingId ?? null, expectedVersion ?? null, [...unitIds].sort()];

  return db.transaction(async (trx) => {
    // This ordering serializes cross-showtime quota checks without changing the seat lock order.
    for (const scope of [principal, `ip:${ipHash}`].sort()) {
      await trx.raw("select pg_advisory_xact_lock(hashtextextended(?, 0))", [scope]);
    }
    if (actor.guestHash && !await liveGuestSession(trx, actor.guestHash).first("session.token_hash")) {
      throw unauthorizedError("Guest checkout session is missing or expired");
    }
    const showtime = await trx("showtimes").where({ id: showtimeId }).forUpdate().first();
    if (!showtime) throw notFoundError();

    const ownership = actor.userId ? { user_id: actor.userId } : { user_id: null, checkout_token_hash: actor.guestHash };
    const booking = bookingId && await trx("bookings")
      .where({ id: bookingId, showtime_id: showtimeId, ...ownership }).first();
    if (bookingId && !booking) throw notFoundError();
    if (booking && actor.guestHash) await requireGuestGrant(trx, actor.guestHash, booking.id);

    const replay = await trx("booking_hold_replays").where(replayKey)
      .where("expires_at", ">", trx.raw("clock_timestamp()")).first("input", "result");
    if (replay) {
      if (actor.guestHash) await requireGuestGrant(trx, actor.guestHash, replay.result.body.bookingId);
      if (JSON.stringify(replay.input) !== JSON.stringify(canonicalInput)) {
        throw holdError(ERROR_CODES.IDEMPOTENCY_CONFLICT, "This intent key was used with different inputs");
      }
      return { ...replay.result, guestCookieMs: actor.guestHash ? await remainingGuestCookieMs(trx, actor.guestHash) : 0 };
    }

    if (!await publicShowtimeSummaries(trx).where("s.id", showtimeId).first()) throw notFoundError();
    const expiredSeatIds = await expirePendingBookings(trx, showtimeId, true);
    const previousHold = booking && await trx("seat_reservations")
      .where({ booking_id: booking.id, status: "active" }).forUpdate().first();
    const inventory = await showtimeSeatInventory(trx, showtimeId)
      .where("seat.seat_map_version_id", showtime.seat_map_version_id)
      .select("ss.active_reservation_id").orderBy("ss.id").forUpdate("ss");
    const clock = await trx.select(trx.raw(
      "business_time.now as server_time, business_time.now < ?::timestamptz as before_start, business_time.now < ?::timestamptz as before_expiry",
      [showtime.scheduled_start, previousHold?.expires_at ?? null],
    )).from(trx.raw("(select clock_timestamp() as now) as business_time")).first();
    if (showtime.status !== "on_sale" || !clock.before_start) {
      throw holdError(ERROR_CODES.SHOWTIME_CLOSED, "This showtime is closed for seat reservations");
    }
    if (booking?.is_locked) throw holdError(ERROR_CODES.CHECKOUT_LOCKED, "Checkout is already locked");
    if (booking && (!previousHold || !clock.before_expiry || booking.status !== "pending")) {
      throw holdError(ERROR_CODES.HOLD_EXPIRED, "The active hold has expired");
    }
    if (booking && booking.booking_version !== expectedVersion) {
      throw holdError(ERROR_CODES.BOOKING_VERSION_CONFLICT, "Reload the current booking before changing seats");
    }
    if (!booking) await enforceActiveHoldQuota(trx, actor, ipHash, limits);

    const ordered = [...inventory].sort((left, right) => left.grid_y - right.grid_y || left.grid_x - right.grid_x);
    const units = groupSeatInventory(ordered);
    const byUnitId = new Map(units.map((unit) => [unit.unitId, unit]));
    const currentSeatIds = new Set(inventory.filter((seat) => previousHold && seat.active_reservation_id === previousHold.id)
      .map((seat) => seat.inventory_id));
    const ownedUnits = units.filter((unit) => unit.inventoryIds.every((id) => currentSeatIds.has(id)));
    const ownedIds = new Set(ownedUnits.map((unit) => unit.unitId));
    const requested = unitIds.map((id) => byUnitId.get(id));
    if (requested.some((unit) => !unit)) {
      throw holdError(ERROR_CODES.INVALID_SEAT_SELECTION, "Select complete units from this showtime", 422);
    }
    if (countPhysicalSeats(units, unitIds) > MAX_PHYSICAL_SEATS_PER_BOOKING) {
      throw holdError(ERROR_CODES.INVALID_SEAT_SELECTION,
        `A booking can hold at most ${MAX_PHYSICAL_SEATS_PER_BOOKING} physical seats`, 422);
    }
    if (requested.some((unit) => unit.status !== "available" && !ownedIds.has(unit.unitId))) {
      throw holdError(ERROR_CODES.SEAT_UNAVAILABLE, "One or more selected units are unavailable");
    }
    if (createsIsolatedSeat(units, unitIds, [...ownedIds])) {
      throw holdError(ERROR_CODES.INVALID_SEAT_SELECTION, "The selection creates an isolated seat", 422);
    }

    const bookingVersion = randomUUID();
    const reservationBookingId = booking?.id ?? randomUUID();
    if (booking) {
      await trx("bookings").where({ id: reservationBookingId }).update({ booking_version: bookingVersion, updated_at: clock.server_time });
      await trx("seat_reservations").where({ id: previousHold.id }).update({ status: "released", closed_at: clock.server_time });
      await trx("showtime_seats").where({ showtime_id: showtimeId, active_reservation_id: previousHold.id })
        .update({ status: "available", active_reservation_id: null, updated_at: clock.server_time });
      await trx("seat_selections").where({ booking_id: reservationBookingId, is_active: true }).update({ is_active: false });
    } else {
      await trx("bookings").insert({ id: reservationBookingId, booking_code: randomUUID().replaceAll("-", ""),
        showtime_id: showtimeId, user_id: actor.userId, checkout_token_hash: actor.guestHash,
        booking_version: bookingVersion, client_key_hash: ipHash });
      if (actor.guestHash) {
        await trx("guest_checkout_grants").insert({ token_hash: actor.guestHash, booking_id: reservationBookingId,
          expires_at: new Date(clock.server_time.getTime() + 30 * 60_000) });
      }
    }

    const expiresAt = previousHold?.expires_at ?? new Date(clock.server_time.getTime() + 600_000);
    const [hold] = await trx("seat_reservations").insert({
      booking_id: reservationBookingId, showtime_id: showtimeId, expires_at: expiresAt,
    }).returning("id");
    const requestedSeatIds = requested.flatMap((unit) => unit.inventoryIds);
    await trx("showtime_seats").whereIn("id", requestedSeatIds)
      .update({ status: "held", active_reservation_id: hold.id, updated_at: clock.server_time });
    await trx("seat_reservation_items").insert(requestedSeatIds.map((id) => ({ seat_reservation_id: hold.id, showtime_seat_id: id })));
    const selections = requested.map((unit) => ({ id: randomUUID(), booking_id: reservationBookingId,
      seat_type: unit.seatType, unit_label: unit.slots[0].coupleGroup ?? unit.slots[0].label }));
    await trx("seat_selections").insert(selections);
    await trx("seat_selection_items").insert(requested.flatMap((unit, index) => unit.inventoryIds.map((id) => ({
      seat_selection_id: selections[index].id, showtime_seat_id: id,
    }))));

    let seatVersion = String(showtime.seat_version);
    const previouslyHeldIds = new Set([...currentSeatIds, ...expiredSeatIds]);
    if (requestedSeatIds.length !== previouslyHeldIds.size || requestedSeatIds.some((id) => !previouslyHeldIds.has(id))) {
      const [changed] = await trx("showtimes").where({ id: showtimeId }).increment("seat_version", 1).returning("seat_version");
      seatVersion = String(changed.seat_version);
    }
    const result = {
      status: booking ? 200 : 201,
      body: { bookingId: reservationBookingId, holdId: hold.id, showtimeId, unitIds, bookingVersion,
        serverTime: clock.server_time.toISOString(), expiresAt: expiresAt.toISOString(), seatVersion },
    };
    await trx("booking_hold_replays").insert({ ...replayKey, input: JSON.stringify(canonicalInput), result: JSON.stringify(result),
      expires_at: trx.raw("clock_timestamp() + interval '24 hours'") })
      .onConflict(["showtime_id", "principal", "key"]).merge();
    return { ...result, guestCookieMs: actor.guestHash ? await remainingGuestCookieMs(trx, actor.guestHash) : 0 };
  });
}

/** @param {import("knex").Knex} db @param {number} [limit] */
export async function reapExpiredHolds(db, limit = 25) {
  const candidates = await db("seat_reservations as hold").join("showtimes as s", "s.id", "hold.showtime_id")
    .join("bookings as b", "b.id", "hold.booking_id")
    .where({ "hold.status": "active", "b.status": "pending" })
    .whereRaw("least(hold.expires_at, s.scheduled_start) <= clock_timestamp()")
    .groupBy("s.id").select("s.id")
    .orderByRaw("min(least(hold.expires_at, s.scheduled_start)), s.id").limit(limit);
  const changed = [];
  for (const { id } of candidates) {
    const released = await db.transaction(async (trx) => {
      const locked = await trx("showtimes").where({ id }).forUpdate().skipLocked().first("id");
      if (!locked) return false;
      const seats = await expirePendingBookings(trx, id, true);
      if (!seats.length) return false;
      await trx("showtimes").where({ id }).increment("seat_version", 1);
      return true;
    });
    if (released) changed.push(id);
  }
  return changed;
}
