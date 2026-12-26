import { ERROR_CODES, ROLES } from "@cinema-booking-system/shared/contracts";
import { AppError } from "../errors/app-error.js";
import {
  forbiddenError,
  notFoundError,
} from "../errors/auth-errors.js";
import { checkInRepository } from "../repositories/check-in-repository.js";
import { maskEmail, maskName } from "./booking-detail.js";
import { escapeLikePattern } from "./catalog-search.js";
import { sha256Hex } from "./payload-crypto.js";

/**
 * Convert a Date or ISO string to canonical UTC ISO string.
 * @param {Date | string | null | undefined} value
 * @returns {string | null}
 */
function toIsoTimestamp(value) {
  if (!value) return null;
  return value instanceof Date
    ? value.toISOString()
    : new Date(value).toISOString();
}

/**
 * Normalize validated audience-list pagination and filter options.
 * @param {{ page?: number, pageSize?: number, status?: string, q?: string }} filters
 */
export function normalizeAudienceFilters(filters = {}) {
  const page = filters.page ?? 1;
  const pageSize = filters.pageSize ?? 20;
  const trimmedQ = typeof filters.q === "string" ? filters.q.trim() : undefined;
  const q = trimmedQ && trimmedQ.length > 0 ? trimmedQ : undefined;
  return {
    page,
    pageSize,
    offset: (page - 1) * pageSize,
    status: filters.status,
    q,
    likePattern: q ? `%${escapeLikePattern(q)}%` : undefined,
  };
}

/**
 * Allowlist-only projection for OPS-10 `AudienceTicket` (`SEC-08`, `DEC-07`).
 * Never exposes `qr_token` or unmasked contact values.
 * @param {any} row
 * @param {{ selectionId: string, seatType: string, seatLabels: string[] } | undefined} seatGroup
 */
export function projectAudienceTicket(row, seatGroup) {
  const seatLabels = seatGroup?.seatLabels ?? [];
  const seatType = seatGroup?.seatType ?? "regular";
  return {
    ticketId: row.ticket_id,
    bookingId: row.booking_id,
    seatLabels: [...seatLabels],
    seatType,
    status: row.status,
    maskedName: maskName(row.contact_name ?? null),
    maskedEmail: maskEmail(row.contact_email ?? null),
    issuedAt: /** @type {string} */ (toIsoTimestamp(row.issued_at)),
    checkedInAt: toIsoTimestamp(row.checked_in_at),
    checkedInBy:
      row.checked_in_by_id && row.checked_in_by_name
        ? {
            id: row.checked_in_by_id,
            fullName: row.checked_in_by_name,
          }
        : null,
  };
}

/**
 * Assemble a `Page<AudienceTicket>` envelope.
 * @param {Array<ReturnType<typeof projectAudienceTicket>>} items
 * @param {{ page: number, pageSize: number }} paging
 * @param {number} totalItems
 */
export function buildAudiencePage(items, { page, pageSize }, totalItems) {
  return {
    items,
    page,
    pageSize,
    totalItems,
  };
}

/**
 * Read a scoped, paginated audience list for Staff/Manager (`OPS-10`, `UC-22`, `BP-08`).
 * Independent of the check-in cutoff window or showtime lifecycle status.
 * @param {import("knex").Knex} db
 * @param {{
 *   showtimeId: string,
 *   cinemaClusterId: string | null | undefined,
 *   filters: { page?: number, pageSize?: number, status?: string, q?: string },
 *   repository?: typeof checkInRepository,
 * }} input
 */
