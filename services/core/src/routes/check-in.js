import { Router } from "express";
import { z } from "zod";
import { ERROR_CODES, ROLES } from "@cinema-booking-system/shared/contracts";
import {
  audienceListQuerySchema,
  checkInRequestSchema,
  seatMapIdempotencyKeySchema,
} from "@cinema-booking-system/shared/schemas";
import { AppError } from "../errors/app-error.js";
import { authorize, getScopedClusterFilter, scopeToCinema } from "../middlewares/auth.js";
import { requireJsonContentType } from "../middlewares/validate.js";
import { admitTicketByQr, readShowtimeAudience } from "../services/check-in.js";

const showtimeCheckInParamsSchema = z.strictObject({
  showtimeId: z.uuid(),
});

/**
 * Operational audience-list & QR check-in router (`OPS-10`, `OPS-11`, `BR-43`–`BR-50`).
 * @param {{
 *   db: import("knex").Knex,
 *   authenticate: import("express").RequestHandler,
 *   rateLimiters?: {
 *     checkInIpLimiter?: import("express").RequestHandler,
 *     checkInUserLimiter?: import("express").RequestHandler,
 *   },
 * }} deps
 */
export function createCheckInRouter({ db, authenticate, rateLimiters }) {
  const router = Router();
  const scopedOperators = [
    authenticate,
    authorize(ROLES.STAFF, ROLES.MANAGER),
    scopeToCinema(),
  ];
  const checkInLimiters = [
    rateLimiters?.checkInIpLimiter,
    rateLimiters?.checkInUserLimiter,
  ].filter(
    /** @returns {fn is import("express").RequestHandler} */
    (fn) => typeof fn === "function",
  );

  router.use(
    [
      "/api/v1/operations/showtimes/:showtimeId/audience",
      "/api/v1/operations/showtimes/:showtimeId/check-in",
    ],
    (_req, res, next) => {
      res.setHeader("Cache-Control", "no-store");
      next();
    },
  );

  router.get(
    "/api/v1/operations/showtimes/:showtimeId/audience",
    scopedOperators,
    async (req, res) => {
      const { showtimeId } = showtimeCheckInParamsSchema.parse(req.params);
      const filters = audienceListQuerySchema.parse(req.query);
      const scope = getScopedClusterFilter(req);
      const result = await readShowtimeAudience(db, {
        showtimeId,
        cinemaClusterId: scope.cinema_cluster_id,
        filters,
      });
      res.status(200).json(result);
    },
  );

  router.post(
    "/api/v1/operations/showtimes/:showtimeId/check-in",
    ...scopedOperators,
    ...checkInLimiters,
    requireJsonContentType,
    /** @param {import("express").Request & { auth?: { userId: string, role: string, cinemaClusterId: string | null, sessionVersion: number } }} req */
    async (req, res) => {
      const { showtimeId } = showtimeCheckInParamsSchema.parse(req.params);
      z.strictObject({}).parse(req.query);

      const idempotencyKey = seatMapIdempotencyKeySchema.safeParse(
        req.get("Idempotency-Key"),
      );
      if (!idempotencyKey.success) {
        throw new AppError({
          statusCode: 400,
          code: ERROR_CODES.BAD_REQUEST,
          message: "Missing or malformed Idempotency-Key header",
        });
      }

      const body = checkInRequestSchema.parse(req.body);
      const scope = getScopedClusterFilter(req);
      const result = await admitTicketByQr(db, {
        showtimeId,
        actor: {
          userId: String(req.auth?.userId),
          role: String(req.auth?.role),
          cinemaClusterId: scope.cinema_cluster_id ?? null,
          sessionVersion: Number(req.auth?.sessionVersion),
        },
        key: idempotencyKey.data,
        qrPayload: body.qrPayload,
      });
      res.status(200).json(result);
    },
  );

  return router;
}
