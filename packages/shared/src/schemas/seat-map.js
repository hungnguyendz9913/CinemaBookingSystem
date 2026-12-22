import { z } from "zod";

const pgInt = z.int().min(-2147483648).max(2147483647);
const position = pgInt.min(0);
const version = pgInt.min(1);
/** @param {number} limit */
function label(limit) {
  return z.string().min(1).max(limit).refine((value) => value.trim().length > 0, "Expected a nonblank label");
}

export const seatMapSlotSchema = z.strictObject({
  rowLabel: label(10),
  seatNumber: pgInt,
  label: label(20),
  segmentIndex: position,
  segmentOrder: position,
  gridX: position,
  gridY: position,
  seatType: z.enum(["regular", "vip", "couple"]),
  coupleGroup: label(30).nullable(),
}).refine((seat) => (seat.seatType === "couple") === (seat.coupleGroup !== null),
  { message: "Only Couple seats require a group", path: ["coupleGroup"] });

/** @typedef {z.output<typeof seatMapSlotSchema>} SeatSlot */

/** @param {SeatSlot[]} seats @param {z.RefinementCtx} ctx */
function validateGeometry(seats, ctx) {
  const labels = new Set();
  const coordinates = new Set();
  const rowPositions = new Set();
  /** @type {Map<string, SeatSlot[]>} */
  const segments = new Map();
  /** @type {Map<string, SeatSlot[]>} */
  const couples = new Map();

  for (const [index, seat] of seats.entries()) {
    const coordinate = JSON.stringify([seat.gridX, seat.gridY]);
    const rowPosition = JSON.stringify([seat.rowLabel, seat.gridX]);
    if (labels.has(seat.label) || coordinates.has(coordinate) || rowPositions.has(rowPosition)) {
      ctx.addIssue({ code: "custom", message: "Duplicate seat label or position", path: [index] });
    }
    labels.add(seat.label);
    coordinates.add(coordinate);
    rowPositions.add(rowPosition);
    const segment = JSON.stringify([seat.rowLabel, seat.segmentIndex]);
    if (!segments.has(segment)) segments.set(segment, []);
    segments.get(segment).push(seat);
    if (seat.coupleGroup !== null) {
      if (!couples.has(seat.coupleGroup)) couples.set(seat.coupleGroup, []);
      couples.get(seat.coupleGroup).push(seat);
    }
  }

  for (const segment of segments.values()) {
    segment.sort((left, right) => left.gridX - right.gridX);
    if (segment.some((seat) => seat.gridY !== segment[0].gridY)) {
      ctx.addIssue({ code: "custom", message: "All seats in a segment must share the same physical row" });
    }
    if (segment.some((seat, index) => seat.segmentOrder !== index ||
      (index > 0 && seat.gridX !== segment[index - 1].gridX + 1))) {
      ctx.addIssue({ code: "custom", message: "Seat order must follow consecutive physical positions within a segment" });
    }
  }

  for (const [first, second, extra] of couples.values()) {
    if (!second || extra || first.rowLabel !== second.rowLabel || first.gridY !== second.gridY ||
      first.segmentIndex !== second.segmentIndex || Math.abs(first.gridX - second.gridX) !== 1) {
      ctx.addIssue({ code: "custom", message: "Each Couple group requires two adjacent seats in one row and segment" });
    }
  }
}

export const publishSeatMapSchema = z.strictObject({
  expectedVersion: version.nullable(),
  seats: z.array(seatMapSlotSchema).min(1).superRefine(validateGeometry),
});

export const seatMapLayoutSchema = z.strictObject({
  roomId: z.uuid(),
  currentVersion: version.nullable(),
  seats: z.array(seatMapSlotSchema),
});

export const seatMapIdempotencyKeySchema = z.string().regex(/^[A-Za-z0-9_-]{16,128}$/);
