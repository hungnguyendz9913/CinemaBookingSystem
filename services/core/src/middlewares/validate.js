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
 * Shared Zod request-segment validator forwarding ZodError (mapped to 422 VALIDATION_ERROR).
 * @param {import("zod").ZodTypeAny} schema
 * @param {"body" | "query" | "params"} sourceKey
 * @param {"body" | "validatedQuery" | "validatedParams"} targetKey
 * @returns {import("express").RequestHandler}
 */
function createSegmentValidator(schema, sourceKey, targetKey) {
  return function validateSegmentMiddleware(req, _res, next) {
    const parsed = schema.safeParse(req[sourceKey]);
    if (!parsed.success) {
      next(parsed.error);
      return;
    }
    /** @type {any} */ (req)[targetKey] = parsed.data;
    next();
  };
}

/**
 * Validate req.body against a Zod schema, forwarding ZodError (mapped to 422 VALIDATION_ERROR).
 * @param {import("zod").ZodTypeAny} schema
 * @returns {import("express").RequestHandler}
 */
export function validateBody(schema) {
  return createSegmentValidator(schema, "body", "body");
}

/**
 * Validate req.query against a Zod schema and store parsed values on req.validatedQuery.
 * @param {import("zod").ZodTypeAny} schema
 * @returns {import("express").RequestHandler}
 */
export function validateQuery(schema) {
  return createSegmentValidator(schema, "query", "validatedQuery");
}

/**
 * Validate req.params against a Zod schema and store parsed values on req.validatedParams.
 * @param {import("zod").ZodTypeAny} schema
 * @returns {import("express").RequestHandler}
 */
export function validateParams(schema) {
  return createSegmentValidator(schema, "params", "validatedParams");
}
