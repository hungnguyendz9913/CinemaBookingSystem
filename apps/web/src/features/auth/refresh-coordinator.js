const LOCK_NAME = "cinema-auth-refresh";
const CHANNEL_NAME = "cinema-auth-session";
const RECENT_BROADCAST_WINDOW_MS = 10_000;

function createRefreshAbortedError() {
  const err = new Error("Refresh superseded by logout");
  /** @type {any} */ (err).code = "REFRESH_ABORTED";
  return err;
}

/**
 * @typedef {{
 *   onmessage: ((event: { data: any }) => void) | null,
 *   postMessage: (data: any) => void,
 *   close: () => void,
 * }} BroadcastChannelLike
 */

/**
 * Coordinates single-use refresh calls across concurrent in-tab callers (single-flight)
 * and across browser tabs using Web Locks (`navigator.locks`) + `BroadcastChannel`,
 * with session-generation tracking, logout coordination, and strictly ZERO Web Storage
 * usage (SEC-02, design.md §3).
 *
 * @param {{
 *   locks?: { request: (name: string, cb: () => Promise<any>) => Promise<any> } | null,
 *   BroadcastChannelImpl?: (new (name: string) => BroadcastChannelLike) | null,
 *   onExternalSession?: (session: any) => void,
 *   onExternalCleared?: (reason: string) => void,
 * }} [options]
 */
