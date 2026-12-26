import { X } from "lucide-react";
import { Badge } from "../../components/ui/badge.jsx";
import { Button } from "../../components/ui/button.jsx";
import { Card } from "../../components/ui/card.jsx";
import { DataTable } from "../../components/ui/data-table.jsx";
import { Input } from "../../components/ui/input.jsx";
import { Label } from "../../components/ui/label.jsx";
import { formatBusinessTime } from "../showtimes/data.js";
import {
  formatTicketSeatPresentation,
  getTicketStatusMeta,
} from "../tickets/ticket-formatters.js";

const STATUS_FILTER_OPTIONS = [
  { value: "", label: "Tất cả" },
  { value: "valid", label: "Hợp lệ" },
  { value: "checked_in", label: "Đã soát vé" },
  { value: "cancelled", label: "Đã hủy" },
];

/**
 * Paginated, privacy-restricted showtime audience list (`OPS-10`, `DEC-07`).
 * Displays Couple tickets as one row and masks all personal contact details.
 * @param {{
 *   audienceQuery: import("@tanstack/react-query").UseQueryResult<any, unknown>,
 *   filters: { page: number, pageSize: number, status: string, q: string },
 *   onStatusChange: (status: string) => void,
 *   onSearchChange: (q: string) => void,
 *   onPageChange: (page: number) => void,
 *   onClearFilters: () => void,
 * }} props
 */
export function AudienceTable({
  audienceQuery,
  filters,
  onStatusChange,
  onSearchChange,
  onPageChange,
  onClearFilters,
}) {
  const data = audienceQuery.data;
  const items = data?.items ?? [];
  const totalItems = data?.totalItems ?? 0;
  const hasActiveFilters = Boolean(filters.status || filters.q.trim());

  const columns = [
    {
      key: "seat",
      header: "Ghế",
      render: (item) => {
        const seat = formatTicketSeatPresentation(item);
        const showSeatNote =
          item.seatType === "couple" || item.seatType === "vip";
        return (
          <div className="space-y-0.5">
            <div className="whitespace-nowrap font-semibold text-[var(--foreground)]">
              {seat.seatLabelText || "—"}
            </div>
            {showSeatNote && (
              <div className="text-xs text-[var(--muted-foreground)]">
                {seat.seatTypeNote}
              </div>
            )}
          </div>
        );
      },
    },
    {
      key: "guest",
      header: "Khán giả",
      render: (item) => (
        <div className="space-y-0.5">
          <div className="font-medium text-[var(--foreground)]">
            {item.maskedName}
          </div>
          <div className="text-xs text-[var(--muted-foreground)]">
            {item.maskedEmail}
          </div>
        </div>
      ),
    },
    {
      key: "status",
      header: "Trạng thái",
      render: (item) => {
        const meta = getTicketStatusMeta(item.status);
        return (
          <Badge variant={meta.variant} className="whitespace-nowrap">
            {meta.label}
          </Badge>
        );
      },
    },
    {
      key: "checkedIn",
      header: "Soát vé",
      render: (item) =>
        item.checkedInAt ? (
          <div className="space-y-0.5 text-xs">
            <div className="whitespace-nowrap font-medium text-[var(--foreground)]">
              {formatBusinessTime(item.checkedInAt)}
            </div>
            <div className="text-[var(--muted-foreground)]">
              {item.checkedInBy?.fullName ?? "Nhân viên rạp"}
            </div>
          </div>
        ) : (
          <span className="text-xs text-[var(--muted-foreground)]">—</span>
        ),
    },
  ];

  return (
    <Card className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-bold text-[var(--foreground)]">
          Danh sách khán giả theo vé
        </h2>
        <Badge variant="neutral">
          {hasActiveFilters
            ? `Kết quả: ${totalItems} vé`
            : `Tổng ${totalItems} vé`}
        </Badge>
      </div>

      <div className="space-y-3">
        <div className="space-y-1.5">
          <span
            id="audience-status-filter-label"
            className="block text-sm font-semibold text-[var(--foreground)]"
          >
            Trạng thái vé
          </span>
          <div
            role="group"
            aria-labelledby="audience-status-filter-label"
            className="flex flex-wrap gap-1.5"
          >
            {STATUS_FILTER_OPTIONS.map((option) => {
              const active = filters.status === option.value;
              return (
                <Button
                  key={option.value || "all"}
                  type="button"
                  size="compact"
                  variant={active ? "primary" : "outline"}
                  aria-pressed={active}
                  onClick={() => onStatusChange(option.value)}
                >
                  {option.label}
                </Button>
              );
            })}
          </div>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="audience-search-input">Tìm ghế hoặc khán giả</Label>
          <div className="relative">
            <Input
              id="audience-search-input"
              type="search"
              className={filters.q ? "pr-11" : undefined}
              value={filters.q}
              onChange={(event) => onSearchChange(event.target.value)}
              placeholder="Tìm theo mã ghế (vd: D2), tên hoặc email đã che…"
            />
            {filters.q && (
              <button
                type="button"
                aria-label="Xóa từ khóa tìm kiếm"
                onClick={() => onSearchChange("")}
                className="absolute inset-y-0 right-1 flex min-w-9 items-center justify-center rounded-md text-[var(--muted-foreground)] hover:text-[var(--foreground)] focus-visible:outline-2 focus-visible:outline-[var(--ring)]"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            )}
          </div>
        </div>
      </div>

      <DataTable
        caption="Danh sách vé khán giả của suất chiếu"
        columns={columns}
        items={items}
        getRowKey={(item) => item.ticketId}
        itemLabel="vé"
        isLoading={audienceQuery.isLoading}
        isFetching={audienceQuery.isFetching && !audienceQuery.isLoading}
        isError={audienceQuery.isError}
        errorMessage="Không thể tải danh sách khán giả. Vui lòng thử lại."
        onRetry={() => void audienceQuery.refetch()}
        hasActiveFilters={hasActiveFilters}
        emptyTitle="Chưa có vé nào được phát hành"
        emptyDescription="Danh sách vé đã xuất cho suất chiếu này sẽ hiển thị tại đây."
        noMatchTitle="Không tìm thấy vé phù hợp"
        noMatchDescription="Thử thay đổi bộ lọc trạng thái hoặc từ khóa tìm kiếm."
        onClearFilters={onClearFilters}
        page={data?.page ?? filters.page}
        pageSize={data?.pageSize ?? filters.pageSize}
        totalItems={totalItems}
        onPageChange={onPageChange}
      />
    </Card>
  );
}
