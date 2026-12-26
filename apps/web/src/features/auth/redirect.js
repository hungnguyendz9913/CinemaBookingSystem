import { ROLES } from "@cinema-booking-system/shared/contracts";

const AUTH_LOOP_PATHS = new Set([
  "/sign-in",
  "/register",
  "/verify-email",
  "/forgot-password",
  "/reset-password",
  "/auth/google/callback",
  "/forbidden",
]);

/**
 * Default landing path permitted for each role per doc/sitemap.md §§2, 4.
 * @param {string | null | undefined} role
 * @returns {string}
 */
export function getDefaultHomeForRole(role) {
  switch (role) {
    case ROLES.STAFF:
    case ROLES.MANAGER:
      return "/operations/showtimes";
    case ROLES.ADMIN:
      return "/admin/cinemas";
    case ROLES.CUSTOMER:
    default:
      return "/";
  }
}

/**
 * Check whether an arbitrary return target is a safe internal app path (open-redirect defense).
 * Rejects protocol-relative URLs, external origins, control characters, backslashes, and auth loop targets.
 * @param {unknown} rawTarget
 * @returns {string | null}
 */
export function sanitizeReturnTo(rawTarget) {
  if (typeof rawTarget !== "string") return null;
  const trimmed = rawTarget.trim();
  if (!trimmed || !trimmed.startsWith("/")) return null;
  if (trimmed.startsWith("//") || trimmed.includes("\\")) return null;

  for (let i = 0; i < trimmed.length; i += 1) {
    const code = trimmed.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) {
      return null;
    }
  }

  let parsed;
  try {
    parsed = new URL(trimmed, "https://app.invalid");
  } catch {
    return null;
  }
  if (parsed.origin !== "https://app.invalid") {
    return null;
  }

  if (AUTH_LOOP_PATHS.has(parsed.pathname)) {
    return null;
  }

  return `${parsed.pathname}${parsed.search}${parsed.hash}`;
}

/**
 * Determine whether an internal pathname is permitted for the given authenticated role per doc/sitemap.md §4.
 * @param {string} targetPath
 * @param {string | null | undefined} role
 * @returns {boolean}
 */
export function isPathAllowedForRole(targetPath, role) {
  let pathname = targetPath;
  try {
    pathname = new URL(targetPath, "https://app.invalid").pathname;
  } catch {
    return false;
  }

  if (pathname.startsWith("/account/")) {
    return role === ROLES.CUSTOMER;
  }

  if (pathname.startsWith("/admin/")) {
    return role === ROLES.ADMIN;
  }

  if (/^\/operations\/showtimes\/[^/]+\/check-in\/?$/.test(pathname)) {
    return role === ROLES.STAFF || role === ROLES.MANAGER;
  }

  if (
    /^\/operations\/showtimes\/new\/?$/.test(pathname) ||
    /^\/operations\/showtimes\/[^/]+\/edit\/?$/.test(pathname)
  ) {
    return role === ROLES.MANAGER || role === ROLES.ADMIN;
  }

  if (
    pathname === "/operations/bookings" ||
    pathname.startsWith("/operations/bookings/") ||
    pathname === "/operations/reports" ||
    pathname.startsWith("/operations/reports/")
  ) {
    return role === ROLES.MANAGER || role === ROLES.ADMIN;
  }

  if (
    pathname === "/operations/showtimes" ||
    pathname.startsWith("/operations/showtimes/")
  ) {
    return (
      role === ROLES.STAFF ||
      role === ROLES.MANAGER ||
      role === ROLES.ADMIN
    );
  }

  return true;
}

/**
 * Resolve the safe post-login redirect target respecting both open-redirect protection and role boundaries.
 * @param {unknown} rawReturnTo
 * @param {string | null | undefined} role
 * @returns {string}
 */
export function resolvePostLoginDestination(rawReturnTo, role) {
  const safe = sanitizeReturnTo(rawReturnTo);
  if (safe && isPathAllowedForRole(safe, role)) {
    return safe;
  }
  return getDefaultHomeForRole(role);
}

/**
 * Extract raw verification proof token from URL fragment (`#token=<raw>` or fallback `#<raw>`).
 * Never touches query strings or Web Storage (BR-98, DEC-03, SEC-08).
 * @param {string | null | undefined} hash
 * @returns {string | null}
 */
export function extractVerificationTokenFromHash(hash) {
  if (typeof hash !== "string") return null;
  const stripped = hash.startsWith("#") ? hash.slice(1) : hash;
  if (!stripped) return null;

  if (stripped.includes("=")) {
    const params = new URLSearchParams(stripped);
    const token = params.get("token");
    if (!token || !token.trim()) return null;
    return token.trim();
  }

  const trimmed = stripped.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * Validate a server-issued Google OIDC `authorizationUrl` before browser navigation.
 * Rejects non-HTTP(S) schemes (`javascript:`, `data:`, `vbscript:`, etc.), embedded credentials,
 * relative URLs, and control characters. Requires `https:` on HTTPS origins (production) and
 * permits `http:` only on HTTP origins (`requireHttps: false`) for local/E2E OIDC stubs.
 * @param {unknown} rawUrl
 * @param {{ requireHttps?: boolean }} [options]
 * @returns {boolean}
 */
export function isSafeGoogleAuthorizationUrl(rawUrl, options = {}) {
  if (typeof rawUrl !== "string") return false;
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.startsWith("//") || !trimmed.includes("://")) {
    return false;
  }

  for (let i = 0; i < trimmed.length; i += 1) {
    const code = trimmed.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) {
      return false;
    }
  }

  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return false;
  }

  if (!parsed.hostname || parsed.username || parsed.password) {
    return false;
  }

  const requireHttps =
    options.requireHttps ??
    (typeof window !== "undefined"
      ? window.location.protocol === "https:"
      : true);

  if (requireHttps) {
    return parsed.protocol === "https:";
  }

  return parsed.protocol === "https:" || parsed.protocol === "http:";
}

/**
 * Perform a top-level browser redirect to a validated external OAuth authorization URL.
 * @param {string} url
 */
export function navigateBrowserExternal(url) {
  window.location.assign(url);
}
