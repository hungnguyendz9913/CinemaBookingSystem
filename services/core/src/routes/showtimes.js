import { bookingPricing, checkout } from "../services/checkout.js";
import { AppError } from "../errors/app-error.js";
import { checkoutPatchSchema, checkoutConfirmationSchema, paymentAttemptRequestSchema } from "@cinema-booking-system/shared/schemas";
import { createPaymentAttempt, readPaymentAttempt } from "../services/payment-attempts.js";
import { Router } from "express";
import { ipKeyGenerator } from "express-rate-limit";
import { z } from "zod";
import { seatMapIdempotencyKeySchema } from "@cinema-booking-system/shared/schemas";
import { ROLES } from "@cinema-booking-system/shared/contracts";
import { forbiddenError, unauthorizedError } from "../errors/auth-errors.js";
import {
  authorize,
  getScopedClusterFilter,
  scopeToCinema,
} from "../middlewares/auth.js";
import { requireJsonContentType } from "../middlewares/validate.js";
import { createOriginCheck } from "../middlewares/origin-check.js";
import { reserveSeats } from "../repositories/seat-hold-repository.js";
import { createShowtimeRepository, readPublicSeatSnapshot } from "../repositories/showtime-repository.js";
import { bootstrapGuestCheckout, guestCheckoutToken, liveGuestSession, setGuestCheckoutCookie } from "../services/guest-checkout.js";
import { hmacSha256Hex, sha256Hex } from "../services/payload-crypto.js";

/** @param {number} maximum */
function pageInteger(maximum) {
  return z
    .string()
    .regex(/^\d+$/)
    .transform(Number)
    .pipe(z.int().min(1).max(maximum));
}

const pagination = {
  page: pageInteger(Math.floor(Number.MAX_SAFE_INTEGER / 100)).default(1),
  pageSize: pageInteger(100).default(20),
  cinemaClusterId: z.uuid().optional(),
};

export const showtimeListQuery = z
  .strictObject({
    ...pagination,
    dateFrom: z.iso.date().optional(),
    dateTo: z.iso.date().optional(),
    movieId: z.uuid().optional(),
    roomId: z.uuid().optional(),
    status: z.enum(["draft", "on_sale", "started", "completed"]).optional(),
  })
  .refine(
    ({ dateFrom, dateTo }) => !dateFrom || !dateTo || dateFrom <= dateTo,
    {
      path: ["dateTo"],
      message: "End date must be on or after the start date",
    },
  );

export const showtimeOptionsQuery = z
  .strictObject({
    ...pagination,
    type: z.enum(["movie", "room"]),
    q: z.string().trim().min(1).max(100).optional(),
  })
  .refine(
    ({ type, cinemaClusterId }) =>
      type === "room" || cinemaClusterId === undefined,
    {
      path: ["cinemaClusterId"],
      message: "Cinema filter is only allowed for room options",
    },
  );

export const showtimeWriteSchema = z.strictObject({
  movieId: z.uuid(),
  roomId: z.uuid(),
  scheduledStart: z.iso.datetime({ offset: true }),
  format: z.enum(["2d", "3d", "imax"]),
});

export const showtimePatchSchema = showtimeWriteSchema
  .partial()
  .refine(
    (body) => Object.keys(body).length > 0,
    "Supply at least one field to update",
  );

export const showtimeParamsSchema = z.object({ showtimeId: z.uuid() });
const seatSnapshotQuery = z.strictObject({ checkout: z.enum(["true", "false"]).optional() });
export const holdRequest = z.strictObject({
  unitIds: z.array(z.uuid()).min(1).refine((ids) => new Set(ids).size === ids.length, "Seat units must be unique"),
  bookingId: z.uuid().optional(),
  expectedVersion: z.string().min(1).optional(),
}).refine(({ bookingId, expectedVersion }) => Boolean(bookingId) === Boolean(expectedVersion), {
  message: "Replacement requires both bookingId and expectedVersion",
});
export const showtimeTransitionSchema = z.strictObject({
  action: z.enum(["open_sales", "start", "complete"]),
});

