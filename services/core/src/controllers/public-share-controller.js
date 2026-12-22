import { fileURLToPath } from "node:url";
import ejs from "ejs";
import { shareIdParamSchema } from "@cinema-booking-system/shared/schemas";

const SHARE_LAYOUT_PATH = fileURLToPath(
  new URL("../views/share/layout.ejs", import.meta.url),
);

const PUBLIC_SHARE_CACHE_CONTROL =
  "public, max-age=60, stale-while-revalidate=300";

/**
 * Render the shared EJS layout with strict HTML escaping (`SEC-04`).
 * @param {Record<string, unknown>} locals
 * @returns {Promise<string>}
 */
function renderShareLayout(locals) {
  return ejs.renderFile(SHARE_LAYOUT_PATH, locals, { async: false });
}

/**
 * Express controller for stateless public SSR sharing pages (`/share/movies/:id`, `/share/showtimes/:id`).
 * Never reads auth cookies or Authorization headers (`AD-09`, `SEC-04`, `SEC-08`).
 * @param {{
 *   publicShareService: ReturnType<import("../services/public-share-service.js").createPublicShareService>,
 * }} deps
 */
export function createPublicShareController({ publicShareService }) {
  /**
   * Render a safe Vietnamese HTML 404 page with `Cache-Control: no-store`.
   * @param {import("express").Response} res
   */
  async function sendNotFoundHtml(res) {
    const html = await renderShareLayout({
      bodyPartial: "not-found",
      pageTitle: "Không tìm thấy nội dung | Cinema Booking",
      metaDescription:
        "Liên kết chia sẻ phim hoặc suất chiếu không tồn tại hoặc không còn công khai.",
      canonicalUrl: null,
      og: null,
    });
    res
      .status(404)
      .setHeader("Content-Type", "text/html; charset=utf-8")
      .setHeader("Cache-Control", "no-store")
      .send(html);
  }

  return {
    /**
     * `GET /share/movies/:id`
     * @param {import("express").Request} req
     * @param {import("express").Response} res
     * @param {import("express").NextFunction} next
     */
    async renderMovieShare(req, res, next) {
      try {
        const parsed = shareIdParamSchema.safeParse({ id: req.params.id });
        if (!parsed.success) {
          await sendNotFoundHtml(res);
          return;
        }

        const viewModel = await publicShareService.getMovieSharePage(
          parsed.data.id,
        );
        if (!viewModel) {
          await sendNotFoundHtml(res);
          return;
        }

        const html = await renderShareLayout({
          bodyPartial: "movie",
          ...viewModel,
        });
        res
          .status(200)
          .setHeader("Content-Type", "text/html; charset=utf-8")
          .setHeader("Cache-Control", PUBLIC_SHARE_CACHE_CONTROL)
          .send(html);
      } catch (err) {
        next(err);
      }
    },

    /**
     * `GET /share/showtimes/:id`
     * @param {import("express").Request} req
     * @param {import("express").Response} res
     * @param {import("express").NextFunction} next
     */
    async renderShowtimeShare(req, res, next) {
      try {
        const parsed = shareIdParamSchema.safeParse({ id: req.params.id });
        if (!parsed.success) {
          await sendNotFoundHtml(res);
          return;
        }

        const viewModel = await publicShareService.getShowtimeSharePage(
          parsed.data.id,
        );
        if (!viewModel) {
          await sendNotFoundHtml(res);
          return;
        }

        const html = await renderShareLayout({
          bodyPartial: "showtime",
          ...viewModel,
        });
        res
          .status(200)
          .setHeader("Content-Type", "text/html; charset=utf-8")
          .setHeader("Cache-Control", PUBLIC_SHARE_CACHE_CONTROL)
          .send(html);
      } catch (err) {
        next(err);
      }
    },

    /**
     * Catch-all 404 HTML handler for unknown subpaths under `/share`.
     * @param {import("express").Request} _req
     * @param {import("express").Response} res
     * @param {import("express").NextFunction} next
     */
    async renderNotFound(_req, res, next) {
      try {
        await sendNotFoundHtml(res);
      } catch (err) {
        next(err);
      }
    },
  };
}
