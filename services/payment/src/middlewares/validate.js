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
