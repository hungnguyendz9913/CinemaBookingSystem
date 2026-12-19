import { Router } from "express";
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
import { createShowtimeRepository } from "../repositories/showtime-repository.js";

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
 * Operations showtime contracts from doc/api-design.md §5.4.
 * @param {{db: import("knex").Knex, authenticate: import("express").RequestHandler}} deps
 */
export function createShowtimeRouter({ db, authenticate }) {
  const router = Router();
  const repository = createShowtimeRepository(db);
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
