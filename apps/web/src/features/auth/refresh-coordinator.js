const LOCK_NAME = "cinema-auth-refresh";
const CHANNEL_NAME = "cinema-auth-session";
const RECENT_BROADCAST_WINDOW_MS = 10_000;
const MAX_REVOKED_SESSION_IDS = 64;

let fallbackIdCounter = 0;

/**
 * Generate a RAM-only unique identifier for tabs, login attempts, and session lineages.
 * @param {string} prefix
 * @returns {string}
 */
function createUniqueId(prefix) {
  if (typeof globalThis.crypto?.randomUUID === "function") {
    return `${prefix}-${globalThis.crypto.randomUUID()}`;
  }
  fallbackIdCounter += 1;
  return `${prefix}-${Date.now()}-${fallbackIdCounter}-${Math.random().toString(36).slice(2, 10)}`;
}

function createRefreshAbortedError() {
  const err = new Error("Refresh superseded by newer session operation");
  /** @type {any} */ (err).code = "REFRESH_ABORTED";
  return err;
}

/**
 * @typedef {{
 *   timestamp: number,
 *   clock: number,
 *   senderId: string | null,
 *   senderSeq: number | null,
 *   sessionId?: string | null,
 *   userId?: string | null,
 * }} BoundaryMarker
 */

/**
 * Advance a boundary marker only when the incoming event is newer or equal in causal order.
 * Never mixes the receiver's locally incremented clock into the marker.
 *
 * @param {BoundaryMarker | null} current
 * @param {BoundaryMarker} incoming
 * @returns {BoundaryMarker}
 */
function advanceMarker(current, incoming) {
  if (!current) {
    return incoming;
  }
  if (
    current.senderId &&
    incoming.senderId &&
    current.senderId === incoming.senderId &&
    typeof current.senderSeq === "number" &&
    typeof incoming.senderSeq === "number"
  ) {
    return incoming.senderSeq >= current.senderSeq ? incoming : current;
  }
  if (incoming.timestamp > current.timestamp) {
    return incoming;
  }
  if (
    incoming.timestamp === current.timestamp &&
    incoming.clock >= current.clock
  ) {
    return incoming;
  }
  return current;
}

/**
 * Record the highest sender-local sequence number observed for a boundary category.
 *
 * @param {Map<string, number>} map
 * @param {string | null | undefined} senderId
 * @param {number | null | undefined} seq
 */
function recordSenderSeq(map, senderId, seq) {
  if (!senderId || typeof seq !== "number") return;
  const prev = map.get(senderId);
  if (prev === undefined || seq > prev) {
    map.set(senderId, seq);
  }
}

/**
 * Determine whether an incoming event is older than (or loses a same-millisecond tie to)
 * a recorded boundary marker.
 *
 * @param {{
 *   timestamp: number,
 *   clock: number,
 *   senderId?: string | null,
 *   senderSeq?: number | null,
 *   tieKey?: string | null,
 * }} event
 * @param {BoundaryMarker | null} marker
 * @param {Map<string, number>} perSenderSeq
 * @param {{ markerWinsEqualClock?: boolean }} [options]
 * @returns {boolean}
 */
