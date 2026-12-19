import { useId, useState } from "react";
import { useGenreOptions } from "../../features/admin-catalog/hooks.js";
import { Button } from "../ui/button.jsx";
import { Input } from "../ui/input.jsx";

/**
 * Keyboard-accessible multi-select picker backed by `GET /admin/genres` (`ADM-11`, `SCR-ADM-08`).
 * @param {{
 *   selectedIds: string[],
 *   selectedInitialGenres?: Array<{ id: string, name: string }>,
 *   onChange: (nextIds: string[]) => void,
 *   disabled?: boolean,
 *   invalid?: boolean,
 *   errorId?: string,
 * }} props
 */
export function GenreMultiSelect({
  selectedIds,
  selectedInitialGenres = [],
  onChange,
  disabled = false,
  invalid = false,
  errorId,
}) {
  const [filterQ, setFilterQ] = useState("");
  const [page, setPage] = useState(1);
  const filterId = useId();
  const query = useGenreOptions({ q: filterQ, page, pageSize: 50 });

  const fetchedItems = query.data?.items ?? [];
  const mergedById = new Map();
  for (const genre of selectedInitialGenres) {
    mergedById.set(genre.id, genre);
  }
  for (const genre of fetchedItems) {
    mergedById.set(genre.id, genre);
  }
  const options = Array.from(mergedById.values());
  const selectedSet = new Set(selectedIds);
  const totalItems = query.data?.totalItems ?? 0;
  const totalPages = Math.max(1, Math.ceil(totalItems / 50));

  function toggleGenre(genreId) {
    if (selectedSet.has(genreId)) {
      onChange(selectedIds.filter((id) => id !== genreId));
    } else {
      onChange([...selectedIds, genreId]);
    }
  }

  return (
    <div
      className={`space-y-3 rounded-xl border bg-[var(--card)] p-3 ${
        invalid ? "border-[var(--error-fg)]" : "border-[var(--border-subtle)]"
      }`}
      aria-describedby={errorId}
    >
      <div className="flex flex-wrap items-center gap-2">
        <label htmlFor={filterId} className="sr-only">
          Lọc danh sách thể loại
        </label>
        <Input
          id={filterId}
          value={filterQ}
          onChange={(e) => {
            setFilterQ(e.target.value);
            setPage(1);
          }}
          placeholder="Lọc nhanh thể loại..."
          disabled={disabled}
          className="flex-1"
        />
        {totalPages > 1 && (
          <div className="flex items-center gap-1">
            <Button
              type="button"
              variant="outline"
              size="compact"
              disabled={disabled || page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
            >
              Trước
            </Button>
            <Button
              type="button"
              variant="outline"
              size="compact"
              disabled={disabled || page >= totalPages}
              onClick={() => setPage((p) => p + 1)}
            >
              Sau
            </Button>
          </div>
        )}
      </div>

      {query.isLoading ? (
        <p className="text-xs text-[var(--muted-foreground)]">
          Đang tải danh sách thể loại...
        </p>
      ) : query.isError ? (
        <div className="flex items-center justify-between gap-2 text-xs text-[var(--error-fg)]">
          <span>Không tải được danh sách thể loại.</span>
          <Button
            type="button"
            variant="outline"
            size="compact"
            onClick={() => query.refetch()}
          >
            Thử lại
          </Button>
        </div>
      ) : options.length === 0 ? (
        <p className="text-xs text-[var(--muted-foreground)]">
          Chưa có thể loại nào khớp. Hãy tạo thể loại tại trang Thể loại trước.
        </p>
      ) : (
        <div
          role="group"
          aria-label="Chọn thể loại phim"
          className="grid max-h-48 grid-cols-1 gap-1.5 overflow-y-auto sm:grid-cols-2"
        >
          {options.map((genre) => {
            const checked = selectedSet.has(genre.id);
            return (
              <label
                key={genre.id}
                className={`flex min-h-11 cursor-pointer items-center gap-2.5 rounded-lg border px-3 py-2 text-sm transition-colors ${
                  checked
                    ? "border-[var(--primary)] bg-[var(--error-bg)] text-[var(--foreground)]"
                    : "border-[var(--border-subtle)] bg-[var(--card)] hover:bg-[var(--muted)]"
                }`}
              >
                <input
                  type="checkbox"
                  checked={checked}
                  disabled={disabled}
                  onChange={() => toggleGenre(genre.id)}
                  className="h-4 w-4 rounded accent-[var(--primary)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]"
                />
                <span className="truncate font-medium text-[var(--foreground)]">
                  {genre.name}
                </span>
              </label>
            );
          })}
        </div>
      )}
    </div>
  );
}
