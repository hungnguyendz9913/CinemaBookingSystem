import {
  ERROR_CODES,
  createErrorEnvelope,
} from "@cinema-booking-system/shared/contracts";
import { ZodError } from "zod";
import { AppError } from "../errors/app-error.js";

/**
 * Catch-all 404 handler emitting the uniform error envelope.
 * @param {import("express").Request} _req
 * @param {import("express").Response} _res
 * @param {import("express").NextFunction} next
 */
export function notFoundHandler(_req, _res, next) {
  next(
    new AppError({
      statusCode: 404,
      code: ERROR_CODES.RESOURCE_NOT_FOUND,
      message: "Resource not found",
    }),
  );
}

/**
 * Map known Express / Zod / AppError exceptions to a safe HTTP status and envelope descriptor.
 * @param {any} err
 * @returns {AppError | null}
 */
function mapKnownError(err) {
  if (err instanceof AppError) {
    return err;
  }

  const status = typeof err?.status === "number" ? err.status : undefined;
  const type = typeof err?.type === "string" ? err.type : undefined;

  if (type === "entity.too.large" || status === 413) {
    return new AppError({
      statusCode: 413,
      code: ERROR_CODES.PAYLOAD_TOO_LARGE,
      message: "Request payload exceeds the maximum allowed size",
    });
  }

  if (
    type === "entity.parse.failed" ||
    (err instanceof SyntaxError && status === 400)
  ) {
    return new AppError({
      statusCode: 400,
      code: ERROR_CODES.BAD_REQUEST,
      message: "Malformed JSON request body",
    });
  }

  if (err instanceof ZodError) {
    return new AppError({
      statusCode: 422,
      code: ERROR_CODES.VALIDATION_ERROR,
      message: "Request validation failed",
      details: err.issues.map((issue) => ({
        field: issue.path.join(".") || "body",
        message: issue.message,
      })),
    });
  }

  return null;
}

/**
 * Centralized sanitized Express error handler (SEC-08, OPS-02, system-architecture.md §5.2, §9.4).
 * Never emits stack traces, raw SQL messages, or secrets to clients.
 * @param {any} err
 * @param {import("express").Request & { requestId?: string, log?: import("pino").Logger }} req
 * @param {import("express").Response} res
 * @param {import("express").NextFunction} _next
 */
export function errorHandler(err, req, res, _next) {
  const requestId = req.requestId ?? "unknown";
  const mapped = mapKnownError(err);

  if (mapped) {
    if (mapped.headers) {
      for (const [key, value] of Object.entries(mapped.headers)) {
        res.setHeader(key, value);
      }
    }
    res.status(mapped.statusCode).json(
      createErrorEnvelope({
        code: mapped.code,
        message: mapped.message,
        requestId,
        details: mapped.details,
      }),
    );
    return;
  }

  req.log?.error({ err, requestId }, "Unhandled server error");
  res.status(500).json(
    createErrorEnvelope({
      code: ERROR_CODES.INTERNAL_ERROR,
      message: "An unexpected internal error occurred",
      requestId,
    }),
  );
}
