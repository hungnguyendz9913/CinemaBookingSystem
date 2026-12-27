import { REPORT_GROUP_BY } from "@cinema-booking-system/shared/contracts";
import { formatOccupancyPercent } from "@cinema-booking-system/shared/domain";
import {
  formatDateVn,
  formatVnd,
} from "@cinema-booking-system/shared/formatters";
import { Badge } from "../../components/ui/badge.jsx";
import { Pagination } from "../../components/ui/pagination.jsx";

/**
 * Equivalent accessible paginated breakdown table (`UI-04`, Figma `10-19746` & `10-22308`).
 *
 * @param {{
 *   isAdmin: boolean,
 *   groupBy: string,
 *   itemLabel: string,
 *   captionContext: string,
 *   breakdown: {
 *     items: Array<any>,
 *     page: number,
 *     pageSize: number,
 *     totalItems: number,
 *   },
 *   disabled?: boolean,
 *   onPageChange: (nextPage: number) => void,
 * }} props
 */
export function ReportBreakdownTable({
  isAdmin,
  groupBy,
  itemLabel,
  captionContext,
  breakdown,
  disabled = false,
  onPageChange,
}) {
  return (
    <div className="overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--card)] shadow-xs">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] px-5 py-4">
        <h2 className="text-base font-bold text-[var(--foreground)]">
          {isAdmin
            ? "Bảng số liệu chi tiết toàn hệ thống"
            : "Bảng số liệu chi tiết"}
        </h2>
        <span className="text-xs font-medium text-[var(--muted-foreground)]">
          {isAdmin
            ? `${breakdown.totalItems.toLocaleString("vi-VN")} ${itemLabel} • Đơn vị: VND`
            : "Đơn vị: VND"}
        </span>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full min-w-[680px] border-collapse text-left text-sm">
          <caption className="sr-only">
            Bảng số liệu chi tiết báo cáo thống kê ({captionContext})
          </caption>
          <thead>
            <tr className="border-b border-[var(--border-subtle)] bg-[var(--muted)]/60 text-xs font-semibold text-[var(--muted-foreground)]">
              {groupBy === REPORT_GROUP_BY.CINEMA_MOVIE && (
                <>
                  <th scope="col" className="px-5 py-3">
                    Cụm rạp
                  </th>
                  <th scope="col" className="px-4 py-3">
                    Phim
                  </th>
                </>
              )}
              {groupBy === REPORT_GROUP_BY.MOVIE && (
                <th scope="col" className="px-5 py-3">
                  Phim
                </th>
              )}
              {groupBy === REPORT_GROUP_BY.CINEMA && (
                <th scope="col" className="px-5 py-3">
                  Cụm rạp
                </th>
              )}
              {groupBy === REPORT_GROUP_BY.DATE && (
                <th scope="col" className="px-5 py-3">
                  Ngày chiếu
                </th>
              )}
              <th scope="col" className="px-4 py-3 text-right">
                Suất chiếu
              </th>
              <th scope="col" className="px-4 py-3 text-right">
                Số vé bán
              </th>
              <th scope="col" className="px-4 py-3 text-right">
                Doanh thu gộp
              </th>
              <th scope="col" className="px-4 py-3 text-right">
                Hoàn tiền (xong / chờ)
              </th>
              <th scope="col" className="px-4 py-3 text-right">
                Doanh thu thuần (VND)
              </th>
              <th scope="col" className="px-5 py-3 text-right">
                Tỷ lệ lấp đầy
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--border-subtle)]">
            {breakdown.items.map((item) => (
              <tr
                key={item.key}
                className="transition-colors hover:bg-[var(--muted)]/40"
              >
                {groupBy === REPORT_GROUP_BY.CINEMA_MOVIE && (
                  <>
                    <td className="px-5 py-3.5 font-medium text-[var(--foreground)]">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span>{item.cinema?.name ?? "—"}</span>
                        {item.cinema?.status === "archived" && (
                          <Badge variant="neutral">Đã lưu trữ</Badge>
                        )}
                      </div>
                    </td>
                    <td className="px-4 py-3.5 font-medium text-[var(--foreground)]">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span>{item.movie?.title ?? "—"}</span>
                        {item.movie?.status === "archived" && (
                          <Badge variant="neutral">Đã lưu trữ</Badge>
                        )}
                      </div>
                    </td>
                  </>
                )}
                {groupBy === REPORT_GROUP_BY.MOVIE && (
                  <td className="px-5 py-3.5 font-semibold text-[var(--foreground)]">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span>{item.movie?.title ?? item.label}</span>
                      {item.movie?.status === "archived" && (
                        <Badge variant="neutral">Đã lưu trữ</Badge>
                      )}
                    </div>
                  </td>
                )}
                {groupBy === REPORT_GROUP_BY.CINEMA && (
                  <td className="px-5 py-3.5 font-semibold text-[var(--foreground)]">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span>{item.cinema?.name ?? item.label}</span>
                      {item.cinema?.status === "archived" && (
                        <Badge variant="neutral">Đã lưu trữ</Badge>
                      )}
                    </div>
                  </td>
                )}
                {groupBy === REPORT_GROUP_BY.DATE && (
                  <td className="px-5 py-3.5 font-semibold text-[var(--foreground)] tabular-nums">
                    {item.date ? formatDateVn(item.date) : item.label}
                  </td>
                )}

                <td className="px-4 py-3.5 text-right text-[var(--muted-foreground)] tabular-nums">
                  {item.showtimeCount.toLocaleString("vi-VN")}
                </td>
                <td className="px-4 py-3.5 text-right font-medium text-[var(--foreground)] tabular-nums">
                  {item.netTicketsSold.toLocaleString("vi-VN")}
                </td>
                <td className="px-4 py-3.5 text-right text-[var(--muted-foreground)] tabular-nums">
                  {formatVnd(item.grossRevenueVnd)}
                </td>
                <td className="px-4 py-3.5 text-right text-xs text-[var(--muted-foreground)] tabular-nums">
                  <div>{formatVnd(item.completedRefundsVnd)}</div>
                  {item.pendingRefundsVnd > 0 && (
                    <div className="text-[#92400E]">
                      Chờ: {formatVnd(item.pendingRefundsVnd)}
                    </div>
                  )}
                </td>
                <td className="px-4 py-3.5 text-right font-bold text-[var(--foreground)] tabular-nums">
                  {formatVnd(item.netRevenueVnd)}
                </td>
                <td className="px-5 py-3.5 text-right tabular-nums">
                  <div className="font-semibold text-[var(--foreground)]">
                    {formatOccupancyPercent(item.occupancyPercent)}
                  </div>
                  <div className="text-xs text-[var(--muted-foreground)]">
                    {item.bookedPhysicalSeats.toLocaleString("vi-VN")}/
                    {item.sellablePhysicalSeats.toLocaleString("vi-VN")} ghế
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <Pagination
        page={breakdown.page}
        pageSize={breakdown.pageSize}
        totalItems={breakdown.totalItems}
        itemCount={breakdown.items.length}
        itemLabel={itemLabel}
        onPageChange={onPageChange}
        disabled={disabled}
      />
    </div>
  );
}
