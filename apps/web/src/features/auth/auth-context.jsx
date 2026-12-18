import { useQueryClient } from "@tanstack/react-query";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useReducer,
  useRef,
} from "react";
import { ERROR_CODES } from "@cinema-booking-system/shared/contracts";
import { defaultAuthApi } from "./api.js";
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
  const activeUserRef = useRef(initialState.user ?? null);
  useEffect(() => {
    stateRef.current = state;
    activeUserRef.current = state.user ?? null;
  }, [state]);

  const applyAuthenticatedSession = useCallback(
    (session) => {
      const nextUser = session?.user ?? null;
      if (hasAuthIdentityChanged(activeUserRef.current, nextUser)) {
        queryClient.clear();
      }
      activeUserRef.current = nextUser;
      dispatch({ type: AUTH_ACTIONS.AUTHENTICATED, payload: session });
    },
    [queryClient],
  );

  const clearPrivateState = useCallback(
    (reason) => {
      activeUserRef.current = null;
      queryClient.clear();
      if (reason === "origin_forbidden") {
        dispatch({ type: AUTH_ACTIONS.ORIGIN_FORBIDDEN });
      } else if (reason === "logout") {
        dispatch({ type: AUTH_ACTIONS.LOGGED_OUT });
      } else {
        dispatch({
          type: AUTH_ACTIONS.UNAUTHENTICATED,
          payload: { reason },
        });
      }
    },
    [queryClient],
  );

  const coordinatorRef = useRef(null);
  const getCoordinator = useCallback(() => {
    if (coordinatorRef.current === null) {
      coordinatorRef.current = createRefreshCoordinator({
        onExternalSession: (session) => {
          applyAuthenticatedSession(session);
        },
        onExternalCleared: (reason) => {
          clearPrivateState(reason);
        },
      });
    }
    return coordinatorRef.current;
  }, [applyAuthenticatedSession, clearPrivateState]);

  useEffect(() => {
    const coordinator = getCoordinator();
    return () => {
      coordinator.dispose();
      coordinatorRef.current = null;
    };
  }, [getCoordinator]);

  const refreshSession = useCallback(async () => {
    const current = stateRef.current;
    if (current.refreshBlocked) {
      return null;
    }

    dispatch({ type: AUTH_ACTIONS.CHECK_START });

    try {
      const renewed = await getCoordinator().refreshOnce({
        staleAccessToken: current.accessToken,
        refreshFn: () => authApi.refresh(),
      });
      applyAuthenticatedSession(renewed);
      return renewed;
    } catch (err) {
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
  }, [applyAuthenticatedSession, authApi, clearPrivateState, getCoordinator]);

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
      const session = await authApi.login({ email, password });
      applyAuthenticatedSession(session);
      getCoordinator().broadcastSession(session);
      return session;
    },
    [applyAuthenticatedSession, authApi, getCoordinator],
  );

  const logout = useCallback(async () => {
    try {
      await authApi.logout();
    } catch {
      // Always wipe local RAM session and private cache even if network fails.
    } finally {
      getCoordinator().broadcastCleared("logout");
      clearPrivateState("logout");
    }
  }, [authApi, clearPrivateState, getCoordinator]);

  const authorizedRequest = useCallback(
    async (path, options = {}) => {
      const token = stateRef.current.accessToken;
      try {
        return await authApi.requestAuthorized(path, options, token);
      } catch (err) {
        if (err?.status === 401 && err?.code === ERROR_CODES.AUTH_TOKEN_EXPIRED) {
          const renewed = await refreshSession();
          if (renewed?.accessToken) {
            return authApi.requestAuthorized(path, options, renewed.accessToken);
          }
          throw err;
        }
        if (
          err?.status === 401 &&
          (err?.code === ERROR_CODES.AUTH_SESSION_REVOKED ||
            err?.code === ERROR_CODES.AUTH_UNAUTHORIZED ||
            err?.code === ERROR_CODES.AUTH_TOKEN_REUSED)
        ) {
          clearPrivateState(err.code.toLowerCase());
        }
        throw err;
      }
    },
    [authApi, clearPrivateState, refreshSession],
  );

  const clearLastReason = useCallback(() => {
    dispatch({ type: AUTH_ACTIONS.CLEAR_REASON });
  }, []);

  const value = useMemo(
    () => ({
      ...state,
      authApi,
      isAuthenticated: state.status === "authenticated" && Boolean(state.user),
      isChecking: state.status === "idle" || state.status === "checking",
      login,
      logout,
      refreshSession,
      setAuthenticatedSession,
      authorizedRequest,
      clearLastReason,
    }),
    [
      state,
      authApi,
      login,
      logout,
      refreshSession,
      setAuthenticatedSession,
      authorizedRequest,
      clearLastReason,
    ],
  );

  return (
    <AuthSessionContext.Provider value={value}>
      {children}
    </AuthSessionContext.Provider>
  );
}
