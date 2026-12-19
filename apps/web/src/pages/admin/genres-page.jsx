import { zodResolver } from "@hookform/resolvers/zod";
import { Search } from "lucide-react";
import { useId, useState } from "react";
import { useForm } from "react-hook-form";
import { useSearchParams } from "react-router";
import { ERROR_CODES } from "@cinema-booking-system/shared/contracts";
import { genreCreateRequestSchema } from "@cinema-booking-system/shared/schemas";
import { Alert } from "../../components/ui/alert.jsx";
import { Button } from "../../components/ui/button.jsx";
import { Card } from "../../components/ui/card.jsx";
import { DataTable } from "../../components/ui/data-table.jsx";
import { Input } from "../../components/ui/input.jsx";
import { Label } from "../../components/ui/label.jsx";
import { Toast } from "../../components/ui/toast.jsx";
import { useCreateGenre, useGenres } from "../../features/admin-catalog/hooks.js";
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

  const searchInputId = useId();
  const nameInputId = useId();
  const nameErrorId = useId();
  const nameHelpId = useId();

  const genresQuery = useGenres({ q: urlQ, page, pageSize: 20 });
  const createGenreMutation = useCreateGenre();

  const {
    register,
    handleSubmit,
    reset,
    setError,
    setFocus,
    formState: { errors, isSubmitting },
  } = useForm({
    resolver: zodResolver(genreCreateRequestSchema),
    defaultValues: { name: "" },
  });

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

  function handleSearchSubmit(event) {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    updateSearchParams(String(formData.get("q") ?? ""), 1);
  }

  function handleClearFilters() {
    updateSearchParams("", 1);
  }

  async function onCreateSubmit(values) {
    setFormAlert(null);
    setToastMessage(null);
    try {
      const created = await createGenreMutation.mutateAsync({
        name: values.name.trim(),
      });
      reset({ name: "" });
      setToastMessage(`Đã thêm thể loại "${created.name}".`);
    } catch (err) {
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
      setFormAlert(mapCatalogApiError(err, { action: "create" }));
    }
  }

  const busy = isSubmitting || createGenreMutation.isPending;
  const pageData = genresQuery.data;

  const columns = [
    {
      key: "name",
      header: "Tên thể loại",
      render: (genre) => (
        <span className="font-medium text-[var(--foreground)]">
          {genre.name}
        </span>
      ),
    },
    {
      key: "id",
      header: "Mã định danh",
      className: "w-64 hidden md:table-cell",
      render: (genre) => (
        <code className="rounded bg-[var(--muted)] px-2 py-0.5 text-xs text-[var(--muted-foreground)]">
          {genre.id}
        </code>
      ),
    },
  ];

  return (
    <section aria-labelledby="admin-genres-heading" className="space-y-6">
      <div className="space-y-1">
        <p className="text-xs font-semibold uppercase tracking-wide text-[var(--primary)]">
          SCR-ADM-06 · Danh mục phim
        </p>
        <h1
          id="admin-genres-heading"
          className="text-2xl font-bold text-[var(--foreground)] md:text-[28px]"
        >
          Quản lý thể loại phim
        </h1>
        <p className="text-sm text-[var(--muted-foreground)]">
          Xem danh sách và thêm thể loại mới cho kho phim. Theo BR-105, thể loại
          đã tạo không hỗ trợ đổi tên hoặc xóa; việc gán thể loại được thực hiện
          tại trang chỉnh sửa phim.
        </p>
      </div>

      <Toast
        message={toastMessage}
        onDismiss={() => setToastMessage(null)}
      />

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="space-y-4">
          <Card className="p-4">
            <form
              onSubmit={handleSearchSubmit}
              className="flex flex-wrap items-end gap-3"
              role="search"
            >
              <div className="min-w-52 flex-1 space-y-1.5">
                <Label htmlFor={searchInputId}>Tìm kiếm thể loại</Label>
                <Input
                  key={urlQ}
                  id={searchInputId}
                  name="q"
                  defaultValue={urlQ}
                  placeholder="Ví dụ: Drama, Hành động..."
                  maxLength={100}
                />
              </div>
              <Button type="submit" variant="secondary">
                <Search aria-hidden="true" className="h-4 w-4" />
                Tìm
              </Button>
              {urlQ && (
                <Button
                  type="button"
                  variant="outline"
                  onClick={handleClearFilters}
                >
                  Xóa lọc
                </Button>
              )}
            </form>
          </Card>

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
            emptyDescription="Hãy sử dụng biểu mẫu bên cạnh để thêm thể loại phim đầu tiên."
            noMatchTitle="Không tìm thấy thể loại phù hợp"
            noMatchDescription="Không có thể loại nào khớp với từ khóa đang tìm."
            onClearFilters={handleClearFilters}
            page={pageData?.page ?? page}
            pageSize={pageData?.pageSize ?? 20}
            totalItems={pageData?.totalItems ?? 0}
            onPageChange={(nextPage) => updateSearchParams(urlQ, nextPage)}
          />
        </div>

        <aside aria-label="Biểu mẫu thêm thể loại">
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
                  Tên thể loại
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
                <p
                  id={nameHelpId}
                  className="text-xs text-[var(--muted-foreground)]"
                >
                  Độ dài 1–100 ký tự, tự động bỏ khoảng trắng đầu/cuối.
                </p>
                {errors.name && (
                  <p
                    id={nameErrorId}
                    role="alert"
                    className="text-xs font-medium text-[var(--error-fg)]"
                  >
                    {localizeCatalogFieldError("name", errors.name.message)}
                  </p>
                )}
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
      </div>
    </section>
  );
}
