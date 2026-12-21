import { afterEach, expect, it, vi } from "vitest";
import { applySeatDelta, connectSeatAvailability } from "../../src/features/booking/live-seats.js";
const snapshot = { showtime: { id: "show" }, seatVersion: "9007199254740993", units: [{ unitId: "one", status: "available" }] };
const event = { type: "seatAvailabilityChanged", showtimeId: "show", seatVersion: "9007199254740994", changes: [{ unitId: "one", status: "held" }] };

it("applies the next decimal-string version without losing precision", () => {
  expect(applySeatDelta(snapshot, event)).toEqual({ ...snapshot, seatVersion: event.seatVersion, units: [{ unitId: "one", status: "held" }] });
});

it.each(["9007199254740992", "9007199254740993"])("ignores an older or duplicate version %s", (seatVersion) => {
  expect(applySeatDelta(snapshot, { ...event, seatVersion })).toBe(snapshot);
});

it.each([
  ["a skipped version", { ...event, seatVersion: "9007199254740995" }],
  ["an invalid version", { ...event, seatVersion: "not-a-version" }],
  ["an unknown unit", { ...event, changes: [{ unitId: "old-layout", status: "held" }] }],
  ["an invalid status", { ...event, changes: [{ unitId: "one", status: "selected" }] }],
])("requests a new snapshot for %s", (_case, update) => {
  expect(applySeatDelta(snapshot, update)).toBeNull();
});

it("ignores updates for a different showtime", () => {
  expect(applySeatDelta(snapshot, { ...event, showtimeId: "another" })).toBe(snapshot);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it("waits for subscribed before the snapshot and applies deltas buffered in flight", async () => {
  /** @type {SocketFixture[]} */
  const sockets = [];
  /** @type {(value: typeof snapshot) => void} */
  let finish = () => { throw new Error("Snapshot read did not start"); };
  class SocketFixture {
    constructor() { sockets.push(this); }
    send = vi.fn();
    close = vi.fn();
    onopen = vi.fn();
    onmessage = vi.fn();
  }
  vi.stubGlobal("WebSocket", SocketFixture);
  const readSnapshot = vi.fn(() => new Promise((resolve) => { finish = resolve; }));
  const onSnapshot = vi.fn();
  const connection = connectSeatAvailability({ showtimeId: "show", url: "ws://localhost/ws",
    readSnapshot, onSnapshot, onMode: vi.fn(), onError: vi.fn(), onInvalidated: vi.fn() });
  try {
    const [client] = sockets;
    if (!client) throw new Error("Seat WebSocket was not opened");
    client.onopen();
    expect(client.send).toHaveBeenCalledWith(JSON.stringify({ type: "subscribe", showtimeId: "show" }));
    expect(readSnapshot).not.toHaveBeenCalled();
    client.onmessage({ data: JSON.stringify({ type: "subscribed", showtimeId: "show" }) });
    client.onmessage({ data: JSON.stringify(event) });
    finish(snapshot);
    await connection.refresh();
    expect(onSnapshot).toHaveBeenCalledWith(expect.objectContaining({ seatVersion: event.seatVersion }));
  } finally {
    connection.close();
  }
});

it("polls without overlapping snapshot requests while the socket is disconnected", async () => {
  vi.useFakeTimers();
  vi.stubGlobal("WebSocket", class { constructor() { throw new Error("Feed unavailable"); } });
  /** @type {(value: typeof snapshot) => void} */
  let finish = () => { throw new Error("Snapshot read did not start"); };
  const readSnapshot = vi.fn(() => new Promise((resolve) => { finish = resolve; }));
  const connection = connectSeatAvailability({ showtimeId: "show", url: "ws://localhost/ws",
    readSnapshot, onSnapshot: vi.fn(), onMode: vi.fn(), onError: vi.fn(), onInvalidated: vi.fn() });
  try {
    await vi.advanceTimersByTimeAsync(8000);
    expect(readSnapshot).toHaveBeenCalledTimes(1);
    finish(snapshot);
    await vi.advanceTimersByTimeAsync(4001);
    expect(readSnapshot).toHaveBeenCalledTimes(2);
  } finally {
    connection.close();
  }
});
