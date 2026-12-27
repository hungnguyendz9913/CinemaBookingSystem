import { DISCOVERY_SORT_OPTIONS } from "@cinema-booking-system/shared/contracts";
import {
  parseCalendarDateParts,
  resolveTimeSlotWindow,
} from "@cinema-booking-system/shared/domain";
import {
  applyCatalogSearchFilter,
  applyCatalogSearchOrdering,
} from "./catalog-search-sql.js";
import { escapeLikePattern } from "../services/catalog-search.js";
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

export const START_OF_TODAY_ICT_SQL =
  "((date_trunc('day', clock_timestamp() AT TIME ZONE 'Asia/Ho_Chi_Minh')) AT TIME ZONE 'Asia/Ho_Chi_Minh')";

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
 * @param {{ startOfTodayIct?: Date | string }} [options]
 * @returns {{ sql: string, andSql: string, bindings: any[] }}
 */
export function buildShowtimeFilterClause(
  { cinemaClusterId, date, format, timeSlot },
  showtimeAlias = "s",
  clusterAlias = "cc",
  { startOfTodayIct } = {},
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

  if (startOfTodayIct && !date) {
    clauses.push(`${showtimeAlias}.scheduled_start >= ?`);
    bindings.push(startOfTodayIct);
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
    sql: clauses.length > 0 ? clauses.join(" AND ") : "",
    andSql: clauses.length > 0 ? `AND ${clauses.join(" AND ")}` : "",
    bindings,
  };
}

/**
 * Constrain a `movies as m` query so at least one single publicly visible showtime satisfies `showtimeClause`.
 * @param {import("knex").Knex.QueryBuilder} qb
 * @param {{ andSql: string, bindings: any[] }} showtimeClause
 */
function applyPublicShowtimeExistsFilter(qb, showtimeClause) {
  qb.whereRaw(
    `EXISTS (
      SELECT 1
      FROM showtimes s
      JOIN screening_rooms sr ON sr.id = s.screening_room_id AND sr.is_active = TRUE
      JOIN cinema_clusters cc ON cc.id = sr.cinema_cluster_id AND cc.is_active = TRUE
      WHERE s.movie_id = m.id
        AND s.status IN ('on_sale', 'started', 'completed')
        ${showtimeClause.andSql}
    )`,
    showtimeClause.bindings,
  );
}

const SHOWTIME_CARD_COLUMNS = [
  "s.id",
  "s.movie_id",
  "m.title as movie_title",
  "cc.id as cinema_id",
  "cc.name as cinema_name",
  "sr.name as room_name",
  "s.scheduled_start",
  "s.format",
];

/**
 * Knex repository for public movie & showtime discovery (`PUB-01`–`PUB-05`, `PERF-01`, `M-01`).
 * @param {import("knex").Knex} db
 */