function isEventSupersededByMarker(
  event,
  marker,
  perSenderSeq,
  { markerWinsEqualClock = true } = {},
) {
  if (
    event.senderId &&
    typeof event.senderSeq === "number" &&
    perSenderSeq.has(event.senderId)
  ) {
    const recordedSeq = /** @type {number} */ (perSenderSeq.get(event.senderId));
    if (event.senderSeq <= recordedSeq) {
      return true;
    }
    if (marker && marker.senderId === event.senderId) {
      return false;
    }
  }

  if (!marker) {
    return false;
  }

  if (event.timestamp < marker.timestamp) {
    return true;
  }

  if (event.timestamp === marker.timestamp) {
    if (event.clock < marker.clock) {
      return true;
    }
    if (event.clock === marker.clock) {
      if (markerWinsEqualClock) {
        return true;
      }
      const eventKey = String(event.tieKey ?? event.senderId ?? "");
      const markerKey = String(marker.sessionId ?? marker.senderId ?? "");
      return eventKey <= markerKey;
    }
  }

  return false;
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
 * with session-lineage tracking, login/refresh/logout coordination, and strictly ZERO
 * Web Storage usage (SEC-02, design.md §3).
 *
 * @param {{
 *   locks?: { request: (name: string, cb: () => Promise<any>) => Promise<any> } | null,
 *   BroadcastChannelImpl?: (new (name: string) => BroadcastChannelLike) | null,
 *   onExternalSession?: (session: any) => void,
 *   onExternalAuthenticated?: (session: any) => void,
 *   onExternalCleared?: (reason: string) => void,
 *   onExternalLoginFailed?: () => void,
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

  const tabId = createUniqueId("tab");

  /**
   * @type {{
   *   session: any,
   *   sessionId: string | null,
   *   updatedAt: number,
   *   startClock: number,
   *   startedAt: number,
   * } | null}
   */
  let latestBroadcast = null;

  /** @type {Promise<any> | null} */
  let inFlightPromise = null;

  /** @type {AbortController | null} */
  let activeRefreshController = null;

  let refreshGeneration = 0;
  let logoutGeneration = 0;
  let logicalClock = 0;
  let senderSeq = 0;
  let terminatedByClear = false;
  let logoutInProgress = 0;
  let loginInProgress = 0;
  let refreshAbortedByRemoteLogin = false;
  let disposed = false;

  /** @type {string | null} */
  let currentSessionId = null;

  /** @type {BoundaryMarker | null} */
  let lastClearMarker = null;

  /** @type {BoundaryMarker | null} */
  let lastAuthMarker = null;

  /**
   * External `SESSION_AUTHENTICATED` delivered while a local `coordinateLogin` is active.
   * Discarded if the local login succeeds or a clear/logout intervenes; flushed only if the
   * local login fails without superseding it.
   * @type {{ session: any, sessionId: string, marker: BoundaryMarker } | null}
   */
  let deferredExternalAuth = null;

  /** @type {Map<string, number>} */
  const lastClearBySender = new Map();

  /** @type {Map<string, number>} */
  const lastAuthBySender = new Map();

  /** @type {Set<string>} */
  const revokedSessionIds = new Set();

  /** @type {Set<string>} */
  const activeRemoteLoginIds = new Set();

  /** @param {string | null | undefined} sessionId */
  function markSessionRevoked(sessionId) {
    if (!sessionId) return;
    revokedSessionIds.add(sessionId);
    if (revokedSessionIds.size > MAX_REVOKED_SESSION_IDS) {
      const oldest = revokedSessionIds.values().next().value;
      if (oldest !== undefined) {
        revokedSessionIds.delete(oldest);
      }
    }
  }

  /** @param {{ byRemoteLogin?: boolean }} [params] */
  function abortActiveRefresh({ byRemoteLogin = false } = {}) {
    const hadActive = Boolean(activeRefreshController || inFlightPromise);
    if (activeRefreshController) {
      activeRefreshController.abort();
      activeRefreshController = null;
    }
    inFlightPromise = null;
    if (hadActive && byRemoteLogin) {
      refreshAbortedByRemoteLogin = true;
    }
  }

  /** @param {{ revokeSession?: boolean }} [params] */
  function clearDeferredExternalAuth({ revokeSession = false } = {}) {
    if (revokeSession && deferredExternalAuth?.sessionId) {
      markSessionRevoked(deferredExternalAuth.sessionId);
    }
    deferredExternalAuth = null;
  }

  /**
   * @param {{
   *   timestamp: number,
   *   clock: number,
   *   senderId?: string | null,
   *   senderSeq?: number | null,
   *   tieKey?: string | null,
   * }} event
   * @param {{ markerWinsEqualClock?: boolean }} [opts]
   * @returns {boolean}
   */
  function isSupersededByDeferredAuth(event, opts = {}) {
    if (!deferredExternalAuth) {
      return false;
    }
    /** @type {Map<string, number>} */
    const deferredSenderSeq = new Map();
    recordSenderSeq(
      deferredSenderSeq,
      deferredExternalAuth.marker.senderId,
      deferredExternalAuth.marker.senderSeq,
    );
    return isEventSupersededByMarker(
      event,
      deferredExternalAuth.marker,
      deferredSenderSeq,
      opts,
    );
  }

  /**
   * Apply a validated external `SESSION_AUTHENTICATED` event to coordinator state and notify listeners.
   * @param {{ session: any, sessionId: string, marker: BoundaryMarker }} entry
   */
  function applyExternalAuthenticated({ session, sessionId, marker }) {
    if (disposed || !session?.accessToken) {
      return;
    }
    if (currentSessionId && currentSessionId !== sessionId) {
      markSessionRevoked(currentSessionId);
    }
    refreshGeneration += 1;
    refreshAbortedByRemoteLogin = false;
    terminatedByClear = false;
    currentSessionId = sessionId;
    lastAuthMarker = advanceMarker(lastAuthMarker, {
      ...marker,
      sessionId,
      userId: session.user?.id ?? null,
    });
    recordSenderSeq(lastAuthBySender, marker.senderId, marker.senderSeq);
    latestBroadcast = {
      session,
      sessionId,
      updatedAt: marker.timestamp,
      startClock: marker.clock,
      startedAt: marker.timestamp,
    };
    abortActiveRefresh();
    if (options.onExternalAuthenticated) {
      options.onExternalAuthenticated(session);
    } else {
      options.onExternalSession?.(session);
    }
  }

  /**
   * Check whether an external `SESSION_AUTHENTICATED` event is eligible to apply
   * (or be deferred while a local login is active) against active logout, revoked
   * session IDs, clear boundaries, and prior explicit authentications.
   * `terminatedByClear` is intentionally not checked so a causally newer explicit
   * authentication can still succeed after a completed logout/clear.
   *
   * @param {BoundaryMarker} marker
   * @param {string | null | undefined} sessionId
   * @returns {boolean}
   */
  function canAcceptExternalAuth(marker, sessionId) {
    if (logoutInProgress > 0) {
      return false;
    }
    if (sessionId && revokedSessionIds.has(sessionId)) {
      return false;
    }
    if (
      isEventSupersededByMarker(marker, lastClearMarker, lastClearBySender, {
        markerWinsEqualClock: true,
      })
    ) {
      return false;
    }
    if (
      isEventSupersededByMarker(
        { ...marker, tieKey: sessionId ?? marker.senderId },
        lastAuthMarker,
        lastAuthBySender,
        { markerWinsEqualClock: false },
      )
    ) {
      return false;
    }
    return true;
  }

  function flushDeferredExternalAuth() {
    if (disposed || loginInProgress > 0 || !deferredExternalAuth) {
      return;
    }
    const pending = deferredExternalAuth;
    deferredExternalAuth = null;
    if (!canAcceptExternalAuth(pending.marker, pending.sessionId)) {
      return;
    }
    applyExternalAuthenticated(pending);
  }

  if (channel) {
    channel.onmessage = (event) => {
      const msg = event?.data;
      if (!msg || typeof msg !== "object") return;

      const msgClock = typeof msg.clock === "number" ? msg.clock : 0;
      const msgTimestamp =
        typeof msg.timestamp === "number" ? msg.timestamp : Date.now();
      const msgSenderId =
        typeof msg.senderId === "string" ? msg.senderId : null;
      const msgSenderSeq =
        typeof msg.senderSeq === "number" ? msg.senderSeq : null;
      const msgSessionId =
        typeof msg.sessionId === "string" ? msg.sessionId : null;

      logicalClock = Math.max(logicalClock, msgClock) + 1;

      /** @type {BoundaryMarker} */
      const msgMarker = {
        timestamp: msgTimestamp,
        clock: msgClock,
        senderId: msgSenderId,
        senderSeq: msgSenderSeq,
      };

      if (msg.type === "LOGIN_STARTED") {
        if (
          logoutInProgress > 0 ||
          isEventSupersededByMarker(msgMarker, lastClearMarker, lastClearBySender) ||
          isEventSupersededByMarker(msgMarker, lastAuthMarker, lastAuthBySender) ||
          isSupersededByDeferredAuth(msgMarker)
        ) {
          return;
        }
        refreshGeneration += 1;
        if (typeof msg.loginId === "string") {
          activeRemoteLoginIds.add(msg.loginId);
        }
        abortActiveRefresh({ byRemoteLogin: true });
        return;
      }

      if (msg.type === "LOGIN_FAILED") {
        if (typeof msg.loginId === "string") {
          activeRemoteLoginIds.delete(msg.loginId);
        }
        if (
          activeRemoteLoginIds.size === 0 &&
          refreshAbortedByRemoteLogin &&
          !terminatedByClear
        ) {
          refreshAbortedByRemoteLogin = false;
          options.onExternalLoginFailed?.();
        }
        return;
      }

      if (msg.type === "LOGOUT_STARTED" || msg.type === "SESSION_CLEARED") {
        const isExplicitLogout =
          msg.type === "LOGOUT_STARTED" ||
          msg.reason === "logout" ||
          msg.reason === "logout_failed" ||
          msg.reason === "reauthenticate" ||
          msg.reason === "password_changed" ||
          msg.reason === "password_reset";
        const effectiveClearTimestamp =
          !isExplicitLogout && typeof msg.startedAt === "number"
            ? msg.startedAt
            : msgTimestamp;
        /** @type {BoundaryMarker} */
        const clearMarker = {
          ...msgMarker,
          timestamp: effectiveClearTimestamp,
        };

        if (lastAuthMarker) {
          // Discard stale refresh-error clears that belong to a superseded session.
          if (!isExplicitLogout) {
            if (msgSessionId && msgSessionId !== lastAuthMarker.sessionId) {
              return;
            }
            if (
              !msgSessionId &&
              typeof msg.startedAt === "number" &&
              msg.startedAt <= lastAuthMarker.timestamp
            ) {
              return;
            }
          }
          // Discard any clear event emitted strictly before the latest explicit login.
          if (
            isEventSupersededByMarker(clearMarker, lastAuthMarker, lastAuthBySender)
          ) {
            return;
          }
        }

        refreshGeneration += 1;
        logoutGeneration += 1;
        refreshAbortedByRemoteLogin = false;
        activeRemoteLoginIds.clear();
        clearDeferredExternalAuth({ revokeSession: true });
        markSessionRevoked(currentSessionId);
        markSessionRevoked(msgSessionId);
        currentSessionId = null;
        lastClearMarker = advanceMarker(lastClearMarker, clearMarker);
        recordSenderSeq(lastClearBySender, msgSenderId, msgSenderSeq);
        terminatedByClear = true;
        latestBroadcast = null;
        abortActiveRefresh();

        if (msg.type === "SESSION_CLEARED") {
          options.onExternalCleared?.(msg.reason ?? "session_revoked");
        }
        return;
      }

      if (msg.type === "SESSION_AUTHENTICATED" && msg.session?.accessToken) {
        if (typeof msg.loginId === "string") {
          activeRemoteLoginIds.delete(msg.loginId);
        }
        if (!canAcceptExternalAuth(msgMarker, msgSessionId)) {
          return;
        }

        const nextSessionId = msgSessionId ?? createUniqueId("ext-sess");
        if (loginInProgress > 0) {
          if (
            isSupersededByDeferredAuth(
              { ...msgMarker, tieKey: nextSessionId ?? msgSenderId },
              { markerWinsEqualClock: false },
            )
          ) {
            return;
          }
          if (
            deferredExternalAuth?.sessionId &&
            deferredExternalAuth.sessionId !== nextSessionId
          ) {
            markSessionRevoked(deferredExternalAuth.sessionId);
          }
          deferredExternalAuth = {
            session: msg.session,
            sessionId: nextSessionId,
            marker: {
              ...msgMarker,
              sessionId: nextSessionId,
              userId: msg.session.user?.id ?? null,
            },
          };
          return;
        }

        applyExternalAuthenticated({
          session: msg.session,
          sessionId: nextSessionId,
          marker: msgMarker,
        });
        return;
      }

      if (msg.type === "SESSION_REFRESHED" && msg.session?.accessToken) {
        const msgStartedAt =
          typeof msg.startedAt === "number" ? msg.startedAt : msgTimestamp;
        const msgStartClock =
          typeof msg.startClock === "number" ? msg.startClock : msgClock;
        const msgStartSeq =
          typeof msg.startSeq === "number" ? msg.startSeq : msgSenderSeq;

        // Delayed cross-tab refresh events MUST NOT restore a terminated session
        // or overwrite a newer explicit login.
        if (
          logoutInProgress > 0 ||
          loginInProgress > 0 ||
          terminatedByClear ||
          activeRemoteLoginIds.size > 0 ||
          (msgSessionId && revokedSessionIds.has(msgSessionId))
        ) {
          return;
        }

        if (
          isEventSupersededByMarker(
            {
              timestamp: msgStartedAt,
              clock: msgStartClock,
              senderId: msgSenderId,
              senderSeq: msgStartSeq,
            },
            lastClearMarker,
            lastClearBySender,
            { markerWinsEqualClock: true },
          )
        ) {
          return;
        }

        if (lastAuthMarker) {
          if (msgSessionId) {
            if (msgSessionId !== lastAuthMarker.sessionId) {
              return;
            }
          } else {
            // A sessionId-less refresh (e.g. bootstrap tab or legacy event) cannot
            // overwrite an explicitly authenticated session unless it started strictly
            // after that login and belongs to the same user identity.
            if (msgStartedAt <= lastAuthMarker.timestamp) {
              return;
            }
            if (
              msgSenderId &&
              typeof msgStartSeq === "number" &&
              lastAuthBySender.has(msgSenderId) &&
              msgStartSeq <= /** @type {number} */ (lastAuthBySender.get(msgSenderId))
            ) {
              return;
            }
            if (
              lastAuthMarker.userId &&
              msg.session.user?.id &&
              msg.session.user.id !== lastAuthMarker.userId
            ) {
              return;
            }
          }
        }

        latestBroadcast = {
          session: msg.session,
          sessionId: msgSessionId ?? currentSessionId,
          updatedAt: msgTimestamp,
          startClock: msgStartClock,
          startedAt: msgStartedAt,
        };
        options.onExternalSession?.(msg.session);
      }
    };
  }

  /**
   * Synchronously invalidate any in-flight refresh in this tab before starting logout.
   * @returns {{ timestamp: number, clock: number, seq: number }}
   */
  function beginLogout() {
    refreshGeneration += 1;
    logoutGeneration += 1;
    refreshAbortedByRemoteLogin = false;
    activeRemoteLoginIds.clear();
    clearDeferredExternalAuth({ revokeSession: true });
    senderSeq += 1;
    logicalClock += 1;
    const now = Date.now();
    markSessionRevoked(currentSessionId);
    currentSessionId = null;
    lastClearMarker = advanceMarker(lastClearMarker, {
      timestamp: now,
      clock: logicalClock,
      senderId: tabId,
      senderSeq,
    });
    recordSenderSeq(lastClearBySender, tabId, senderSeq);
    terminatedByClear = true;
    latestBroadcast = null;
    abortActiveRefresh();
    return { timestamp: now, clock: logicalClock, seq: senderSeq };
  }

  /**
   * Broadcast a cleared/logged-out session event to sibling tabs without Web Storage.
   * @param {string} reason
   * @param {{ sessionId?: string | null, startedAt?: number }} [meta]
   */
  function broadcastCleared(reason, meta = {}) {
    refreshGeneration += 1;
    logoutGeneration += 1;
    refreshAbortedByRemoteLogin = false;
    activeRemoteLoginIds.clear();
    clearDeferredExternalAuth({ revokeSession: true });
    senderSeq += 1;
    logicalClock += 1;
    const now = Date.now();
    const isExplicitLogout =
      reason === "logout" ||
      reason === "logout_failed" ||
      reason === "reauthenticate" ||
      reason === "password_changed" ||
      reason === "password_reset";
    const markerTimestamp =
      !isExplicitLogout && typeof meta.startedAt === "number"
        ? meta.startedAt
        : now;
    const targetSessionId = meta.sessionId ?? currentSessionId;
    markSessionRevoked(currentSessionId);
    markSessionRevoked(targetSessionId);
    currentSessionId = null;
    lastClearMarker = advanceMarker(lastClearMarker, {
      timestamp: markerTimestamp,
      clock: logicalClock,
      senderId: tabId,
      senderSeq,
    });
    recordSenderSeq(lastClearBySender, tabId, senderSeq);
    terminatedByClear = true;
    latestBroadcast = null;
    abortActiveRefresh();
    try {
      channel?.postMessage({
        type: "SESSION_CLEARED",
        reason,
        sessionId: targetSessionId,
        startedAt: meta.startedAt,
        timestamp: now,
        clock: logicalClock,
        senderId: tabId,
        senderSeq,
      });
    } catch {
      // Ignore closed channel errors during teardown.
    }
  }

  /**
   * Broadcast an explicit login session to sibling tabs (RAM-only via BroadcastChannel, zero Web Storage).
   * @param {any} session
   * @param {{ loginId?: string }} [meta]
   */
  function broadcastSession(session, meta = {}) {
    if (!session?.accessToken) return;
    refreshGeneration += 1;
    refreshAbortedByRemoteLogin = false;
    clearDeferredExternalAuth({ revokeSession: true });
    senderSeq += 1;
    logicalClock += 1;
    const now = Date.now();
    const nextSessionId = createUniqueId("sess");
    if (currentSessionId) {
      markSessionRevoked(currentSessionId);
    }
    currentSessionId = nextSessionId;
    terminatedByClear = false;
    lastAuthMarker = advanceMarker(lastAuthMarker, {
      timestamp: now,
      clock: logicalClock,
      senderId: tabId,
      senderSeq,
      sessionId: nextSessionId,
      userId: session.user?.id ?? null,
    });
    recordSenderSeq(lastAuthBySender, tabId, senderSeq);
    latestBroadcast = {
      session,
      sessionId: nextSessionId,
      updatedAt: now,
      startClock: logicalClock,
      startedAt: now,
    };
    abortActiveRefresh();
    try {
      channel?.postMessage({
        type: "SESSION_AUTHENTICATED",
        session,
        sessionId: nextSessionId,
        loginId: meta.loginId,
        timestamp: now,
        clock: logicalClock,
        senderId: tabId,
        senderSeq,
      });
    } catch {
      // Ignore BroadcastChannel serialization/teardown errors.
    }
  }

  /**
   * Coordinate an explicit credential login across tabs: abort any in-flight refresh
   * locally and in sibling tabs so stale refresh responses/cookies cannot race with the
   * new login, serialize against the shared Web Lock when available, apply the session,
   * and broadcast `SESSION_AUTHENTICATED` before releasing the lock.
   *
   * @param {() => Promise<any>} loginFn
   * @param {(session: any) => boolean | void} [onAuthenticated]
   */
  async function coordinateLogin(loginFn, onAuthenticated) {
    loginInProgress += 1;
    const loginId = createUniqueId("login");
    const startLogoutGeneration = logoutGeneration;
    refreshGeneration += 1;
    refreshAbortedByRemoteLogin = false;
    senderSeq += 1;
    logicalClock += 1;
    const startedAt = Date.now();
    abortActiveRefresh();

    try {
      channel?.postMessage({
        type: "LOGIN_STARTED",
        loginId,
        timestamp: startedAt,
        clock: logicalClock,
        senderId: tabId,
        senderSeq,
      });
    } catch {
      // Ignore closed channel errors during teardown.
    }

    let broadcastSent = false;
    const execute = async () => {
      try {
        const session = await loginFn();
        if (
          logoutInProgress > 0 ||
          startLogoutGeneration !== logoutGeneration
        ) {
          return session;
        }
        const applied = onAuthenticated ? onAuthenticated(session) : true;
        if (applied !== false && session?.accessToken) {
          broadcastSession(session, { loginId });
          broadcastSent = true;
        }
        return session;
      } finally {
        if (!broadcastSent) {
          senderSeq += 1;
          logicalClock += 1;
          try {
            channel?.postMessage({
              type: "LOGIN_FAILED",
              loginId,
              timestamp: Date.now(),
              clock: logicalClock,
              senderId: tabId,
              senderSeq,
            });
          } catch {
            // Ignore closed channel errors during teardown.
          }
        }
      }
    };

    try {
      if (locks?.request) {
        return await locks.request(LOCK_NAME, execute);
      }
      return await execute();
    } finally {
      loginInProgress -= 1;
      if (loginInProgress === 0 && !broadcastSent) {
        flushDeferredExternalAuth();
      }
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
      const marker = beginLogout();
      try {
        channel?.postMessage({
          type: "LOGOUT_STARTED",
          timestamp: marker.timestamp,
          clock: marker.clock,
          senderId: tabId,
          senderSeq: marker.seq,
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
   * Returns `null` when invalidated by a concurrent logout, login, or newer session lineage.
   * @param {{
   *   staleAccessToken?: string | null,
   *   refreshFn: (params?: { signal?: AbortSignal }) => Promise<any>,
   * }} params
   */
  function refreshOnce({ staleAccessToken = null, refreshFn }) {
    if (logoutInProgress > 0 || loginInProgress > 0 || terminatedByClear) {
      return Promise.resolve(null);
    }

    if (inFlightPromise) {
      return inFlightPromise;
    }

    const startRefreshGeneration = refreshGeneration;
    const startSessionId = currentSessionId;
    const startSeq = ++senderSeq;
    const startClock = ++logicalClock;
    const startedAt = Date.now();

    const executeLocked = async () => {
      if (
        logoutInProgress > 0 ||
        loginInProgress > 0 ||
        startRefreshGeneration !== refreshGeneration ||
        terminatedByClear
      ) {
        return null;
      }

      if (
        latestBroadcast &&
        latestBroadcast.session?.accessToken &&
        latestBroadcast.session.accessToken !== staleAccessToken &&
        latestBroadcast.updatedAt >= startedAt - RECENT_BROADCAST_WINDOW_MS &&
        (!currentSessionId || latestBroadcast.sessionId === currentSessionId)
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
          loginInProgress > 0 ||
          startRefreshGeneration !== refreshGeneration ||
          terminatedByClear
        ) {
          return null;
        }

        const now = Date.now();
        senderSeq += 1;
        logicalClock += 1;
        latestBroadcast = {
          session: renewed,
          sessionId: startSessionId,
          updatedAt: now,
          startClock,
          startedAt,
        };
        try {
          channel?.postMessage({
            type: "SESSION_REFRESHED",
            session: renewed,
            sessionId: startSessionId,
            startedAt,
            timestamp: now,
            startClock,
            clock: logicalClock,
            senderId: tabId,
            startSeq,
            senderSeq,
          });
        } catch {
          // Ignore BroadcastChannel serialization/teardown errors.
        }
        return renewed;
      } catch (err) {
        if (
          err?.code === "REFRESH_ABORTED" ||
          startRefreshGeneration !== refreshGeneration ||
          logoutInProgress > 0 ||
          loginInProgress > 0 ||
          terminatedByClear
        ) {
          return null;
        }
        const code = err?.code;
        if (
          code === "AUTH_TOKEN_REUSED" ||
          code === "AUTH_SESSION_REVOKED" ||
          code === "AUTH_ORIGIN_FORBIDDEN"
        ) {
          broadcastCleared(code.toLowerCase(), {
            sessionId: startSessionId,
            startedAt,
          });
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
    disposed = true;
    clearDeferredExternalAuth();
    abortActiveRefresh();
    activeRemoteLoginIds.clear();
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
    coordinateLogin,
    coordinateLogout,
    broadcastSession,
    broadcastCleared,
    dispose,
  };
}
