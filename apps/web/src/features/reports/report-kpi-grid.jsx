import { formatOccupancyPercent } from "@cinema-booking-system/shared/domain";
import { formatVnd } from "@cinema-booking-system/shared/formatters";
import { Armchair, Banknote, Ticket } from "lucide-react";
import { cn } from "../../lib/cn.js";

/**
 * Primary hero KPI card matching Figma `10-19746` / `10-22308`.
 * @param {{
 *   label: string,
 *   value: string,
 *   caption: string,
 *   testId: string,
 *   icon: import("react").ReactNode,
 *   emphasizePrimary?: boolean,
 *   highlightIcon?: boolean,
 *   tabularCaption?: boolean,
 * }} props
 */
function PrimaryKpiCard({
  label,
  value,
  caption,
  testId,
  icon,
  emphasizePrimary = false,
  highlightIcon = false,
  tabularCaption = false,
}) {
  return (
    <article className="rounded-xl border border-[var(--border-subtle)] bg-[var(--card)] p-5 shadow-xs">
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm font-medium text-[var(--muted-foreground)]">
          {label}
        </span>
        <span
          aria-hidden="true"
          className={cn(
            "flex h-8 w-8 items-center justify-center rounded-lg",
            highlightIcon
              ? "bg-red-50 text-[var(--primary)]"
              : "bg-[var(--muted)] text-[var(--muted-foreground)]",
          )}
        >
          {icon}
        </span>
      </div>
      <p
        data-testid={testId}
        className={cn(
          "mt-2 text-2xl font-bold tracking-tight tabular-nums md:text-[26px]",
          emphasizePrimary
            ? "text-[var(--primary)]"
            : "text-[var(--foreground)]",
        )}
      >
        {value}
      </p>
      <p
        className={cn(
          "mt-1 text-xs text-[var(--muted-foreground)]",
          tabularCaption && "tabular-nums",
        )}
      >
        {caption}
      </p>
    </article>
  );
}

/**
 * Secondary `DEC-08` / `BR-95` financial breakdown card.
 * @param {{
 *   label: string,
 *   value: string,
 *   caption: string,
 *   testId: string,
 *   tone?: "default" | "pending",
 * }} props
 */
function SecondaryKpiCard({
  label,
  value,
  caption,
  testId,
  tone = "default",
}) {
  return (
    <article className="rounded-xl border border-[var(--border-subtle)] bg-[var(--card)] px-4 py-3">
      <p className="text-xs font-medium text-[var(--muted-foreground)]">
        {label}
      </p>
      <p
        data-testid={testId}
        className={cn(
          "mt-1 text-lg font-bold tabular-nums",
          tone === "pending" ? "text-[#92400E]" : "text-[var(--foreground)]",
        )}
      >
        {value}
      </p>
      <p className="text-xs text-[var(--muted-foreground)]">{caption}</p>
    </article>
  );
}

/**
 * Renders the 6 approved `BR-94`–`BR-97` / `DEC-08` KPI cards (3 primary hero cards +
 * 3 secondary gross/refund breakdown cards).
 *
 * @param {{
 *   isAllClusters: boolean,
 *   totals: {
 *     showtimeCount: number,
 *     grossRevenueVnd: number,
 *     completedRefundsVnd: number,
 *     pendingRefundsVnd: number,
 *     netRevenueVnd: number,
 *     netTicketsSold: number,
 *     bookedPhysicalSeats: number,
 *     sellablePhysicalSeats: number,
 *     occupancyPercent: number | null,
 *   },
 * }} props
 */
export function ReportKpiGrid({ isAllClusters, totals }) {
  const occupancyCaption =
    totals.sellablePhysicalSeats === 0
      ? "Chưa có sức chứa ghế vật lý trong kỳ"
      : `${totals.bookedPhysicalSeats.toLocaleString("vi-VN")} / ${totals.sellablePhysicalSeats.toLocaleString("vi-VN")} ghế vật lý (1 ghế đôi = 2 ghế)`;

  return (
    <>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <PrimaryKpiCard
          label={
            isAllClusters ? "Doanh thu thuần toàn hệ thống" : "Doanh thu thuần"
          }
          value={formatVnd(totals.netRevenueVnd)}
          caption={`Trên ${totals.showtimeCount.toLocaleString("vi-VN")} suất chiếu đủ điều kiện`}
          testId="kpi-net-revenue-value"
          icon={<Banknote className="h-4 w-4" />}
          highlightIcon
          emphasizePrimary={totals.netRevenueVnd > 0}
        />
        <PrimaryKpiCard
          label={isAllClusters ? "Tổng số vé đã bán" : "Số vé đã bán"}
          value={`${totals.netTicketsSold.toLocaleString("vi-VN")} vé`}
          caption="Vé hợp lệ & đã soát (1 ghế đôi = 1 vé)"
          testId="kpi-net-tickets-value"
          icon={<Ticket className="h-4 w-4" />}
        />
        <PrimaryKpiCard
          label={isAllClusters ? "Tỷ lệ lấp đầy trung bình" : "Tỷ lệ lấp đầy"}
          value={formatOccupancyPercent(totals.occupancyPercent)}
          caption={occupancyCaption}
          testId="kpi-occupancy-value"
          icon={<Armchair className="h-4 w-4" />}
          tabularCaption
        />
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <SecondaryKpiCard
          label="Doanh thu gộp"
          value={formatVnd(totals.grossRevenueVnd)}
          caption="Tổng giá trị đơn đã xác nhận (vé + combo)"
          testId="kpi-gross-revenue-value"
        />
        <SecondaryKpiCard
          label="Hoàn tiền đã hoàn tất"
          value={formatVnd(totals.completedRefundsVnd)}
          caption="Đã khấu trừ khỏi doanh thu thuần"
          testId="kpi-completed-refunds-value"
        />
        <SecondaryKpiCard
          label="Hoàn tiền chờ xử lý"
          value={formatVnd(totals.pendingRefundsVnd)}
          caption="Đơn hủy chờ xác nhận hoàn tiền (chưa trừ)"
          testId="kpi-pending-refunds-value"
          tone="pending"
        />
      </div>
    </>
  );
}
