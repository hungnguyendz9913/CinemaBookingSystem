import { CATALOG_STATUSES } from "@cinema-booking-system/shared/contracts";
import { Plus, Search } from "lucide-react";
import { useId } from "react";
import { Link, useSearchParams } from "react-router";
import { PosterPreview } from "../../components/admin-catalog/poster-preview.jsx";
import { Badge } from "../../components/ui/badge.jsx";
import { Button } from "../../components/ui/button.jsx";
import { Card } from "../../components/ui/card.jsx";
import { DataTable } from "../../components/ui/data-table.jsx";
import { Input } from "../../components/ui/input.jsx";
import { Label } from "../../components/ui/label.jsx";
import { Select } from "../../components/ui/select.jsx";
import {
  useAdminMovies,
  useGenreOptions,
} from "../../features/admin-catalog/hooks.js";

function parsePageParam(value) {
  const num = Number.parseInt(value ?? "1", 10);
  return Number.isInteger(num) && num >= 1 ? num : 1;
}

/**
 * SCR-ADM-07 — Admin movie catalog list (`FR-12`, `UC-17`, `BR-106`, `DEC-06`, `M-08`, `M-09`).
 */
export function AdminMoviesPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const q = searchParams.get("q") ?? "";
  const genreId = searchParams.get("genreId") ?? "";
  const status = searchParams.get("status") ?? "";
  const page = parsePageParam(searchParams.get("page"));

  const searchId = useId();
  const genreFilterId = useId();
  const statusFilterId = useId();

  const moviesQuery = useAdminMovies({ q, genreId, status, page, pageSize: 20 });
  const genresQuery = useGenreOptions({ page: 1, pageSize: 100 });

  function updateParams(patch) {
    const next = new URLSearchParams(searchParams);
    for (const [key, value] of Object.entries(patch)) {
      const str = typeof value === "string" ? value.trim() : String(value ?? "");
      if (!str || (key === "page" && str === "1")) {
        next.delete(key);
      } else {
        next.set(key, str);
      }
    }
    setSearchParams(next);
  }

  function handleSearchSubmit(event) {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    updateParams({
      q: String(formData.get("q") ?? ""),
      page: "1",
    });
  }

  function handleClearFilters() {
    setSearchParams(new URLSearchParams());
  }

  const pageData = moviesQuery.data;
  const hasActiveFilters = Boolean(q || genreId || status);
  const genreOptions = genresQuery.data?.items ?? [];

  const columns = [
    {
      key: "poster",
      header: "Poster",
      className: "w-20",
      render: (movie) => (
        <div className="w-12">
          <PosterPreview
            posterUrl={movie.posterUrl}
            title={movie.title}
            compact
          />
        </div>
      ),
    },
    {
      key: "title",
      header: "Phim & Thể loại",
      render: (movie) => (
        <div className="space-y-1">
          <p className="font-semibold text-[var(--foreground)]">
            {movie.title}
          </p>
          <div className="flex flex-wrap gap-1.5">
            {movie.genres.length > 0 ? (
              movie.genres.map((genre) => (
                <Badge key={genre.id} variant="neutral">
                  {genre.name}
                </Badge>
              ))
            ) : (
              <span className="text-xs text-[var(--muted-foreground)]">
                Chưa gắn thể loại
              </span>
            )}
          </div>
        </div>
      ),
    },
    {
      key: "duration",
      header: "Thời lượng",
      className: "w-32",
      render: (movie) => <span>{movie.durationMinutes} phút</span>,
    },
    {
      key: "status",
      header: "Trạng thái",
      className: "w-36",
      render: (movie) =>
        movie.status === CATALOG_STATUSES.ACTIVE ? (
          <Badge variant="success">Đang hoạt động</Badge>
        ) : (
          <Badge variant="warning">Đã lưu trữ</Badge>
        ),
    },
    {
      key: "actions",
      header: "Thao tác",
      className: "w-32 text-right",
      render: (movie) => (
        <Link
          to={`/admin/movies/${movie.id}/edit`}
          className="inline-flex min-h-11 items-center justify-center rounded-lg border border-[var(--border)] bg-[var(--card)] px-3 py-2 text-sm font-semibold text-[var(--foreground)] hover:bg-[var(--muted)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]"
        >
          Chỉnh sửa
        </Link>
      ),
    },
  ];

  return (
    <section aria-labelledby="admin-movies-heading" className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <p className="text-xs font-semibold uppercase tracking-wide text-[var(--primary)]">
            SCR-ADM-07 · Danh mục phim
          </p>
          <h1
            id="admin-movies-heading"
            className="text-2xl font-bold text-[var(--foreground)] md:text-[28px]"
          >
            Quản lý phim
          </h1>
          <p className="text-sm text-[var(--muted-foreground)]">
            Danh sách phim đang hoạt động và đã lưu trữ trong kho phim.
          </p>
        </div>

        <Link
          to="/admin/movies/new"
          className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg bg-[var(--primary)] px-4 py-2.5 text-sm font-semibold text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)] sm:text-base"
        >
          <Plus aria-hidden="true" className="h-4 w-4" />
          Thêm phim mới
        </Link>
      </div>

      <Card className="p-4">
        <form
          onSubmit={handleSearchSubmit}
          role="search"
          className="grid grid-cols-1 gap-3 md:grid-cols-12 md:items-end"
        >
          <div className="space-y-1.5 md:col-span-5">
            <Label htmlFor={searchId}>Tìm theo tên phim</Label>
            <Input
              key={q}
              id={searchId}
              name="q"
              defaultValue={q}
              placeholder="Nhập tên phim..."
              maxLength={100}
            />
          </div>

          <div className="space-y-1.5 md:col-span-3">
            <Label htmlFor={genreFilterId}>Thể loại</Label>
            <Select
              id={genreFilterId}
              value={genreId}
              onChange={(e) =>
                updateParams({ genreId: e.target.value, page: "1" })
              }
            >
              <option value="">Tất cả thể loại</option>
              {genreOptions.map((genre) => (
                <option key={genre.id} value={genre.id}>
                  {genre.name}
                </option>
              ))}
            </Select>
          </div>

          <div className="space-y-1.5 md:col-span-2">
            <Label htmlFor={statusFilterId}>Trạng thái</Label>
            <Select
              id={statusFilterId}
              value={status}
              onChange={(e) =>
                updateParams({ status: e.target.value, page: "1" })
              }
            >
              <option value="">Tất cả</option>
              <option value={CATALOG_STATUSES.ACTIVE}>Đang hoạt động</option>
              <option value={CATALOG_STATUSES.ARCHIVED}>Đã lưu trữ</option>
            </Select>
          </div>

          <div className="flex items-center gap-2 md:col-span-2">
            <Button type="submit" variant="secondary" className="flex-1">
              <Search aria-hidden="true" className="h-4 w-4" />
              Tìm
            </Button>
            {hasActiveFilters && (
              <Button
                type="button"
                variant="outline"
                onClick={handleClearFilters}
              >
                Xóa lọc
              </Button>
            )}
          </div>
        </form>
      </Card>

      <DataTable
        columns={columns}
        items={pageData?.items ?? []}
        getRowKey={(movie) => movie.id}
        caption="Danh sách phim quản trị"
        isLoading={moviesQuery.isLoading}
        isFetching={moviesQuery.isFetching && !moviesQuery.isLoading}
        isError={moviesQuery.isError}
        errorMessage="Không thể tải danh sách phim. Vui lòng thử lại."
        onRetry={() => moviesQuery.refetch()}
        hasActiveFilters={hasActiveFilters}
        emptyTitle="Chưa có phim nào trong kho"
        emptyDescription="Hãy thêm bộ phim đầu tiên để phục vụ cấu hình lịch chiếu."
        noMatchTitle="Không tìm thấy phim phù hợp"
        noMatchDescription="Thử thay đổi từ khóa, thể loại hoặc trạng thái lọc."
        onClearFilters={handleClearFilters}
        page={pageData?.page ?? page}
        pageSize={pageData?.pageSize ?? 20}
        totalItems={pageData?.totalItems ?? 0}
        onPageChange={(nextPage) => updateParams({ page: String(nextPage) })}
      />
    </section>
  );
}
