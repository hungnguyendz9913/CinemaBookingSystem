import { REPORT_GROUP_BY } from "@cinema-booking-system/shared/contracts";
import { formatOccupancyPercent } from "@cinema-booking-system/shared/domain";
import {
  formatDateVn,
  formatVnd,
} from "@cinema-booking-system/shared/formatters";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  LabelList,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { formatCompactVndTick } from "./helpers.js";

const MAX_CHART_BARS = 8;

/**
 * Format chart X-axis display label from a breakdown item.
 * @param {any} item
 * @param {string} groupBy
 */
function getItemChartLabel(item, groupBy) {
  if (groupBy === REPORT_GROUP_BY.DATE && item.date) {
    return formatDateVn(item.date);
  }
  if (groupBy === REPORT_GROUP_BY.CINEMA_MOVIE && item.cinema && item.movie) {
    return `${item.cinema.name} (${item.movie.title})`;
  }
  return item.label;
}

/**
 * Split a category label into at most two compact SVG lines so labels never collide even at 360px.
 * @param {string} text
 * @param {number} [maxLineLen]
 * @returns {string[]}
 */
function wrapAxisLabelLines(text, maxLineLen = 14) {
  if (typeof text !== "string" || !text.trim()) return [""];
  const words = text.trim().split(/\s+/);
  /** @type {string[]} */
  const lines = [];
  let current = "";

  for (const word of words) {
    if (!current) {
      current = word;
      continue;
    }
    if (`${current} ${word}`.length <= maxLineLen) {
      current = `${current} ${word}`;
    } else {
      lines.push(current);
      current = word;
      if (lines.length === 1) {
        break;
      }
    }
  }
  if (current && lines.length < 2) {
    lines.push(current);
  }

  // If remaining words exist after line 2, append ellipsis cleanly.
  const consumed = lines.join(" ");
  if (consumed.length < text.trim().length) {
    const lastIdx = lines.length - 1;
    const trimmed = lines[lastIdx]
      .slice(0, Math.max(1, maxLineLen - 1))
      .trimEnd();
    lines[lastIdx] = `${trimmed}…`;
  } else {
    for (let i = 0; i < lines.length; i += 1) {
      if (lines[i].length > maxLineLen) {
        lines[i] = `${lines[i].slice(0, maxLineLen - 1)}…`;
      }
    }
  }
  return lines;
}

/**
 * Custom wrapped SVG X-axis tick avoiding horizontal overlap across 1280px, 768px, and 360px viewports.
 * @param {{ x?: number, y?: number, payload?: { value?: string } }} props
 */
function WrappedAxisTick({ x = 0, y = 0, payload }) {
  const lines = wrapAxisLabelLines(String(payload?.value ?? ""), 15);
  return (
    <g transform={`translate(${x},${y})`}>
      <text
        x={0}
        y={0}
        dy={14}
        textAnchor="middle"
        fill="#0F172A"
        fontSize={11}
        fontWeight={600}
      >
        {lines.map((line, index) => (
          <tspan key={`${line}-${index}`} x={0} dy={index === 0 ? 0 : 14}>
            {line}
          </tspan>
        ))}
      </text>
    </g>
  );
}

/**
 * Custom accessible Recharts tooltip showing full BR-95..BR-97 metrics.
 * @param {{ active?: boolean, payload?: Array<{ payload?: any }> }} props
 */
function ReportChartTooltip({ active, payload }) {
  if (!active || !Array.isArray(payload) || payload.length === 0) {
    return null;
  }
  const row = payload[0]?.payload;
  if (!row) return null;

  return (
    <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--card)] p-3 text-xs text-[var(--foreground)] shadow-lg">
      <p className="font-semibold text-[var(--foreground)]">{row.fullLabel}</p>
      <dl className="mt-2 space-y-1">
        <div className="flex items-center justify-between gap-4">
          <dt className="text-[var(--muted-foreground)]">Doanh thu thuần:</dt>
          <dd className="font-semibold text-[var(--primary)] tabular-nums">
            {formatVnd(row.netRevenueVnd)}
          </dd>
        </div>
        <div className="flex items-center justify-between gap-4">
          <dt className="text-[var(--muted-foreground)]">Doanh thu gộp:</dt>
          <dd className="tabular-nums">{formatVnd(row.grossRevenueVnd)}</dd>
        </div>
        <div className="flex items-center justify-between gap-4">
          <dt className="text-[var(--muted-foreground)]">
            Hoàn tiền (xong / chờ):
          </dt>
          <dd className="tabular-nums">
            {formatVnd(row.completedRefundsVnd)} /{" "}
            {formatVnd(row.pendingRefundsVnd)}
          </dd>
        </div>
        <div className="flex items-center justify-between gap-4">
          <dt className="text-[var(--muted-foreground)]">Số vé đã bán:</dt>
          <dd className="font-medium tabular-nums">
            {row.netTicketsSold.toLocaleString("vi-VN")} vé
          </dd>
        </div>
        <div className="flex items-center justify-between gap-4">
          <dt className="text-[var(--muted-foreground)]">Tỷ lệ lấp đầy:</dt>
          <dd className="font-medium tabular-nums">
            {formatOccupancyPercent(row.occupancyPercent)} (
            {row.bookedPhysicalSeats}/{row.sellablePhysicalSeats} ghế vật lý)
          </dd>
        </div>
      </dl>
    </div>
  );
}

