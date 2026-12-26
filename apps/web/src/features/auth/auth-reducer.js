/**
 * @typedef {{
 *   id: string,
 *   email: string,
 *   fullName: string,
 *   role: "customer" | "staff" | "manager" | "admin",
 *   cinemaClusterId: string | null,
 *   hasLocalPassword?: boolean,
 * }} AuthUser
 */

/**
 * @typedef {{
 *   status: "idle" | "checking" | "authenticated" | "unauthenticated" | "error",
 *   accessToken: string | null,
 *   expiresAt: number | null,
 *   user: AuthUser | null,
 *   lastReason: string | null,
 *   refreshBlocked: boolean,
 *   preserveReturnTo?: boolean,
 * }} AuthState
 */

export const AUTH_ACTIONS = Object.freeze({
  CHECK_START: "CHECK_START",
  AUTHENTICATED: "AUTHENTICATED",
  UNAUTHENTICATED: "UNAUTHENTICATED",
  ORIGIN_FORBIDDEN: "ORIGIN_FORBIDDEN",
  LOGGED_OUT: "LOGGED_OUT",
  LOGOUT_FAILED: "LOGOUT_FAILED",
  UPDATE_USER_PROFILE: "UPDATE_USER_PROFILE",
  CLEAR_REASON: "CLEAR_REASON",
});

/** @type {AuthState} */
export const initialAuthState = Object.freeze({
  status: "idle",
  accessToken: null,
  expiresAt: null,
  user: null,
  lastReason: null,
  refreshBlocked: false,
});

/**
 * Determine whether the authenticated identity or authorization scope changed
 * (user id, role, or cinema cluster) and therefore requires clearing private cached data.
 * @param {AuthUser | null | undefined} prevUser
 * @param {AuthUser | null | undefined} nextUser
 * @returns {boolean}
 */
export function hasAuthIdentityChanged(prevUser, nextUser) {
  if (!prevUser) return false;
  if (!nextUser) return true;
  return (
    prevUser.id !== nextUser.id ||
    prevUser.role !== nextUser.role ||
    (prevUser.cinemaClusterId ?? null) !== (nextUser.cinemaClusterId ?? null)
  );
}

/**
 * Pure RAM-only auth session reducer (AD-06, SEC-01, SEC-02, AUTH-07..10).
 * @param {AuthState} state
 * @param {{ type: string, payload?: any }} action
 * @returns {AuthState}
 */
export function authReducer(state, action) {
  switch (action.type) {
    case AUTH_ACTIONS.CHECK_START: {
      if (state.refreshBlocked || state.status === "authenticated") {
        return state;
      }
      return {
        ...state,
        status: "checking",
      };
    }

    case AUTH_ACTIONS.AUTHENTICATED: {
      const { accessToken, expiresInSeconds, user, now = Date.now() } =
        action.payload;
      return {
        status: "authenticated",
        accessToken,
        expiresAt: now + expiresInSeconds * 1000,
        user,
        lastReason: null,
        refreshBlocked: false,
      };
    }

    case AUTH_ACTIONS.UNAUTHENTICATED: {
      return {
        status: "unauthenticated",
        accessToken: null,
        expiresAt: null,
        user: null,
        lastReason: action.payload?.reason ?? null,
        refreshBlocked: false,
      };
    }

    case AUTH_ACTIONS.ORIGIN_FORBIDDEN: {
      return {
        status: "error",
        accessToken: null,
        expiresAt: null,
        user: null,
        lastReason: "origin_forbidden",
        refreshBlocked: true,
      };
    }

    case AUTH_ACTIONS.LOGGED_OUT: {
      return {
        status: "unauthenticated",
        accessToken: null,
        expiresAt: null,
        user: null,
        lastReason: "logout",
        refreshBlocked: false,
      };
    }

    case AUTH_ACTIONS.LOGOUT_FAILED: {
      return {
        status: "unauthenticated",
        accessToken: null,
        expiresAt: null,
        user: null,
        lastReason: "logout_failed",
        refreshBlocked: true,
        ...(action.payload?.preserveReturnTo ? { preserveReturnTo: true } : {}),
      };
    }

    case AUTH_ACTIONS.UPDATE_USER_PROFILE: {
      if (!state.user) return state;
      return {
        ...state,
        user: {
          ...state.user,
          ...action.payload,
        },
      };
    }

    case AUTH_ACTIONS.CLEAR_REASON: {
      return {
        ...state,
        lastReason: null,
      };
    }

    default:
      return state;
  }
}
