import { ERROR_CODES } from "@cinema-booking-system/shared/contracts";
import { AppError } from "../errors/app-error.js";

/**
 * Enforce application/json Content-Type on JSON mutation endpoints (400 BAD_REQUEST on mismatch).
 * @param {import("express").Request} req
 * @param {import("express").Response} _res
 * @param {import("express").NextFunction} next
 */
export function requireJsonContentType(req, _res, next) {
  if (!req.is("application/json")) {
    next(
      new AppError({
        statusCode: 400,
        code: ERROR_CODES.BAD_REQUEST,
        message: "Content-Type must be application/json",
      }),
    );
    return;
  }
  next();
}

/**
 * Validate a request property (`body` or `params`) against a Zod schema, forwarding ZodError (422).
 * @param {"body" | "params"} part
 * @param {import("zod").ZodTypeAny} schema
 * @returns {import("express").RequestHandler}
 */
function validateRequestPart(part, schema) {
  return function validatePartMiddleware(req, _res, next) {
    const parsed = schema.safeParse(req[part]);
    if (!parsed.success) {
      next(parsed.error);
      return;
    }
    req[part] = /** @type {any} */ (parsed.data);
    next();
  };
}

/**
 * Validate req.body against a Zod schema, forwarding ZodError (mapped to 422 VALIDATION_ERROR).
 * @param {import("zod").ZodTypeAny} schema
 * @returns {import("express").RequestHandler}
 */
export function validateBody(schema) {
  return validateRequestPart("body", schema);
}

/**
 * Validate req.params against a Zod schema, forwarding ZodError (mapped to 422 VALIDATION_ERROR).
 * @param {import("zod").ZodTypeAny} schema
 * @returns {import("express").RequestHandler}
 */
export function validateParams(schema) {
  return validateRequestPart("params", schema);
}