/**
 * @param {import("express").Request & { scope?: { isSystemWide: boolean } }} req
 * @param {import("express").Response} res
 * @param {import("express").NextFunction} next
 */
function protectPrivateQuery(req, res, next) {
  res.setHeader("Cache-Control", "no-store");
  if (!req.scope?.isSystemWide && Object.hasOwn(req.query, "cinemaClusterId")) {
    next(forbiddenError());
    return;
  }
  next();
}

/** @param {import("express").Request & {auth?: {role: string, userId: string}}} req */
function requireOperator(req) {
  if (!req.auth) throw unauthorizedError();
  return req.auth;
}

/**
 * Showtime contracts from doc/api-design.md §§5.4 and 6.
 * @typedef {(showtime: Awaited<ReturnType<typeof readPublicSeatSnapshot>>["showtime"]) => Promise<{
 * pricingStatus: "resolved" | "no_match" | "ambiguous", prices: {
 * regularPriceVnd: number, vipPriceVnd: number, couplePriceVnd: number
 * } | null}>} ResolveSeatPrices
 * @param {{db: import("knex").Knex, config: ReturnType<import("../config/env.js").parseEnv>,
 * logger?: import("pino").Logger,
 * rateLimiters: ReturnType<import("../middlewares/rate-limit.js").createCoreRateLimiters>,
 * authenticate: import("express").RequestHandler, resolveSeatPrices?: ResolveSeatPrices,
 * payment?: import("../services/payment-client.js").PaymentClient,
 * notificationClient?: import("../services/notification-client.js").NotificationClient,
 * writeTicketIntent?: import("../services/payment-disposition.js").WriteTicketIntent}} deps
 */
