/** @typedef {{ unitId: string, status: string, slots: { rowLabel: string, gridX: number, gridY: number, segmentIndex: number }[] }} SeatUnit */

/**
 * Compare current and requested availability using physical neighbors in a segment.
 * @param {SeatUnit[]} units
 * @param {string[]} requestedIds
 * @param {string[]} [ownedIds]
 */
export function createsIsolatedSeat(units, requestedIds, ownedIds = []) {
  const requested = new Set(requestedIds);
  const owned = new Set(ownedIds);
  const byPosition = new Map();
  const position = (slot, x) => JSON.stringify([slot.rowLabel, slot.gridY, slot.segmentIndex, x]);
  for (const unit of units) {
    for (const slot of unit.slots) byPosition.set(position(slot, slot.gridX), unit);
  }

  const wasAvailable = (unit) => unit.status === "available";
  const willBeAvailable = (unit) => !requested.has(unit.unitId) &&
    (wasAvailable(unit) || (unit.status === "held" && owned.has(unit.unitId)));

  return units.some((unit) => {
    if (!willBeAvailable(unit)) return false;
    const neighbors = unit.slots.flatMap((slot) => [
      byPosition.get(position(slot, slot.gridX - 1)),
      byPosition.get(position(slot, slot.gridX + 1)),
    ]).filter((neighbor) => neighbor && neighbor !== unit);
    return !neighbors.some(willBeAvailable) &&
      (!wasAvailable(unit) || neighbors.some(wasAvailable));
  });
}
