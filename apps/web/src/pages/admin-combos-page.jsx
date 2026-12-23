import { useLastValidPage } from "../features/pricing/editor-consistency.js";
import { CheckCircle2, Plus, RotateCcw, Search } from "lucide-react";
import { useMemo, useState } from "react";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router";
import { CATALOG_STATUSES } from "@cinema-booking-system/shared/contracts";
import { formatVnd } from "@cinema-booking-system/shared/formatters";
import { Badge } from "../components/ui/badge.jsx";
import { Button } from "../components/ui/button.jsx";
import { Card } from "../components/ui/card.jsx";
import { Input } from "../components/ui/input.jsx";
import { Label } from "../components/ui/label.jsx";
import { Select } from "../components/ui/select.jsx";
import { mapPricingApiError } from "../features/pricing/helpers.js";
import { PricingTable } from "../features/pricing/pricing-table.jsx";
import { useAdminCombosQuery } from "../features/pricing/queries.js";

const PAGE_SIZE = 20;

/**
 * SCR-ADM-11 — Concession combo list (`/admin/combos`).
 * Aligned with Figma SCR-ADM-11 and `doc/screen-specification.md`: displays VND combo
 * prices, descriptions, active/archived badges, search, status filter, pagination,
 * preserved list context, and create/edit navigation to `SCR-ADM-12` (archive/restore
 * lives exclusively on `SCR-ADM-12`, with zero hard-delete controls per `BR-106`/`BR-108`).
 */
