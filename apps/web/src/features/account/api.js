import { buildBookingsApiPath } from "./helpers.js";

/**
 * Fetch authenticated Customer profile (`ACC-01`).
 * @param {(path: string, options?: Record<string, any>) => Promise<any>} authorizedRequest
 */
export async function fetchAccountProfile(authorizedRequest) {
  const data = await authorizedRequest("/account/profile", { method: "GET" });
  if (!data || typeof data !== "object" || typeof data.email !== "string") {
    throw {
      status: 500,
      code: "INVALID_RESPONSE",
      message: "Invalid profile response",
    };
  }
  return data;
}

/**
 * Patch permitted Customer profile fields (`ACC-02`).
 * @param {(path: string, options?: Record<string, any>) => Promise<any>} authorizedRequest
 * @param {{ fullName?: string, phone?: string | null }} payload
 */
export async function patchAccountProfile(authorizedRequest, payload) {
  return authorizedRequest("/account/profile", {
    method: "PATCH",
    body: payload,
  });
}

/**
 * Request dual-mailbox verified email change (`ACC-04`).
 * @param {(path: string, options?: Record<string, any>) => Promise<any>} authorizedRequest
 * @param {{ newEmail: string, currentPassword: string }} payload
 */
export async function requestAccountEmailChange(authorizedRequest, payload) {
  return authorizedRequest("/account/email-changes", {
    method: "POST",
    body: payload,
  });
}

/**
 * Confirm one mailbox proof for an open email-change request (`ACC-05`).
 * @param {(path: string, options?: Record<string, any>) => Promise<any>} authorizedRequest
 * @param {{ proof: string }} payload
 */
export async function confirmAccountEmailChange(authorizedRequest, payload) {
  return authorizedRequest("/account/email-changes/confirm", {
    method: "POST",
    body: payload,
  });
}

/**
 * List authenticated Customer's own booking history (`ACC-03`).
 * @param {(path: string, options?: Record<string, any>) => Promise<any>} authorizedRequest
 * @param {{ page: number, pageSize: number, status?: string, dateFrom?: string, dateTo?: string }} filters
 */
export async function fetchAccountBookings(authorizedRequest, filters) {
  const path = buildBookingsApiPath(filters);
  const data = await authorizedRequest(path, { method: "GET" });
  if (!data || typeof data !== "object" || !Array.isArray(data.items)) {
    throw {
      status: 500,
      code: "INVALID_RESPONSE",
      message: "Invalid booking history response",
    };
  }
  return data;
}

/**
 * Start explicit Google account linking (`OAU-02`, `POST /api/v1/auth/google/link/start`).
 * Requires current password re-authentication and same-origin `refresh_token` cookie.
 * @param {(path: string, options?: Record<string, any>) => Promise<any>} authorizedRequest
 * @param {{ currentPassword: string }} payload
 */
export async function startGoogleAccountLink(authorizedRequest, payload) {
  return authorizedRequest("/auth/google/link/start", {
    method: "POST",
    body: payload,
  });
}
