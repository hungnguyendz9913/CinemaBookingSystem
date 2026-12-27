import {
  CATALOG_STATUSES,
  REPORT_GROUP_BY,
  REPORT_INCLUDED_SHOWTIME_STATUSES,
  REPORT_TIME_ZONE,
} from "@cinema-booking-system/shared/contracts";
import { escapeLikePattern } from "../services/catalog-search.js";

const METRICS_SUM_SELECT_SQL = `
  COUNT(*)::bigint AS showtime_count,
  COALESCE(SUM(gross_revenue_vnd), 0)::bigint AS gross_revenue_vnd,
  COALESCE(SUM(completed_refunds_vnd), 0)::bigint AS completed_refunds_vnd,
  COALESCE(SUM(pending_refunds_vnd), 0)::bigint AS pending_refunds_vnd,
  COALESCE(SUM(net_tickets_sold), 0)::bigint AS net_tickets_sold,
  COALESCE(SUM(booked_physical_seats), 0)::bigint AS booked_physical_seats,
  COALESCE(SUM(sellable_physical_seats), 0)::bigint AS sellable_physical_seats
`;

const NET_REVENUE_DESC_SQL =
  "(COALESCE(SUM(gross_revenue_vnd), 0) - COALESCE(SUM(completed_refunds_vnd), 0)) DESC, COALESCE(SUM(gross_revenue_vnd), 0) DESC";

/**
 * Convert an active boolean flag to canonical catalog status string.
 * @param {boolean} isActive
 * @returns {"active" | "archived"}
 */
function toCatalogStatus(isActive) {
  return isActive ? CATALOG_STATUSES.ACTIVE : CATALOG_STATUSES.ARCHIVED;
}

/**
 * Map a numeric aggregate row to canonical integer metrics before occupancy rounding.
 * @param {Record<string, any>} row
 */
function mapRawMetrics(row) {
  return {
    showtimeCount: Number(row.showtime_count ?? 0),
    grossRevenueVnd: Number(row.gross_revenue_vnd ?? 0),
    completedRefundsVnd: Number(row.completed_refunds_vnd ?? 0),
    pendingRefundsVnd: Number(row.pending_refunds_vnd ?? 0),
    netTicketsSold: Number(row.net_tickets_sold ?? 0),
    bookedPhysicalSeats: Number(row.booked_physical_seats ?? 0),
    sellablePhysicalSeats: Number(row.sellable_physical_seats ?? 0),
  };
}

/**
 * Build the shared parameterized CTE block computing exact per-showtime metrics
 * across three independent aggregates (bookings, tickets, showtime_seats) to prevent
 * cross-join row multiplication (BR-94 to BR-97, doc/database-design.md §5.3).
 *
 * @param {{
 *   dateFrom: string,
 *   dateTo: string,
 *   cinemaClusterId: string | null,
 *   movieId: string | null,
 * }} filters
 * @returns {{ cteSql: string, bindings: Array<string | number> }}
 */
