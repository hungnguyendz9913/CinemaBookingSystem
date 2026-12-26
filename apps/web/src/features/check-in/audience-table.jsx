import { Badge } from "../../components/ui/badge.jsx";
import { Card } from "../../components/ui/card.jsx";
import { DataTable } from "../../components/ui/data-table.jsx";
import { Input } from "../../components/ui/input.jsx";
import { Label } from "../../components/ui/label.jsx";
import { Select } from "../../components/ui/select.jsx";
import { formatBusinessTime } from "../showtimes/data.js";
import {
  formatTicketSeatPresentation,
  getTicketStatusMeta,
} from "../tickets/ticket-formatters.js";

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
        return (
          <div className="space-y-0.5">
            <div className="font-semibold text-[var(--foreground)]">
              {seat.seatLabelText || "—"}
            </div>
            <div className="text-xs text-[var(--muted-foreground)]">
              {seat.seatTypeNote}
            </div>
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
        return <Badge variant={meta.variant}>{meta.label}</Badge>;
      },
    },
    {
      key: "checkedIn",
      header: "Soát vé",
      render: (item) =>
        item.checkedInAt ? (
          <div className="space-y-0.5 text-xs">
            <div className="font-medium text-[var(--foreground)]">
              {formatBusinessTime(item.checkedInAt)}
            </div>
            <div className="text-[var(--muted-foreground)]">
              {item.checkedInBy?.fullName ?? "Nhân viên rạp"}
            </div>
          </div>
        ) : (
          <span className="text-xs text-[var(--muted-foreground)]">
            Chưa soát
          </span>
        ),
    },
  ];

  return (
    <Card className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-lg font-bold text-[var(--foreground)]">
            Danh sách khán giả theo vé
          </h2>
          <p className="text-xs text-[var(--muted-foreground)]">
            Thông tin liên hệ được che một phần để bảo mật. Ghế đôi hiển thị trên 1 dòng.
          </p>
        </div>
        <Badge variant="neutral">Tổng số vé: {totalItems}</Badge>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-12">
        <div className="space-y-1.5 sm:col-span-5">
          <Label htmlFor="audience-status-filter">Trạng thái vé</Label>
          <Select
            id="audience-status-filter"
            value={filters.status}
            onChange={(event) => onStatusChange(event.target.value)}
          >
            <option value="">Tất cả trạng thái</option>
            <option value="valid">Hợp lệ</option>
            <option value="checked_in">Đã soát vé</option>
            <option value="cancelled">Đã hủy</option>
          </Select>
        </div>

        <div className="space-y-1.5 sm:col-span-7">
          <Label htmlFor="audience-search-input">Tìm ghế hoặc khán giả</Label>
          <Input
            id="audience-search-input"
            type="search"
            value={filters.q}
            onChange={(event) => onSearchChange(event.target.value)}
            placeholder="Tìm theo mã ghế (vd: D2), tên hoặc email đã che…"
          />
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
