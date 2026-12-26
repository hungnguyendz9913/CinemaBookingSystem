/**
 * Express controller for Core business reporting endpoints (`OPS-12`, `OPS-13`).
 * @param {ReturnType<import("../services/reporting-service.js").createReportingService>} service
 */
export function createReportingController(service) {
  return {
    /**
     * `GET /api/v1/operations/reports` (`OPS-12`)
     * @param {any} req
     * @param {import("express").Response} res
     * @param {import("express").NextFunction} next
     */
    async getReport(req, res, next) {
      try {
        const result = await service.getBusinessReport({
          auth: req.auth,
          scope: req.scope,
          query: req.validatedQuery,
        });
        res.status(200).json(result);
      } catch (err) {
        next(err);
      }
    },

    /**
     * `GET /api/v1/operations/reports/options` (`OPS-13`)
     * @param {any} req
     * @param {import("express").Response} res
     * @param {import("express").NextFunction} next
     */
    async getOptions(req, res, next) {
      try {
        const result = await service.getReportOptions({
          auth: req.auth,
          scope: req.scope,
          query: req.validatedQuery,
        });
        res.status(200).json(result);
      } catch (err) {
        next(err);
      }
    },
  };
}