export function readShowtimeAudience(
  db,
  { showtimeId, cinemaClusterId, filters, repository = checkInRepository },
) {
  const normalized = normalizeAudienceFilters(filters);

  return db.transaction(
    async (tx) => {
      const showtime = await repository.findShowtimeScope(tx, showtimeId);
      if (!showtime || !cinemaClusterId || showtime.cinema_cluster_id !== cinemaClusterId) {
        throw notFoundError();
      }

      const { totalItems, rows, seatGroupsBySelectionId } =
        await repository.queryAudiencePage(tx, {
          showtimeId,
          offset: normalized.offset,
          pageSize: normalized.pageSize,
          status: normalized.status,
          likePattern: normalized.likePattern,
        });

      const items = rows.map((row) =>
        projectAudienceTicket(row, seatGroupsBySelectionId.get(row.seat_selection_id)),
      );
      return buildAudiencePage(items, normalized, totalItems);
    },
    { isolationLevel: "repeatable read", readOnly: true },
  );
}

/**
 * Atomically verify QR payload, cluster scope, booking/ticket status, and cutoff window
 * inside a single Core transaction using canonical `users -> showtimes -> bookings -> tickets` locks (`OPS-11`, `G-08`, `TK-02`, `AD-02`).
 * @param {import("knex").Knex} db
 * @param {{
 *   showtimeId: string,
 *   actor: { userId: string, role: string, cinemaClusterId: string | null, sessionVersion: number },
 *   key: string,
 *   qrPayload: string,
 *   repository?: typeof checkInRepository,
 * }} input
 */
