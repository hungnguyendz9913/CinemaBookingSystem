import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "./button.jsx";

/**
 * Accessible Vietnamese pagination controls (`design-system.md §7`).
 * @param {{
 *   page: number,
 *   pageSize: number,
 *   totalItems: number,
 *   onPageChange: (nextPage: number) => void,
 *   disabled?: boolean,
 * }} props
 */
export function Pagination({
  page,
  pageSize,
  totalItems,
  onPageChange,
  disabled = false,
}) {
  const totalPages = Math.max(1, Math.ceil(totalItems / Math.max(1, pageSize)));

  if (totalItems === 0) {
    return null;
  }

  return (
    <nav
      aria-label="Phân trang"
      className="flex flex-wrap items-center justify-between gap-3 pt-2 text-sm text-[var(--muted-foreground)]"
    >
      <span>
        Trang <strong className="text-[var(--foreground)]">{page}</strong> /{" "}
        {totalPages} ({totalItems} mục)
      </span>
      <div className="flex items-center gap-2">
        <Button
          type="button"
          variant="outline"
          size="compact"
          disabled={disabled || page <= 1}
          onClick={() => onPageChange(page - 1)}
        >
          <ChevronLeft aria-hidden="true" className="h-4 w-4" />
          Trang trước
        </Button>
        <Button
          type="button"
          variant="outline"
          size="compact"
          disabled={disabled || page >= totalPages}
          onClick={() => onPageChange(page + 1)}
        >
          Trang sau
          <ChevronRight aria-hidden="true" className="h-4 w-4" />
        </Button>
      </div>
    </nav>
  );
}
