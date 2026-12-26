import { notFoundError } from "../errors/auth-errors.js";
import { checkInRepository } from "../repositories/check-in-repository.js";
import { maskEmail, maskName } from "./booking-detail.js";
import { escapeLikePattern } from "./catalog-search.js";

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
