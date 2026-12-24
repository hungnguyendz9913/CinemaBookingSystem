import { randomUUID } from "node:crypto";

const SAFE_REQUEST_ID_PATTERN = /^[A-Za-z0-9._-]{1,100}$/;

/**
 * Propagate a sanitized X-Request-Id or generate a new UUIDv4 (OPS-02, QAS-19).
 * @param {import("express").Request & { requestId?: string }} req
 * @param {import("express").Response} res
 * @param {import("express").NextFunction} next
 */
export function requestIdMiddleware(req, res, next) {
  const incoming = req.get("x-request-id");
  const requestId =
    incoming && SAFE_REQUEST_ID_PATTERN.test(incoming)
      ? incoming
      : randomUUID();
  req.requestId = requestId;
  res.setHeader("X-Request-Id", requestId);
  next();
}