export function createShowtimeRouter({ db, config, logger, rateLimiters, authenticate, resolveSeatPrices, payment, notificationClient, writeTicketIntent }) {
  const router = Router();
  const repository = createShowtimeRepository(db);
  const originCheck = createOriginCheck(config.CORS_ALLOWED_ORIGINS);
  const guestCookieOptions = { secure: Boolean(config.COOKIE_SECURE) };
  router.use(["/api/v1/showtimes/:showtimeId/seats", "/api/v1/showtimes/:showtimeId/holds"], (_req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    next();
  });
  router.get("/api/v1/showtimes/:showtimeId/seats", async (req, res) => {
    const { showtimeId } = showtimeParamsSchema.parse(req.params);
    const { checkout } = seatSnapshotQuery.parse(req.query);
    const snapshot = await readPublicSeatSnapshot(db, showtimeId);
    const pricing = resolveSeatPrices
      ? await resolveSeatPrices(snapshot.showtime)
      : await bookingPricing(db).resolvePricingForShowtime(showtimeId).then(({status,prices})=>({pricingStatus:status,prices}));
    if (req.method === "GET" && checkout === "true" && req.get("Authorization") === undefined) {
      await bootstrapGuestCheckout(db, req, res, guestCookieOptions);
    }
    res.json({ ...snapshot, ...pricing });
  });

  const checkoutActor = async (req, res, next) => {
    if (req.get("Authorization") !== undefined) {
      const user = requireOperator(req);
      if (user.role !== ROLES.CUSTOMER) throw forbiddenError();
      res.locals.checkoutActor = { userId: user.userId };
      res.locals.checkoutPrincipal = `customer:${user.userId}`;
    } else {
      const token = guestCheckoutToken(req);
      if (!token) throw unauthorizedError("Guest checkout session is missing or expired");
      const guestHash = sha256Hex(token);
      if (!(await liveGuestSession(db, guestHash).first("session.token_hash"))) {
        throw unauthorizedError("Guest checkout session is missing or expired");
      }
      res.locals.checkoutActor = { guestHash };
      res.locals.checkoutPrincipal = `guest:${guestHash}`;
    }
    next();
  };
  const bookingPath = "/api/v1/bookings/:bookingId";
  const bookingGuard = [
    (req, res, next) => {
      res.setHeader("Cache-Control", "no-store");
      if (req.get("Authorization") !== undefined) return authenticate(req, res, next);
      return ["GET", "HEAD"].includes(req.method) ? next() : originCheck(req, res, next);
    },
    checkoutActor,
  ];
  const handleBooking = (action) => async (req, res) => {
    const id = z.uuid().parse(req.params.bookingId);
    if (action !== "options") z.strictObject({}).parse(req.query);
    const query =
      action === "options"
        ? z
            .strictObject({
              page: pagination.page,
              pageSize: pagination.pageSize,
              q: z.string().trim().min(1).max(100).optional(),
            })
            .parse(req.query)
        : undefined;
    const key = action === "confirm" ? req.get("Idempotency-Key") : undefined;
    if (action === "confirm" && !seatMapIdempotencyKeySchema.safeParse(key).success)
      throw new AppError({ code: "BAD_REQUEST", statusCode: 400, message: "Invalid Idempotency-Key" });
    const input =
      action === "confirm"
        ? checkoutConfirmationSchema.parse(req.body)
        : action === "patch"
          ? checkoutPatchSchema.parse(req.body)
          : undefined;
    res.json(
      await checkout(db, {
        id,
        actor: res.locals.checkoutActor,
        query,
        input,
        key,
        notificationClient: action === "read" ? notificationClient : undefined,
        requestId: String(res.getHeader("X-Request-Id") ?? ""),
        logger,
      }),
    );
  };
  router.get(bookingPath, ...bookingGuard, handleBooking("read"));
  router.get(bookingPath + "/concession-options", ...bookingGuard, handleBooking("options"));
  router.patch(bookingPath + "/checkout", ...bookingGuard, requireJsonContentType, handleBooking("patch"));
  router.post(bookingPath + "/checkout-confirmation", ...bookingGuard, requireJsonContentType, handleBooking("confirm"));
  const paymentPath = bookingPath + "/payment-attempts";
  router.post(paymentPath, ...bookingGuard, rateLimiters.paymentInitiationLimiter, requireJsonContentType, async (req, res) => {
    const id = z.uuid().parse(req.params.bookingId);
    z.strictObject({}).parse(req.query);
    const parsedKey = seatMapIdempotencyKeySchema.safeParse(req.get("Idempotency-Key"));
    if (!parsedKey.success) throw new AppError({ code: "BAD_REQUEST", statusCode: 400, message: "Invalid Idempotency-Key" });
    const { mode } = paymentAttemptRequestSchema.parse(req.body);
    const result = await createPaymentAttempt(db, {
      id, mode, key: parsedKey.data, actor: res.locals.checkoutActor, principal: res.locals.checkoutPrincipal,
      requestId: String(res.getHeader("X-Request-Id")),
    });
    res.status(202).json(result);
  });
  router.get(paymentPath + "/:attemptId", ...bookingGuard, rateLimiters.paymentPollLimiter, async (req, res) => {
    const id = z.uuid().parse(req.params.bookingId);
    const attemptId = z.uuid().parse(req.params.attemptId);
    z.strictObject({}).parse(req.query);
    res.json(await readPaymentAttempt(db, { id, attemptId, actor: res.locals.checkoutActor,
      requestId: String(res.getHeader("X-Request-Id")), client: payment, writeTicketIntent }));
  });
  router.post("/api/v1/showtimes/:showtimeId/holds", rateLimiters.holdIpLimiter, requireJsonContentType,
    (req, res, next) => req.get("Authorization") === undefined ? originCheck(req, res, next) : authenticate(req, res, next),
    checkoutActor, rateLimiters.holdPrincipalLimiter, async (req, res) => {
      const { showtimeId } = showtimeParamsSchema.parse(req.params);
      const key = seatMapIdempotencyKeySchema.parse(req.get("Idempotency-Key"));
      const input = holdRequest.parse(req.body);
      const ipHash = hmacSha256Hex(config.RATE_LIMIT_HMAC_KEY, ipKeyGenerator(req.ip || "127.0.0.1"));
      const limits = { principal: config.HOLD_ACTIVE_PRINCIPAL_MAX, ip: config.HOLD_ACTIVE_IP_MAX };
      const result = await reserveSeats(db, { showtimeId, actor: res.locals.checkoutActor, ipHash, limits, key, input });
      if (result.guestCookieMs > 0) {
        setGuestCheckoutCookie(res, guestCheckoutToken(req), result.guestCookieMs, guestCookieOptions);
      }
      res.status(result.status).json(result.body);
    });
  const operatorRead = [
    authenticate,
    authorize(ROLES.STAFF, ROLES.MANAGER, ROLES.ADMIN),
    scopeToCinema(),
    protectPrivateQuery,
  ];
  const managerRead = [
    authenticate,
    authorize(ROLES.MANAGER, ROLES.ADMIN),
    scopeToCinema(),
    protectPrivateQuery,
  ];
  const write = [...managerRead, requireJsonContentType];
  router.get(
    "/api/v1/operations/showtimes",
    ...operatorRead,
    async (req, res) => {
      const query = showtimeListQuery.parse(req.query);
      const { cinema_cluster_id } = getScopedClusterFilter(
        req,
        query.cinemaClusterId,
      );
      res.json(await repository.listShowtimes(query, cinema_cluster_id));
    },
  );
  router.get(
    "/api/v1/operations/showtime-options",
    ...managerRead,
    async (req, res) => {
      const query = showtimeOptionsQuery.parse(req.query);
      const { cinema_cluster_id } = getScopedClusterFilter(
        req,
        query.cinemaClusterId,
      );
      res.json(await repository.listOptions(query, cinema_cluster_id));
    },
  );
  router.get(
    "/api/v1/operations/showtimes/:showtimeId",
    ...operatorRead,
    async (req, res) => {
      const { showtimeId } = showtimeParamsSchema.parse(req.params);
      const { cinema_cluster_id } = getScopedClusterFilter(req);
      res.json(
        await repository.findDetail(
          showtimeId,
          cinema_cluster_id,
          requireOperator(req).role !== ROLES.STAFF,
        ),
      );
    },
  );
  router.post("/api/v1/operations/showtimes", ...write, async (req, res) => {
    const body = showtimeWriteSchema.parse(req.body);
    const { cinema_cluster_id } = getScopedClusterFilter(req);
    res
      .status(201)
      .json(
        await repository.createDraft(
          body,
          requireOperator(req).userId,
          cinema_cluster_id,
          true,
        ),
      );
  });
  router.patch(
    "/api/v1/operations/showtimes/:showtimeId",
    ...write,
    async (req, res) => {
      const { showtimeId } = showtimeParamsSchema.parse(req.params);
      const body = showtimePatchSchema.parse(req.body);
      const { cinema_cluster_id } = getScopedClusterFilter(req);
      res.json(
        await repository.editSchedule(
          showtimeId,
          body,
          cinema_cluster_id,
          true,
        ),
      );
    },
  );
  router.post(
    "/api/v1/operations/showtimes/:showtimeId/transitions",
    ...write,
    async (req, res) => {
      const { showtimeId } = showtimeParamsSchema.parse(req.params);
      const { action } = showtimeTransitionSchema.parse(req.body);
      const { "Idempotency-Key": key } = z
        .object({ "Idempotency-Key": seatMapIdempotencyKeySchema })
        .parse({ "Idempotency-Key": req.get("Idempotency-Key") });
      const { cinema_cluster_id } = getScopedClusterFilter(req);
      res.json(
        await repository.transition(
          showtimeId,
          action,
          key,
          requireOperator(req).userId,
          cinema_cluster_id,
        ),
      );
    },
  );
  return router;
}
