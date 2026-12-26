import { ERROR_CODES } from "@cinema-booking-system/shared/contracts";

const DEFAULT_API_BASE = "/api/v1";

/**
 * Resolve configured public API base URL (VITE_API_BASE_URL defaults to same-origin `/api/v1`).
 */
export function getApiBaseUrl() {
  const metaEnv = /** @type {{ env?: Record<string, string | undefined> }} */ (
    /** @type {unknown} */ (import.meta)
  ).env;
  const envBase = metaEnv?.VITE_API_BASE_URL
    ? String(metaEnv.VITE_API_BASE_URL)
    : DEFAULT_API_BASE;
  return envBase.replace(/\/+$/, "");
}

/**
 * Structured HTTP error wrapping Core's standard `{ code, message, requestId, details? }` envelope.
 */
export class ApiError extends Error {
  /**
   * @param {{
   *   status: number,
   *   code: string,
   *   message: string,
   *   requestId?: string,
   *   details?: Array<{ field: string, message: string }>,
   *   retryAfterSeconds?: number | null,
   * }} params
   */
  constructor({
    status,
    code,
    message,
    requestId,
    details,
    retryAfterSeconds = null,
  }) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.requestId = requestId;
    this.details = details;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

/**
 * Parse Retry-After header seconds for `COMMON-11` feedback.
 * @param {string | null} value
 * @returns {number | null}
 */
export function parseRetryAfterSeconds(value) {
  if (!value) return null;
  const trimmed = value.trim();
  if (/^\d+$/.test(trimmed)) {
    const parsed = Number.parseInt(trimmed, 10);
    return parsed > 0 ? parsed : null;
  }
  const timestamp = Date.parse(trimmed);
  if (!Number.isNaN(timestamp)) {
    const seconds = Math.ceil((timestamp - Date.now()) / 1000);
    return seconds > 0 ? seconds : null;
  }
  return null;
}

/**
 * Perform a JSON request against Core API with `cache: "no-store"` and cookie credentials.
 * @param {string} path
 * @param {{
 *   method?: string,
 *   idempotencyKey?: string,
 *   body?: unknown,
 *   accessToken?: string | null,
 *   bookingAccessToken?: string,
 *   credentials?: RequestCredentials,
 *   fetchImpl?: typeof fetch,
 *   signal?: AbortSignal,
 * }} [options]
 */
export async function requestJson(
  path,
  {
    method = "GET",
    idempotencyKey,
    body,
    accessToken = null,
    bookingAccessToken,
    credentials = "include",
    fetchImpl = globalThis.fetch,
    signal,
  } = {},
) {
  /** @type {Record<string, string>} */
  const headers = {
    Accept: "application/json",
  };
  if (body !== undefined) {
    if (idempotencyKey) headers["Idempotency-Key"] = idempotencyKey;
    headers["Content-Type"] = "application/json";
  }
  if (accessToken) {
    headers.Authorization = `Bearer ${accessToken}`;
  } else if (bookingAccessToken) {
    headers["X-Booking-Access"] = bookingAccessToken;
  }

  let response;
  try {
    response = await fetchImpl(`${getApiBaseUrl()}${path}`, {
      method,
      headers,
      credentials,
      cache: "no-store",
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal,
    });
  } catch {
    throw new ApiError({
      status: 0,
      code: "NETWORK_ERROR",
      message: "Không thể kết nối tới máy chủ. Vui lòng kiểm tra mạng và thử lại.",
    });
  }

  if (response.status === 204) {
    return undefined;
  }

  let payload = null;
  const contentType = response.headers?.get?.("content-type") ?? "";
  if (contentType.includes("application/json")) {
    try {
      payload = await response.json();
    } catch {
      payload = null;
    }
  }

  if (!response.ok) {
    throw new ApiError({
      status: response.status,
      code: payload?.code ?? ERROR_CODES.INTERNAL_ERROR,
      message:
        payload?.message ?? "Không thể hoàn tất yêu cầu. Vui lòng thử lại sau.",
      requestId: payload?.requestId,
      details: Array.isArray(payload?.details) ? payload.details : undefined,
      retryAfterSeconds: parseRetryAfterSeconds(
        response.headers?.get?.("retry-after") ?? null,
      ),
    });
  }

  return payload;
}

/**
 * Create the Auth API client matching Core's 6 `/api/v1/auth/*` endpoints.
 * @param {typeof fetch} [fetchImpl]
 */
export function createAuthApi(fetchImpl = globalThis.fetch) {
  return {
    register: ({ fullName, email }) =>
      requestJson("/auth/register", {
        method: "POST",
        body: { fullName, email },
        fetchImpl,
      }),
    resendVerification: ({ email }) =>
      requestJson("/auth/resend-verification", {
        method: "POST",
        body: { email },
        fetchImpl,
      }),
    verifyEmail: ({ token, password }) =>
      requestJson("/auth/verify-email", {
        method: "POST",
        body: { token, password },
        fetchImpl,
      }),
    login: ({ email, password }) =>
      requestJson("/auth/login", {
        method: "POST",
        body: { email, password },
        fetchImpl,
      }),
    refresh: (options) =>
      requestJson("/auth/refresh", {
        method: "POST",
        signal: options?.signal,
        fetchImpl,
      }),
    logout: () =>
      requestJson("/auth/logout", {
        method: "POST",
        fetchImpl,
      }),
    changePassword: ({ currentPassword, newPassword }, accessToken) =>
      requestJson("/auth/change-password", {
        method: "POST",
        body: { currentPassword, newPassword },
        accessToken,
        fetchImpl,
      }),
    forgotPassword: ({ email }) =>
      requestJson("/auth/forgot-password", {
        method: "POST",
        body: { email },
        fetchImpl,
      }),
    resetPassword: ({ token, newPassword }) =>
      requestJson("/auth/reset-password", {
        method: "POST",
        body: { token, newPassword },
        fetchImpl,
      }),
    getGoogleOAuthConfig: () =>
      requestJson("/auth/google/config", {
        method: "GET",
        fetchImpl,
      }),
    startGoogleSignIn: () =>
      requestJson("/auth/google/start", {
        method: "POST",
        body: {},
        fetchImpl,
      }),
    completeGoogleOAuth: (payload) =>
      requestJson("/auth/google/callback", {
        method: "POST",
        body: payload,
        fetchImpl,
      }),
    requestAuthorized: (path, options, accessToken) =>
      requestJson(path, { ...options, accessToken, fetchImpl }),
  };
}

export const defaultAuthApi = createAuthApi();
