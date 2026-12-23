import { S2S_CONTRACTS } from "@cinema-booking-system/shared/contracts";
import { compensationSchema, paymentExecutionSchema } from "@cinema-booking-system/shared/schemas";
import { signS2sToken } from "./s2s-token.js";

/** @template T
 * @typedef {{kind: "found", value: T} |
 * {kind: "missing"} | {kind: "retry" | "terminal", code: string, retryAfter?: number}} PeerResult */
/** @typedef {PeerResult<import("zod").infer<typeof paymentExecutionSchema>>} PaymentResult */
/** @typedef {{submit: (command: import("zod").infer<typeof import("@cinema-booking-system/shared/schemas").createPaymentExecutionSchema>, requestId: string) => Promise<PaymentResult>,
 * lookup: (operationId: string, requestId: string) => Promise<PaymentResult>}} PaymentClient */
/** @typedef {import("zod").infer<typeof import("@cinema-booking-system/shared/schemas").createCompensationSchema>} CompensationCommand */
/** @typedef {PeerResult<import("zod").infer<typeof compensationSchema>>} CompensationResult */
/** @typedef {{submitCompensation: (command: CompensationCommand, requestId: string) => Promise<CompensationResult>,
 * lookupCompensation: (operationId: string, requestId: string) => Promise<CompensationResult>}} CompensationClient */

/** @param {ReturnType<import("../config/env.js").parseEnv>} config */
export function createPaymentClient(
  config,
  fetchImpl = globalThis.fetch,
  timeoutMs = 5000,
) {
  const endpoint =
    config.PAYMENT_SERVICE_URL?.replace(/\/+$/, "") +
    "/api/v1/internal";

  /** @template T @param {string} method @param {string} suffix @param {string} scope @param {string} requestId
   * @param {import("zod").ZodType<T>} schema @param {unknown} [command]
   * @returns {Promise<PeerResult<T>>} */
  async function send(method, suffix, scope, requestId, schema, command) {
    if (!config.PAYMENT_S2S_API_KEY || !config.PAYMENT_SERVICE_URL)
      return { kind: "terminal", code: "payment_not_configured" };
    const signal = AbortSignal.timeout(timeoutMs);
    try {
      const credential = await signS2sToken({
        config,
        audience: S2S_CONTRACTS.PAYMENT_SERVICE_AUDIENCE,
        scope,
      });
      const response = await fetchImpl(endpoint + suffix, {
        method,
        signal,
        redirect: "error",
        headers: {
          "Content-Type": "application/json",
          "X-API-Key": config.PAYMENT_S2S_API_KEY,
          Authorization: `Bearer ${credential}`,
          "X-Request-Id": requestId,
        },
        body: command ? JSON.stringify(command) : undefined,
      });
      if (method === "GET" && response.status === 404) {
        await response.body?.cancel();
        return { kind: "missing" };
      }
      if (response.status !== (method === "GET" ? 200 : 202)) {
        const retry =
          response.status === 408 ||
          response.status === 429 ||
          response.status >= 500;
        const header = response.headers.get("Retry-After");
        const seconds =
          header && /^\d+$/.test(header)
            ? Number(header)
            : header
              ? Math.ceil((Date.parse(header) - Date.now()) / 1000)
              : 0;
        await response.body?.cancel();
        return {
          kind: retry ? "retry" : "terminal",
          code: `http_${response.status}`,
          retryAfter:
            Number.isFinite(seconds) && seconds > 0 ? seconds : undefined,
        };
      }
      const payload = schema.safeParse(await response.json());
      return payload.success
        ? { kind: "found", value: payload.data }
        : { kind: "retry", code: "invalid_execution" };
    } catch {
      return {
        kind: "retry",
        code: signal.aborted ? "http_timeout" : "network_error",
      };
    }
  }
  return /** @type {PaymentClient & CompensationClient} */ ({
    submit: (command, requestId) =>
      send("POST", "/payment-attempts", S2S_CONTRACTS.PAYMENT_WRITE_SCOPE, requestId, paymentExecutionSchema, command),
    lookup: (operationId, requestId) =>
      send(
        "GET",
        `/payment-attempts/by-operation/${encodeURIComponent(operationId)}`,
        S2S_CONTRACTS.PAYMENT_READ_SCOPE,
        requestId,
        paymentExecutionSchema,
      ),
    submitCompensation: (command, requestId) =>
      send("POST", "/payment-compensations", S2S_CONTRACTS.PAYMENT_WRITE_SCOPE, requestId, compensationSchema, command),
    lookupCompensation: (operationId, requestId) =>
      send("GET", `/payment-compensations/${encodeURIComponent(operationId)}`, S2S_CONTRACTS.PAYMENT_READ_SCOPE, requestId, compensationSchema),
  });
}
