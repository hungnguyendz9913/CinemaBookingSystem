/**
 * Express controller for public movie & showtime discovery endpoints (`PUB-01`–`PUB-05`, `M-08`).
 * @param {{
 *   publicDiscoveryService: ReturnType<import("../services/public-discovery-service.js").createPublicDiscoveryService>,
 * }} deps
 */
export function createPublicDiscoveryController({ publicDiscoveryService }) {
  return {
    /**
     * @param {import("express").Request} req
     * @param {import("express").Response} res
     */
    async listMovies(req, res) {
      const query = /** @type {any} */ (req).validatedQuery ?? {};
      const result = await publicDiscoveryService.listPublicMovies(query);
      res.status(200).json(result);
    },

    /**
     * @param {import("express").Request} req
     * @param {import("express").Response} res
     */
    async listSuggestions(req, res) {
      const query = /** @type {any} */ (req).validatedQuery ?? {};
      const result = await publicDiscoveryService.listSuggestions(query);
      res.status(200).json(result);
    },

    /**
     * @param {import("express").Request} req
     * @param {import("express").Response} res
     */
    async listCinemaClusters(req, res) {
      const query = /** @type {any} */ (req).validatedQuery ?? {};
      const result =
        await publicDiscoveryService.listPublicCinemaClusters(query);
      res.status(200).json(result);
    },

    /**
     * @param {import("express").Request} req
     * @param {import("express").Response} res
     */
    async getMovieDetail(req, res) {
      const { movieId } = /** @type {any} */ (req).validatedParams ?? req.params;
      const result = await publicDiscoveryService.getPublicMovieById(movieId);
      res.status(200).json(result);
    },

    /**
     * @param {import("express").Request} req
     * @param {import("express").Response} res
     */
    async listShowtimes(req, res) {
      const query = /** @type {any} */ (req).validatedQuery ?? {};
      const result = await publicDiscoveryService.listPublicShowtimes(query);
      res.status(200).json(result);
    },
  };
}
