/**
 * HTTP controller for Admin concession combo endpoints (`ADM-21`–`ADM-24`).
 * @param {{
 *   concessionComboService: ReturnType<import("../services/concession-combo-service.js").createConcessionComboService>,
 * }} deps
 */
export function createConcessionComboController({ concessionComboService }) {
  return {
    /**
     * `ADM-21` `GET /api/v1/admin/concession-combos`
     * @param {import("express").Request & { validatedQuery?: any }} req
     * @param {import("express").Response} res
     */
    async list(req, res) {
      const result = await concessionComboService.listCombos(req.validatedQuery);
      res.setHeader("Cache-Control", "no-store");
      res.status(200).json(result);
    },

    /**
     * `ADM-22` `POST /api/v1/admin/concession-combos`
     * @param {import("express").Request} req
     * @param {import("express").Response} res
     */
    async create(req, res) {
      const created = await concessionComboService.createCombo(req.body);
      res.setHeader("Cache-Control", "no-store");
      res.status(201).json(created);
    },

    /**
     * `ADM-23` `GET /api/v1/admin/concession-combos/:comboId`
     * @param {import("express").Request & { validatedParams?: any }} req
     * @param {import("express").Response} res
     */
    async getById(req, res) {
      const result = await concessionComboService.getComboById(
        req.validatedParams.comboId,
      );
      res.setHeader("Cache-Control", "no-store");
      res.status(200).json(result);
    },

    /**
     * `ADM-24` `PATCH /api/v1/admin/concession-combos/:comboId`
     * @param {import("express").Request & { validatedParams?: any }} req
     * @param {import("express").Response} res
     */
    async update(req, res) {
      const updated = await concessionComboService.updateCombo(
        req.validatedParams.comboId,
        req.body,
      );
      res.setHeader("Cache-Control", "no-store");
      res.status(200).json(updated);
    },
  };
}
