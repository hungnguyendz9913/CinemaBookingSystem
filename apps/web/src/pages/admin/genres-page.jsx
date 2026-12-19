import { zodResolver } from "@hookform/resolvers/zod";
import { Check, Copy, Pencil, Search } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { useSearchParams } from "react-router";
import { ERROR_CODES } from "@cinema-booking-system/shared/contracts";
import {
  normalizeGenreName,
  normalizeSearchText,
  tokenizeSearchQuery,
} from "@cinema-booking-system/shared/formatters";
import {
  genreCreateRequestSchema,
  genrePatchRequestSchema,
} from "@cinema-booking-system/shared/schemas";
import { Alert } from "../../components/ui/alert.jsx";
import { Button } from "../../components/ui/button.jsx";
import { Card } from "../../components/ui/card.jsx";
import { DataTable } from "../../components/ui/data-table.jsx";
import { Dialog } from "../../components/ui/dialog.jsx";
import { Input } from "../../components/ui/input.jsx";
import { Label } from "../../components/ui/label.jsx";
import { Toast } from "../../components/ui/toast.jsx";
import {
  useCreateGenre,
  useGenres,
  useGenreSuggestions,
  useUpdateGenre,
} from "../../features/admin-catalog/hooks.js";
import {
  localizeCatalogFieldError,
  mapCatalogApiError,
} from "../../features/admin-catalog/validation-messages.js";

/**
 * Parse positive integer page param safely.
 * @param {string | null} value
 * @returns {number}
 */
function parsePageParam(value) {
  const num = Number.parseInt(value ?? "1", 10);
  return Number.isInteger(num) && num >= 1 ? num : 1;
}

/**
 * Highlight Vietnamese characters in `label` matching `query` accent-insensitively.
 * @param {string} label
 * @param {string} query
 */
function renderHighlightedSuggestion(label, query) {
  const chars = [...label.normalize("NFC")];
  const folded = chars
    .map((ch) =>
      ch
        .normalize("NFD")
        .replace(/\p{Diacritic}/gu, "")
        .replace(/[đĐ]/g, "d")
        .toLowerCase(),
    )
    .join("");

  const normalizedQuery = normalizeSearchText(query);
  if (!normalizedQuery) {
    return label;
  }

  const ranges = [];
  const exactIdx = folded.indexOf(normalizedQuery);
  if (exactIdx !== -1) {
    ranges.push([exactIdx, exactIdx + normalizedQuery.length]);
  } else {
    for (const token of tokenizeSearchQuery(normalizedQuery)) {
      const idx = folded.indexOf(token);
      if (idx !== -1) {
        ranges.push([idx, idx + token.length]);
      }
    }
  }

  if (ranges.length === 0) {
    return label;
  }

  ranges.sort((a, b) => a[0] - b[0]);
  const merged = [];
  for (const [start, end] of ranges) {
    const prev = merged[merged.length - 1];
    if (prev && start <= prev[1]) {
      prev[1] = Math.max(prev[1], end);
    } else {
      merged.push([start, end]);
    }
  }

  const parts = [];
  let cursor = 0;
  for (const [start, end] of merged) {
    if (cursor < start) {
      parts.push(chars.slice(cursor, start).join(""));
    }
    parts.push(
      <mark
        key={`${start}-${end}`}
        className="rounded-xs bg-[var(--error-bg)] px-0.5 font-semibold text-[var(--primary)]"
      >
        {chars.slice(start, end).join("")}
      </mark>,
    );
    cursor = end;
  }
  if (cursor < chars.length) {
    parts.push(chars.slice(cursor).join(""));
  }
  return parts;
}

/**
 * Search bar with debounced 3-item suggestion listbox (`ADM-11`).
 * Keyed on `initialQuery` so URL changes reset input without effect state sync.
 * @param {{
 *   initialQuery: string,
 *   hasActiveFilter: boolean,
 *   onSearch: (nextQ: string) => void,
 *   onClear: () => void,
 * }} props
 */
