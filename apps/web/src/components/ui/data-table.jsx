import { Alert } from "./alert.jsx";
import { Button } from "./button.jsx";
import { EmptyState } from "./empty-state.jsx";
import { Pagination } from "./pagination.jsx";
import { Skeleton } from "./skeleton.jsx";

/**
 * Reusable DataTable handling loading, error-retry (`COMMON-05`), initial-empty vs
 * filtered no-match (`COMMON-04`), refreshing cue (`COMMON-03`), and pagination (`QA-03`).
 *
 * @template T
 * @param {{
 *   columns: Array<{ key: string, header: string, className?: string, render: (item: T, index: number) => import("react").ReactNode }>,
 *   items: T[],
 *   getRowKey: (item: T) => string,
 *   caption: string,
 *   isLoading?: boolean,
 *   isFetching?: boolean,
 *   isError?: boolean,
 *   errorMessage?: string,
 *   onRetry?: () => void,
 *   hasActiveFilters?: boolean,
 *   emptyTitle?: string,
 *   emptyDescription?: string,
 *   noMatchTitle?: string,
 *   noMatchDescription?: string,
 *   onClearFilters?: () => void,
 *   emptyActionLabel?: string,
 *   onEmptyAction?: () => void,
 *   page: number,
 *   pageSize: number,
 *   totalItems: number,
 *   itemLabel?: string,
 *   onPageChange: (nextPage: number) => void,
 * }} props
 */
export function DataTable({
  columns,
  items,
  getRowKey,
  caption,
  isLoading = false,
  isFetching = false,
  isError = false,
  errorMessage = "Không thể tải danh sách dữ liệu. Vui lòng thử lại.",
  onRetry,
  hasActiveFilters = false,
  emptyTitle = "Chưa có dữ liệu",
  emptyDescription = "Hiện chưa có bản ghi nào được cấu hình.",
  noMatchTitle = "Không tìm thấy kết quả phù hợp",
  noMatchDescription = "Thử thay đổi từ khóa hoặc xóa bộ lọc hiện tại.",
  onClearFilters,
  emptyActionLabel,
  onEmptyAction,
  page,
  pageSize,
  totalItems,
  itemLabel = "mục",
  onPageChange,
}) {
  if (isLoading) {
    return (
      <div
        role="status"
        aria-live="polite"
        aria-label="Đang tải dữ liệu"
        className="space-y-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--card)] p-4"
      >
        <Skeleton className="h-10 w-full" />
        <Skeleton className="h-12 w-full" />
        <Skeleton className="h-12 w-full" />
        <Skeleton className="h-12 w-full" />
      </div>
    );
  }

  if (isError && items.length === 0) {
    return (
      <Alert variant="error" title="Tải dữ liệu thất bại">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p>{errorMessage}</p>
          {onRetry && (
            <Button
              type="button"
              variant="outline"
              size="compact"
              onClick={onRetry}
            >
              Thử lại
            </Button>
          )}
        </div>
      </Alert>
    );
  }

  if (items.length === 0) {
    if (hasActiveFilters) {
      return (
        <EmptyState
          title={noMatchTitle}
          description={noMatchDescription}
          actionLabel={onClearFilters ? "Xóa bộ lọc" : undefined}
          onAction={onClearFilters}
        />
      );
    }
    return (
      <EmptyState
        title={emptyTitle}
        description={emptyDescription}
        actionLabel={emptyActionLabel}
        onAction={onEmptyAction}
      />
    );
  }

  return (
    <div className="space-y-3">
      {isError && (
        <Alert variant="warning" title="Dữ liệu có thể đã cũ">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p>{errorMessage}</p>
            {onRetry && (
              <Button
                type="button"
                variant="outline"
                size="compact"
                onClick={onRetry}
              >
                Thử lại
              </Button>
            )}
          </div>
        </Alert>
      )}

      {isFetching && (
        <p
          role="status"
          aria-live="polite"
          className="text-xs font-medium text-[var(--muted-foreground)]"
        >
          Đang làm mới dữ liệu...
        </p>
      )}

      <div className="overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--card)] shadow-xs">
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-sm">
            <caption className="sr-only">{caption}</caption>
            <thead className="border-b border-[var(--border-subtle)] bg-[var(--muted)] text-xs font-semibold uppercase tracking-wide text-[var(--muted-foreground)]">
              <tr>
                {columns.map((column) => (
                  <th
                    key={column.key}
                    scope="col"
                    className={`px-4 py-3 ${column.className ?? ""}`}
                  >
                    {column.header}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]">
              {items.map((item, index) => (
                <tr
                  key={getRowKey(item)}
                  className="transition-colors hover:bg-slate-50/70"
                >
                  {columns.map((column) => (
                    <td
                      key={column.key}
                      className={`px-4 py-3 align-middle ${column.className ?? ""}`}
                    >
                      {column.render(item, index)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <Pagination
          page={page}
          pageSize={pageSize}
          totalItems={totalItems}
          itemCount={items.length}
          itemLabel={itemLabel}
          onPageChange={onPageChange}
          disabled={isFetching}
        />
      </div>
    </div>
  );
}
