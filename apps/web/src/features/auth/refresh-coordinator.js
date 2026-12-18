const LOCK_NAME = "cinema-auth-refresh";
const CHANNEL_NAME = "cinema-auth-session";
const RECENT_BROADCAST_WINDOW_MS = 10_000;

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
 * with strictly ZERO `localStorage` or `sessionStorage` usage (SEC-02, design.md §3).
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

  /** @type {{ session: any, updatedAt: number } | null} */
  let latestBroadcast = null;

  /** @type {Promise<any> | null} */
  let inFlightPromise = null;

  if (channel) {
    channel.onmessage = (event) => {
      const msg = event?.data;
      if (!msg || typeof msg !== "object") return;

      if (
        (msg.type === "SESSION_REFRESHED" ||
          msg.type === "SESSION_AUTHENTICATED") &&
        msg.session?.accessToken
      ) {
        latestBroadcast = {
          session: msg.session,
          updatedAt:
            typeof msg.timestamp === "number" ? msg.timestamp : Date.now(),
        };
        options.onExternalSession?.(msg.session);
      } else if (msg.type === "SESSION_CLEARED") {
        latestBroadcast = null;
        options.onExternalCleared?.(msg.reason ?? "session_revoked");
      }
    };
  }

  /**
   * Broadcast a cleared/logged-out session event to sibling tabs without Web Storage.
   * @param {string} reason
   */
  function broadcastCleared(reason) {
    latestBroadcast = null;
    try {
      channel?.postMessage({
        type: "SESSION_CLEARED",
        reason,
        timestamp: Date.now(),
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
    const now = Date.now();
    latestBroadcast = { session, updatedAt: now };
    try {
      channel?.postMessage({
        type: "SESSION_AUTHENTICATED",
        session,
        timestamp: now,
      });
    } catch {
      // Ignore BroadcastChannel serialization/teardown errors.
    }
  }

  /**
   * Execute a serialized refresh operation, reusing any in-flight promise or
   * fresh cross-tab session broadcast received while waiting on the Web Lock.
   * @param {{
   *   staleAccessToken?: string | null,
   *   refreshFn: () => Promise<any>,
   * }} params
   */
  function refreshOnce({ staleAccessToken = null, refreshFn }) {
    if (inFlightPromise) {
      return inFlightPromise;
    }

    const startedAt = Date.now();

    const executeLocked = async () => {
      if (
        latestBroadcast &&
        latestBroadcast.session?.accessToken &&
        latestBroadcast.session.accessToken !== staleAccessToken &&
        latestBroadcast.updatedAt >= startedAt - RECENT_BROADCAST_WINDOW_MS
      ) {
        return latestBroadcast.session;
      }

      try {
        const renewed = await refreshFn();
        const now = Date.now();
        latestBroadcast = { session: renewed, updatedAt: now };
        try {
          channel?.postMessage({
            type: "SESSION_REFRESHED",
            session: renewed,
            timestamp: now,
          });
        } catch {
          // Ignore BroadcastChannel serialization/teardown errors.
        }
        return renewed;
      } catch (err) {
        const code = err?.code;
        if (
          code === "AUTH_TOKEN_REUSED" ||
          code === "AUTH_SESSION_REVOKED" ||
          code === "AUTH_ORIGIN_FORBIDDEN"
        ) {
          broadcastCleared(code.toLowerCase());
        }
        throw err;
      }
    };

    const run = locks?.request
      ? locks.request(LOCK_NAME, executeLocked)
      : executeLocked();

    inFlightPromise = Promise.resolve(run).finally(() => {
      inFlightPromise = null;
    });

    return inFlightPromise;
  }

  function dispose() {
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
    broadcastSession,
    broadcastCleared,
    dispose,
  };
}