function GenreSearchBar({ initialQuery, hasActiveFilter, onSearch, onClear }) {
  const searchInputId = useId();
  const listboxId = useId();
  const [draft, setDraft] = useState(initialQuery);
  const [debouncedDraft, setDebouncedDraft] = useState("");
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);

  useEffect(() => {
    if (!dropdownOpen) {
      return undefined;
    }
    const timer = setTimeout(() => {
      setDebouncedDraft(draft.trim());
    }, 200);
    return () => clearTimeout(timer);
  }, [draft, dropdownOpen]);

  const suggestionsQuery = useGenreSuggestions(
    dropdownOpen ? debouncedDraft : "",
  );
  const suggestions = (suggestionsQuery.data?.items ?? []).slice(0, 3);
  const showDropdown =
    dropdownOpen && debouncedDraft.length >= 1 && suggestions.length > 0;

  function handleSelectSuggestion(name) {
    setDraft(name);
    setDropdownOpen(false);
    setActiveIndex(-1);
    onSearch(name);
  }

  function handleSubmit(event) {
    event.preventDefault();
    setDropdownOpen(false);
    setActiveIndex(-1);
    onSearch(draft);
  }

  function handleKeyDown(event) {
    if (!showDropdown) {
      if (event.key === "Escape") {
        setDropdownOpen(false);
      }
      return;
    }
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActiveIndex((prev) => (prev + 1) % suggestions.length);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActiveIndex((prev) =>
        prev <= 0 ? suggestions.length - 1 : prev - 1,
      );
    } else if (event.key === "Escape") {
      event.preventDefault();
      setDropdownOpen(false);
      setActiveIndex(-1);
    } else if (event.key === "Enter" && activeIndex >= 0) {
      const selected = suggestions[activeIndex];
      if (selected) {
        event.preventDefault();
        handleSelectSuggestion(selected.name);
      }
    }
  }

  return (
    <Card className="p-3 sm:p-4">
      <form
        onSubmit={handleSubmit}
        className="flex flex-wrap items-center gap-2"
        role="search"
      >
        <div className="relative min-w-0 flex-1">
          <Label htmlFor={searchInputId} className="sr-only">
            Tìm kiếm thể loại
          </Label>
          <Input
            id={searchInputId}
            name="q"
            role="combobox"
            aria-autocomplete="list"
            aria-expanded={showDropdown}
            aria-controls={showDropdown ? listboxId : undefined}
            aria-activedescendant={
              showDropdown && activeIndex >= 0
                ? `${listboxId}-opt-${activeIndex}`
                : undefined
            }
            autoComplete="off"
            value={draft}
            onChange={(event) => {
              const nextValue = event.target.value;
              setDraft(nextValue);
              setActiveIndex(-1);
              setDropdownOpen(nextValue.trim().length >= 1);
            }}
            onFocus={() => {
              if (draft.trim().length >= 1) {
                setDropdownOpen(true);
              }
            }}
            onBlur={() => {
              setDropdownOpen(false);
              setActiveIndex(-1);
            }}
            onKeyDown={handleKeyDown}
            placeholder="Tìm kiếm thể loại..."
            maxLength={100}
          />
          {showDropdown && (
            <ul
              id={listboxId}
              role="listbox"
              aria-label="Gợi ý thể loại"
              className="absolute left-0 right-0 top-full z-20 mt-1 overflow-hidden rounded-lg border border-[var(--border-subtle)] bg-[var(--card)] py-1 shadow-lg"
            >
              {suggestions.map((item, idx) => {
                const isActive = idx === activeIndex;
                return (
                  <li
                    key={item.id}
                    id={`${listboxId}-opt-${idx}`}
                    role="option"
                    aria-selected={isActive}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => handleSelectSuggestion(item.name)}
                    className={`flex min-h-11 cursor-pointer items-center px-3.5 py-2 text-sm transition-colors ${
                      isActive
                        ? "bg-[var(--muted)] text-[var(--foreground)]"
                        : "text-[var(--foreground)] hover:bg-[var(--muted)]"
                    }`}
                  >
                    <span>
                      {renderHighlightedSuggestion(item.name, debouncedDraft)}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
        <Button
          type="submit"
          variant="secondary"
          size="icon"
          aria-label="Tìm kiếm"
          title="Tìm kiếm"
        >
          <Search aria-hidden="true" className="h-4 w-4 shrink-0" />
        </Button>
        {hasActiveFilter && (
          <Button
            type="button"
            variant="outline"
            size="compact"
            onClick={onClear}
            className="whitespace-nowrap"
          >
            Xóa lọc
          </Button>
        )}
      </form>
    </Card>
  );
}

/**
 * Map Core genre mutation error onto the `name` field or banner alert.
 * @param {any} err
 * @param {import("react-hook-form").UseFormSetError<{ name: string }>} setError
 * @param {import("react-hook-form").UseFormSetFocus<{ name: string }>} setFocus
 * @param {(alert: { variant: "error" | "warning" | "info", title: string, message: string }) => void} setAlert
 * @param {"create" | "update"} action
 */
function handleGenreMutationError(err, setError, setFocus, setAlert, action) {
  if (
    (err?.code === ERROR_CODES.VALIDATION_ERROR ||
      err?.code === ERROR_CODES.CONFLICT) &&
    Array.isArray(err?.details)
  ) {
    const nameDetail = err.details.find((item) => item.field === "name");
    if (nameDetail) {
      setError("name", {
        type: "server",
        message: localizeCatalogFieldError("name", nameDetail.message),
      });
      setFocus("name");
      return;
    }
  }
  if (err?.code === ERROR_CODES.CONFLICT || err?.status === 409) {
    setError("name", {
      type: "server",
      message: "Tên thể loại này đã tồn tại.",
    });
    setFocus("name");
    return;
  }
  setAlert(mapCatalogApiError(err, { action }));
}

/**
 * Modal form dialog to rename an existing genre (`ADM-12B`, updated `BR-105`).
 * Keyed on `genre.id` when open so form state resets cleanly per selected row.
 * @param {{
 *   genre: { id: string, name: string },
 *   onClose: () => void,
 *   onSuccess: (updated: { id: string, name: string }) => void,
 * }} props
 */
function EditGenreDialog({ genre, onClose, onSuccess }) {
  const inputId = useId();
  const errorId = useId();
  const helpId = useId();
  const formId = useId();
  const [dialogAlert, setDialogAlert] = useState(
    /** @type {{ variant: "error" | "warning" | "info", title: string, message: string } | null} */ (
      null
    ),
  );
  const updateGenreMutation = useUpdateGenre();

  const {
    register,
    control,
    handleSubmit,
    setError,
    setFocus,
    formState: { errors, isSubmitting },
  } = useForm({
    resolver: zodResolver(genrePatchRequestSchema),
    defaultValues: { name: genre.name },
  });

  const rawDraft = useWatch({ control, name: "name" }) ?? "";
  const normalizedPreview = normalizeGenreName(rawDraft);
  const showPreview =
    normalizedPreview.length > 0 &&
    /[\p{L}\p{N}]/u.test(normalizedPreview) &&
    normalizedPreview !== rawDraft.trim();

  const busy = isSubmitting || updateGenreMutation.isPending;

  async function onEditSubmit(values) {
    setDialogAlert(null);
    try {
      const updated = await updateGenreMutation.mutateAsync({
        genreId: genre.id,
        name: normalizeGenreName(values.name),
      });
      onSuccess(updated);
    } catch (err) {
      handleGenreMutationError(
        err,
        setError,
        setFocus,
        setDialogAlert,
        "update",
      );
    }
  }

  return (
    <Dialog
      open={true}
      onClose={onClose}
      disableClose={busy}
      title="Chỉnh sửa thể loại"
      description={`Cập nhật tên hiển thị cho thể loại "${genre.name}". Thay đổi sẽ tự động áp dụng cho các phim đang gắn thể loại này.`}
      footer={
        <>
          <Button
            type="button"
            variant="outline"
            onClick={onClose}
            disabled={busy}
          >
            Hủy
          </Button>
          <Button
            type="submit"
            form={formId}
            loading={busy}
            loadingLabel="Đang lưu..."
          >
            Lưu thay đổi
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {dialogAlert && (
          <Alert variant={dialogAlert.variant} title={dialogAlert.title}>
            <p>{dialogAlert.message}</p>
          </Alert>
        )}
        <form
          id={formId}
          onSubmit={handleSubmit(onEditSubmit)}
          noValidate
          className="space-y-3"
        >
          <div className="space-y-1.5">
            <Label htmlFor={inputId} required>
              Tên thể loại
            </Label>
            <Input
              id={inputId}
              invalid={Boolean(errors.name)}
              aria-describedby={
                errors.name ? `${helpId} ${errorId}` : helpId
              }
              disabled={busy}
              {...register("name")}
            />
            {errors.name && (
              <p
                id={errorId}
                role="alert"
                className="text-xs font-medium text-[var(--error-fg)]"
              >
                {localizeCatalogFieldError("name", errors.name.message)}
              </p>
            )}
            {showPreview && (
              <p className="text-xs text-[var(--foreground)]">
                {`Tên sẽ lưu: "${normalizedPreview}"`}
              </p>
            )}
            <p
              id={helpId}
              className="text-xs text-[var(--muted-foreground)]"
            >
              Độ dài 1–100 ký tự; hệ thống tự động chuẩn hóa viết hoa và khoảng
              trắng thừa.
            </p>
          </div>
        </form>
      </div>
    </Dialog>
  );
}

/**
 * SCR-ADM-06 — Genre list and contextual entry form (`FR-12`, `UC-17`, `BR-105`, `DEC-01`).
 */
export function AdminGenresPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const urlQ = searchParams.get("q") ?? "";
  const page = parsePageParam(searchParams.get("page"));
  const [toastMessage, setToastMessage] = useState(
    /** @type {string | null} */ (null),
  );
  const [formAlert, setFormAlert] = useState(
    /** @type {{ variant: "error" | "warning" | "info", title: string, message: string } | null} */ (
      null
    ),
  );
  const [copiedId, setCopiedId] = useState(/** @type {string | null} */ (null));
  const [editingGenre, setEditingGenre] = useState(
    /** @type {{ id: string, name: string } | null} */ (null),
  );
  const [copyStatusText, setCopyStatusText] = useState("");
  const copyTimerRef = useRef(
    /** @type {ReturnType<typeof setTimeout> | null} */ (null),
  );

  const nameInputId = useId();
  const nameErrorId = useId();
  const nameHelpId = useId();

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) {
        clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const genresQuery = useGenres({ q: urlQ, page, pageSize: 10 });
  const createGenreMutation = useCreateGenre();

  const {
    register,
    control,
    handleSubmit,
    reset,
    setError,
    setFocus,
    formState: { errors, isSubmitting },
  } = useForm({
    resolver: zodResolver(genreCreateRequestSchema),
    defaultValues: { name: "" },
  });

  const rawDraftName = useWatch({ control, name: "name" }) ?? "";
  const normalizedPreview = normalizeGenreName(rawDraftName);
  const showNormalizationPreview =
    normalizedPreview.length > 0 &&
    /[\p{L}\p{N}]/u.test(normalizedPreview) &&
    normalizedPreview !== rawDraftName.trim();

  function updateSearchParams(nextQ, nextPage) {
    const next = new URLSearchParams();
    const trimmed = nextQ.trim();
    if (trimmed) {
      next.set("q", trimmed);
    }
    if (nextPage > 1) {
      next.set("page", String(nextPage));
    }
    setSearchParams(next);
  }

  function handleSearch(nextQ) {
    updateSearchParams(nextQ, 1);
  }

  function handleClearFilters() {
    updateSearchParams("", 1);
  }

  async function onCreateSubmit(values) {
    setFormAlert(null);
    setToastMessage(null);
    try {
      const created = await createGenreMutation.mutateAsync({
        name: normalizeGenreName(values.name),
      });
      reset({ name: "" });
      setToastMessage(`Đã thêm thể loại "${created.name}".`);
    } catch (err) {
      handleGenreMutationError(
        err,
        setError,
        setFocus,
        setFormAlert,
        "create",
      );
    }
  }

  async function handleCopyId(genre) {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(genre.id);
      }
      setCopiedId(genre.id);
      setCopyStatusText(`Đã sao chép mã định danh của thể loại ${genre.name}.`);
      if (copyTimerRef.current) {
        clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = setTimeout(() => {
        setCopiedId(null);
      }, 2000);
    } catch {
      setCopyStatusText("Không thể sao chép mã định danh.");
    }
  }

  const busy = isSubmitting || createGenreMutation.isPending;
  const pageData = genresQuery.data;
  const currentPage = pageData?.page ?? page;
  const currentPageSize = pageData?.pageSize ?? 10;

  const columns = [
    {
      key: "stt",
      header: "STT",
      className: "w-14 text-[var(--muted-foreground)]",
      render: (_genre, index) => (
        <span>{(currentPage - 1) * currentPageSize + index + 1}</span>
      ),
    },
    {
      key: "name",
      header: "Tên thể loại",
      render: (genre) => (
        <span className="font-semibold break-words text-[var(--foreground)]">
          {genre.name}
        </span>
      ),
    },
    {
      key: "id",
      header: "Mã định danh",
      className: "w-44",
      render: (genre) => {
        const shortId = `${genre.id.slice(0, 8)}…`;
        const isCopied = copiedId === genre.id;
        return (
          <div className="flex items-center gap-1">
            <code
              title={genre.id}
              className="rounded bg-[var(--muted)] px-2 py-0.5 font-mono text-xs text-[var(--muted-foreground)]"
            >
              {shortId}
            </code>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label={`Sao chép mã định danh ${genre.name}: ${genre.id}`}
              title="Sao chép mã định danh đầy đủ"
              onClick={() => handleCopyId(genre)}
            >
              {isCopied ? (
                <Check
                  aria-hidden="true"
                  className="h-4 w-4 text-[var(--success-fg)]"
                />
              ) : (
                <Copy
                  aria-hidden="true"
                  className="h-4 w-4 text-[var(--muted-foreground)]"
                />
              )}
            </Button>
          </div>
        );
      },
    },
    {
      key: "actions",
      header: "Thao tác",
      className: "w-32 text-right",
      render: (genre) => (
        <Button
          type="button"
          variant="outline"
          size="compact"
          className="whitespace-nowrap"
          aria-label={`Chỉnh sửa thể loại ${genre.name}`}
          onClick={() => setEditingGenre(genre)}
        >
          <Pencil aria-hidden="true" className="h-4 w-4 shrink-0" />
          Chỉnh sửa
        </Button>
      ),
    },
  ];

  return (
    <section aria-labelledby="admin-genres-heading" className="space-y-6">
      <div className="space-y-1">
        <h1
          id="admin-genres-heading"
          className="text-[28px] font-bold leading-tight text-[var(--foreground)] md:text-[32px]"
        >
          Thể loại phim
        </h1>
        <p className="text-sm text-[var(--muted-foreground)]">
          Nhập thể loại mới và xem danh sách thể loại hiện có.
        </p>
      </div>

      <Toast
        message={toastMessage}
        onDismiss={() => setToastMessage(null)}
      />

      <p role="status" aria-live="polite" className="sr-only">
        {copyStatusText}
      </p>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_340px] lg:items-start">
        <aside
          aria-label="Biểu mẫu thêm thể loại"
          className="lg:col-start-2 lg:row-start-1"
        >
          <Card className="space-y-4">
            <div className="space-y-1">
              <h2 className="text-lg font-bold text-[var(--foreground)]">
                Thêm thể loại mới
              </h2>
              <p className="text-xs text-[var(--muted-foreground)]">
                Hệ thống kiểm tra trùng tên không phân biệt chữ hoa/thường.
              </p>
            </div>

            {formAlert && (
              <Alert variant={formAlert.variant} title={formAlert.title}>
                <p>{formAlert.message}</p>
              </Alert>
            )}

            <form
              onSubmit={handleSubmit(onCreateSubmit)}
              noValidate
              className="space-y-4"
            >
              <div className="space-y-1.5">
                <Label htmlFor={nameInputId} required>
                  Tên thể loại mới
                </Label>
                <Input
                  id={nameInputId}
                  invalid={Boolean(errors.name)}
                  aria-describedby={
                    errors.name ? `${nameHelpId} ${nameErrorId}` : nameHelpId
                  }
                  placeholder="Ví dụ: Khoa học viễn tưởng"
                  disabled={busy}
                  {...register("name")}
                />
                {errors.name && (
                  <p
                    id={nameErrorId}
                    role="alert"
                    className="text-xs font-medium text-[var(--error-fg)]"
                  >
                    {localizeCatalogFieldError("name", errors.name.message)}
                  </p>
                )}
                {showNormalizationPreview && (
                  <p className="text-xs text-[var(--foreground)]">
                    {`Tên sẽ lưu: "${normalizedPreview}"`}
                  </p>
                )}
                <p
                  id={nameHelpId}
                  className="text-xs text-[var(--muted-foreground)]"
                >
                  Độ dài 1–100 ký tự; hệ thống tự động chuẩn hóa viết hoa và
                  khoảng trắng thừa.
                </p>
              </div>

              <Button
                type="submit"
                loading={busy}
                loadingLabel="Đang thêm..."
                className="w-full"
              >
                Thêm thể loại
              </Button>
            </form>
          </Card>
        </aside>

        <div className="min-w-0 space-y-4 lg:col-start-1 lg:row-start-1">
          <GenreSearchBar
            key={urlQ}
            initialQuery={urlQ}
            hasActiveFilter={Boolean(urlQ)}
            onSearch={handleSearch}
            onClear={handleClearFilters}
          />

          <DataTable
            columns={columns}
            items={pageData?.items ?? []}
            getRowKey={(genre) => genre.id}
            caption="Danh sách thể loại phim"
            isLoading={genresQuery.isLoading}
            isFetching={genresQuery.isFetching && !genresQuery.isLoading}
            isError={genresQuery.isError}
            errorMessage="Không thể tải danh sách thể loại. Vui lòng thử lại."
            onRetry={() => genresQuery.refetch()}
            hasActiveFilters={Boolean(urlQ)}
            emptyTitle="Chưa có thể loại phim nào"
            emptyDescription="Hãy sử dụng biểu mẫu thêm thể loại để tạo thể loại phim đầu tiên."
            noMatchTitle="Không tìm thấy thể loại phù hợp"
            noMatchDescription="Không có thể loại nào khớp với từ khóa đang tìm."
            onClearFilters={handleClearFilters}
            page={currentPage}
            pageSize={currentPageSize}
            totalItems={pageData?.totalItems ?? 0}
            itemLabel="thể loại"
            onPageChange={(nextPage) => updateSearchParams(urlQ, nextPage)}
          />
        </div>
      </div>

      {editingGenre && (
        <EditGenreDialog
          key={editingGenre.id}
          genre={editingGenre}
          onClose={() => setEditingGenre(null)}
          onSuccess={(updated) => {
            setEditingGenre(null);
            setToastMessage(`Đã cập nhật thể loại thành "${updated.name}".`);
          }}
        />
      )}
    </section>
  );
}
