const SQLSTATE = /^[0-9A-Z]{5}$/;
const SYSTEM_CODE = /^E[A-Z0-9_]+$/;
const DATABASE_FIELDS = /** @type {const} */ (["severity", "schema", "table", "column", "constraint", "routine"]);
const MAX_CAUSE_DEPTH = 3;

/** @param {any} error */
const isDatabaseError = (error) =>
  typeof error?.severity === "string" && typeof error.code === "string" && SQLSTATE.test(error.code);

/**
 * Return a PostgreSQL SQLSTATE or Node.js system error code. Other `code` values
 * can be authentication or one-time codes and are never returned.
 * @param {any} error
 * @returns {string | undefined}
 */
export function safeErrorCode(error) {
  if (isDatabaseError(error)) return error.code;
  const isSystemError = typeof error?.syscall === "string" && typeof error.code === "string" && SYSTEM_CODE.test(error.code);
  return isSystemError ? error.code : undefined;
}

/**
 * Pino `err` serializer built from an allowlist (SEC-09, OPS-02). PostgreSQL messages,
 * details and stack headers can quote row values, so only their identifiers are kept.
 * @param {any} input
 * @param {number} [depth]
 * @returns {any}
 */
export function serializeErrorForLog(input, depth = 0) {
  // pino-http passes an already serialized error that exposes the original as `raw`.
  const error = input?.raw instanceof Error ? input.raw : input;
  if (!(error instanceof Error)) return input;
  const source = /** @type {any} */ (error);
  /** @type {Record<string, unknown>} */
  const logged = { type: error.name, errorCode: safeErrorCode(error) };
  if (isDatabaseError(error)) {
    for (const field of DATABASE_FIELDS) if (typeof source[field] === "string") logged[field] = source[field];
    logged.stack = error.stack?.split("\n").filter((line) => /^\s+at /.test(line)).join("\n");
  } else {
    logged.message = error.message;
    logged.stack = error.stack;
  }
  if (error.cause instanceof Error && depth < MAX_CAUSE_DEPTH) logged.cause = serializeErrorForLog(error.cause, depth + 1);
  return logged;
}
