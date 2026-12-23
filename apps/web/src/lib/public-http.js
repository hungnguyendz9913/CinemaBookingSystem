import { ERROR_CODES } from "@cinema-booking-system/shared/contracts";
import {
  ApiError,
  getApiBaseUrl,
  parseRetryAfterSeconds,
} from "../features/auth/api.js";

export { ApiError, getApiBaseUrl, parseRetryAfterSeconds };

/**
 * Unauthenticated GET wrapper for public discovery APIs (`PUB-01`–`PUB-05`).
 * Sends neither Bearer credentials nor refresh/session cookies and never triggers 401 refresh.
 * @param {string} path
 * @param {{
 *   fetchImpl?: typeof fetch,
 *   signal?: AbortSignal,
 * }} [options]
 * @returns {Promise<any>}
 */
export async function publicRequestJson(
  path,
  { fetchImpl = globalThis.fetch, signal } = {},
) {
  let response;
  try {
    response = await fetchImpl(`${getApiBaseUrl()}${path}`, {
      method: "GET",
      headers: {
        Accept: "application/json",
      },
      credentials: "omit",
      cache: "no-store",
      signal,
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") {
      throw err;
    }
    throw new ApiError({
      status: 0,
      code: "NETWORK_ERROR",
      message:
        "Không thể kết nối tới máy chủ. Vui lòng kiểm tra mạng và thử lại.",
    });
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
        payload?.message ??
        "Không thể tải dữ liệu công khai. Vui lòng thử lại sau.",
      requestId: payload?.requestId,
      details: Array.isArray(payload?.details) ? payload.details : undefined,
      retryAfterSeconds: parseRetryAfterSeconds(
        response.headers?.get?.("retry-after") ?? null,
      ),
    });
  }

  return payload;
}
