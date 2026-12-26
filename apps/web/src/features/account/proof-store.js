/**
 * Module-level RAM-only store for single-use email-change confirmation proofs (`BR-111`, `SEC-08`).
 * Never writes proofs to Web Storage (`localStorage`/`sessionStorage`), cookies, or URL query strings.
 */

/**
 * Auth session-end reasons that must clear any held email-change proof from RAM
 * when an authenticated session terminates (`BR-111`, `AUTH-08`, `AUTH-12`).
 */
export const EMAIL_CHANGE_PROOF_CLEARING_REASONS = Object.freeze(
  new Set([
    "logout",
    "logout_failed",
    "session_revoked",
    "auth_session_revoked",
    "token_reused",
    "auth_token_reused",
    "password_changed",
    "password_reset",
    "email_changed",
  ]),
);

/** @type {string | null} */
let pendingEmailChangeProof = null;

/**
 * Extract raw confirmation proof from URL fragment (`#proof=<raw>` or fallback `#<raw>`).
 * @param {string | null | undefined} hash
 * @returns {string | null}
 */
export function extractEmailChangeProofFromHash(hash) {
  if (typeof hash !== "string") return null;
  const stripped = hash.startsWith("#") ? hash.slice(1) : hash;
  if (!stripped) return null;

  if (stripped.includes("=")) {
    const params = new URLSearchParams(stripped);
    const proof = params.get("proof");
    if (!proof || !proof.trim()) return null;
    return proof.trim();
  }

  const trimmed = stripped.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * Store a raw email-change proof strictly in SPA memory.
 * @param {string | null} rawProof
 */
export function setPendingEmailChangeProof(rawProof) {
  pendingEmailChangeProof =
    typeof rawProof === "string" && rawProof.trim() ? rawProof.trim() : null;
}

/**
 * Read the currently held in-memory email-change proof without mutating it.
 * @returns {string | null}
 */
export function getPendingEmailChangeProof() {
  return pendingEmailChangeProof;
}

/**
 * Wipe any held email-change proof from memory.
 */
export function clearPendingEmailChangeProof() {
  pendingEmailChangeProof = null;
}

/**
 * Capture `#proof=` from router or browser location hash into RAM and immediately strip it from history.
 * @param {string | null | undefined} routerHash
 * @returns {string | null}
 */
export function captureEmailChangeProofFromLocation(routerHash) {
  const fromRouter = extractEmailChangeProofFromHash(routerHash);
  const fromWindow =
    typeof window !== "undefined"
      ? extractEmailChangeProofFromHash(window.location.hash)
      : null;
  const captured = fromRouter ?? fromWindow;

  if (captured) {
    setPendingEmailChangeProof(captured);
  }

  if (typeof window !== "undefined" && window.location.hash) {
    const cleanUrl = `${window.location.pathname}${window.location.search}`;
    window.history.replaceState(window.history.state, "", cleanUrl);
  }

  return getPendingEmailChangeProof();
}
