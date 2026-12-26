import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router";
import { ERROR_CODES, ROLES } from "@cinema-booking-system/shared/contracts";
import { Alert } from "../components/ui/alert.jsx";
import { Card } from "../components/ui/card.jsx";
import { accountQueryKeys } from "../features/account/queries.js";
import { useAuthSession } from "../features/auth/auth-context.jsx";
import { getDefaultHomeForRole } from "../features/auth/redirect.js";
import { mapAuthApiError } from "../features/auth/validation-messages.js";

/**
 * `/auth/google/callback` — Dedicated Google OIDC callback landing page (`EXT-04`, `EXT-AUTH-01/02`).
 * - Immediately scrubs `?code`, `?state`, `?error` from the address bar via `history.replaceState` before any POST.
 * - Waits for `AuthSessionProvider` bootstrap (`/auth/refresh`) to settle (`!isChecking`) before posting `OAU-03`.
 * - Submits at most once even under React 19 StrictMode.
 * - Writes strictly zero values to `localStorage` or `sessionStorage`.
 */
export function GoogleCallbackPage() {
  const location = useLocation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const {
    isChecking,
    isAuthenticated,
    user,
    authApi,
    completeGoogleSignInSession,
  } = useAuthSession();

  /** @type {import("react").MutableRefObject<{ code: string | null, state: string | null, error: string | null, iss: string | null } | null>} */
  const capturedParamsRef = useRef(null);
  const submittedRef = useRef(false);
  const mountedRef = useRef(true);

  /**
   * @type {[{
   *   alert: { variant: "error" | "warning" | "info", title: string, message: string },
   *   code: string | null,
   * } | null, import("react").Dispatch<any>]}
   */
  const [outcomeError, setOutcomeError] = useState(null);

  // Capture query params and scrub URL synchronously before paint or any network call.
  useLayoutEffect(() => {
    if (capturedParamsRef.current === null) {
      const rawSearch =
        location.search ||
        (typeof window !== "undefined" ? window.location.search : "");
      const params = new URLSearchParams(rawSearch);
      capturedParamsRef.current = {
        code: params.get("code")?.trim() || null,
        state: params.get("state")?.trim() || null,
        error: params.get("error")?.trim() || null,
        iss: params.get("iss")?.trim() || null,
      };
    }
    if (typeof window !== "undefined") {
      window.history.replaceState(null, "", "/auth/google/callback");
    }
  }, [location.search]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (isChecking || submittedRef.current) {
      return;
    }

    const captured = capturedParamsRef.current;
    if (!captured) {
      return;
    }

    submittedRef.current = true;

    const { code, state, error, iss } = captured;
    const errorContext = isAuthenticated ? "google_link" : "google_oauth";

    if (error && !state) {
      setOutcomeError({
        alert: mapAuthApiError(
          { status: 400, code: ERROR_CODES.AUTH_OAUTH_CANCELLED },
          errorContext,
        ),
        code: ERROR_CODES.AUTH_OAUTH_CANCELLED,
      });
      return;
    }

    if (!state || (!code && !error) || (code && error)) {
      setOutcomeError({
        alert: mapAuthApiError(
          { status: 401, code: ERROR_CODES.AUTH_OAUTH_INVALID },
          errorContext,
        ),
        code: ERROR_CODES.AUTH_OAUTH_INVALID,
      });
      return;
    }

    const payload = {
      ...(error ? { state, error } : { state, code }),
      ...(iss ? { iss } : {}),
    };

    void (async () => {
      try {
        const result = await authApi.completeGoogleOAuth(payload);
        if (!mountedRef.current) return;

        if (result?.purpose === "sign_in" && result?.session) {
          await completeGoogleSignInSession(result.session);
          if (!mountedRef.current) return;
          navigate(getDefaultHomeForRole(result.session.user?.role), {
            replace: true,
          });
          return;
        }

        if (result?.purpose === "link" && result?.linked === true) {
          await queryClient.invalidateQueries({
            queryKey: accountQueryKeys.all,
          });
          if (!mountedRef.current) return;
          navigate("/account/profile", {
            replace: true,
            state: { googleLinkedNotice: true },
          });
          return;
        }

        setOutcomeError({
          alert: mapAuthApiError(
            { status: 401, code: ERROR_CODES.AUTH_OAUTH_INVALID },
            errorContext,
          ),
          code: ERROR_CODES.AUTH_OAUTH_INVALID,
        });
      } catch (err) {
        if (!mountedRef.current) return;
        const codeValue = typeof err?.code === "string" ? err.code : null;
        const mappedContext =
          codeValue === ERROR_CODES.AUTH_OAUTH_LINK_CONFLICT || isAuthenticated
            ? "google_link"
            : "google_oauth";
        setOutcomeError({
          alert: mapAuthApiError(err, mappedContext),
          code: codeValue,
        });
      }
    })();
  }, [
    authApi,
    completeGoogleSignInSession,
    isAuthenticated,
    isChecking,
    navigate,
    queryClient,
  ]);

  if (!outcomeError) {
    return (
      <section
        aria-labelledby="google-callback-heading"
        className="mx-auto my-6 w-full max-w-md sm:my-12"
      >
        <Card className="flex flex-col items-center gap-4 py-8 text-center">
          <div
            role="status"
            aria-live="polite"
            className="flex flex-col items-center gap-3"
          >
            <span
              aria-hidden="true"
              className="h-8 w-8 animate-spin rounded-full border-3 border-[var(--primary)] border-t-transparent"
            />
            <h1
              id="google-callback-heading"
              className="text-xl font-bold text-[var(--foreground)]"
            >
              Đang xác thực với Google...
            </h1>
            <p className="text-sm text-[var(--muted-foreground)]">
              Vui lòng chờ trong giây lát và không tải lại trang.
            </p>
          </div>
        </Card>
      </section>
    );
  }

  const isSessionRevoked =
    outcomeError.code === ERROR_CODES.AUTH_SESSION_REVOKED ||
    outcomeError.code === ERROR_CODES.AUTH_UNAUTHORIZED;
  const isSignedInCustomer =
    !isSessionRevoked && isAuthenticated && user?.role === ROLES.CUSTOMER;

  return (
    <section
      aria-labelledby="google-callback-heading"
      className="mx-auto my-6 w-full max-w-md sm:my-10"
    >
      <Card className="space-y-6">
        <div className="space-y-1">
          <h1
            id="google-callback-heading"
            className="text-2xl font-bold tracking-tight text-[var(--foreground)]"
          >
            Xác thực với Google
          </h1>
        </div>

        <Alert
          variant={outcomeError.alert.variant}
          title={outcomeError.alert.title}
        >
          <p>{outcomeError.alert.message}</p>
        </Alert>

        <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap">
          {isSessionRevoked ? (
            <Link
              to="/sign-in"
              className="inline-flex min-h-11 w-full items-center justify-center rounded-lg bg-[var(--primary)] px-4 py-2.5 text-sm font-semibold text-[var(--primary-foreground)] transition-colors hover:bg-[var(--primary-hover)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)] sm:w-auto"
            >
              Đăng nhập lại
            </Link>
          ) : isSignedInCustomer ? (
            <>
              <Link
                to="/account/profile"
                className="inline-flex min-h-11 w-full items-center justify-center rounded-lg bg-[var(--primary)] px-4 py-2.5 text-sm font-semibold text-[var(--primary-foreground)] transition-colors hover:bg-[var(--primary-hover)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)] sm:w-auto"
              >
                Quay lại hồ sơ
              </Link>
              <Link
                to="/"
                className="inline-flex min-h-11 w-full items-center justify-center rounded-lg border border-[var(--border)] bg-[var(--card)] px-4 py-2.5 text-sm font-semibold text-[var(--foreground)] transition-colors hover:bg-[var(--muted)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)] sm:w-auto"
              >
                Về trang chủ
              </Link>
            </>
          ) : (
            <>
              <Link
                to="/sign-in"
                className="inline-flex min-h-11 w-full items-center justify-center rounded-lg bg-[var(--primary)] px-4 py-2.5 text-sm font-semibold text-[var(--primary-foreground)] transition-colors hover:bg-[var(--primary-hover)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)] sm:w-auto"
              >
                Quay lại đăng nhập
              </Link>
              <Link
                to="/register"
                className="inline-flex min-h-11 w-full items-center justify-center rounded-lg border border-[var(--border)] bg-[var(--card)] px-4 py-2.5 text-sm font-semibold text-[var(--foreground)] transition-colors hover:bg-[var(--muted)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)] sm:w-auto"
              >
                Đăng ký bằng email
              </Link>
            </>
          )}
        </div>
      </Card>
    </section>
  );
}