export function AdminCombosPage() {
  const location = useLocation();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const [searchDraft, setSearchDraft] = useState(searchParams.get("q") ?? "");

  const page = Math.max(
    1,
    Number.parseInt(searchParams.get("page") ?? "1", 10) || 1,
  );
  const q = searchParams.get("q") ?? "";
  const status = searchParams.get("status") ?? "";

  const queryParams = useMemo(
    () => ({
      page,
      pageSize: PAGE_SIZE,
      q,
      status,
    }),
    [page, q, status],
  );

  const combosQuery = useAdminCombosQuery(queryParams);

  const items = combosQuery.data?.items ?? [];
  useLastValidPage(combosQuery, page, PAGE_SIZE, searchParams, setSearchParams);
  const totalItems = combosQuery.data?.totalItems ?? 0;
  const hasActiveFilters = Boolean(q || status);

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
    setSearchParams(new URLSearchParams(), { replace: true });
  };

  const renderStatusBadge = (row) => (
    <Badge
      variant={row.status === CATALOG_STATUSES.ACTIVE ? "success" : "neutral"}
    >
      {row.status === CATALOG_STATUSES.ACTIVE && (
        <CheckCircle2 aria-hidden="true" className="h-3.5 w-3.5" />
      )}
      {row.status === CATALOG_STATUSES.ACTIVE ? "Đang áp dụng" : "Đã lưu trữ"}
    </Badge>
  );

  const renderEditLink = (row, { fullWidth = false } = {}) => (
    <Link
      to={`/admin/combos/${row.id}/edit`}
      state={editorLinkState}
      className={
        fullWidth
          ? "inline-flex min-h-11 w-full items-center justify-center rounded-lg border border-[var(--border-subtle)] bg-[var(--card)] px-3.5 py-2 text-sm font-semibold text-[var(--foreground)] transition-colors hover:bg-[var(--muted)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]"
          : "inline-flex min-h-11 items-center justify-center rounded-lg border border-[var(--border-subtle)] bg-[var(--card)] px-3.5 py-2 text-sm font-semibold text-[var(--foreground)] transition-colors hover:bg-[var(--muted)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]"
      }
    >
      Sửa
    </Link>
  );

  const columns = [
    {
      key: "name",
      header: "Tên combo",
      render: (row) => (
        <div className="min-w-[140px] max-w-[240px] break-words space-y-0.5 lg:max-w-[380px]">
          <div className="font-semibold text-[var(--foreground)]">
            {row.name}
          </div>
          {row.description && (
            <p className="text-xs text-[var(--muted-foreground)]">
              {row.description}
            </p>
          )}
        </div>
      ),
    },
    {
      key: "unitPriceVnd",
      header: "Đơn giá (VND)",
      className: "text-right whitespace-nowrap tabular-nums font-semibold",
      render: (row) => formatVnd(row.unitPriceVnd),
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
      render: (row) => renderEditLink(row),
    },
  ];

  return (
    <section
      aria-labelledby="admin-combos-heading"
      className="mx-auto w-full max-w-[1200px] space-y-5"
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <h1
          id="admin-combos-heading"
          className="min-w-0 flex-1 text-[28px] font-bold leading-tight text-[var(--foreground)] md:text-[32px]"
        >
          Quản lý combo bắp nước
        </h1>
        <Link
          to="/admin/combos/new"
          state={editorLinkState}
          className="inline-flex min-h-11 shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-lg bg-[var(--primary)] px-4 py-2.5 text-sm font-semibold text-[var(--primary-foreground)] transition-colors hover:bg-[var(--primary-hover)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]"
        >
          <Plus aria-hidden="true" className="h-4 w-4" />
          Tạo combo
        </Link>
      </div>

      <Card>
        <form
          onSubmit={handleSearchSubmit}
          className="flex flex-wrap items-end gap-3"
        >
          <div className="min-w-[220px] flex-1 space-y-1.5">
            <Label htmlFor="combo-search-q">Tìm kiếm combo</Label>
            <div className="flex gap-2">
              <Input
                id="combo-search-q"
                value={searchDraft}
                onChange={(event) => setSearchDraft(event.target.value)}
                placeholder="Tìm tên combo..."
                maxLength={100}
              />
              <Button type="submit" variant="outline" size="compact">
                <Search aria-hidden="true" className="h-4 w-4" />
                Tìm
              </Button>
            </div>
          </div>

          <div className="w-full space-y-1.5 sm:w-48">
            <Label htmlFor="combo-filter-status">Trạng thái</Label>
            <Select
              id="combo-filter-status"
              value={status}
              onChange={(event) => updateParams({ status: event.target.value })}
            >
              <option value="">Tất cả trạng thái</option>
              <option value={CATALOG_STATUSES.ACTIVE}>Đang áp dụng</option>
              <option value={CATALOG_STATUSES.ARCHIVED}>Đã lưu trữ</option>
            </Select>
          </div>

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
        </form>
      </Card>

      <PricingTable
        caption="Danh sách combo bắp nước"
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
                {row.description && (
                  <p className="text-xs text-[var(--muted-foreground)]">
                    {row.description}
                  </p>
                )}
              </div>
              <div className="shrink-0">{renderStatusBadge(row)}</div>
            </div>

            <div className="flex items-center justify-between gap-2 rounded-lg bg-[var(--muted)]/50 px-3 py-2 text-sm">
              <span className="text-[var(--muted-foreground)]">Đơn giá</span>
              <span className="font-semibold tabular-nums text-[var(--foreground)]">
                {formatVnd(row.unitPriceVnd)}
              </span>
            </div>

            {renderEditLink(row, { fullWidth: true })}
          </div>
        )}
        isLoading={combosQuery.isLoading}
        isFetching={combosQuery.isFetching && !combosQuery.isLoading}
        isError={Boolean(combosQuery.error)}
        errorMessage={
          combosQuery.error
            ? mapPricingApiError(combosQuery.error).message
            : undefined
        }
        onRetry={() => void combosQuery.refetch()}
        hasActiveFilters={hasActiveFilters}
        emptyTitle="Chưa có combo nào được cấu hình"
        emptyDescription="Tạo combo bắp nước đầu tiên để khách có thể tùy chọn khi đặt vé."
        noMatchTitle="Không tìm thấy combo phù hợp bộ lọc"
        noMatchDescription="Thử thay đổi từ khóa tìm kiếm hoặc chọn trạng thái khác."
        onClearFilters={handleResetFilters}
        emptyActionLabel="Tạo combo đầu tiên"
        onEmptyAction={() =>
          void navigate("/admin/combos/new", { state: editorLinkState })
        }
        page={page}
        pageSize={PAGE_SIZE}
        totalItems={totalItems}
        itemLabel="combo"
        onPageChange={(nextPage) =>
          updateParams({ page: String(nextPage) }, false)
        }
      />
    </section>
  );
}
