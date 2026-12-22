import { useCallback, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { useAuthSession } from "./auth-context.jsx";

/**
 * Shared sign-in / account-switch recovery action.
 * Clears any stale authenticated client state via `logout()` before navigating to `/sign-in`
 * so `GuestOnlyRoute` keeps the login form accessible instead of bouncing back to `returnTo`.
 */
export function useReauthenticate() {
  const { isAuthenticated, logout } = useAuthSession();
  const navigate = useNavigate();
  const inFlightRef = useRef(false);
  const [isReauthenticating, setIsReauthenticating] = useState(false);

  const reauthenticate = useCallback(
    async (target = "/sign-in") => {
      if (inFlightRef.current) {
        return;
      }
      inFlightRef.current = true;
      setIsReauthenticating(true);
      try {
        if (isAuthenticated) {
          const queryIndex = target.indexOf("?");
          const hasReturnTo =
            queryIndex !== -1 &&
            new URLSearchParams(target.slice(queryIndex + 1)).has("returnTo");
          try {
            await logout({
              reason: hasReturnTo ? "reauthenticate" : "logout",
              preserveReturnTo: hasReturnTo,
            });
          } catch {
            // `logout()` fails closed locally (wipes RAM state/cache and marks `logout_failed`),
            // so proceeding to `/sign-in` still allows reauthentication without refresh loops.
          }
        }
        navigate(target, { replace: true });
      } finally {
        inFlightRef.current = false;
        setIsReauthenticating(false);
      }
    },
    [isAuthenticated, logout, navigate],
  );

  return { reauthenticate, isReauthenticating };
}
