import { useQueryClient } from "@tanstack/react-query";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
} from "react";
import { ERROR_CODES } from "@cinema-booking-system/shared/contracts";
import {
  clearPendingEmailChangeProof,
  EMAIL_CHANGE_PROOF_CLEARING_REASONS,
} from "../account/proof-store.js";
import { defaultAuthApi } from "./api.js";
import {
  registerRouterBridge,
  unregisterRouterBridge,
} from "./router-bridge.js";
import {
  AUTH_ACTIONS,
  authReducer,
  hasAuthIdentityChanged,
  initialAuthState,
} from "./auth-reducer.js";
import { createRefreshCoordinator } from "./refresh-coordinator.js";

const AuthSessionContext = createContext(null);

/**
 * Module-level hook accessor for components needing auth session state/actions.
 */
// eslint-disable-next-line react-refresh/only-export-components
export function useAuthSession() {
  const ctx = useContext(AuthSessionContext);
  if (!ctx) {
    throw new Error("useAuthSession must be used within AuthSessionProvider");
  }
  return ctx;
}

/**
 * Provides RAM-only JWT session state, single-flight/Web Locks refresh coordination,
 * and automatic TanStack Query private cache clearing on logout/revocation (SEC-01, SEC-02, AUTH-07..10).
 * @param {{
 *   children?: import("react").ReactNode,
 *   initialState?: import("./auth-reducer.js").AuthState,
 *   authApi?: Partial<typeof defaultAuthApi> & {
 *     login: typeof defaultAuthApi.login,
 *     refresh: typeof defaultAuthApi.refresh,
 *     logout: typeof defaultAuthApi.logout,
 *     requestAuthorized: typeof defaultAuthApi.requestAuthorized,
 *   },
 *   skipBootstrap?: boolean,
 * }} props
 */
