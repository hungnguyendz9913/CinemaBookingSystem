import { DISCOVERY_SORT_OPTIONS } from "@cinema-booking-system/shared/contracts";
import {
  parseCalendarDateParts,
  resolveTimeSlotWindow,
} from "@cinema-booking-system/shared/domain";
import { applyCatalogSearchFilter } from "./catalog-search-sql.js";
import { loadGenresByMovieIds } from "./movie-genres-loader.js";

/**
 * Build UTC `[start, end)` bounds for a full `Asia/Ho_Chi_Minh` calendar date (`YYYY-MM-DD`).
 * @param {string} dateStr
 * @returns {{ start: Date, end: Date }}
 */
function resolveCalendarDateBounds(dateStr) {
  const parts = parseCalendarDateParts(dateStr);
  if (!parts) {
    throw new RangeError(`Invalid calendar date: ${String(dateStr)}`);
  }
  return {
    start: new Date(Date.UTC(parts.year, parts.month - 1, parts.day, -7, 0, 0, 0)),
    end: new Date(Date.UTC(parts.year, parts.month - 1, parts.day + 1, -7, 0, 0, 0)),
  };
}

/**
 * Build parameterized SQL condition fragment and bindings for showtime filter criteria.
 * Enforces `M-01` (same showing), `M-02` (`late` split window in `Asia/Ho_Chi_Minh`), and `BR-106`.
 * @param {{
 *   cinemaClusterId?: string,
 *   date?: string,
 *   format?: string,
 *   timeSlot?: string,
 * }} filters
 * @param {string} [showtimeAlias]
 * @param {string} [clusterAlias]
 * @returns {{ sql: string, bindings: any[] }}
 */
function buildShowtimeFilterClause(
  { cinemaClusterId, date, format, timeSlot },
  showtimeAlias = "s",
  clusterAlias = "cc",
) {
  const clauses = [];
  const bindings = [];

  if (cinemaClusterId) {
    clauses.push(`${clusterAlias}.id = ?::uuid`);
    bindings.push(cinemaClusterId);
  }

  if (format) {
    clauses.push(`${showtimeAlias}.format = ?`);
    bindings.push(format);
  }

  if (date && timeSlot) {
    const { intervals } = resolveTimeSlotWindow(timeSlot, date);
    const intervalSql = intervals
      .map(
        () =>
          `(${showtimeAlias}.scheduled_start >= ? AND ${showtimeAlias}.scheduled_start < ?)`,
      )
      .join(" OR ");
    clauses.push(`(${intervalSql})`);
    for (const interval of intervals) {
      bindings.push(interval.start, interval.end);
    }
  } else if (date) {
    const { start, end } = resolveCalendarDateBounds(date);
    clauses.push(
      `(${showtimeAlias}.scheduled_start >= ? AND ${showtimeAlias}.scheduled_start < ?)`,
    );
    bindings.push(start, end);
  } else if (timeSlot) {
    const { localRanges } = resolveTimeSlotWindow(timeSlot);
    const localTimeExpr = `(${showtimeAlias}.scheduled_start AT TIME ZONE 'Asia/Ho_Chi_Minh')::time`;
    const rangeSql = localRanges
      .map(() => `(${localTimeExpr} >= ?::time AND ${localTimeExpr} < ?::time)`)
      .join(" OR ");
    clauses.push(`(${rangeSql})`);
    for (const range of localRanges) {
      bindings.push(range.startTime, range.endTime);
    }
  }

  return {
    sql: clauses.length > 0 ? `AND ${clauses.join(" AND ")}` : "",
    bindings,
  };
}

/**
 * Knex repository for public movie & showtime discovery (`PUB-01`–`PUB-05`, `PERF-01`, `M-01`).
 * @param {import("knex").Knex} db
 */
