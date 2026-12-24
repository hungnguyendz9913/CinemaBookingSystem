import { useEffect } from "react";
import { Link, useLocation, useSearchParams } from "react-router";
import { ROLES } from "@cinema-booking-system/shared/contracts";
import { DiscoveryFilterBar } from "../components/discovery/discovery-filter-bar.jsx";
import { DiscoverySearchAutocomplete } from "../components/discovery/discovery-search-autocomplete.jsx";
import { MovieDiscoveryCard } from "../components/discovery/movie-discovery-card.jsx";
import { Alert } from "../components/ui/alert.jsx";
import { Button } from "../components/ui/button.jsx";
import { Card } from "../components/ui/card.jsx";
import { EmptyState } from "../components/ui/empty-state.jsx";
import { Pagination } from "../components/ui/pagination.jsx";
import { Skeleton } from "../components/ui/skeleton.jsx";
import { useAuthSession } from "../features/auth/auth-context.jsx";
import { getDefaultHomeForRole } from "../features/auth/redirect.js";
import {
  usePublicCinemaClusters,
  usePublicMovies,
} from "../features/discovery/hooks.js";
import {
  hasActiveDiscoveryFilters,
  parseDiscoverySearchParams,
  saveDiscoverySearchHistory,
  updateDiscoverySearchParams,
} from "../features/discovery/url-state.js";
import { mapDiscoveryApiError } from "../features/discovery/validation-messages.js";

/**
 * Public movie discovery & search homepage (`SCR-PUB-01`, `/`).
 */
export function HomePage() {
  const { user, isAuthenticated } = useAuthSession();
  const [searchParams, setSearchParams] = useSearchParams();
  const location = useLocation();

  const isOperational =
    isAuthenticated &&
    (user?.role === ROLES.STAFF ||
      user?.role === ROLES.MANAGER ||
      user?.role === ROLES.ADMIN);

  const state = parseDiscoverySearchParams(searchParams);
  const activeFilters = hasActiveDiscoveryFilters(state);

  useEffect(() => {
    saveDiscoverySearchHistory(location.search);
  }, [location.search]);

  const clustersQuery = usePublicCinemaClusters();
  const moviesQuery = usePublicMovies({
    page: state.page,
    pageSize: 12,
    q: state.q,
    cinemaClusterId: state.cinemaClusterId,
    date: state.date,
    format: state.format,
    timeSlot: state.timeSlot,
    sort: state.sort,
  });

  const clusters = clustersQuery.data?.items ?? [];
  const data = moviesQuery.data;
  const items = data?.items ?? [];
  const mappedError = moviesQuery.isError
    ? mapDiscoveryApiError(moviesQuery.error, { context: "movies" })
    : null;

  /**
   * @param {Partial<typeof state>} patch
   */
  function applyStatePatch(patch) {
    setSearchParams(updateDiscoverySearchParams(searchParams, patch));
  }

  function handleResetAll() {
    setSearchParams(new URLSearchParams());
  }

  return (
    <section aria-labelledby="home-heading" className="space-y-6">
      <h1
        id="home-heading"
        className="text-[28px] font-bold leading-tight text-[var(--foreground)] md:text-[32px]"
      >
        Khám phá phim và suất chiếu
      </h1>

      {isOperational && user && (
        <Alert
          variant="info"
          title={`Chỉ xem công khai — Tài khoản ${user.fullName}`}
        >
          Tài khoản vận hành chỉ xem danh mục phim và lịch chiếu ở chế độ công
          khai, không sử dụng luồng đặt vé. Chuyển về{" "}
          <Link
            to={getDefaultHomeForRole(user.role)}
            className="font-semibold underline"
          >
            khu vực làm việc được phân quyền
          </Link>
          .
        </Alert>
      )}

      <div className="space-y-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--card)] p-4 shadow-xs">
        <DiscoverySearchAutocomplete
          initialQuery={state.q}
          filters={{
            cinemaClusterId: state.cinemaClusterId,
            date: state.date,
            format: state.format,
            timeSlot: state.timeSlot,
          }}
          fromSearch={location.search}
          onSubmitSearch={(nextQ) => applyStatePatch({ q: nextQ })}
        />

        <div className="border-t border-[var(--border-subtle)] pt-3">
          <DiscoveryFilterBar
            clusters={clusters}
            values={{
              cinemaClusterId: state.cinemaClusterId,
              date: state.date,
              format: state.format,
              timeSlot: state.timeSlot,
              sort: state.sort,
            }}
            showSort={true}
            embedded={true}
            hasActiveFilters={activeFilters}
            onChange={applyStatePatch}
            onReset={handleResetAll}
          />
        </div>
      </div>

      {moviesQuery.isLoading ? (
        <div
          aria-label="Đang tải danh sách phim"
          aria-busy="true"
          className="grid grid-cols-1 gap-4 md:grid-cols-[repeat(auto-fill,minmax(270px,1fr))]"
        >
          {Array.from({ length: 6 }).map((_, index) => (
            <Card key={index} className="space-y-3 p-4">
              <Skeleton className="aspect-[2/3] w-full" />
              <Skeleton className="h-6 w-3/4" />
              <Skeleton className="h-4 w-1/2" />
              <div className="flex gap-2 pt-2">
                <Skeleton className="h-11 w-24" />
                <Skeleton className="h-11 w-24" />
              </div>
            </Card>
          ))}
        </div>
      ) : mappedError ? (
        <Alert variant={mappedError.variant} title={mappedError.title}>
          <p>{mappedError.message}</p>
          <div className="mt-3">
            {mappedError.kind === "validation" ? (
              <Button
                type="button"
                variant="outline"
                size="compact"
                onClick={handleResetAll}
              >
                Xóa bộ lọc
              </Button>
            ) : (
              <Button
                type="button"
                variant="outline"
                size="compact"
                onClick={() => moviesQuery.refetch()}
              >
                Thử tải lại
              </Button>
            )}
          </div>
        </Alert>
      ) : items.length === 0 ? (
        activeFilters ? (
          <EmptyState
            title="Không tìm thấy phim phù hợp"
            description="Không có phim hoặc suất chiếu nào khớp với bộ lọc hiện tại."
            actionLabel="Xóa bộ lọc"
            onAction={handleResetAll}
          />
        ) : (
          <EmptyState
            title="Chưa có phim đang mở"
            description="Danh sách phim đang chiếu sẽ hiển thị tại đây ngay khi được cập nhật."
          />
        )
      ) : (
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-4 md:grid-cols-[repeat(auto-fill,minmax(270px,1fr))]">
            {items.map((movie) => (
              <MovieDiscoveryCard
                key={movie.id}
                movie={movie}
                fromSearch={location.search}
                isOperationalView={isOperational}
              />
            ))}
          </div>

          {data && (
            <Pagination
              page={state.page}
              pageSize={data.pageSize}
              totalItems={data.totalItems}
              itemCount={items.length}
              itemLabel="phim"
              onPageChange={(nextPage) => applyStatePatch({ page: nextPage })}
            />
          )}
        </div>
      )}
    </section>
  );
}
