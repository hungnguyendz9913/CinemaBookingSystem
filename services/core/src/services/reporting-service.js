import { REPORT_TIME_ZONE, ROLES } from "@cinema-booking-system/shared/contracts";
import { calculateReportMetrics } from "@cinema-booking-system/shared/domain";
import { forbiddenError, notFoundError } from "../errors/auth-errors.js";

/**
 * Resolve effective cinema scope for Manager and Admin reporting requests.
 * Rejects Manager attempts to query foreign clusters with `404 RESOURCE_NOT_FOUND` (BR-92, AVS-07).
 *
 * @param {{
 *   repo: ReturnType<import("../repositories/reporting-repository.js").createReportingRepository>,
 *   auth: { role: string, cinemaClusterId: string | null },
 *   scope: { isSystemWide: boolean, cinemaClusterId: string | null },
 *   requestedCinemaId?: string,
 * }} params
 */
async function resolveReportingScope({ repo, auth, scope, requestedCinemaId }) {
  if (!scope.isSystemWide) {
    if (auth.role !== ROLES.MANAGER) {
      throw forbiddenError();
    }
    const assignedId = scope.cinemaClusterId;
    if (!assignedId) {
      throw notFoundError();
    }
    if (requestedCinemaId && requestedCinemaId !== assignedId) {
      throw notFoundError();
    }

    const assignedCluster = await repo.findCinemaClusterById(assignedId);
    if (!assignedCluster) {
      throw notFoundError();
    }

    return {
      effectiveCinemaId: assignedCluster.id,
      scopeDto: {
        role: /** @type {const} */ ("manager"),
        isSystemWide: false,
        cinema: assignedCluster,
      },
    };
  }

  if (auth.role !== ROLES.ADMIN) {
    throw forbiddenError();
  }

  /** @type {{ id: string, name: string, status: "active" | "archived" } | null} */
  let selectedCinema = null;
  if (requestedCinemaId) {
    selectedCinema = await repo.findCinemaClusterById(requestedCinemaId);
    if (!selectedCinema) {
      throw notFoundError();
    }
  }

  return {
    effectiveCinemaId: selectedCinema ? selectedCinema.id : null,
    scopeDto: {
      role: /** @type {const} */ ("admin"),
      isSystemWide: true,
      cinema: selectedCinema,
    },
  };
}

/**
 * Create the business reporting application service (OPS-12, OPS-13).
 * @param {ReturnType<import("../repositories/reporting-repository.js").createReportingRepository>} repo
 */
export function createReportingService(repo) {
  return {
    /**
     * Compute authorized scoped business report totals and paginated breakdown (`OPS-12`).
     * @param {{
     *   auth: { role: string, cinemaClusterId: string | null },
     *   scope: { isSystemWide: boolean, cinemaClusterId: string | null },
     *   query: {
     *     dateFrom: string,
     *     dateTo: string,
     *     movieId?: string,
     *     cinemaId?: string,
     *     groupBy: "movie" | "cinema" | "date" | "cinema_movie",
     *     page: number,
     *     pageSize: number,
     *   },
     * }} params
     */
    async getBusinessReport({ auth, scope, query }) {
      const { effectiveCinemaId, scopeDto } = await resolveReportingScope({
        repo,
        auth,
        scope,
        requestedCinemaId: query.cinemaId,
      });

      const snapshot = await repo.getReportSnapshot({
        dateFrom: query.dateFrom,
        dateTo: query.dateTo,
        cinemaClusterId: effectiveCinemaId,
        movieId: query.movieId ?? null,
        groupBy: query.groupBy,
        page: query.page,
        pageSize: query.pageSize,
      });

      const totals = calculateReportMetrics(snapshot.totals);
      const items = snapshot.items.map((item) => ({
        key: item.key,
        label: item.label,
        date: item.date,
        movie: item.movie,
        cinema: item.cinema,
        ...calculateReportMetrics(item),
      }));

      return {
        filters: {
          dateFrom: query.dateFrom,
          dateTo: query.dateTo,
          timezone: REPORT_TIME_ZONE,
          movieId: query.movieId ?? null,
          cinemaId: effectiveCinemaId,
          groupBy: query.groupBy,
        },
        scope: scopeDto,
        totals,
        breakdown: {
          items,
          page: query.page,
          pageSize: query.pageSize,
          totalItems: snapshot.totalItems,
        },
      };
    },

    /**
     * Retrieve scoped filter options (cinemas & movies, including archived entities per BR-106) (`OPS-13`).
     * @param {{
     *   auth: { role: string, cinemaClusterId: string | null },
     *   scope: { isSystemWide: boolean, cinemaClusterId: string | null },
     *   query: { cinemaId?: string, q?: string, page:number, pageSize:number },
     * }} params
     */
    async getReportOptions({ auth, scope, query }) {
      const { effectiveCinemaId, scopeDto } = await resolveReportingScope({
        repo,
        auth,
        scope,
        requestedCinemaId: query.cinemaId,
      });

      const { page = 1, pageSize = 20 } = query;
      const [cinemas, movies] = await Promise.all([
        scopeDto.isSystemWide
          ? repo.listCinemaClusters({ page, pageSize })
          : {
              items: page === 1 && scopeDto.cinema ? [scopeDto.cinema] : [],
              page,
              pageSize,
              totalItems: scopeDto.cinema ? 1 : 0,
            },
        repo.listMoviesForOptions({
          q: query.q,
          page,
          pageSize,
          cinemaClusterId: effectiveCinemaId,
        }),
      ]);

      return {
        scope: scopeDto,
        cinemas,
        movies,
      };
    },
  };
}