function buildMetricsCte({ dateFrom, dateTo, cinemaClusterId, movieId }) {
  const statusPlaceholders = REPORT_INCLUDED_SHOWTIME_STATUSES.map(() => "?").join(", ");
  /** @type {Array<string | number>} */
  const bindings = [
    REPORT_TIME_ZONE,
    ...REPORT_INCLUDED_SHOWTIME_STATUSES,
    dateFrom,
    REPORT_TIME_ZONE,
    dateTo,
    REPORT_TIME_ZONE,
  ];

  const extraWhere = [];
  if (cinemaClusterId) {
    extraWhere.push("AND cc.id = ?");
    bindings.push(cinemaClusterId);
  }
  if (movieId) {
    extraWhere.push("AND s.movie_id = ?");
    bindings.push(movieId);
  }

  const cteSql = `
    WITH scoped_showtimes AS (
      SELECT
        s.id AS showtime_id,
        s.movie_id,
        m.title AS movie_title,
        m.is_active AS movie_is_active,
        cc.id AS cinema_id,
        cc.name AS cinema_name,
        cc.is_active AS cinema_is_active,
        TO_CHAR(s.scheduled_start AT TIME ZONE ?, 'YYYY-MM-DD') AS local_date
      FROM showtimes s
      INNER JOIN screening_rooms sr ON sr.id = s.screening_room_id
      INNER JOIN cinema_clusters cc ON cc.id = sr.cinema_cluster_id
      INNER JOIN movies m ON m.id = s.movie_id
      WHERE s.status IN (${statusPlaceholders})
        AND s.scheduled_start >= ((?::date)::timestamp AT TIME ZONE ?)
        AND s.scheduled_start < (((?::date + INTERVAL '1 day'))::timestamp AT TIME ZONE ?)
        ${extraWhere.join("\n        ")}
    ),
    booking_agg AS (
      SELECT
        b.showtime_id,
        COALESCE(SUM(b.total_amount_vnd), 0)::bigint AS gross_revenue_vnd,
        COALESCE(SUM(
          CASE
            WHEN b.status = 'cancelled' AND b.refund_status = 'completed'
              THEN COALESCE(bp.collected_amount_vnd, 0)
            ELSE 0
          END
        ), 0)::bigint AS completed_refunds_vnd,
        COALESCE(SUM(
          CASE
            WHEN b.status = 'cancelled' AND b.refund_status = 'required'
              THEN COALESCE(bp.collected_amount_vnd, 0)
            ELSE 0
          END
        ), 0)::bigint AS pending_refunds_vnd
      FROM bookings b
      INNER JOIN scoped_showtimes ss ON ss.showtime_id = b.showtime_id
      LEFT JOIN booking_payments bp
        ON bp.booking_id = b.id
       AND bp.payment_id = b.confirming_payment_id
      WHERE b.confirmed_at IS NOT NULL
      GROUP BY b.showtime_id
    ),
    ticket_agg AS (
      SELECT
        t.showtime_id,
        COUNT(*)::bigint AS net_tickets_sold
      FROM tickets t
      INNER JOIN scoped_showtimes ss ON ss.showtime_id = t.showtime_id
      WHERE t.status IN ('valid', 'checked_in')
      GROUP BY t.showtime_id
    ),
    seat_agg AS (
      SELECT
        sts.showtime_id,
        COUNT(*)::bigint AS sellable_physical_seats,
        COUNT(*) FILTER (WHERE sts.status = 'booked')::bigint AS booked_physical_seats
      FROM showtime_seats sts
      INNER JOIN scoped_showtimes ss ON ss.showtime_id = sts.showtime_id
      GROUP BY sts.showtime_id
    ),
    showtime_metrics AS (
      SELECT
        ss.showtime_id,
        ss.movie_id,
        ss.movie_title,
        ss.movie_is_active,
        ss.cinema_id,
        ss.cinema_name,
        ss.cinema_is_active,
        ss.local_date,
        COALESCE(ba.gross_revenue_vnd, 0)::bigint AS gross_revenue_vnd,
        COALESCE(ba.completed_refunds_vnd, 0)::bigint AS completed_refunds_vnd,
        COALESCE(ba.pending_refunds_vnd, 0)::bigint AS pending_refunds_vnd,
        COALESCE(ta.net_tickets_sold, 0)::bigint AS net_tickets_sold,
        COALESCE(sa.booked_physical_seats, 0)::bigint AS booked_physical_seats,
        COALESCE(sa.sellable_physical_seats, 0)::bigint AS sellable_physical_seats
      FROM scoped_showtimes ss
      LEFT JOIN booking_agg ba ON ba.showtime_id = ss.showtime_id
      LEFT JOIN ticket_agg ta ON ta.showtime_id = ss.showtime_id
      LEFT JOIN seat_agg sa ON sa.showtime_id = ss.showtime_id
    )
  `;

  return { cteSql, bindings };
}

/**
 * Resolve SQL dimension clauses for the requested breakdown grouping.
 * @param {"movie" | "cinema" | "date" | "cinema_movie"} groupBy
 */
