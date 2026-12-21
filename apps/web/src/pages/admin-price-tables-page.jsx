import { useLastValidPage } from "../features/pricing/editor-consistency.js";
import {
  AlertTriangle,
  CheckCircle2,
  Plus,
  RotateCcw,
  Search,
  SlidersHorizontal,
} from "lucide-react";
import { useMemo, useState } from "react";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router";
import {
  DAY_TYPE_LIST,
  SCREENING_FORMAT_LIST,
  TIME_SLOT_LIST,
} from "@cinema-booking-system/shared/contracts";
import { formatVnd } from "@cinema-booking-system/shared/formatters";
import { Alert } from "../components/ui/alert.jsx";
import { Badge } from "../components/ui/badge.jsx";
import { Button } from "../components/ui/button.jsx";
import { Card } from "../components/ui/card.jsx";
import { PricingTable } from "../features/pricing/pricing-table.jsx";
import { Input } from "../components/ui/input.jsx";
import { Label } from "../components/ui/label.jsx";
import { Select } from "../components/ui/select.jsx";
import {
  DAY_TYPE_LABELS,
  SCREENING_FORMAT_LABELS,
  TIME_SLOT_LABELS,
  describeCriteriaSummary,
  mapPricingApiError,
} from "../features/pricing/helpers.js";
import { PricingPreviewPanel } from "../features/pricing/pricing-preview-panel.jsx";
import {
  useAdminPriceTablesQuery,
  useCinemaClusterOptionsQuery,
} from "../features/pricing/queries.js";

const PAGE_SIZE = 20;

/**
 * SCR-ADM-09 — Ticket price-table list (`/admin/prices`).
 * Aligned with Figma SCR-ADM-09 while preserving all ADM-17 search, criteria filters,
 * priority visibility, conflict banners, non-overlapping 768px tablet table layout, and decoupled showtime preview.
 */
