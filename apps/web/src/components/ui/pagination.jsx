import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "./button.jsx";

/**
 * Accessible Vietnamese pagination controls (`design-system.md §7`).
 * @param {{
 *   page: number,
 *   pageSize: number,
 *   totalItems: number,
 *   itemCount?: number,
 *   itemLabel?: string,
 *   onPageChange: (nextPage: number) => void,
 *   disabled?: boolean,
 * }} props
 */
export function Pagination({
  page,
  pageSize,
  totalItems,
  itemCount,
  itemLabel = "mục",
  onPageChange,
  disabled = false,
}) {
  const safePageSize = Math.max(1, pageSize);
  const totalPages = Math.max(1, Math.ceil(totalItems / safePageSize));

  if (totalItems === 0) {
    return null;
  }

  const startItem = (page - 1) * safePageSize + 1;
  const endItem =
    typeof itemCount === "number"
      ? Math.min(totalItems, startItem + Math.max(0, itemCount) - 1)
      : Math.min(totalItems, page * safePageSize);

  return (
    <nav
      aria-label="Phân trang"
      className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border-subtle)] px-4 py-3 text-sm text-[var(--muted-foreground)]"
    >
      <span>
        Hiển thị {startItem}–{endItem} trên {totalItems} {itemLabel}
      </span>
      <div className="flex items-center gap-1.5">
        <Button
          type="button"
          variant="outline"
          size="compact"
          className="whitespace-nowrap"
          disabled={disabled || page <= 1}
          onClick={() => onPageChange(page - 1)}
        >
          <ChevronLeft aria-hidden="true" className="h-4 w-4 shrink-0" />
          Trang trước
        </Button>
        <span
          aria-current="page"
          aria-label={`Trang ${page} trên ${totalPages}`}
          className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg bg-[var(--primary)] px-3 text-sm font-semibold text-[var(--primary-foreground)]"
        >
          {page}
        </span>
        <Button
          type="button"
          variant="outline"
          size="compact"
          className="whitespace-nowrap"
          disabled={disabled || page >= totalPages}
          onClick={() => onPageChange(page + 1)}
        >
          Trang sau
          <ChevronRight aria-hidden="true" className="h-4 w-4 shrink-0" />
        </Button>
      </div>
    </nav>
  );
}
