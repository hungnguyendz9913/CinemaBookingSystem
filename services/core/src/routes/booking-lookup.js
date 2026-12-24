import { Router } from "express";
import { z } from "zod";
import { bookingLookupOtpJobDataSchema } from "@cinema-booking-system/shared/schemas";
import { ROLES } from "@cinema-booking-system/shared/contracts";
import { AppError } from "../errors/app-error.js";
import {
  forbiddenError,
  notFoundError,
  unauthorizedError,
} from "../errors/auth-errors.js";
import {
  requireJsonContentType,
  validateBody,
} from "../middlewares/validate.js";
import {
  createBookingOtpService,
  invalidBookingOtp,
} from "../services/booking-otp.js";
import { readAuthorizedBookingDetail } from "../services/booking-detail.js";
import { guestCheckoutToken } from "../services/guest-checkout.js";

export const bookingCodeInput = z.strictObject({
  bookingCode: z
    .string()
    .trim()
    .min(1)
    .max(32)
    .regex(/^[A-Za-z0-9-]+$/),
});
export const bookingDetailParams = z.strictObject({ bookingId: z.uuid() });

/** @param {{ db: import('knex').Knex, config: ReturnType<import('../config/env.js').parseEnv>, rateLimiters: ReturnType<import('../middlewares/rate-limit.js').createCoreRateLimiters>, authenticate: import('express').RequestHandler, notificationClient?: import('../services/notification-client.js').NotificationClient, logger: import('pino').Logger }} dependencies */
export function createBookingLookupRouter({
  db,
  config,
  rateLimiters,
  authenticate,
  notificationClient,
  logger,
}) {
  const router = Router();
  const otp = createBookingOtpService({ db, config });
  router.post(
    "/api/v1/booking-lookup",
    rateLimiters.bookingLookupIpLimiter,
    requireJsonContentType,
    validateBody(bookingCodeInput),
    async (req, res) => {
      const summary = await db("bookings as booking")
        .join("showtimes as showtime", "showtime.id", "booking.showtime_id")
        .join("movies as movie", "movie.id", "showtime.movie_id")
        .join(
          "screening_rooms as room",
          "room.id",
          "showtime.screening_room_id",
        )
        .join(
          "cinema_clusters as cinema",
          "cinema.id",
          "room.cinema_cluster_id",
        )
        .where("booking.booking_code", req.body.bookingCode)
        .first({
          movieTitle: "movie.title",
          cinemaName: "cinema.name",
          scheduledStart: "showtime.scheduled_start",
          status: "booking.status",
        });
      if (!summary) throw notFoundError();
      res.json(summary);
    },
  );
  router.post(
    "/api/v1/booking-lookup/challenges",
    rateLimiters.bookingOtpSendIpLimiter,
    requireJsonContentType,
    validateBody(bookingCodeInput),
    async (req, res) => {
      const requestId = res.getHeader("X-Request-Id");
      res
        .status(202)
        .json(
          await otp.issue(req.body.bookingCode, String(requestId ?? "unknown")),
        );
    },
  );
  router.post(
    "/api/v1/booking-lookup/challenges/verify",
    rateLimiters.bookingOtpVerifyIpLimiter,
    requireJsonContentType,
    async (req, res) => {
      const proof = bookingLookupOtpJobDataSchema.safeParse(req.body);
      if (!proof.success) throw invalidBookingOtp();
      res.json(await otp.verify(proof.data));
    },
  );
  router.get(
    "/api/v1/bookings/:bookingId/detail",
    (req, res, next) => {
      if (req.get("Authorization") === undefined) return next();
      if (req.get("X-Booking-Access") !== undefined) {
        throw new AppError({
          statusCode: 400,
          code: "BAD_REQUEST",
          message: "Use one booking credential",
        });
      }
      return authenticate(req, res, next);
    },
    async (req, res) => {
      const { bookingId } = bookingDetailParams.parse(req.params);
      const { auth } =
        /** @type {typeof req & { auth?: { userId: string, role: string } }} */ (
          req
        );
      const grant = req.get("X-Booking-Access");
      const checkout = guestCheckoutToken(req);
      let actor;
      if (req.get("Authorization") !== undefined) {
        if (!auth) throw unauthorizedError();
        if (auth.role !== ROLES.CUSTOMER) throw forbiddenError();
        actor = { userId: auth.userId };
      } else if (grant !== undefined) {
        if (!/^[A-Za-z0-9_-]{43}$/.test(grant)) throw notFoundError();
        actor = { otpGrant: grant };
      } else {
        if (!checkout) throw notFoundError();
        actor = { checkoutGrant: checkout };
      }
      res.json(
        await readAuthorizedBookingDetail(db, bookingId, actor, {
          notificationClient,
          logger,
          requestId: String(res.getHeader("X-Request-Id") ?? ""),
        }),
      );
    },
  );
  return router;
}
