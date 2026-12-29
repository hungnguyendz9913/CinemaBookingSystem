/** @typedef {{ unitId: string, seatType: string, status: string, slots: { rowLabel: string, gridX: number, gridY: number, segmentIndex: number }[] }} SeatUnit */

/**
 * Check for a new isolated unit prohibited by BR-86 using physical neighbors in a segment.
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

  const neighbors = new Map();
  for (const unit of units) {
    const adjacent = unit.slots.flatMap((slot) => [
      byPosition.get(position(slot, slot.gridX - 1)),
      byPosition.get(position(slot, slot.gridX + 1)),
    ]).filter((neighbor) => neighbor && neighbor !== unit);
    neighbors.set(unit, [...new Set(adjacent)]);
  }

  const wasAvailable = (unit) => unit.status === "available";
  const canSelect = (unit) => wasAvailable(unit) || (unit.status === "held" && owned.has(unit.unitId));
  const newlyIsolatedAfter = (selection) => {
    const remainsAvailable = (unit) => canSelect(unit) && !selection.has(unit.unitId);
    return (unit) => {
      const adjacent = neighbors.get(unit);
      return remainsAvailable(unit) && !adjacent.some(remainsAvailable) &&
        (!wasAvailable(unit) || adjacent.some(wasAvailable));
    };
  };

  const isolated = units.filter(newlyIsolatedAfter(requested));
  if (!isolated.length) return false;
  if (isolated.length > 1 || neighbors.get(isolated[0]).length !== 1) return true;

  // Walk the physical segment from its isolated edge, including unavailable units.
  const segment = [isolated[0]];
  let next = neighbors.get(isolated[0])[0];
  while (next) {
    const previous = segment.at(-1);
    segment.push(next);
    next = neighbors.get(next).find((neighbor) => neighbor !== previous);
  }

  const start = segment.findIndex((unit) => requested.has(unit.unitId));
  if (start < 0) return true;
  const selected = segment.slice(start, start + requested.size);
  if (selected.length !== requested.size || selected.some((unit) => !requested.has(unit.unitId) || !canSelect(unit))) return true;
  if (selected.length === 1 && selected[0].slots.length === 1) return true;

  const seatTypes = selected.map((unit) => unit.seatType).sort();
  for (let index = 0; index <= segment.length - selected.length; index++) {
    const alternative = segment.slice(index, index + selected.length);
    if (!alternative.every(canSelect)) continue;
    const alternativeTypes = alternative.map((unit) => unit.seatType).sort();
    if (!alternativeTypes.every((type, offset) => type === seatTypes[offset])) continue;
    const selection = new Set(alternative.map((unit) => unit.unitId));
    // Alternatives affect only this segment. Inventory elsewhere is identical.
    if (!segment.some(newlyIsolatedAfter(selection))) return true;
  }
  return false;
}
