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
 * Validate req.body against a Zod schema, forwarding ZodError (mapped to 422 VALIDATION_ERROR).
 * @param {import("zod").ZodTypeAny} schema
 * @returns {import("express").RequestHandler}
 */
export function validateBody(schema) {
  return function validateBodyMiddleware(req, _res, next) {
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      next(parsed.error);
      return;
    }
    req.body = parsed.data;
    next();
  };
}
