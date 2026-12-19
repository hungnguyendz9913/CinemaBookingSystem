import { CATALOG_STATUSES } from "@cinema-booking-system/shared/contracts";
import { Plus, Search } from "lucide-react";
import { useId, useState } from "react";
import { Link, useLocation, useSearchParams } from "react-router";
import { CatalogSearchAutocomplete } from "../../components/admin-catalog/catalog-search-autocomplete.jsx";
import { PosterPreview } from "../../components/admin-catalog/poster-preview.jsx";
import { Badge } from "../../components/ui/badge.jsx";
import { Button } from "../../components/ui/button.jsx";
import { Card } from "../../components/ui/card.jsx";
import { DataTable } from "../../components/ui/data-table.jsx";
import { Label } from "../../components/ui/label.jsx";
import { Select } from "../../components/ui/select.jsx";
import {
  useAdminMovies,
  useGenreOptions,
  useMovieSuggestions,
} from "../../features/admin-catalog/hooks.js";

function parsePageParam(value) {
  const num = Number.parseInt(value ?? "1", 10);
  return Number.isInteger(num) && num >= 1 ? num : 1;
}

/**
 * SCR-ADM-07 — Admin movie catalog list (`FR-12`, `UC-17`, `BR-106`, `DEC-06`, `M-08`, `M-09`).
 */
export function AdminMoviesPage() {
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  const listContextState = { returnSearch: location.search };
  const q = searchParams.get("q") ?? "";
  const genreId = searchParams.get("genreId") ?? "";
  const status = searchParams.get("status") ?? "";
  const page = parsePageParam(searchParams.get("page"));

  const searchId = useId();
  const genreFilterId = useId();
  const statusFilterId = useId();
  const [debouncedSuggestionQ, setDebouncedSuggestionQ] = useState("");

  const moviesQuery = useAdminMovies({ q, genreId, status, page, pageSize: 10 });
  const genresQuery = useGenreOptions({ page: 1, pageSize: 100 });
  const suggestionsQuery = useMovieSuggestions(debouncedSuggestionQ, {
    genreId,
    status,
  });
  const movieSuggestions = (suggestionsQuery.data?.items ?? [])
    .slice(0, 3)
    .map((movie) => ({ id: movie.id, label: movie.title }));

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
      header: "Tên phim",
      render: (movie) => (
        <p className="font-semibold text-[var(--foreground)]">{movie.title}</p>
      ),
    },
    {
      key: "genres",
      header: "Thể loại",
      render: (movie) => (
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
      ),
    },
    {
      key: "duration",
      header: "Thời lượng",
      className: "w-28 whitespace-nowrap",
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
      className: "w-24 text-right",
      render: (movie) => (
        <Link
          to={`/admin/movies/${movie.id}/edit`}
          state={listContextState}
          aria-label={`Chỉnh sửa phim ${movie.title}`}
          className="inline-flex min-h-11 items-center justify-center rounded-lg border border-[var(--border)] bg-[var(--card)] px-3.5 py-2 text-sm font-semibold whitespace-nowrap text-[var(--foreground)] hover:bg-[var(--muted)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]"
        >
          Sửa
        </Link>
      ),
    },
  ];

  return (
    <section aria-labelledby="admin-movies-heading" className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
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
          state={listContextState}
          className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg bg-[var(--primary)] px-4 py-2.5 text-sm font-semibold whitespace-nowrap text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)] sm:text-base"
        >
          <Plus aria-hidden="true" className="h-4 w-4 shrink-0" />
          Thêm phim
        </Link>
      </div>

      <Card className="p-3 sm:p-4">
        <form
          onSubmit={handleSearchSubmit}
          role="search"
          className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-12 lg:items-end"
        >
          <div className="space-y-1.5 sm:col-span-2 lg:col-span-5">
            <Label htmlFor={searchId}>Tìm theo tên phim</Label>
            <CatalogSearchAutocomplete
              key={q}
              id={searchId}
              initialValue={q}
              suggestions={movieSuggestions}
              onDebouncedQueryChange={setDebouncedSuggestionQ}
              onSelectSuggestion={(title) => updateParams({ q: title, page: "1" })}
              listboxLabel="Gợi ý phim"
              placeholder="Nhập tên phim..."
            />
          </div>

          <div className="space-y-1.5 lg:col-span-3">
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

          <div className="space-y-1.5 lg:col-span-2">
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

          <div className="flex items-center gap-2 sm:col-span-2 lg:col-span-2 lg:justify-end">
            <Button
              type="submit"
              variant="secondary"
              size="icon"
              aria-label="Tìm kiếm"
              title="Tìm kiếm"
            >
              <Search aria-hidden="true" className="h-4 w-4 shrink-0" />
            </Button>
            {hasActiveFilters && (
              <Button
                type="button"
                variant="outline"
                size="compact"
                onClick={handleClearFilters}
                className="whitespace-nowrap"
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
        itemLabel="phim"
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
        pageSize={pageData?.pageSize ?? 10}
        totalItems={pageData?.totalItems ?? 0}
        onPageChange={(nextPage) => updateParams({ page: String(nextPage) })}
      />
    </section>
  );
}
