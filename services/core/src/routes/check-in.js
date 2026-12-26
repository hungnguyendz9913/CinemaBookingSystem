import { Router } from "express";
import { z } from "zod";
import { ROLES } from "@cinema-booking-system/shared/contracts";
import { audienceListQuerySchema } from "@cinema-booking-system/shared/schemas";
import { authorize, getScopedClusterFilter, scopeToCinema } from "../middlewares/auth.js";
import { readShowtimeAudience } from "../services/check-in.js";

const showtimeCheckInParamsSchema = z.strictObject({
  showtimeId: z.uuid(),
});

/**
 * Operational audience-list & QR check-in router (`OPS-10`, `OPS-11`, `BR-43`–`BR-50`).
 * @param {{ db: import("knex").Knex, authenticate: import("express").RequestHandler }} deps
 */
export function createCheckInRouter({ db, authenticate }) {
  const router = Router();
  const scopedOperators = [
    authenticate,
    authorize(ROLES.STAFF, ROLES.MANAGER),
    scopeToCinema(),
  ];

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

  return router;
}
