/** @typedef {{bookingId: string, bookingAccessToken: string, expiresAt: string, actorId: string | null}} BookingAccess */

/** @type {BookingAccess | null} */
let handoff = null;
let expiryTimer;

export function clearBookingAccess() {
  clearTimeout(expiryTimer);
  handoff = null;
}

/** @param {BookingAccess} grant */
export function handOffBookingAccess(grant) {
  clearBookingAccess();
  handoff = grant;
  expiryTimer = setTimeout(clearBookingAccess, Math.max(0, Date.parse(grant.expiresAt) - Date.now()));
}

/** @param {string} bookingId @param {string | null} actorId */
export function readBookingAccess(bookingId, actorId) {
  return handoff?.bookingId === bookingId && handoff.actorId === actorId && Date.parse(handoff.expiresAt) > Date.now()
    ? handoff
    : null;
}
