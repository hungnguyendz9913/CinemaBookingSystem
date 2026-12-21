/**
 * HTTP controller for Admin ticket price-table endpoints (`ADM-17`–`ADM-20`).
 * @param {{
 *   pricingService: ReturnType<import("../services/pricing-service.js").createPricingService>,
 * }} deps
 */
export function createPricingController({ pricingService }) {
  return {
    /**
     * `ADM-17` `GET /api/v1/admin/price-tables`
     * @param {import("express").Request & { validatedQuery?: any }} req
     * @param {import("express").Response} res
     */
    async list(req, res) {
      const result = await pricingService.listPriceTables(req.validatedQuery);
      res.setHeader("Cache-Control", "no-store");
      res.status(200).json(result);
    },

    /**
     * `ADM-18` `POST /api/v1/admin/price-tables`
     * @param {import("express").Request} req
     * @param {import("express").Response} res
     */
    async create(req, res) {
      const created = await pricingService.createPriceTable(req.body);
      res.setHeader("Cache-Control", "no-store");
      res.status(201).json(created);
    },

    /**
     * `ADM-19` `GET /api/v1/admin/price-tables/:priceTableId`
     * @param {import("express").Request & { validatedParams?: any }} req
     * @param {import("express").Response} res
     */
    async getById(req, res) {
      const result = await pricingService.getPriceTableById(
        req.validatedParams.priceTableId,
      );
      res.setHeader("Cache-Control", "no-store");
      res.status(200).json(result);
    },

    /**
     * `ADM-20` `PATCH /api/v1/admin/price-tables/:priceTableId`
     * @param {import("express").Request & { validatedParams?: any }} req
     * @param {import("express").Response} res
     */
    async update(req, res) {
      const updated = await pricingService.updatePriceTable(
        req.validatedParams.priceTableId,
        req.body,
      );
      res.setHeader("Cache-Control", "no-store");
      res.status(200).json(updated);
    },
  };
}