export function AdminPriceTablesPage() {
  const location = useLocation();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const [searchDraft, setSearchDraft] = useState(searchParams.get("q") ?? "");

  const page = Math.max(
    1,
    Number.parseInt(searchParams.get("page") ?? "1", 10) || 1,
  );
  const q = searchParams.get("q") ?? "";
  const active = searchParams.get("active") ?? "";
  const cinemaClusterId = searchParams.get("cinemaClusterId")?.toLowerCase() ?? "";
  const format = searchParams.get("format") ?? "";
  const dayType = searchParams.get("dayType") ?? "";
  const timeSlot = searchParams.get("timeSlot") ?? "";
  const previewShowtimeId = searchParams.get("previewShowtimeId")?.toLowerCase() ?? "";

  const advancedFilterCount = [
    cinemaClusterId,
    format,
    dayType,
    timeSlot,
  ].filter(Boolean).length;
  const [showAdvancedFilters, setShowAdvancedFilters] = useState(
    () => advancedFilterCount > 0,
  );
  const isAdvancedOpen = showAdvancedFilters;

  // Decoupled list query (never passes previewShowtimeId so preview 404 cannot hide table rows).
  const listQueryParams = useMemo(
    () => ({
      page,
      pageSize: PAGE_SIZE,
      q,
      active,
      cinemaClusterId,
      format,
      dayType,
      timeSlot,
    }),
    [page, q, active, cinemaClusterId, format, dayType, timeSlot],
  );

  const clustersQuery = useCinemaClusterOptionsQuery();
  const priceTablesQuery = useAdminPriceTablesQuery(listQueryParams);

  const clusters = useMemo(
    () => clustersQuery.data?.items ?? [],
    [clustersQuery.data],
  );
  const clusterNameById = useMemo(
    () => new Map(clusters.map((cluster) => [cluster.id, cluster.name])),
    [clusters],
  );

  const items = priceTablesQuery.data?.items ?? [];
  useLastValidPage(
    priceTablesQuery,
    page,
    PAGE_SIZE,
    searchParams,
    setSearchParams,
  );
  const totalItems = priceTablesQuery.data?.totalItems ?? 0;

  const hasActiveFilters = Boolean(
    q || active || cinemaClusterId || format || dayType || timeSlot,
  );
  const conflictingItems = items.filter(
    (table) =>
      Array.isArray(table.conflictingTableIds) &&
      table.conflictingTableIds.length > 0,
  );

  const editorLinkState = location.search
    ? { returnSearch: location.search }
    : undefined;

  const updateParams = (updates, resetPage = true) => {
    const next = new URLSearchParams(searchParams);
    for (const [key, value] of Object.entries(updates)) {
      const normalized = typeof value === "string" ? value.trim() : "";
      if (normalized) {
        next.set(key, normalized);
      } else {
        next.delete(key);
      }
    }
    if (resetPage) {
      next.delete("page");
    }
    setSearchParams(next, { replace: true });
  };

  const handleSearchSubmit = (event) => {
    event.preventDefault();
    updateParams({ q: searchDraft });
  };

  const handleResetFilters = () => {
    setSearchDraft("");
    const next = new URLSearchParams();
    if (previewShowtimeId) next.set("previewShowtimeId", previewShowtimeId);
    setSearchParams(next, { replace: true });
  };

  const renderStatusBadge = (row) => {
    const hasConflict = row.conflictingTableIds.length > 0;
    if (!row.active) {
      return <Badge variant="neutral">Ngưng áp dụng</Badge>;
    }
    if (hasConflict) {
      return (
        <Badge variant="warning">
          <AlertTriangle aria-hidden="true" className="h-3.5 w-3.5" />
          Xung đột ({row.conflictingTableIds.length})
        </Badge>
      );
    }
    return (
      <Badge variant="success">
        <CheckCircle2 aria-hidden="true" className="h-3.5 w-3.5" />
        Hợp lệ
      </Badge>
    );
  };

  const columns = [
    {
      key: "name",
      header: "Tên bảng giá / Tiêu chí",
      render: (row) => (
        <div className="min-w-[116px] max-w-[200px] break-words space-y-0.5 lg:min-w-[160px] lg:max-w-[300px]">
          <div className="font-semibold text-[var(--foreground)]">
            {row.name}
          </div>
          <p className="text-xs text-[var(--muted-foreground)]">
            {describeCriteriaSummary(row.criteria, clusterNameById)}
          </p>
        </div>
      ),
    },
    {
      key: "priority",
      header: "Ưu tiên",
      className: "text-center whitespace-nowrap",
      render: (row) => <Badge variant="info">{row.priority}</Badge>,
    },
    {
      key: "regularPriceVnd",
      header: "Ghế Thường",
      className:
        "text-right whitespace-nowrap text-[13px] tabular-nums lg:text-sm",
      render: (row) => formatVnd(row.regularPriceVnd),
    },
    {
      key: "vipPriceVnd",
      header: "Ghế VIP",
      className:
        "text-right whitespace-nowrap text-[13px] tabular-nums lg:text-sm",
      render: (row) => formatVnd(row.vipPriceVnd),
    },
    {
      key: "couplePriceVnd",
      header: "Ghế Đôi",
      className:
        "text-right whitespace-nowrap text-[13px] tabular-nums lg:text-sm",
      render: (row) => formatVnd(row.couplePriceVnd),
    },
    {
      key: "status",
      header: "Trạng thái",
      className: "whitespace-nowrap",
      render: renderStatusBadge,
    },
    {
      key: "actions",
      header: "Thao tác",
      className: "text-right whitespace-nowrap",
      render: (row) => (
        <Link
          to={`/admin/prices/${row.id}/edit`}
          state={editorLinkState}
          className="inline-flex min-h-11 items-center justify-center rounded-lg border border-[var(--border-subtle)] bg-[var(--card)] px-3 py-2 text-sm font-semibold text-[var(--foreground)] transition-colors hover:bg-[var(--muted)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)] lg:px-3.5"
        >
          Sửa
        </Link>
      ),
    },
  ];

  return (
    <section
      aria-labelledby="admin-prices-heading"
      className="mx-auto w-full max-w-[1200px] space-y-5"
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <h1
          id="admin-prices-heading"
          className="min-w-0 flex-1 text-[28px] font-bold leading-tight text-[var(--foreground)] md:text-[32px]"
        >
          Cấu hình bảng giá vé (VND)
        </h1>
        <Link
          to="/admin/prices/new"
          state={editorLinkState}
          className="inline-flex min-h-11 shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-lg bg-[var(--primary)] px-4 py-2.5 text-sm font-semibold text-[var(--primary-foreground)] transition-colors hover:bg-[var(--primary-hover)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]"
        >
          <Plus aria-hidden="true" className="h-4 w-4" />
          Tạo bảng giá
        </Link>
      </div>

      {conflictingItems.length > 0 && (
        <Alert
          variant="warning"
          title="Cảnh báo cấu hình: Xung đột bảng giá cùng độ ưu tiên"
        >
          Có {conflictingItems.length} bảng giá trùng tiêu chí áp dụng với bảng
          giá khác ở cùng độ ưu tiên. Hệ thống sẽ chặn thanh toán nếu giá bị
          xung đột chứ không tự chọn giá thấp nhất. Hãy điều chỉnh độ ưu tiên
          hoặc thu hẹp tiêu chí.
        </Alert>
      )}

      <Card className="space-y-3">
        <form onSubmit={handleSearchSubmit} className="space-y-3">
          <div className="flex flex-wrap items-end gap-3">
            <div className="min-w-[220px] flex-1 space-y-1.5">
              <Label htmlFor="price-search-q">Tìm theo tên bảng giá</Label>
              <div className="flex gap-2">
                <Input
                  id="price-search-q"
                  value={searchDraft}
                  onChange={(event) => setSearchDraft(event.target.value)}
                  placeholder="Tìm bảng giá..."
                  maxLength={100}
                />
                <Button type="submit" variant="outline" size="compact">
                  <Search aria-hidden="true" className="h-4 w-4" />
                  Tìm
                </Button>
              </div>
            </div>

            <div className="w-full space-y-1.5 sm:w-44">
              <Label htmlFor="price-filter-active">Trạng thái</Label>
              <Select
                id="price-filter-active"
                value={active}
                onChange={(event) =>
                  updateParams({ active: event.target.value })
                }
              >
                <option value="">Tất cả trạng thái</option>
                <option value="true">Đang áp dụng</option>
                <option value="false">Ngưng áp dụng</option>
              </Select>
            </div>

            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="compact"
                aria-expanded={isAdvancedOpen}
                onClick={() => setShowAdvancedFilters((prev) => !prev)}
              >
                <SlidersHorizontal aria-hidden="true" className="h-4 w-4" />
                Bộ lọc
                {advancedFilterCount > 0 ? ` (${advancedFilterCount})` : ""}
              </Button>
              {hasActiveFilters && (
                <Button
                  type="button"
                  variant="ghost"
                  size="compact"
                  onClick={handleResetFilters}
                >
                  <RotateCcw aria-hidden="true" className="h-4 w-4" />
                  Xóa bộ lọc
                </Button>
              )}
            </div>
          </div>

          {isAdvancedOpen && (
            <div className="grid gap-3 border-t border-[var(--border-subtle)] pt-3 sm:grid-cols-2 lg:grid-cols-4">
              <div className="space-y-1.5">
                <Label htmlFor="price-filter-cluster">Cụm rạp</Label>
                <Select
                  id="price-filter-cluster"
                  value={cinemaClusterId}
                  disabled={clusters.length === 0 && !cinemaClusterId}
                  onChange={(event) =>
                    updateParams({ cinemaClusterId: event.target.value })
                  }
                >
                  <option value="">Tất cả cụm rạp</option>
                  {clusters.map((cluster) => (
                    <option key={cluster.id} value={cluster.id}>
                      {cluster.name}
                    </option>
                  ))}
                </Select>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="price-filter-format">Định dạng</Label>
                <Select
                  id="price-filter-format"
                  value={format}
                  onChange={(event) =>
                    updateParams({ format: event.target.value })
                  }
                >
                  <option value="">Tất cả định dạng</option>
                  {SCREENING_FORMAT_LIST.map((item) => (
                    <option key={item} value={item}>
                      {SCREENING_FORMAT_LABELS[item]}
                    </option>
                  ))}
                </Select>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="price-filter-day-type">Loại ngày</Label>
                <Select
                  id="price-filter-day-type"
                  value={dayType}
                  onChange={(event) =>
                    updateParams({ dayType: event.target.value })
                  }
                >
                  <option value="">Tất cả loại ngày</option>
                  {DAY_TYPE_LIST.map((item) => (
                    <option key={item} value={item}>
                      {DAY_TYPE_LABELS[item]}
                    </option>
                  ))}
                </Select>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="price-filter-time-slot">Khung giờ</Label>
                <Select
                  id="price-filter-time-slot"
                  value={timeSlot}
                  onChange={(event) =>
                    updateParams({ timeSlot: event.target.value })
                  }
                >
                  <option value="">Tất cả khung giờ</option>
                  {TIME_SLOT_LIST.map((item) => (
                    <option key={item} value={item}>
                      {TIME_SLOT_LABELS[item]}
                    </option>
                  ))}
                </Select>
              </div>
            </div>
          )}
        </form>
      </Card>

      <PricingTable
        caption="Danh sách bảng giá vé"
        columns={columns}
        items={items}
        getRowKey={(row) => row.id}
        renderMobileCard={(row) => (
          <div className="space-y-3">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0 space-y-1">
                <div className="font-semibold text-[var(--foreground)]">
                  {row.name}
                </div>
                <p className="text-xs text-[var(--muted-foreground)]">
                  {describeCriteriaSummary(row.criteria, clusterNameById)}
                </p>
              </div>
              <div className="shrink-0">{renderStatusBadge(row)}</div>
            </div>

            <div className="flex items-center gap-2 text-xs text-[var(--muted-foreground)]">
              <span>Độ ưu tiên</span>
              <Badge variant="info">{row.priority}</Badge>
            </div>

            <dl className="space-y-1.5 rounded-lg bg-[var(--muted)]/50 px-3 py-2 text-sm">
              <div className="flex items-center justify-between gap-2">
                <dt className="text-[var(--muted-foreground)]">Ghế Thường</dt>
                <dd className="font-medium tabular-nums text-[var(--foreground)]">
                  {formatVnd(row.regularPriceVnd)}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt className="text-[var(--muted-foreground)]">Ghế VIP</dt>
                <dd className="font-medium tabular-nums text-[var(--foreground)]">
                  {formatVnd(row.vipPriceVnd)}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt className="text-[var(--muted-foreground)]">Ghế Đôi</dt>
                <dd className="font-medium tabular-nums text-[var(--foreground)]">
                  {formatVnd(row.couplePriceVnd)}
                </dd>
              </div>
            </dl>

            <Link
              to={`/admin/prices/${row.id}/edit`}
              state={editorLinkState}
              className="inline-flex min-h-11 w-full items-center justify-center rounded-lg border border-[var(--border-subtle)] bg-[var(--card)] px-3.5 py-2 text-sm font-semibold text-[var(--foreground)] transition-colors hover:bg-[var(--muted)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]"
            >
              Sửa
            </Link>
          </div>
        )}
        isLoading={priceTablesQuery.isLoading}
        isFetching={priceTablesQuery.isFetching && !priceTablesQuery.isLoading}
        isError={Boolean(priceTablesQuery.error)}
        errorMessage={
          priceTablesQuery.error
            ? mapPricingApiError(priceTablesQuery.error).message
            : undefined
        }
        onRetry={() => {
          void priceTablesQuery.refetch();
        }}
        hasActiveFilters={hasActiveFilters}
        emptyTitle="Chưa có bảng giá nào được cấu hình"
        emptyDescription="Tạo bảng giá tiêu chuẩn để các suất chiếu có thể mở bán và tính tiền vé."
        noMatchTitle="Không tìm thấy bảng giá phù hợp bộ lọc"
        noMatchDescription="Hãy thử điều chỉnh hoặc xóa bộ lọc để xem toàn bộ danh sách bảng giá."
        onClearFilters={handleResetFilters}
        emptyActionLabel="Tạo bảng giá đầu tiên"
        onEmptyAction={() =>
          void navigate("/admin/prices/new", { state: editorLinkState })
        }
        page={page}
        pageSize={PAGE_SIZE}
        totalItems={totalItems}
        itemLabel="bảng giá"
        onPageChange={(nextPage) =>
          updateParams({ page: String(nextPage) }, false)
        }
      />

      <PricingPreviewPanel
        selectedShowtimeId={previewShowtimeId}
        onSelectShowtimeId={(nextId) =>
          updateParams({ previewShowtimeId: nextId }, false)
        }
        returnSearch={location.search}
      />
    </section>
  );
}
