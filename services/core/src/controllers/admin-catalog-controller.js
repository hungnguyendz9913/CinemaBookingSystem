/**
 * HTTP controllers for Admin genre and movie catalog endpoints (`ADM-11`–`ADM-16B`).
 * @param {{
 *   genreService: ReturnType<import("../services/genre-service.js").createGenreService>,
 *   movieService: ReturnType<import("../services/movie-service.js").createMovieService>,
 *   posterUploadService?: ReturnType<import("../services/poster-upload-service.js").createPosterUploadService>,
 * }} deps
 */
export function createAdminCatalogController({
  genreService,
  movieService,
  posterUploadService,
}) {
  return {
    /**
     * @param {import("express").Request & { validatedQuery?: any }} req
     * @param {import("express").Response} res
     */
    async listGenres(req, res) {
      const result = await genreService.listGenres(req.validatedQuery);
      res.status(200).json(result);
    },

    /**
     * @param {import("express").Request} req
     * @param {import("express").Response} res
     */
    async createGenre(req, res) {
      const genre = await genreService.createGenre(req.body);
      res.status(201).json(genre);
    },

    /**
     * @param {import("express").Request & { validatedParams?: { genreId: string } }} req
     * @param {import("express").Response} res
     */
    async patchGenre(req, res) {
      const genre = await genreService.updateGenre(
        /** @type {{ genreId: string }} */ (req.validatedParams).genreId,
        req.body,
      );
      res.status(200).json(genre);
    },

    /**
     * @param {import("express").Request & { validatedQuery?: any }} req
     * @param {import("express").Response} res
     */
    async listMovies(req, res) {
      const result = await movieService.listMovies(req.validatedQuery);
      res.status(200).json(result);
    },

    /**
     * @param {import("express").Request} req
     * @param {import("express").Response} res
     */
    async createMovie(req, res) {
      const movie = await movieService.createMovie(req.body);
      res.status(201).json(movie);
    },

    /**
     * @param {import("express").Request & { validatedParams?: { movieId: string } }} req
     * @param {import("express").Response} res
     */
    async getMovie(req, res) {
      const movie = await movieService.getMovieById(
        /** @type {{ movieId: string }} */ (req.validatedParams).movieId,
      );
      res.status(200).json(movie);
    },

    /**
     * @param {import("express").Request & { validatedParams?: { movieId: string } }} req
     * @param {import("express").Response} res
     */
    async patchMovie(req, res) {
      const movie = await movieService.patchMovie(
        /** @type {{ movieId: string }} */ (req.validatedParams).movieId,
        req.body,
      );
      res.status(200).json(movie);
    },

    /**
     * Issue a short-lived signed Cloudinary upload payload (`ADM-16B`, #83).
     * @param {import("express").Request} _req
     * @param {import("express").Response} res
     */
    async createPosterUploadSignature(_req, res) {
      const signature = /** @type {NonNullable<typeof posterUploadService>} */ (
        posterUploadService
      ).createUploadSignature();
      res.status(200).json(signature);
    },
  };
}
