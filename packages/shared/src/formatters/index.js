const utf8Encoder = new TextEncoder();

export const PASSWORD_POLICY = Object.freeze({
  MIN_BYTES: 8,
  MAX_BYTES: 72,
  LOGIN_MIN_BYTES: 1,
  LOGIN_MAX_BYTES: 72,
});

/**
 * Compute exact UTF-8 byte length (works identically in browser and Node ESM).
 * @param {string} value
 * @returns {number}
 */
export function utf8ByteLength(value) {
  return utf8Encoder.encode(value).byteLength;
}

/**
 * Normalize an email address by trimming surrounding whitespace and lowercasing.
 * @param {string} email
 * @returns {string}
 */
export function normalizeEmail(email) {
  return email.trim().toLowerCase();
}

/**
 * Normalize a user's full name by trimming leading and trailing whitespace.
 * @param {string} fullName
 * @returns {string}
 */
export function normalizeFullName(fullName) {
  return fullName.trim();
}

/**
 * Check whether a string contains ASCII C0 (0x00–0x1F), DEL (0x7F), or C1 (0x80–0x9F) control characters.
 * @param {string} value
 * @returns {boolean}
 */
export function hasControlCharacters(value) {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || (code >= 0x7f && code <= 0x9f)) {
      return true;
    }
  }
  return false;
}

/**
 * Validate password byte length against a [minBytes, maxBytes] range without trimming.
 * @param {unknown} password
 * @param {number} minBytes
 * @param {number} maxBytes
 * @param {"too_short" | "empty"} shortReason
 */
function validatePasswordByteRange(password, minBytes, maxBytes, shortReason) {
  if (typeof password !== "string") {
    return { valid: false, byteLength: 0, reason: "invalid_type" };
  }
  const byteLength = utf8ByteLength(password);
  if (byteLength < minBytes) {
    return { valid: false, byteLength, reason: shortReason };
  }
  if (byteLength > maxBytes) {
    return { valid: false, byteLength, reason: "too_long" };
  }
  return { valid: true, byteLength };
}

/**
 * Validate a newly set password (8–72 UTF-8 bytes, untrimmed).
 * @param {unknown} password
 */
export function validateSetupPasswordBytes(password) {
  return validatePasswordByteRange(
    password,
    PASSWORD_POLICY.MIN_BYTES,
    PASSWORD_POLICY.MAX_BYTES,
    "too_short",
  );
}

/**
 * Validate a login password input (1–72 UTF-8 bytes, untrimmed).
 * @param {unknown} password
 */
export function validateLoginPasswordBytes(password) {
  return validatePasswordByteRange(
    password,
    PASSWORD_POLICY.LOGIN_MIN_BYTES,
    PASSWORD_POLICY.LOGIN_MAX_BYTES,
    "empty",
  );
}

/**
 * Check whether a password matches the user's normalized email or full name (case-insensitive).
 * @param {string} password
 * @param {{ email?: string | null, fullName?: string | null }} identity
 * @returns {boolean}
 */
export function isPasswordEqualToIdentity(password, { email, fullName } = {}) {
  const lowered = password.toLowerCase();
  if (typeof email === "string" && email.trim().length > 0) {
    if (lowered === normalizeEmail(email)) {
      return true;
    }
  }
  if (typeof fullName === "string" && fullName.trim().length > 0) {
    if (lowered === normalizeFullName(fullName).toLowerCase()) {
      return true;
    }
  }
  return false;
}