function getGroupConfig(groupBy) {
  switch (groupBy) {
    case REPORT_GROUP_BY.CINEMA:
      return {
        distinctKeyExpr: "cinema_id",
        selectDims: `
          cinema_id::text AS group_key,
          cinema_name AS group_label,
          NULL::text AS local_date,
          NULL::uuid AS movie_id,
          NULL::text AS movie_title,
          NULL::boolean AS movie_is_active,
          cinema_id,
          cinema_name,
          cinema_is_active
        `,
        groupByClause: "cinema_id, cinema_name, cinema_is_active",
        orderByClause: `${NET_REVENUE_DESC_SQL}, cinema_name ASC, cinema_id ASC`,
      };
    case REPORT_GROUP_BY.DATE:
      return {
        distinctKeyExpr: "local_date",
        selectDims: `
          local_date AS group_key,
          local_date AS group_label,
          local_date,
          NULL::uuid AS movie_id,
          NULL::text AS movie_title,
          NULL::boolean AS movie_is_active,
          NULL::uuid AS cinema_id,
          NULL::text AS cinema_name,
          NULL::boolean AS cinema_is_active
        `,
        groupByClause: "local_date",
        orderByClause: "local_date ASC",
      };
    case REPORT_GROUP_BY.CINEMA_MOVIE:
      return {
        distinctKeyExpr: "(cinema_id, movie_id)",
        selectDims: `
          (cinema_id::text || ':' || movie_id::text) AS group_key,
          (cinema_name || ' — ' || movie_title) AS group_label,
          NULL::text AS local_date,
          movie_id,
          movie_title,
          movie_is_active,
          cinema_id,
          cinema_name,
          cinema_is_active
        `,
        groupByClause:
          "cinema_id, cinema_name, cinema_is_active, movie_id, movie_title, movie_is_active",
        orderByClause: `${NET_REVENUE_DESC_SQL}, cinema_name ASC, movie_title ASC, cinema_id ASC, movie_id ASC`,
      };
    case REPORT_GROUP_BY.MOVIE:
    default:
      return {
        distinctKeyExpr: "movie_id",
        selectDims: `
          movie_id::text AS group_key,
          movie_title AS group_label,
          NULL::text AS local_date,
          movie_id,
          movie_title,
          movie_is_active,
          NULL::uuid AS cinema_id,
          NULL::text AS cinema_name,
          NULL::boolean AS cinema_is_active
        `,
        groupByClause: "movie_id, movie_title, movie_is_active",
        orderByClause: `${NET_REVENUE_DESC_SQL}, movie_title ASC, movie_id ASC`,
      };
  }
}

/**
 * Build the exact parameterized totals & breakdown SQL statements executed by `getReportSnapshot`.
 * Exported so integration tests can profile the exact production queries via `EXPLAIN ANALYZE`.
 *
 * @param {{
 *   dateFrom: string,
 *   dateTo: string,
 *   cinemaClusterId: string | null,
 *   movieId: string | null,
 *   groupBy: "movie" | "cinema" | "date" | "cinema_movie",
 *   page: number,
 *   pageSize: number,
 * }} params
 */
export function buildReportSnapshotQueries({
  dateFrom,
  dateTo,
  cinemaClusterId,
  movieId,
  groupBy,
  page,
  pageSize,
}) {
  const { cteSql, bindings } = buildMetricsCte({
    dateFrom,
    dateTo,
    cinemaClusterId,
    movieId,
  });
  const groupCfg = getGroupConfig(groupBy);
  const offset = (page - 1) * pageSize;

  const totalsSql = `
    ${cteSql}
    SELECT
      ${METRICS_SUM_SELECT_SQL},
      COUNT(DISTINCT ${groupCfg.distinctKeyExpr})::bigint AS total_items
    FROM showtime_metrics
  `;

  const breakdownSql = `
    ${cteSql}
    SELECT
      ${groupCfg.selectDims},
      ${METRICS_SUM_SELECT_SQL}
    FROM showtime_metrics
    GROUP BY ${groupCfg.groupByClause}
    ORDER BY ${groupCfg.orderByClause}
    LIMIT ? OFFSET ?
  `;

  return {
    totalsSql,
    totalsBindings: bindings,
    breakdownSql,
    breakdownBindings: [...bindings, pageSize, offset],
    offset,
  };
}

/**
 * Execute a deterministic paginated option query returning `{ items, page, pageSize, totalItems }`.
 * @param {import("knex").Knex.QueryBuilder} query
 * @param {{ page: number, pageSize: number }} paging
 */
async function optionPage(query, { page, pageSize }) {
  const offset = (page - 1) * pageSize;
  const [count, rows] = await Promise.all([
    query.clone().clearSelect().clearOrder().count("* as total").first(),
    query.limit(pageSize).offset(offset),
  ]);
  return {
    page,
    pageSize,
    totalItems: Number(count?.total ?? 0),
    items: rows.map(({ is_active, ...row }) => ({
      ...row,
      status: toCatalogStatus(is_active),
    })),
  };
}

/**
 * Create the PostgreSQL repository for Core reporting endpoints (OPS-12, OPS-13).
 * @param {import("knex").Knex} db
 */
