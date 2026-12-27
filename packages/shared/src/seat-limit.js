/** Physical seats one booking may hold. A Couple unit counts as two. */
export const MAX_PHYSICAL_SEATS_PER_BOOKING = 8;

/**
 * Count the physical seats covered by the requested units.
 * @param {{ unitId: string, slots: readonly unknown[] }[]} units
 * @param {string[]} requestedIds
 */
export function countPhysicalSeats(units, requestedIds) {
  const requested = new Set(requestedIds);
  return units.reduce((total, unit) => total + (requested.has(unit.unitId) ? unit.slots.length : 0), 0);
}
