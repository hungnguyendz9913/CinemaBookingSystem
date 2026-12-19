import { zodResolver } from "@hookform/resolvers/zod";
import { Check, Copy, Pencil, Search } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { useSearchParams } from "react-router";
import { ERROR_CODES } from "@cinema-booking-system/shared/contracts";
import {
  normalizeGenreName,
} from "@cinema-booking-system/shared/formatters";
import {
  genreCreateRequestSchema,
  genrePatchRequestSchema,
} from "@cinema-booking-system/shared/schemas";
import { CatalogSearchAutocomplete } from "../../components/admin-catalog/catalog-search-autocomplete.jsx";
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
  const [debouncedDraft, setDebouncedDraft] = useState("");
  const suggestionsQuery = useGenreSuggestions(debouncedDraft);
  const suggestions = (suggestionsQuery.data?.items ?? [])
    .slice(0, 3)
    .map((item) => ({ id: item.id, label: item.name }));

  function handleSubmit(event) {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    onSearch(String(formData.get("q") ?? ""));
  }

  return (
    <Card className="p-3 sm:p-4">
      <form
        onSubmit={handleSubmit}
        className="flex flex-wrap items-center gap-2"
        role="search"
      >
        <Label htmlFor={searchInputId} className="sr-only">
          Tìm kiếm thể loại
        </Label>
        <CatalogSearchAutocomplete
          id={searchInputId}
          initialValue={initialQuery}
          suggestions={suggestions}
          onDebouncedQueryChange={setDebouncedDraft}
          onSelectSuggestion={onSearch}
          listboxLabel="Gợi ý thể loại"
          placeholder="Tìm kiếm thể loại..."
        />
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
