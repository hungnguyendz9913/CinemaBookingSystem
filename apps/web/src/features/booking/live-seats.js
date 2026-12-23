const states = new Set(["available", "held", "booked"]);
const version = /^\d+$/;

export function applySeatDelta(snapshot, event) {
  if (event.showtimeId !== snapshot.showtime.id) return snapshot;
  if (typeof event.seatVersion !== "string" || !version.test(event.seatVersion)) return null;
  const current = BigInt(snapshot.seatVersion);
  const incoming = BigInt(event.seatVersion);
  if (incoming <= current) return snapshot;
  if (incoming !== current + 1n || !Array.isArray(event.changes)) return null;
  const changes = new Map();
  const unitIds = new Set(snapshot.units.map(({ unitId }) => unitId));
  for (const change of event.changes) {
    if (!change || !states.has(change.status) || !unitIds.has(change.unitId)) return null;
    changes.set(change.unitId, change.status);
  }
  return { ...snapshot, seatVersion: event.seatVersion,
    units: snapshot.units.map((unit) => changes.has(unit.unitId) ? { ...unit, status: changes.get(unit.unitId) } : unit) };
}

/**
 * Maintain one authoritative read at a time and buffer deltas across reads.
 * @param {{showtimeId: string, url: string, readSnapshot: (signal: AbortSignal) => Promise<any>,
 * onSnapshot: (snapshot: any) => void, onMode: (mode: string) => void,
 * onError: (error: any) => void, onInvalidated: () => void}} options
 */
export function connectSeatAvailability({ showtimeId, url, readSnapshot, onSnapshot, onMode, onError, onInvalidated }) {
  const abort = new AbortController();
  let socket;
  let ready = false;
  let current = null;
  let buffered = [];
  let pending;
  let reconnect;
  let handshake;
  let repeat;
  let generation = 0;
  let lastReadStarted = 0;

  function stopTimers() {
    clearTimeout(reconnect);
    clearTimeout(handshake);
    clearTimeout(repeat);
  }

  function scheduleRead() {
    clearTimeout(repeat);
    if (abort.signal.aborted || document.hidden) return;
    repeat = setTimeout(() => void refresh(), Math.max(0, (ready ? 15_000 : 4000) - (performance.now() - lastReadStarted)));
  }

  function refresh() {
    if (abort.signal.aborted || document.hidden) return Promise.resolve();
    if (pending) return pending;
    const requestGeneration = generation;
    lastReadStarted = performance.now();
    pending = (async () => {
      let retry = false;
      try {
        let fresh = await readSnapshot(abort.signal);
        if (abort.signal.aborted) return;
        if (requestGeneration !== generation) return;
        const events = buffered;
        buffered = [];
        for (const event of events) {
          fresh = applySeatDelta(fresh, event);
          if (!fresh) {
            onMode("stale");
            retry = true;
            return;
          }
        }
        current = fresh;
        onSnapshot(fresh);
        onMode(ready ? "live" : "polling");
      } catch (error) {
        if (abort.signal.aborted || requestGeneration !== generation) return;
        onError(error);
        onMode("stale");
      } finally {
        pending = null;
        if ((retry || requestGeneration !== generation) && !abort.signal.aborted && !document.hidden) void refresh();
        else scheduleRead();
      }
    })();
    return pending;
  }

  function startSocket() {
    if (abort.signal.aborted || document.hidden) return;
    try {
      socket = new WebSocket(url);
    } catch {
      disconnected();
      return;
    }
    const connection = socket;
    handshake = setTimeout(() => {
      socket = undefined;
      connection.close();
      disconnected();
    }, 1500);
    connection.onopen = () => connection.send(JSON.stringify({ type: "subscribe", showtimeId }));
    connection.onerror = () => connection.close();
    connection.onclose = () => {
      if (socket === connection) disconnected();
    };
    connection.onmessage = ({ data }) => {
      if (socket !== connection || abort.signal.aborted) return;
      let event;
      try { event = JSON.parse(data); } catch { return; }
      if (event.type === "subscribed" && event.showtimeId === showtimeId) {
        clearTimeout(handshake);
        ready = true;
        current = null;
        generation += 1;
        void refresh();
      } else if (event.type === "error" && event.code === "RESYNC_REQUIRED") {
        current = null;
        buffered = [];
        generation += 1;
        onInvalidated();
        onMode("stale");
        connection.close();
      } else if (event.type === "error" && event.code === "SHOWTIME_UNAVAILABLE") {
        generation += 1;
        onInvalidated();
        connection.close();
      } else if (event.type === "seatAvailabilityChanged" && event.showtimeId === showtimeId) {
        if (pending || !current) {
          buffered.push(event);
        } else {
          const next = applySeatDelta(current, event);
          if (next) {
            current = next;
            onSnapshot(next);
          } else {
            onMode("stale");
            void refresh();
          }
        }
      }
    };
  }

  function disconnected() {
    clearTimeout(handshake);
    if (abort.signal.aborted || document.hidden) return;
    ready = false;
    buffered = [];
    onMode("stale");
    void refresh();
    reconnect = setTimeout(startSocket, 4000);
  }

  function visibility() {
    if (document.hidden) {
      stopTimers();
      ready = false;
      socket?.close();
      socket = undefined;
    } else {
      if (!socket) startSocket();
      void refresh();
    }
  }
  const focus = () => void refresh();
  document.addEventListener("visibilitychange", visibility);
  window.addEventListener("focus", focus);
  startSocket();
  return {
    refresh,
    refreshAfterExpiry() {
      // A read started before expiry cannot establish post-release availability.
      generation += 1;
      current = null;
      onMode("stale");
      void refresh();
    },
    close() {
      abort.abort();
      stopTimers();
      socket?.close();
      document.removeEventListener("visibilitychange", visibility);
      window.removeEventListener("focus", focus);
    },
  };
}
