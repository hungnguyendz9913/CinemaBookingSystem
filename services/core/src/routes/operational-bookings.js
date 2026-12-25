import { Router } from "express";
import { z } from "zod";
import { seatMapIdempotencyKeySchema } from "@cinema-booking-system/shared/schemas";
import { AppError } from "../errors/app-error.js";
import { cancelBooking } from "../services/booking-cancellation.js";
import { ROLES } from "@cinema-booking-system/shared/contracts";
import { forbiddenError } from "../errors/auth-errors.js";
import { authorize, getScopedClusterFilter, scopeToCinema } from "../middlewares/auth.js";
import { requireJsonContentType } from "../middlewares/validate.js";
import { readOperationalBooking, searchOperationalBookings } from "../services/operational-bookings.js";
import { bookingCodeInput, bookingDetailParams } from "./booking-lookup.js";

export const operationalBookingsPath = "/api/v1/operations/bookings";
export const bookingStatus = z.enum(["pending", "confirmed", "expired", "cancelled"]);
export const bookingSearchInput = z.strictObject({
  page: z.int().min(1).max(Math.floor(Number.MAX_SAFE_INTEGER / 100)).default(1),
  pageSize: z.int().min(1).max(100).default(20),
  bookingCode: bookingCodeInput.shape.bookingCode.optional(),
  showtimeId: z.uuid().optional(),
  status: bookingStatus.optional(),
  cinemaClusterId: z.uuid().optional(),
});

/** @param {{db: import("knex").Knex, authenticate: import("express").RequestHandler}} deps */
export function createOperationalBookingsRouter({ db, authenticate }) {
  const router = Router();
  const readers = [authenticate, authorize(ROLES.ADMIN, ROLES.MANAGER), scopeToCinema()];
  router.use(operationalBookingsPath, (_req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    next();
  });

  router.post(operationalBookingsPath + "/search", readers, requireJsonContentType, async (req, res) => {
    if (req.auth.role === ROLES.MANAGER && Object.hasOwn(req.body ?? {}, "cinemaClusterId")) {
      throw forbiddenError();
    }
    const filters = bookingSearchInput.parse(req.body);
    const scope = getScopedClusterFilter(req, filters.cinemaClusterId);
    res.json(await searchOperationalBookings(db, filters, scope.cinema_cluster_id));
  });

  router.get(operationalBookingsPath + "/:bookingId", readers, async (req, res) => {
    const { bookingId } = bookingDetailParams.parse(req.params);
    z.strictObject({}).parse(req.query);
    const scope = getScopedClusterFilter(req);
    res.json(await readOperationalBooking(db, bookingId, scope.cinema_cluster_id, req.auth.role === ROLES.ADMIN));
  });
  router.post(operationalBookingsPath + "/:bookingId/cancel", authenticate, authorize(ROLES.ADMIN),
    requireJsonContentType,
    /** @param {import("express").Request & {auth: {userId: string, sessionVersion: number}}} req */
    async (req, res) => {
      const { bookingId } = bookingDetailParams.parse(req.params);
      z.strictObject({}).parse(req.query);
      const key = seatMapIdempotencyKeySchema.safeParse(req.get("Idempotency-Key"));
      if (!key.success) throw new AppError({ statusCode: 400, code: "BAD_REQUEST", message: "Invalid Idempotency-Key" });
      res.json(await cancelBooking(db, {
        bookingId, key: key.data, body: req.body,
        actor: { admin: true, userId: req.auth.userId, sessionVersion: req.auth.sessionVersion },
        requestId: String(res.getHeader("X-Request-Id") ?? "unknown"),
      }));
    });
  return router;
}