export function admitTicketByQr(
  db,
  { showtimeId, actor, key, qrPayload, repository = checkInRepository },
) {
  const requestDigest = sha256Hex(JSON.stringify({ qrPayload }));

  return db.transaction(async (tx) => {
    // 1. Recheck live operational account & assigned cluster inside transaction (BR-101)
    const liveUser = await repository.findLiveOperatorForShare(tx, {
      userId: actor.userId,
      sessionVersion: actor.sessionVersion,
    });
    if (!liveUser) {
      throw new AppError({
        statusCode: 401,
        code: ERROR_CODES.AUTH_SESSION_REVOKED,
        message: "Session has been revoked or account is unavailable",
        headers: { "WWW-Authenticate": "Bearer" },
      });
    }
    if (
      (liveUser.role_code !== ROLES.STAFF && liveUser.role_code !== ROLES.MANAGER) ||
      !liveUser.cinema_cluster_id
    ) {
      throw forbiddenError("Operational check-in is not permitted for this account");
    }

    // 2. Lock selected showtime first and enforce cluster ownership (BR-92)
    const showtime = await repository.lockShowtimeForUpdate(tx, showtimeId);
    if (!showtime || showtime.cinema_cluster_id !== liveUser.cinema_cluster_id) {
      throw notFoundError();
    }

    // 3. Reconcile replay under (showtime_id, principal, key)
    const principal = `${liveUser.role_code}:${liveUser.id}`;
    const existingReplay = await repository.findCheckInReplay(tx, {
      showtimeId,
      principal,
      key,
    });
    if (existingReplay) {
      if (existingReplay.request_digest !== requestDigest) {
        throw new AppError({
          statusCode: 409,
          code: ERROR_CODES.IDEMPOTENCY_CONFLICT,
          message: "Idempotency-Key was reused with a different QR payload",
        });
      }
      return {
        ...existingReplay.response_body,
        replayed: true,
      };
    }

    // 4. Unlocked QR pre-check to avoid locking foreign showtime/booking rows on unknown/wrong-showtime QRs
    const discoveredTicket = await repository.findTicketByQrToken(tx, qrPayload);
    if (!discoveredTicket) {
      throw new AppError({
        statusCode: 422,
        code: ERROR_CODES.TICKET_INVALID,
        message: "Ticket QR code is invalid or unrecognized",
      });
    }
    if (discoveredTicket.showtime_id !== showtimeId) {
      throw new AppError({
        statusCode: 409,
        code: ERROR_CODES.TICKET_WRONG_SHOWTIME,
        message: "Ticket does not belong to the selected showtime",
      });
    }

    // 5. Canonical lock order: showtimes (locked) -> bookings -> tickets
    const lockedBooking = await repository.lockBookingForUpdate(
      tx,
      discoveredTicket.booking_id,
    );
    const lockedTicket = await repository.lockTicketForUpdate(
      tx,
      discoveredTicket.id,
    );
    if (!lockedBooking || !lockedTicket) {
      throw new AppError({
        statusCode: 422,
        code: ERROR_CODES.TICKET_INVALID,
        message: "Ticket QR code is invalid or unrecognized",
      });
    }

    // 6. Evaluate database server time & lifecycle under full locks (G-08, BR-49)
    const currentShowtime = await repository.readShowtimeClockAndStatus(
      tx,
      showtimeId,
    );
    if (
      !currentShowtime ||
      currentShowtime.status !== "on_sale" ||
      !currentShowtime.before_start
    ) {
      throw new AppError({
        statusCode: 409,
        code: ERROR_CODES.SHOWTIME_CLOSED,
        message: "Showtime is closed for ticket check-in",
      });
    }

    // 7. Reject cancelled/unconfirmed bookings and cancelled tickets (BR-47, BR-80)
    if (
      lockedBooking.status !== "confirmed" ||
      lockedTicket.status === "cancelled"
    ) {
      throw new AppError({
        statusCode: 409,
        code: ERROR_CODES.TICKET_CANCELLED,
        message: "Ticket or booking has been cancelled and cannot be admitted",
      });
    }

    const seatGroups = await repository.loadShowtimeSelectionSeatGroups(tx, [
      lockedTicket.seat_selection_id,
    ]);
    const seatGroup = seatGroups.get(lockedTicket.seat_selection_id);
    const seatLabels = seatGroup?.seatLabels ? [...seatGroup.seatLabels] : [];
    const seatType = seatGroup?.seatType ?? "regular";

    // 8. Reject duplicate admission (BR-48) with safe prior admission details
    if (lockedTicket.status === "checked_in") {
      const prior = await repository.findPriorCheckInDetail(tx, lockedTicket.id);
      /** @type {Array<{ field: string, message: string }>} */
      const details = [];
      const priorAt = toIsoTimestamp(prior?.checked_in_at);
      if (priorAt) {
        details.push({ field: "checkedInAt", message: priorAt });
      }
      if (prior?.checked_in_by_name) {
        details.push({ field: "checkedInBy", message: prior.checked_in_by_name });
      }
      if (seatLabels.length > 0) {
        details.push({ field: "seatLabels", message: seatLabels.join(", ") });
      }
      throw new AppError({
        statusCode: 409,
        code: ERROR_CODES.TICKET_ALREADY_CHECKED_IN,
        message: "Ticket has already been checked in",
        details: details.length > 0 ? details : undefined,
      });
    }

    if (lockedTicket.status !== "valid") {
      throw new AppError({
        statusCode: 409,
        code: ERROR_CODES.TICKET_CANCELLED,
        message: "Ticket is not eligible for check-in",
      });
    }

    // 9. Atomic transition valid -> checked_in + check_ins + replay persistence
    const updated = await repository.markTicketCheckedIn(tx, lockedTicket.id);
    if (updated !== 1) {
      throw new AppError({
        statusCode: 409,
        code: ERROR_CODES.TICKET_ALREADY_CHECKED_IN,
        message: "Ticket has already been checked in",
      });
    }

    const admissionTime = currentShowtime.db_now;
    await repository.insertCheckIn(tx, {
      ticket_id: lockedTicket.id,
      showtime_id: showtimeId,
      checked_in_by: liveUser.id,
      checked_in_at: admissionTime,
    });

    const responseBody = {
      ticketId: lockedTicket.id,
      bookingId: lockedBooking.id,
      showtimeId,
      seatLabels,
      seatType,
      status: /** @type {const} */ ("checked_in"),
      checkedInAt: /** @type {string} */ (toIsoTimestamp(admissionTime)),
      checkedInBy: {
        id: liveUser.id,
        fullName: liveUser.full_name,
      },
      replayed: false,
    };

    await repository.insertCheckInReplay(tx, {
      showtime_id: showtimeId,
      principal,
      key,
      request_digest: requestDigest,
      response_status: 200,
      response_body: responseBody,
    });

    return responseBody;
  });
}
