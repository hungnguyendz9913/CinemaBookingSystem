export const roomId = "00000000-0000-4000-8000-000000000002";
export const clusterId = "00000000-0000-4000-8000-000000000001";
export const emptyLayout = { roomId, currentVersion: null, seats: [] };
export const publishedLayout = {
  roomId,
  currentVersion: 2,
  seats: ["A", "B", "C"].flatMap((rowLabel, gridY) =>
    Array.from({ length: 8 }, (_, index) => ({
      rowLabel,
      seatNumber: index + 1,
      label: rowLabel + (index + 1),
      gridY,
      gridX: index + (index >= 4 ? 1 : 0),
      segmentIndex: Math.floor(index / 4),
      segmentOrder: index % 4,
      seatType: ["regular", "vip", "couple"][gridY],
      coupleGroup: gridY === 2 ? "pair-" + Math.floor(index / 2) : null,
    })),
  ),
};
export const malformedLayout = {
  ...publishedLayout,
  seats: publishedLayout.seats.slice(0, -1),
};
export const competingEditors = [
  structuredClone(publishedLayout),
  structuredClone(publishedLayout),
];
export const selectedPair = ["C1", "C2"];
