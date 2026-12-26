import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { ERROR_CODES } from "@cinema-booking-system/shared/contracts";
import { Alert } from "../../components/ui/alert.jsx";
import { Button } from "../../components/ui/button.jsx";
import { useAuthSession } from "./auth-context.jsx";
import {
  isSafeGoogleAuthorizationUrl,
  navigateBrowserExternal,
} from "./redirect.js";
import { mapAuthApiError } from "./validation-messages.js";

/**
 * Lightweight inline Google "G" emblem (< 500 bytes, zero external network fetch).
 */
function GoogleMark() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      className="h-5 w-5 shrink-0"
      focusable="false"
    >
      <path
        fill="#4285F4"
        d="M23.49 12.27c0-.79-.07-1.55-.2-2.27H12v4.3h6.45a5.52 5.52 0 0 1-2.39 3.62v3h3.87c2.26-2.08 3.56-5.15 3.56-8.65Z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.95-1.07 7.93-2.91l-3.87-3c-1.07.72-2.45 1.15-4.06 1.15-3.12 0-5.77-2.11-6.71-4.95H1.29v3.1A12 12 0 0 0 12 24Z"
      />
      <path
        fill="#FBBC05"
        d="M5.29 14.29A7.2 7.2 0 0 1 4.91 12c0-.8.14-1.57.38-2.29V6.61H1.29A12 12 0 0 0 0 12c0 1.94.46 3.77 1.29 5.39l4-3.1Z"
      />
      <path
        fill="#EA4335"
        d="M12 4.76c1.76 0 3.34.61 4.58 1.8l3.44-3.44C17.95 1.19 15.24 0 12 0A12 12 0 0 0 1.29 6.61l4 3.1C6.23 6.87 8.88 4.76 12 4.76Z"
      />
    </svg>
  );
}

/**
 * Runtime query for `OAU-00` (`GET /api/v1/auth/google/config` -> `{ enabled: boolean }`).
 */
// eslint-disable-next-line react-refresh/only-export-components
export function useGoogleOAuthConfigQuery() {
  const { authApi } = useAuthSession();
  const hasEndpoint = typeof authApi?.getGoogleOAuthConfig === "function";

  return useQuery({
    queryKey: ["auth", "google", "config"],
    queryFn: () => authApi.getGoogleOAuthConfig(),
    enabled: hasEndpoint,
    staleTime: 60_000,
    retry: false,
  });
}

/**
 * Reusable `Tiếp tục với Google` entry block for `SCR-AUTH-01` & `SCR-AUTH-02` (`EXT-04`).
 * Renders ONLY when runtime `OAU-00` reports `{ enabled: true }`.
 * @param {{ disabled?: boolean }} [props]
 */
export function GoogleSignInButton({ disabled = false } = {}) {
  const { authApi } = useAuthSession();
  const configQuery = useGoogleOAuthConfigQuery();
  const [starting, setStarting] = useState(false);
  /** @type {[{ variant: "error" | "warning" | "info", title: string, message: string } | null, import("react").Dispatch<any>]} */
  const [googleAlert, setGoogleAlert] = useState(null);

  if (configQuery.data?.enabled !== true) {
    return null;
  }

  async function handleStartGoogle() {
    if (starting || disabled) return;
    setGoogleAlert(null);
    setStarting(true);
    try {
      const result = await authApi.startGoogleSignIn();
      const authorizationUrl = result?.authorizationUrl;
      if (!isSafeGoogleAuthorizationUrl(authorizationUrl)) {
        setGoogleAlert(
          mapAuthApiError(
            { status: 401, code: ERROR_CODES.AUTH_OAUTH_INVALID },
            "google_oauth",
          ),
        );
        setStarting(false);
        return;
      }
      navigateBrowserExternal(authorizationUrl);
    } catch (err) {
      setGoogleAlert(mapAuthApiError(err, "google_oauth"));
      setStarting(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="relative flex items-center" aria-hidden="true">
        <div className="w-full border-t border-[var(--border-subtle)]" />
        <span className="shrink-0 bg-[var(--card)] px-3 text-xs font-medium uppercase tracking-wide text-[var(--muted-foreground)]">
          Hoặc
        </span>
        <div className="w-full border-t border-[var(--border-subtle)]" />
      </div>

      {googleAlert && (
        <Alert variant={googleAlert.variant} title={googleAlert.title}>
          <p>{googleAlert.message}</p>
        </Alert>
      )}

      <Button
        type="button"
        variant="outline"
        className="w-full"
        disabled={disabled || starting}
        loading={starting}
        loadingLabel="Đang chuyển sang Google..."
        onClick={handleStartGoogle}
      >
        <GoogleMark />
        <span>Tiếp tục với Google</span>
      </Button>
    </div>
  );
}