export function createPublicDiscoveryRepository(db) {
  /**
   * Evaluate `00:00:00` of the current `Asia/Ho_Chi_Minh` calendar date once from PostgreSQL
   * `clock_timestamp()` so downstream queries can bind a fixed `timestamptz` for Index Cond range pruning.
   * @param {import("knex").Knex} [executor]
   * @returns {Promise<Date | string>}
   */
  async function fetchStartOfTodayIct(executor = db) {
    const result = await executor.raw(
      `SELECT ${START_OF_TODAY_ICT_SQL} AS start_of_today`,
    );
    return result.rows[0]?.start_of_today;
  }

  /**
   * Build base query for publicly visible showtimes tied to active movies, rooms, and clusters.
   * @param {{
   *   cinemaClusterId?: string,
   *   date?: string,
   *   format?: string,
   *   timeSlot?: string,
   * }} filters
   * @param {{ startOfTodayIct?: Date | string }} [options]
   */
  function buildActiveShowtimeBaseQuery(
    filters,
    { startOfTodayIct } = {},
  ) {
    const showtimeClause = buildShowtimeFilterClause(filters, "s", "cc", {
      startOfTodayIct,
    });
    const query = db("showtimes as s")
      .join("movies as m", "m.id", "s.movie_id")
      .join("screening_rooms as sr", "sr.id", "s.screening_room_id")
      .join("cinema_clusters as cc", "cc.id", "sr.cinema_cluster_id")
      .where("m.is_active", true)
      .where("sr.is_active", true)
      .where("cc.is_active", true);

    if (showtimeClause.sql) {
      query.whereRaw(showtimeClause.sql, showtimeClause.bindings);
    }

    return query;
  }
  /**
   * Batch-load up to 3 upcoming public `on_sale` showtimes per movie matching active filters (`PERF-01`, `M-01`).
   * @param {import("knex").Knex} executor
   * @param {string[]} movieIds
   * @param {{
   *   cinemaClusterId?: string,
   *   date?: string,
   *   format?: string,
   *   timeSlot?: string,
   * }} filters
   */
  async function loadUpcomingShowtimesByMovieIds(executor, movieIds, filters) {
    const map = new Map();
    for (const id of movieIds) {
      map.set(id, []);
    }
    if (movieIds.length === 0) {
      return map;
    }

    const filterClause = buildShowtimeFilterClause(filters, "s", "cc");
    const result = await executor.raw(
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
          ${filterClause.andSql}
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
      // One snapshot keeps the total, page and related data consistent during concurrent edits.
      return db.transaction(async (trx) => {
        const startOfTodayIct =
          hasShowtimeFilters && !date ? await fetchStartOfTodayIct(trx) : undefined;
        const existsShowtimeClause = buildShowtimeFilterClause(
          showtimeFilters,
          "s",
          "cc",
          { startOfTodayIct },
        );

        const applyMovieFilters = (qb) => {
          qb.where("m.is_active", true);
          applyCatalogSearchFilter(qb, {
            column: "m.title",
            searchTextColumn: "m.search_text",
            search,
          });
          if (hasShowtimeFilters) {
            applyPublicShowtimeExistsFilter(qb, existsShowtimeClause);
          }
        };

        const countQuery = trx("movies as m");
        applyMovieFilters(countQuery);
        const countRow = await countQuery.count({ total: "*" }).first();
        const totalItems = Number(countRow?.total ?? 0);

        if (totalItems === 0 || (page - 1) * pageSize >= totalItems) {
          return { items: [], totalItems };
        }

        const listQuery = trx("movies as m").select("m.id", "m.title", "m.poster_url");
        applyMovieFilters(listQuery);

        if (sort === DISCOVERY_SORT_OPTIONS.TITLE) {
          listQuery.orderBy([
            { column: "m.title", order: "asc" },
            { column: "m.id", order: "asc" },
          ]);
        } else {
          listQuery.select(
            trx.raw(
              `(
                SELECT MIN(s.scheduled_start)
                FROM showtimes s
                JOIN screening_rooms sr ON sr.id = s.screening_room_id AND sr.is_active = TRUE
                JOIN cinema_clusters cc ON cc.id = sr.cinema_cluster_id AND cc.is_active = TRUE
                WHERE s.movie_id = m.id
                  AND s.status = 'on_sale'
                  AND s.scheduled_start > clock_timestamp()
                  ${showtimeClause.andSql}
              ) AS next_showtime_start`,
              showtimeClause.bindings,
            ),
          );
          listQuery.orderByRaw("next_showtime_start ASC NULLS LAST, m.id ASC");
        }

        const rows = await listQuery.limit(pageSize).offset((page - 1) * pageSize);
        const movieIds = rows.map((row) => row.id);
        const genresByMovieId = await loadGenresByMovieIds(trx, movieIds);
        const showtimesByMovieId = await loadUpcomingShowtimesByMovieIds(trx, movieIds, showtimeFilters);

        return {
          items: rows.map((row) => ({
            ...row,
            genres: genresByMovieId.get(row.id) ?? [],
            upcomingShowtimes: showtimesByMovieId.get(row.id) ?? [],
          })),
          totalItems,
        };
      }, { isolationLevel: "repeatable read", readOnly: true });
    },

    /**
     * Fetch prioritized `movie` and upcoming `on_sale` `showtime` suggestions (`PUB-02`, `M-03`, `M-05`).
     * @param {{
     *   search?: import("./catalog-search-sql.js").CatalogSearchParams,
     *   limit: number,
     *   cinemaClusterId?: string,
     *   date?: string,
     *   format?: string,
     *   timeSlot?: string,
     * }} params
     */
    async listSuggestions({
      search,
      limit,
      cinemaClusterId,
      date,
      format,
      timeSlot,
    }) {
      if (!search) {
        return { movies: [], showtimes: [] };
      }

      const showtimeFilters = { cinemaClusterId, date, format, timeSlot };
      const hasShowtimeFilters = Boolean(
        cinemaClusterId || date || format || timeSlot,
      );
      const startOfTodayIct =
        hasShowtimeFilters && !date ? await fetchStartOfTodayIct() : undefined;
      const existsShowtimeClause = buildShowtimeFilterClause(
        showtimeFilters,
        "s",
        "cc",
        { startOfTodayIct },
      );

      const movieQuery = db("movies as m")
        .where("m.is_active", true)
        .select("m.id", "m.title");
      applyCatalogSearchFilter(movieQuery, {
        column: "m.title",
        searchTextColumn: "m.search_text",
        search,
      });
      if (hasShowtimeFilters) {
        applyPublicShowtimeExistsFilter(movieQuery, existsShowtimeClause);
      }
      applyCatalogSearchOrdering(movieQuery, {
        column: "m.title",
        searchTextColumn: "m.search_text",
        tieBreakers: [
          { column: "m.title", order: "asc" },
          { column: "m.id", order: "asc" },
        ],
        search,
      });

      const movies = await movieQuery.limit(limit);
      const remaining = limit - movies.length;
      if (remaining <= 0) {
        return { movies, showtimes: [] };
      }

      const showtimesQuery = buildActiveShowtimeBaseQuery(showtimeFilters)
        .where("s.status", "on_sale")
        .whereRaw("s.scheduled_start > clock_timestamp()")
        .where(function whereTitleOrCinemaMatch() {
          applyCatalogSearchFilter(this, {
            column: "m.title",
            searchTextColumn: "m.search_text",
            search,
          });
          this.orWhereRaw("cc.name ILIKE ? ESCAPE '\\'", [search.rawPattern]);
        });

      const showtimes = await showtimesQuery
        .select(...SHOWTIME_CARD_COLUMNS, db.raw("TRUE AS bookable"))
        .orderBy([
          { column: "s.scheduled_start", order: "asc" },
          { column: "s.id", order: "asc" },
        ])
        .limit(remaining);

      return { movies, showtimes };
    },

    /**
     * List active public cinema clusters ordered by `name ASC, id ASC` (`PUB-03`, `M-05`, `BR-106`).
     * @param {{ page: number, pageSize: number, q?: string }} params
     */
    async listPublicCinemaClusters({ page, pageSize, q }) {
      const baseQuery = db("cinema_clusters").where("is_active", true);
      if (q) {
        baseQuery.whereRaw("name ILIKE ? ESCAPE '\\'", [
          `%${escapeLikePattern(q)}%`,
        ]);
      }

      const countRow = await baseQuery.clone().count({ total: "*" }).first();
      const totalItems = Number(countRow?.total ?? 0);

      if (totalItems === 0 || (page - 1) * pageSize >= totalItems) {
        return { items: [], totalItems };
      }

      const items = await baseQuery
        .clone()
        .select("id", "name")
        .orderBy([
          { column: "name", order: "asc" },
          { column: "id", order: "asc" },
        ])
        .limit(pageSize)
        .offset((page - 1) * pageSize);

      return { items, totalItems };
    },

    /**
     * Find an active public movie with ordered genres by ID (`PUB-04`, `BR-106`, `PERF-01`).
     * @param {string} movieId
     */
    async findPublicMovieById(movieId) {
      const movie = await db("movies")
        .where({ id: movieId, is_active: true })
        .first("id", "title", "poster_url", "description", "duration_minutes");

      if (!movie) {
        return null;
      }

      const genresByMovieId = await loadGenresByMovieIds(db, [movie.id]);
      return {
        ...movie,
        genres: genresByMovieId.get(movie.id) ?? [],
      };
    },

    /**
     * Find a single publicly visible showtime by ID with movie poster and `bookable` flag (`AD-09`, `BR-56`, `BR-106`).
     * Excludes `draft` showtimes and any showtime linked to an archived movie, room, or cinema cluster.
     * @param {string} showtimeId
     */
    async findPublicShowtimeById(showtimeId) {
      const row = await buildActiveShowtimeBaseQuery({})
        .where("s.id", showtimeId)
        .whereIn("s.status", ["on_sale", "started", "completed"])
        .select(
          ...SHOWTIME_CARD_COLUMNS,
          "m.poster_url",
          db.raw(
            "(s.status = 'on_sale' AND clock_timestamp() < s.scheduled_start) AS bookable",
          ),
        )
        .first();

      return row ?? null;
    },

    /**
     * List publicly visible showtimes ordered by `scheduled_start ASC, id ASC` (`PUB-05`, `AD-02`, `BR-56`, `BR-106`, `M-01`, `M-02`).
     * @param {{
     *   page: number,
     *   pageSize: number,
     *   movieId?: string,
     *   cinemaClusterId?: string,
     *   date?: string,
     *   format?: string,
     *   timeSlot?: string,
     * }} params
     */
    async listPublicShowtimes({
      page,
      pageSize,
      movieId,
      cinemaClusterId,
      date,
      format,
      timeSlot,
    }) {
      const startOfTodayIct = !date ? await fetchStartOfTodayIct() : undefined;
      const baseQuery = buildActiveShowtimeBaseQuery(
        {
          cinemaClusterId,
          date,
          format,
          timeSlot,
        },
        { startOfTodayIct },
      ).whereIn("s.status", ["on_sale", "started", "completed"]);

      if (movieId) {
        baseQuery.where("s.movie_id", movieId);
      }

      const countRow = await baseQuery.clone().count({ total: "*" }).first();
      const totalItems = Number(countRow?.total ?? 0);

      if (totalItems === 0 || (page - 1) * pageSize >= totalItems) {
        return { items: [], totalItems };
      }

      const items = await baseQuery
        .clone()
        .select(
          ...SHOWTIME_CARD_COLUMNS,
          db.raw(
            "(s.status = 'on_sale' AND clock_timestamp() < s.scheduled_start) AS bookable",
          ),
        )
        .orderBy([
          { column: "s.scheduled_start", order: "asc" },
          { column: "s.id", order: "asc" },
        ])
        .limit(pageSize)
        .offset((page - 1) * pageSize);

      return { items, totalItems };
    },
  };
}
