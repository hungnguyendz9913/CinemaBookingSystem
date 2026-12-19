import { publishSeatMapSchema } from "@cinema-booking-system/shared/schemas";

export function publicationKey() {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  // randomUUID requires a secure context. getRandomValues remains available
  // on HTTP in the local Compose deployment.
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20),
  ].join("-");
}

export function identifySlots(seats) {
  let next = seats.reduce((max, seat) => Math.max(max, seat.draftId ?? 0), 0);
  return seats.map((seat) =>
    seat.draftId === undefined ? { ...seat, draftId: ++next } : seat,
  );
}

export function physicalSlots(seats) {
  return seats.map(({ draftId: _draftId, ...seat }) => seat);
}

export function renameRow(seats, from, label) {
  const to = label.trim();
  if (
    !to ||
    to.length > 10 ||
    (to !== from && seats.some((s) => s.rowLabel === to))
  ) {
    throw Error("Nhãn hàng trống, quá dài hoặc đã tồn tại.");
  }
  return seats.map((seat) =>
    seat.rowLabel === from ? { ...seat, rowLabel: to } : seat,
  );
}

function makeSeat(
  rowLabel,
  seatNumber,
  gridX,
  gridY,
  segmentIndex,
  segmentOrder,
) {
  return {
    rowLabel,
    seatNumber,
    label: rowLabel + seatNumber,
    gridX,
    gridY,
    segmentIndex,
    segmentOrder,
    seatType: "regular",
    coupleGroup: null,
  };
}
export function addRow(seats, row, count) {
  const name = row.trim();
  if (!name || name.length > 10 || seats.some((s) => s.rowLabel === name))
    throw Error("Nhãn hàng trống, quá dài hoặc đã tồn tại.");
  if (!Number.isSafeInteger(count) || count < 1 || count > 1000)
    throw Error("Mỗi lần thêm từ 1 đến 1000 ghế.");
  const y = seats.reduce((max, s) => Math.max(max, s.gridY), -1) + 1;
  return [
    ...seats,
    ...Array.from({ length: count }, (_, i) =>
      makeSeat(name, i + 1, i, y, 0, i),
    ),
  ];
}
export function neighbours(a, b) {
  return (
    b &&
    !a.coupleGroup &&
    !b.coupleGroup &&
    a.rowLabel === b.rowLabel &&
    a.gridY === b.gridY &&
    a.segmentIndex === b.segmentIndex &&
    Math.abs(a.gridX - b.gridX) === 1
  );
}
export function pair(seats, a, b) {
  if (!neighbours(seats[a], seats[b]))
    throw Error("Chọn hai ghế liền nhau trong cùng hàng và đoạn.");
  const group = publicationKey().replaceAll("-", "").slice(0, 30);
  return seats.map((s, i) =>
    i === a || i === b ? { ...s, seatType: "couple", coupleGroup: group } : s,
  );
}
export function split(seats, i) {
  const group = seats[i].coupleGroup;
  if (!group) throw Error("Hãy chọn ghế đôi.");
  return seats.map((s) =>
    s.coupleGroup === group
      ? { ...s, seatType: "regular", coupleGroup: null }
      : s,
  );
}
function ordered(seats, anchor) {
  return seats
    .filter((s) => s.rowLabel === anchor.rowLabel)
    .sort((a, b) => a.gridX - b.gridX);
}
export function aisle(seats, index, insert) {
  const anchor = seats[index],
    row = ordered(seats, anchor),
    right = row[row.indexOf(anchor) + 1];
  if (!right || (anchor.segmentIndex === right.segmentIndex) !== insert)
    throw Error("Chọn ghế bên trái vị trí lối đi.");
  if (anchor.coupleGroup && anchor.coupleGroup === right.coupleGroup)
    throw Error("Hãy tách cặp trước khi thêm lối đi.");
  const nextSegment = insert
    ? Math.max(...row.map((s) => s.segmentIndex)) + 1
    : anchor.segmentIndex;
  const shift = insert ? 1 : anchor.gridX + 1 - right.gridX;
  const changed = seats.map((s) => {
    if (s.rowLabel !== anchor.rowLabel || s.gridX < right.gridX) return s;
    const moveSegment = s.segmentIndex === right.segmentIndex;
    return {
      ...s,
      gridX: s.gridX + shift,
      segmentIndex: moveSegment ? nextSegment : s.segmentIndex,
      segmentOrder: moveSegment
        ? s.segmentOrder -
          right.segmentOrder +
          (insert ? 0 : anchor.segmentOrder + 1)
        : s.segmentOrder,
    };
  });
  if (
    !publishSeatMapSchema.safeParse({
      expectedVersion: null,
      seats: physicalSlots(changed),
    }).success
  )
    throw Error("Vị trí hoặc đoạn ghế bị trùng.");
  return changed;
}
export function appendSeat(seats, i) {
  const row = ordered(seats, seats[i]),
    last = row.at(-1);
  let n = 1;
  const labels = new Set(seats.map((s) => s.label));
  while (labels.has(last.rowLabel + n)) n++;
  return [
    ...seats,
    makeSeat(
      last.rowLabel,
      n,
      last.gridX + 1,
      last.gridY,
      last.segmentIndex,
      last.segmentOrder + 1,
    ),
  ];
}
export function removeSeat(seats, i) {
  const target = seats[i];
  if (target.coupleGroup) throw Error("Hãy tách cặp trước.");
  return seats
    .filter((s) => s !== target)
    .map((s) =>
      s.rowLabel === target.rowLabel && s.gridX > target.gridX
        ? {
            ...s,
            gridX: s.gridX - 1,
            segmentOrder:
              s.segmentOrder - (s.segmentIndex === target.segmentIndex ? 1 : 0),
          }
        : s,
    );
}
export function units(seats) {
  const indices = seats
    .map((s, i) => ({ s, i }))
    .sort((a, b) => a.s.gridY - b.s.gridY || a.s.gridX - b.s.gridX);
  const groups = new Map(),
    result = [];
  for (const { s, i } of indices) {
    const prior = s.coupleGroup && groups.get(s.coupleGroup);
    if (prior) {
      prior.members.push(i);
      prior.name += "-" + s.label;
      continue;
    }
    const unit = { ...s, index: i, members: [i], name: s.label };
    result.push(unit);
    if (s.coupleGroup) groups.set(s.coupleGroup, unit);
  }
  return result;
}