/**
 * Dedicated lazy-loaded Recharts bar chart chunk (`SCR-OPS-07`, `PERF-01`, `UI-04`).
 * Paired with an equivalent accessible data table rendered below on the page.
 *
 * @param {{
 *   items: Array<any>,
 *   groupBy: string,
 *   chartTitle: string,
 * }} props
 */
export default function ReportsBarChart({ items, groupBy, chartTitle }) {
  const plottedItems = items.slice(0, MAX_CHART_BARS);
  const useCompactTopLabel = plottedItems.length > 4;

  const chartData = plottedItems.map((item) => {
    const fullLabel = getItemChartLabel(item, groupBy);
    const occLabel = formatOccupancyPercent(item.occupancyPercent);
    const barTopLabel = useCompactTopLabel
      ? `${formatCompactVndTick(item.netRevenueVnd)} (${occLabel})`
      : `${formatVnd(item.netRevenueVnd)} (${occLabel})`;
    return {
      key: item.key,
      fullLabel,
      barTopLabel,
      netRevenueVnd: item.netRevenueVnd,
      grossRevenueVnd: item.grossRevenueVnd,
      completedRefundsVnd: item.completedRefundsVnd,
      pendingRefundsVnd: item.pendingRefundsVnd,
      netTicketsSold: item.netTicketsSold,
      bookedPhysicalSeats: item.bookedPhysicalSeats,
      sellablePhysicalSeats: item.sellablePhysicalSeats,
      occupancyPercent: item.occupancyPercent,
    };
  });

  const maxRevenue = chartData.reduce(
    (max, item) => Math.max(max, item.netRevenueVnd),
    0,
  );
  const yUnitSummary =
    maxRevenue >= 1_000_000
      ? `Đơn vị trục Y: Triệu đồng (0 – ${formatCompactVndTick(maxRevenue)})`
      : maxRevenue >= 1_000
        ? `Đơn vị trục Y: Nghìn đồng (0 – ${formatCompactVndTick(maxRevenue)})`
        : "Đơn vị trục Y: VND";

  return (
    <div
      role="region"
      aria-label={chartTitle}
      data-testid="reports-recharts-container"
      className="space-y-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--muted-foreground)]">
        {items.length > MAX_CHART_BARS ? (
          <span>
            Biểu đồ hiển thị {MAX_CHART_BARS} mục đầu của trang hiện tại; xem
            đầy đủ {items.length} mục ở bảng bên dưới.
          </span>
        ) : (
          <span />
        )}
        <div className="flex flex-wrap items-center gap-4">
          <span className="inline-flex items-center gap-1.5 font-medium text-[var(--foreground)]">
            <span
              aria-hidden="true"
              className="inline-block h-3 w-3 rounded-xs bg-[var(--primary)]"
            />
            Doanh thu thuần (VND)
          </span>
          <span>{yUnitSummary}</span>
        </div>
      </div>

      <p className="sr-only">
        {chartTitle} hiển thị {chartData.length} mục dữ liệu theo doanh thu
        thuần (VND). Xem bảng số liệu chi tiết bên dưới để tra cứu đầy đủ từng
        chỉ số.
      </p>

      <div className="h-[310px] w-full min-w-0">
        <ResponsiveContainer
          width="100%"
          height={310}
          minWidth={260}
          minHeight={260}
        >
          <BarChart
            data={chartData}
            margin={{ top: 28, right: 16, left: 4, bottom: 26 }}
            barCategoryGap="24%"
          >
            <CartesianGrid
              stroke="#E2E8F0"
              strokeDasharray="3 3"
              vertical={false}
            />
            <XAxis
              dataKey="fullLabel"
              tick={<WrappedAxisTick />}
              tickLine={false}
              axisLine={{ stroke: "#CBD5E1" }}
              interval={0}
              height={46}
            />
            <YAxis
              tickFormatter={formatCompactVndTick}
              tick={{ fill: "#475569", fontSize: 12 }}
              tickLine={false}
              axisLine={false}
              width={54}
            />
            <Tooltip
              cursor={{ fill: "#F1F5F9" }}
              content={<ReportChartTooltip />}
            />
            <Bar
              dataKey="netRevenueVnd"
              name="Doanh thu thuần (VND)"
              radius={[6, 6, 0, 0]}
              maxBarSize={84}
              minPointSize={4}
              isAnimationActive={false}
            >
              {chartData.map((entry) => (
                <Cell
                  key={entry.key}
                  fill={entry.netRevenueVnd > 0 ? "#B91C1C" : "#E2E8F0"}
                />
              ))}
              <LabelList
                dataKey="barTopLabel"
                position="top"
                offset={8}
                style={{ fill: "#0F172A", fontSize: 11, fontWeight: 600 }}
              />
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}