export function createRefreshCoordinator(options = {}) {
  const locks =
    "locks" in options
      ? options.locks
      : typeof navigator !== "undefined" && navigator.locks
        ? navigator.locks
        : null;

  const ChannelCtor =
    "BroadcastChannelImpl" in options
      ? options.BroadcastChannelImpl
      : typeof globalThis.BroadcastChannel === "function"
        ? globalThis.BroadcastChannel
        : null;

  /** @type {BroadcastChannelLike | null} */
  let channel = null;
  if (ChannelCtor) {
    try {
      channel = new ChannelCtor(CHANNEL_NAME);
    } catch {
      channel = null;
    }
  }

  /** @type {{ session: any, updatedAt: number, startClock: number, startedAt: number } | null} */
  let latestBroadcast = null;

  /** @type {Promise<any> | null} */
  let inFlightPromise = null;

  /** @type {AbortController | null} */
  let activeRefreshController = null;

  let generation = 0;
  let logicalClock = 0;
  let lastClearedClock = -1;
  let lastClearedAt = 0;
  let terminatedByClear = false;
  let logoutInProgress = 0;

  function abortActiveRefresh() {
    if (activeRefreshController) {
      activeRefreshController.abort();
      activeRefreshController = null;
    }
    inFlightPromise = null;
  }

  if (channel) {
    channel.onmessage = (event) => {
      const msg = event?.data;
      if (!msg || typeof msg !== "object") return;

      const msgClock = typeof msg.clock === "number" ? msg.clock : 0;
      logicalClock = Math.max(logicalClock, msgClock) + 1;

      if (msg.type === "LOGOUT_STARTED") {
        generation += 1;
        lastClearedClock = Math.max(lastClearedClock, msgClock, logicalClock);
        lastClearedAt = Math.max(
          lastClearedAt,
          typeof msg.timestamp === "number" ? msg.timestamp : Date.now(),
        );
        terminatedByClear = true;
        latestBroadcast = null;
        abortActiveRefresh();
        return;
      }

      if (msg.type === "SESSION_CLEARED") {
        generation += 1;
        lastClearedClock = Math.max(lastClearedClock, msgClock, logicalClock);
        lastClearedAt = Math.max(
          lastClearedAt,
          typeof msg.timestamp === "number" ? msg.timestamp : Date.now(),
        );
        terminatedByClear = true;
        latestBroadcast = null;
        abortActiveRefresh();
        options.onExternalCleared?.(msg.reason ?? "session_revoked");
        return;
      }

      if (msg.type === "SESSION_REFRESHED" && msg.session?.accessToken) {
        const msgTimestamp =
          typeof msg.timestamp === "number" ? msg.timestamp : Date.now();
        const msgStartedAt =
          typeof msg.startedAt === "number" ? msg.startedAt : msgTimestamp;
        const msgStartClock =
          typeof msg.startClock === "number" ? msg.startClock : msgClock;

        // Delayed cross-tab refresh events MUST NOT restore a terminated session.
        if (
          terminatedByClear ||
          (lastClearedClock >= 0 && msgStartClock <= lastClearedClock) ||
          (lastClearedAt > 0 && msgStartedAt < lastClearedAt)
        ) {
          return;
        }

        latestBroadcast = {
          session: msg.session,
          updatedAt: msgTimestamp,
          startClock: msgStartClock,
          startedAt: msgStartedAt,
        };
        options.onExternalSession?.(msg.session);
        return;
      }

      if (msg.type === "SESSION_AUTHENTICATED" && msg.session?.accessToken) {
        const msgTimestamp =
          typeof msg.timestamp === "number" ? msg.timestamp : Date.now();

        if (
          (lastClearedClock >= 0 && msgClock <= lastClearedClock) ||
          (lastClearedAt > 0 && msgTimestamp < lastClearedAt)
        ) {
          return;
        }

        terminatedByClear = false;
        latestBroadcast = {
          session: msg.session,
          updatedAt: msgTimestamp,
          startClock: msgClock,
          startedAt: msgTimestamp,
        };
        options.onExternalSession?.(msg.session);
      }
    };
  }

  /**
   * Synchronously invalidate any in-flight refresh in this tab before starting logout.
   * @returns {number}
   */
  function beginLogout() {
    generation += 1;
    logicalClock += 1;
    lastClearedClock = Math.max(lastClearedClock, logicalClock);
    lastClearedAt = Math.max(lastClearedAt, Date.now());
    terminatedByClear = true;
    latestBroadcast = null;
    abortActiveRefresh();
    return generation;
  }

  /**
   * Broadcast a cleared/logged-out session event to sibling tabs without Web Storage.
   * @param {string} reason
   */
  function broadcastCleared(reason) {
    generation += 1;
    logicalClock += 1;
    const now = Date.now();
    lastClearedClock = Math.max(lastClearedClock, logicalClock);
    lastClearedAt = Math.max(lastClearedAt, now);
    terminatedByClear = true;
    latestBroadcast = null;
    abortActiveRefresh();
    try {
      channel?.postMessage({
        type: "SESSION_CLEARED",
        reason,
        timestamp: now,
        clock: logicalClock,
      });
    } catch {
      // Ignore closed channel errors during teardown.
    }
  }

  /**
   * Broadcast an explicit login session to sibling tabs (RAM-only via BroadcastChannel, zero Web Storage).
   * @param {any} session
   */
  function broadcastSession(session) {
    if (!session?.accessToken) return;
    generation += 1;
    logicalClock += 1;
    const now = Date.now();
    terminatedByClear = false;
    latestBroadcast = {
      session,
      updatedAt: now,
      startClock: logicalClock,
      startedAt: now,
    };
    try {
      channel?.postMessage({
        type: "SESSION_AUTHENTICATED",
        session,
        timestamp: now,
        clock: logicalClock,
      });
    } catch {
      // Ignore BroadcastChannel serialization/teardown errors.
    }
  }

  /**
   * Coordinate server-side logout with any in-flight refresh in this tab or sibling tabs.
   * Aborts pending refresh operations and serializes against the shared Web Lock when available.
   * @param {() => Promise<void>} logoutFn
   */
  async function coordinateLogout(logoutFn) {
    logoutInProgress += 1;
    try {
      beginLogout();
      try {
        channel?.postMessage({
          type: "LOGOUT_STARTED",
          timestamp: lastClearedAt,
          clock: logicalClock,
        });
      } catch {
        // Ignore closed channel errors during teardown.
      }

      const execute = async () => {
        await logoutFn();
      };

      if (locks?.request) {
        await locks.request(LOCK_NAME, execute);
      } else {
        await execute();
      }
    } finally {
      logoutInProgress -= 1;
    }
  }

  /**
   * Execute a serialized refresh operation, reusing any in-flight promise or
   * fresh cross-tab session broadcast received while waiting on the Web Lock.
   * Returns `null` when invalidated by a concurrent logout or newer session generation.
   * @param {{
   *   staleAccessToken?: string | null,
   *   refreshFn: (params?: { signal?: AbortSignal }) => Promise<any>,
   * }} params
   */
  function refreshOnce({ staleAccessToken = null, refreshFn }) {
    if (logoutInProgress > 0 || terminatedByClear) {
      return Promise.resolve(null);
    }

    if (inFlightPromise) {
      return inFlightPromise;
    }

    const startGeneration = generation;
    const startClock = ++logicalClock;
    const startedAt = Date.now();

    const executeLocked = async () => {
      if (
        logoutInProgress > 0 ||
        startGeneration !== generation ||
        terminatedByClear
      ) {
        return null;
      }

      if (
        latestBroadcast &&
        latestBroadcast.session?.accessToken &&
        latestBroadcast.session.accessToken !== staleAccessToken &&
        latestBroadcast.updatedAt >= startedAt - RECENT_BROADCAST_WINDOW_MS &&
        (lastClearedClock < 0 || latestBroadcast.startClock > lastClearedClock)
      ) {
        return latestBroadcast.session;
      }

      const controller =
        typeof AbortController === "function" ? new AbortController() : null;
      activeRefreshController = controller;

      try {
        const rawRefreshPromise = Promise.resolve(
          refreshFn({ signal: controller?.signal }),
        );
        // Prevent unhandled rejection if a non-aborting caller rejects after abort.
        rawRefreshPromise.catch(() => {});

        const renewed = controller
          ? await Promise.race([
              rawRefreshPromise,
              new Promise((_resolve, reject) => {
                if (controller.signal.aborted) {
                  reject(createRefreshAbortedError());
                  return;
                }
                controller.signal.addEventListener(
                  "abort",
                  () => reject(createRefreshAbortedError()),
                  { once: true },
                );
              }),
            ])
          : await rawRefreshPromise;

        if (
          logoutInProgress > 0 ||
          startGeneration !== generation ||
          terminatedByClear ||
          (lastClearedClock >= 0 && startClock <= lastClearedClock)
        ) {
          return null;
        }

        const now = Date.now();
        logicalClock += 1;
        latestBroadcast = {
          session: renewed,
          updatedAt: now,
          startClock,
          startedAt,
        };
        try {
          channel?.postMessage({
            type: "SESSION_REFRESHED",
            session: renewed,
            startedAt,
            timestamp: now,
            startClock,
            clock: logicalClock,
          });
        } catch {
          // Ignore BroadcastChannel serialization/teardown errors.
        }
        return renewed;
      } catch (err) {
        if (err?.code === "REFRESH_ABORTED" || startGeneration !== generation) {
          return null;
        }
        const code = err?.code;
        if (
          code === "AUTH_TOKEN_REUSED" ||
          code === "AUTH_SESSION_REVOKED" ||
          code === "AUTH_ORIGIN_FORBIDDEN"
        ) {
          broadcastCleared(code.toLowerCase());
        }
        throw err;
      } finally {
        if (activeRefreshController === controller) {
          activeRefreshController = null;
        }
      }
    };

    const run = locks?.request
      ? locks.request(LOCK_NAME, executeLocked)
      : executeLocked();

    const tracked = Promise.resolve(run).finally(() => {
      if (inFlightPromise === tracked) {
        inFlightPromise = null;
      }
    });
    inFlightPromise = tracked;

    return tracked;
  }

  function dispose() {
    abortActiveRefresh();
    if (channel) {
      try {
        channel.close();
      } catch {
        // Ignore close errors.
      }
      channel = null;
    }
  }

  return {
    refreshOnce,
    coordinateLogout,
    broadcastSession,
    broadcastCleared,
    dispose,
  };
}