export function AuthSessionProvider({
  children,
  initialState = initialAuthState,
  authApi = defaultAuthApi,
  skipBootstrap = false,
}) {
  const queryClient = useQueryClient();
  const [state, dispatch] = useReducer(authReducer, initialState);

  const stateRef = useRef(state);
  const accessTokenRef = useRef(initialState.accessToken);
  const activeUserRef = useRef(initialState.user ?? null);
  // Tracks all session boundaries (including cross-tab logins) to invalidate stale refreshes/requests.
  const sessionGenerationRef = useRef(0);
  // Tracks only operations that truly supersede an executing login (logout, revocation/clear, or a newer local login).
  const loginInvalidationGenerationRef = useRef(0);
  const bridgeIdRef = useRef(Symbol("auth-router-bridge"));
  /** @type {import("react").MutableRefObject<Set<() => void>>} */
  const authReadyWaitersRef = useRef(new Set());
  useEffect(() => {
    stateRef.current = state;
    activeUserRef.current = state.user ?? null;
    if (state.status !== "idle" && state.status !== "checking") {
      for (const resolve of authReadyWaitersRef.current) {
        resolve();
      }
      authReadyWaitersRef.current.clear();
    }
  }, [state]);

  const dispatchState = useCallback(
    /** @param {{ type: string, payload?: any }} action */
    (action) => {
      stateRef.current = authReducer(stateRef.current, action);
      activeUserRef.current = stateRef.current.user ?? null;
      dispatch(action);
    },
    [],
  );

  const applyAuthenticatedSession = useCallback(
    /**
     * @param {any} session
     * @param {{
     *   expectedGeneration?: number,
     *   expectedLoginGeneration?: number,
     *   forceBumpGeneration?: boolean,
     * }} [options]
     */
    (session, options = {}) => {
      const {
        expectedGeneration,
        expectedLoginGeneration,
        forceBumpGeneration = false,
      } = options;
      if (
        expectedGeneration !== undefined &&
        expectedGeneration !== sessionGenerationRef.current
      ) {
        return false;
      }
      if (
        expectedLoginGeneration !== undefined &&
        expectedLoginGeneration !== loginInvalidationGenerationRef.current
      ) {
        return false;
      }
      if (!session?.accessToken) {
        return false;
      }
      const prevUser = activeUserRef.current;
      const nextUser = session.user ?? null;
      const identityChanged = hasAuthIdentityChanged(prevUser, nextUser);
      const newlyAuthenticated = !prevUser && Boolean(nextUser);
      // Protected queries may start as their route mounts. Make the new
      // credential available before dispatch and before cache observers run.
      accessTokenRef.current = session.accessToken;
      if (identityChanged) {
        if (prevUser) clearPendingEmailChangeProof();
        queryClient.clear();
      } else if (forceBumpGeneration && prevUser) {
        // A replacement login ignores old responses, so reconcile any outstanding account write.
        for (const operation of ["profile-save", "email-change", "email-confirm"]) {
          queryClient.setQueryData(
            ["account", operation, prevUser.id],
            /** @param {{sending: boolean, unknown: boolean} | undefined} state */ (
              state,
            ) =>
              state?.sending
                ? { ...state, sending: false, unknown: true }
                : undefined,
          );
        }
        for (const readOp of ["profile-load", "bookings-load"]) {
          queryClient.removeQueries({
            queryKey: ["account", readOp, prevUser.id],
            exact: true,
          });
        }
      }
      if (identityChanged || newlyAuthenticated || forceBumpGeneration) {
        sessionGenerationRef.current += 1;
      }
      dispatchState({ type: AUTH_ACTIONS.AUTHENTICATED, payload: session });
      return true;
    },
    [dispatchState, queryClient],
  );

  const clearPrivateState = useCallback(
    (reason, { bumpGeneration = true, preserveReturnTo = false } = {}) => {
      const hadAuthenticatedUser = Boolean(activeUserRef.current);
      if (
        hadAuthenticatedUser &&
        EMAIL_CHANGE_PROOF_CLEARING_REASONS.has(reason)
      ) {
        clearPendingEmailChangeProof();
      }
      if (bumpGeneration) {
        sessionGenerationRef.current += 1;
        loginInvalidationGenerationRef.current += 1;
      }
      activeUserRef.current = null;
      accessTokenRef.current = null;
      queryClient.clear();
      if (reason === "origin_forbidden") {
        dispatchState({ type: AUTH_ACTIONS.ORIGIN_FORBIDDEN });
      } else if (reason === "logout") {
        dispatchState({ type: AUTH_ACTIONS.LOGGED_OUT });
      } else if (reason === "logout_failed") {
        dispatchState({
          type: AUTH_ACTIONS.LOGOUT_FAILED,
          payload: { preserveReturnTo },
        });
      } else {
        dispatchState({
          type: AUTH_ACTIONS.UNAUTHENTICATED,
          payload: { reason },
        });
      }
    },
    [dispatchState, queryClient],
  );

  const coordinatorRef = useRef(null);
  const refreshSessionRef = useRef(
    /** @type {(() => Promise<any>) | null} */ (null),
  );
  const getCoordinator = useCallback(() => {
    if (coordinatorRef.current === null) {
      coordinatorRef.current = createRefreshCoordinator({
        onExternalSession: (session) => {
          applyAuthenticatedSession(session);
        },
        onExternalAuthenticated: (session) => {
          applyAuthenticatedSession(session, { forceBumpGeneration: true });
        },
        onExternalCleared: (reason) => {
          clearPrivateState(reason);
        },
        onExternalLoginFailed: () => {
          if (stateRef.current.status === "checking") {
            void refreshSessionRef.current?.();
          }
        },
      });
    }
    return coordinatorRef.current;
  }, [applyAuthenticatedSession, clearPrivateState]);

  const disposeScheduledRef = useRef(false);
  useEffect(() => {
    disposeScheduledRef.current = false;
    const coordinator = getCoordinator();
    return () => {
      disposeScheduledRef.current = true;
      queueMicrotask(() => {
        if (
          disposeScheduledRef.current &&
          coordinatorRef.current === coordinator
        ) {
          coordinator.dispose();
          coordinatorRef.current = null;
        }
      });
    };
  }, [getCoordinator]);

  const refreshSession = useCallback(async () => {
    const current = stateRef.current;
    if (current.refreshBlocked) {
      return null;
    }

    const requestGeneration = sessionGenerationRef.current;
    dispatchState({ type: AUTH_ACTIONS.CHECK_START });

    try {
      const renewed = await getCoordinator().refreshOnce({
        staleAccessToken: accessTokenRef.current,
        refreshFn: (params = {}) => authApi.refresh({ signal: params.signal }),
      });
      if (!renewed || requestGeneration !== sessionGenerationRef.current) {
        return null;
      }
      applyAuthenticatedSession(renewed, {
        expectedGeneration: requestGeneration,
      });
      return renewed;
    } catch (err) {
      if (requestGeneration !== sessionGenerationRef.current) {
        return null;
      }
      const code = err?.code;
      if (code === ERROR_CODES.AUTH_ORIGIN_FORBIDDEN || err?.status === 403) {
        clearPrivateState("origin_forbidden");
        return null;
      }
      if (code === ERROR_CODES.AUTH_TOKEN_REUSED) {
        clearPrivateState("token_reused");
        return null;
      }
      if (code === ERROR_CODES.AUTH_SESSION_REVOKED) {
        clearPrivateState("session_revoked");
        return null;
      }
      clearPrivateState("refresh_failed");
      return null;
    }
  }, [
    applyAuthenticatedSession,
    authApi,
    clearPrivateState,
    dispatchState,
    getCoordinator,
  ]);

  useEffect(() => {
    refreshSessionRef.current = refreshSession;
  }, [refreshSession]);

  // Guard against React 19 StrictMode double-effect on initial mount so only one /refresh runs.
  const bootstrapStartedRef = useRef(false);
  useEffect(() => {
    if (skipBootstrap || bootstrapStartedRef.current) return;
    if (stateRef.current.status !== "idle") return;
    bootstrapStartedRef.current = true;
    void refreshSession();
  }, [refreshSession, skipBootstrap]);

  const setAuthenticatedSession = applyAuthenticatedSession;

  const login = useCallback(
    async ({ email, password }) => {
      sessionGenerationRef.current += 1;
      /** @type {number | undefined} */
      let activeLoginGeneration;
      return getCoordinator().coordinateLogin(
        () => {
          sessionGenerationRef.current += 1;
          activeLoginGeneration = ++loginInvalidationGenerationRef.current;
          return authApi.login({ email, password });
        },
        (session) => {
          if (
            activeLoginGeneration === undefined ||
            activeLoginGeneration !== loginInvalidationGenerationRef.current
          ) {
            return false;
          }
          return applyAuthenticatedSession(session, {
            expectedLoginGeneration: activeLoginGeneration,
            forceBumpGeneration: true,
          });
        },
      );
    },
    [applyAuthenticatedSession, authApi, getCoordinator],
  );

  const completeGoogleSignInSession = useCallback(
    /** @param {any} session */
    async (session) => {
      sessionGenerationRef.current += 1;
      /** @type {number | undefined} */
      let activeLoginGeneration;
      return getCoordinator().coordinateLogin(
        async () => {
          sessionGenerationRef.current += 1;
          activeLoginGeneration = ++loginInvalidationGenerationRef.current;
          return session;
        },
        (resolvedSession) => {
          if (
            activeLoginGeneration === undefined ||
            activeLoginGeneration !== loginInvalidationGenerationRef.current
          ) {
            return false;
          }
          return applyAuthenticatedSession(resolvedSession, {
            expectedLoginGeneration: activeLoginGeneration,
            forceBumpGeneration: true,
          });
        },
      );
    },
    [applyAuthenticatedSession, getCoordinator],
  );

  const logout = useCallback(
    /** @param {{ reason?: string, preserveReturnTo?: boolean }} [options] */
    async (options = {}) => {
      const reason =
        typeof options?.reason === "string" && options.reason
          ? options.reason
          : "logout";
      const preserveReturnTo = Boolean(options?.preserveReturnTo);
      sessionGenerationRef.current += 1;
      loginInvalidationGenerationRef.current += 1;
      try {
        await getCoordinator().coordinateLogout(() => authApi.logout());
        getCoordinator().broadcastCleared(reason);
        clearPrivateState(reason, { bumpGeneration: false });
      } catch (err) {
        // Fail-closed locally (wipe RAM + cache + block silent refresh), notify sibling tabs,
        // and propagate server-side failure explicitly instead of reporting a successful logout.
        getCoordinator().broadcastCleared("logout_failed");
        clearPrivateState("logout_failed", {
          bumpGeneration: false,
          preserveReturnTo,
        });
        throw err;
      }
    },
    [authApi, clearPrivateState, getCoordinator],
  );

  const clearOnUnauthorizedError = useCallback(
    (err) => {
      if (err?.status !== 401) {
        return;
      }
      const code = err?.code;
      if (
        code === ERROR_CODES.AUTH_SESSION_REVOKED ||
        code === ERROR_CODES.AUTH_UNAUTHORIZED ||
        code === ERROR_CODES.AUTH_TOKEN_REUSED ||
        code === ERROR_CODES.AUTH_TOKEN_EXPIRED ||
        !code
      ) {
        const reason =
          typeof code === "string" && code
            ? code.toLowerCase()
            : "unauthorized";
        if (
          code === ERROR_CODES.AUTH_SESSION_REVOKED ||
          code === ERROR_CODES.AUTH_TOKEN_REUSED
        ) {
          getCoordinator().broadcastCleared(reason);
        }
        clearPrivateState(reason);
      }
    },
    [clearPrivateState, getCoordinator],
  );

  const authorizedRequest = useCallback(
    async (path, options = {}) => {
      const requestGeneration = sessionGenerationRef.current;
      const token = accessTokenRef.current;
      try {
        return await authApi.requestAuthorized(path, options, token);
      } catch (err) {
        if (requestGeneration !== sessionGenerationRef.current) {
          throw err;
        }
        if (
          err?.status === 401 &&
          err?.code === ERROR_CODES.AUTH_TOKEN_EXPIRED
        ) {
          const renewed = await refreshSession();
          if (
            renewed?.accessToken &&
            requestGeneration === sessionGenerationRef.current
          ) {
            try {
              return await authApi.requestAuthorized(
                path,
                options,
                renewed.accessToken,
              );
            } catch (retryErr) {
              if (requestGeneration !== sessionGenerationRef.current) {
                throw retryErr;
              }
              clearOnUnauthorizedError(retryErr);
              throw retryErr;
            }
          }
          throw err;
        }
        clearOnUnauthorizedError(err);
        throw err;
      }
    },
    [authApi, clearOnUnauthorizedError, refreshSession],
  );

  const completeCredentialChange = useCallback(
    /** @param {"password_changed" | "password_reset" | "email_changed"} [reason] */
    (reason = "password_changed") => {
      sessionGenerationRef.current += 1;
      loginInvalidationGenerationRef.current += 1;
      getCoordinator().broadcastCleared(reason);
      clearPrivateState(reason, { bumpGeneration: false });
    },
    [clearPrivateState, getCoordinator],
  );

  const clearLastReason = useCallback(() => {
    dispatchState({ type: AUTH_ACTIONS.CLEAR_REASON });
  }, [dispatchState]);

  const updateUserProfile = useCallback(
    /** @param {{ fullName?: string, email?: string }} patch */
    (patch) => {
      if (!patch || !stateRef.current.user) return;
      dispatchState({
        type: AUTH_ACTIONS.UPDATE_USER_PROFILE,
        payload: patch,
      });
    },
    [dispatchState],
  );

  // Token rotation preserves the session. A new login, including in another tab, does not.
  const captureSession = useCallback(() => {
    const generation = sessionGenerationRef.current;
    return () => generation === sessionGenerationRef.current;
  }, []);

  const endSessionAfterCredentialChange = useCallback(
    /** @param {"password_changed" | "password_reset" | "email_changed"} [reason] */
    (reason = "email_changed") => {
      completeCredentialChange(reason);
    },
    [completeCredentialChange],
  );

  const authorizedRequestRef = useRef(authorizedRequest);
  const authApiRef = useRef(authApi);
  useLayoutEffect(() => {
    authorizedRequestRef.current = authorizedRequest;
    authApiRef.current = authApi;
  }, [authorizedRequest, authApi]);

  useLayoutEffect(() => {
    const id = bridgeIdRef.current;
    registerRouterBridge({
      id,
      queryClient,
      getAuth: () => ({
        status: stateRef.current.status,
        user: stateRef.current.user,
        isChecking:
          stateRef.current.status === "idle" ||
          stateRef.current.status === "checking",
        authorizedRequest: authorizedRequestRef.current,
        authApi: authApiRef.current,
      }),
      waitUntilAuthReady: (signal) => {
        if (
          stateRef.current.status !== "idle" &&
          stateRef.current.status !== "checking"
        ) {
          return Promise.resolve();
        }
        return new Promise((resolve, reject) => {
          if (signal?.aborted) {
            reject(signal.reason ?? new DOMException("Aborted", "AbortError"));
            return;
          }
          function onReady() {
            signal?.removeEventListener("abort", onAbort);
            resolve();
          }
          function onAbort() {
            authReadyWaitersRef.current.delete(onReady);
            reject(signal?.reason ?? new DOMException("Aborted", "AbortError"));
          }
          authReadyWaitersRef.current.add(onReady);
          signal?.addEventListener("abort", onAbort, { once: true });
        });
      },
    });
    return () => {
      unregisterRouterBridge(id);
    };
  }, [queryClient]);

  const value = useMemo(
    () => ({
      ...state,
      authApi,
      isAuthenticated: state.status === "authenticated" && Boolean(state.user),
      isChecking: state.status === "idle" || state.status === "checking",
      login,
      completeGoogleSignInSession,
      logout,
      completeCredentialChange,
      refreshSession,
      setAuthenticatedSession,
      authorizedRequest,
      updateUserProfile,
      captureSession,
      endSessionAfterCredentialChange,
      clearLastReason,
    }),
    [
      state,
      authApi,
      login,
      completeGoogleSignInSession,
      logout,
      completeCredentialChange,
      refreshSession,
      setAuthenticatedSession,
      authorizedRequest,
      updateUserProfile,
      captureSession,
      endSessionAfterCredentialChange,
      clearLastReason,
    ],
  );

  return (
    <AuthSessionContext.Provider value={value}>
      {children}
    </AuthSessionContext.Provider>
  );
}