export function createReportingRepository(db) {
  return {
    /**
     * Find a cinema cluster by ID (includes archived clusters for historical reporting per BR-106).
     * @param {string} id
     */
    async findCinemaClusterById(id) {
      const row = await db("cinema_clusters")
        .where({ id })
        .first("id", "name", "is_active");
      if (!row) return null;
      return {
        id: row.id,
        name: row.name,
        status: toCatalogStatus(row.is_active),
      };
    },

    /**
     * List cinema clusters (active first, then archived) for Admin report filter options.
     * @param {{page:number,pageSize:number}} paging
     */
    listCinemaClusters(paging) {
      const query = db("cinema_clusters")
        .select("id", "name", "is_active")
        .orderBy([
          { column: "is_active", order: "desc" },
          { column: "name", order: "asc" },
          { column: "id", order: "asc" },
        ]);
      return optionPage(query, paging);
    },

    /**
     * List movies (active and archived per BR-106) for report filter selectors.
     * When `cinemaClusterId` is specified (always for Manager, optionally for Admin), restricts
     * movies strictly to those with at least one qualifying (`on_sale`/`started`/`completed`)
     * showtime in that cinema cluster so filter options respect cluster scope (`BR-92`).
     *
     * @param {{ q?: string, cinemaClusterId?: string | null, page:number,pageSize:number }} params
     */
    listMoviesForOptions({ q, cinemaClusterId = null, ...paging }) {
      const query = db("movies as m")
        .select("m.id", "m.title", "m.is_active")
        .orderBy([
          { column: "m.is_active", order: "desc" },
          { column: "m.title", order: "asc" },
          { column: "m.id", order: "asc" },
        ]);

      if (cinemaClusterId) {
        const statusPlaceholders = REPORT_INCLUDED_SHOWTIME_STATUSES.map(
          () => "?",
        ).join(", ");
        query.whereRaw(
          `EXISTS (
            SELECT 1
            FROM showtimes s
            INNER JOIN screening_rooms sr ON sr.id = s.screening_room_id
            WHERE s.movie_id = m.id
              AND sr.cinema_cluster_id = ?
              AND s.status IN (${statusPlaceholders})
          )`,
          [cinemaClusterId, ...REPORT_INCLUDED_SHOWTIME_STATUSES],
        );
      }

      if (q) {
        const escaped = `%${escapeLikePattern(q)}%`;
        query.whereRaw("m.title ILIKE ? ESCAPE '\\'", [escaped]);
      }

      return optionPage(query, paging);
    },

    /**
     * Execute totals + grouped paginated breakdown inside a single REPEATABLE READ READ ONLY
     * PostgreSQL transaction so headline totals and paginated rows reflect one consistent snapshot.
     *
     * @param {{
     *   dateFrom: string,
     *   dateTo: string,
     *   cinemaClusterId: string | null,
     *   movieId: string | null,
     *   groupBy: "movie" | "cinema" | "date" | "cinema_movie",
     *   page: number,
     *   pageSize: number,
     * }} params
     */
    async getReportSnapshot(params) {
      const {
        totalsSql,
        totalsBindings,
        breakdownSql,
        breakdownBindings,
        offset,
      } = buildReportSnapshotQueries(params);

      return db.transaction(async (trx) => {
        await trx.raw("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY");

        const totalsResult = await trx.raw(totalsSql, totalsBindings);
        const totalsRow = totalsResult.rows[0] ?? {};
        const totalItems = Number(totalsRow.total_items ?? 0);
        const totals = mapRawMetrics(totalsRow);

        if (totalItems === 0 || offset >= totalItems) {
          return { totals, items: [], totalItems };
        }

        const breakdownResult = await trx.raw(breakdownSql, breakdownBindings);
        const items = breakdownResult.rows.map((row) => ({
          key: String(row.group_key),
          label: String(row.group_label),
          date: row.local_date ?? null,
          movie: row.movie_id
            ? {
                id: row.movie_id,
                title: row.movie_title,
                status: toCatalogStatus(row.movie_is_active),
              }
            : null,
          cinema: row.cinema_id
            ? {
                id: row.cinema_id,
                name: row.cinema_name,
                status: toCatalogStatus(row.cinema_is_active),
              }
            : null,
          ...mapRawMetrics(row),
        }));

        return { totals, items, totalItems };
      });
    },
  };
}