export function createPublicDiscoveryRepository(db) {
  /**
   * Batch-load up to 3 upcoming public `on_sale` showtimes per movie matching active filters (`PERF-01`, `M-01`).
   * @param {string[]} movieIds
   * @param {{
   *   cinemaClusterId?: string,
   *   date?: string,
   *   format?: string,
   *   timeSlot?: string,
   * }} filters
   */
  async function loadUpcomingShowtimesByMovieIds(movieIds, filters) {
    const map = new Map();
    for (const id of movieIds) {
      map.set(id, []);
    }
    if (movieIds.length === 0) {
      return map;
    }

    const filterClause = buildShowtimeFilterClause(filters, "s", "cc");
    const result = await db.raw(
      `
      SELECT
        ranked.id,
        ranked.movie_id,
        ranked.movie_title,
        ranked.cinema_id,
        ranked.cinema_name,
        ranked.room_name,
        ranked.scheduled_start,
        ranked.format,
        TRUE AS bookable
      FROM (
        SELECT
          s.id,
          s.movie_id,
          m.title AS movie_title,
          cc.id AS cinema_id,
          cc.name AS cinema_name,
          sr.name AS room_name,
          s.scheduled_start,
          s.format,
          ROW_NUMBER() OVER (
            PARTITION BY s.movie_id
            ORDER BY s.scheduled_start ASC, s.id ASC
          ) AS rn
        FROM showtimes s
        JOIN movies m ON m.id = s.movie_id
        JOIN screening_rooms sr ON sr.id = s.screening_room_id AND sr.is_active = TRUE
        JOIN cinema_clusters cc ON cc.id = sr.cinema_cluster_id AND cc.is_active = TRUE
        WHERE s.movie_id = ANY(?::uuid[])
          AND s.status = 'on_sale'
          AND s.scheduled_start > clock_timestamp()
          ${filterClause.sql}
      ) ranked
      WHERE ranked.rn <= 3
      ORDER BY ranked.scheduled_start ASC, ranked.id ASC
      `,
      [movieIds, ...filterClause.bindings],
    );

    for (const row of result.rows) {
      const list = map.get(row.movie_id);
      if (list) {
        list.push(row);
      }
    }
    return map;
  }

  return {
    /**
     * List active public movies with optional search, combined showtime filters, sorting,
     * pagination, batched genres, and up to 3 matching upcoming `on_sale` showtimes (`PUB-01`, `M-01`, `M-02`).
     * @param {{
     *   page: number,
     *   pageSize: number,
     *   sort: string,
     *   search?: import("./catalog-search-sql.js").CatalogSearchParams,
     *   cinemaClusterId?: string,
     *   date?: string,
     *   format?: string,
     *   timeSlot?: string,
     * }} params
     */
    async listPublicMovies({
      page,
      pageSize,
      sort,
      search,
      cinemaClusterId,
      date,
      format,
      timeSlot,
    }) {
      const showtimeFilters = { cinemaClusterId, date, format, timeSlot };
      const hasShowtimeFilters = Boolean(
        cinemaClusterId || date || format || timeSlot,
      );
      const showtimeClause = buildShowtimeFilterClause(
        showtimeFilters,
        "s",
        "cc",
      );

      const applyMovieFilters = (qb) => {
        qb.where("m.is_active", true);
        applyCatalogSearchFilter(qb, {
          column: "m.title",
          searchTextColumn: "m.search_text",
          search,
        });
        if (hasShowtimeFilters) {
          qb.whereRaw(
            `EXISTS (
              SELECT 1
              FROM showtimes s
              JOIN screening_rooms sr ON sr.id = s.screening_room_id AND sr.is_active = TRUE
              JOIN cinema_clusters cc ON cc.id = sr.cinema_cluster_id AND cc.is_active = TRUE
              WHERE s.movie_id = m.id
                AND s.status IN ('on_sale', 'started', 'completed')
                ${showtimeClause.sql}
            )`,
            showtimeClause.bindings,
          );
        }
      };

      const countQuery = db("movies as m");
      applyMovieFilters(countQuery);
      const countRow = await countQuery.count({ total: "*" }).first();
      const totalItems = Number(countRow?.total ?? 0);

      if (totalItems === 0 || (page - 1) * pageSize >= totalItems) {
        return { items: [], totalItems };
      }

      const listQuery = db("movies as m").select("m.id", "m.title", "m.poster_url");
      applyMovieFilters(listQuery);

      if (sort === DISCOVERY_SORT_OPTIONS.TITLE) {
        listQuery.orderBy([
          { column: "m.title", order: "asc" },
          { column: "m.id", order: "asc" },
        ]);
      } else {
        listQuery.select(
          db.raw(
            `(
              SELECT MIN(s.scheduled_start)
              FROM showtimes s
              JOIN screening_rooms sr ON sr.id = s.screening_room_id AND sr.is_active = TRUE
              JOIN cinema_clusters cc ON cc.id = sr.cinema_cluster_id AND cc.is_active = TRUE
              WHERE s.movie_id = m.id
                AND s.status = 'on_sale'
                AND s.scheduled_start > clock_timestamp()
                ${showtimeClause.sql}
            ) AS next_showtime_start`,
            showtimeClause.bindings,
          ),
        );
        listQuery.orderByRaw("next_showtime_start ASC NULLS LAST, m.id ASC");
      }

      const rows = await listQuery.limit(pageSize).offset((page - 1) * pageSize);
      const movieIds = rows.map((row) => row.id);
      const [genresByMovieId, showtimesByMovieId] = await Promise.all([
        loadGenresByMovieIds(db, movieIds),
        loadUpcomingShowtimesByMovieIds(movieIds, showtimeFilters),
      ]);

      return {
        items: rows.map((row) => ({
          ...row,
          genres: genresByMovieId.get(row.id) ?? [],
          upcomingShowtimes: showtimesByMovieId.get(row.id) ?? [],
        })),
        totalItems,
      };
    },
  };
}
