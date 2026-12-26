import { ERROR_CODES, ROLES } from "@cinema-booking-system/shared/contracts";
import { getDefaultReportDateRange } from "@cinema-booking-system/shared/domain";
import {
  AlertCircle,
  BarChart3,
  Info,
  RefreshCw,
  RotateCcw,
} from "lucide-react";
import {
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useMemo,
  useState,
} from "react";
import { useLocation, useSearchParams } from "react-router";
import { Button } from "../../components/ui/button.jsx";
import { Skeleton } from "../../components/ui/skeleton.jsx";
import {
  mapApiErrorToFeedback,
  normalizeApiError,
} from "../../lib/api-error.js";
import { cn } from "../../lib/cn.js";
import { useAuthSession } from "../auth/auth-context.jsx";
import {
  DEFAULT_REPORT_PAGE_SIZE,
  formatReportPeriodLabel,
  formatRetryButtonLabel,
  getAvailableGroupTabs,
  getClampedReportPage,
  getDefaultGroupByForRole,
  getGroupTabMeta,
  mergeReportOptionPages,
  parseReportSearchParams,
  resolveAppliedCinemaLabel,
  resolveAppliedMovieLabel,
  retryGuidance,
  serializeReportSearchParams,
  validateReportDraftFilters,
} from "./helpers.js";
import { useBusinessReportQuery, useReportOptionsQuery } from "./queries.js";
import { ReportBreakdownTable } from "./report-breakdown-table.jsx";
import { ReportFilterBar } from "./report-filter-bar.jsx";
import { ReportKpiGrid } from "./report-kpi-grid.jsx";
import { useRetryCooldown } from "./use-retry-cooldown.js";

const LazyReportsBarChart = lazy(() => import("./reports-chart.jsx"));

function ChartLoadingSkeleton() {
  return (
    <div
      role="status"
      aria-label="Đang tải biểu đồ thống kê"
      className="flex h-[290px] items-end justify-around gap-6 rounded-lg bg-[var(--muted)]/50 px-8 py-6"
    >
      <Skeleton className="h-44 w-20 rounded-t-md" />
      <Skeleton className="h-32 w-20 rounded-t-md" />
      <Skeleton className="h-24 w-20 rounded-t-md" />
    </div>
  );
}

function InitialReportSkeleton() {
  return (
    <div
      role="status"
      aria-label="Đang tải dữ liệu báo cáo"
      className="space-y-5"
    >
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <Skeleton className="h-32 rounded-xl" />
        <Skeleton className="h-32 rounded-xl" />
        <Skeleton className="h-32 rounded-xl" />
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Skeleton className="h-20 rounded-xl" />
        <Skeleton className="h-20 rounded-xl" />
        <Skeleton className="h-20 rounded-xl" />
      </div>
      <Skeleton className="h-80 rounded-xl" />
      <Skeleton className="h-64 rounded-xl" />
    </div>
  );
}

/**
 * `SCR-OPS-07` — Business Reports & Statistics (`/operations/reports`).
 * Implements Manager single-cluster and Admin system-wide reporting (`FR-18`, `UC-23`,
 * `BR-89`–`BR-90`, `BR-92`, `BR-94`–`BR-97`, `BR-106`, `DEC-08`, `REPORT-01`–`REPORT-04`).
 */
export function BusinessReportsPage() {
  const { user } = useAuthSession();
  const isAdmin = user?.role === ROLES.ADMIN;
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  const defaultRange = useMemo(() => getDefaultReportDateRange(), []);

  const appliedFilters = useMemo(
    () =>
      parseReportSearchParams(searchParams, {
        role: user?.role,
        defaultRange,
      }),
    [searchParams, user?.role, defaultRange],
  );

  const appliedDateValidation = validateReportDraftFilters({
    dateFrom: appliedFilters.dateFrom,
    dateTo: appliedFilters.dateTo,
  });

  // Key dirty draft edits by location.key + URL filter tuple and clear on submit/reset
  // so Browser Back/Forward always restores the exact URL filter values cleanly.
  const draftScopeKey = `${location.key}|${appliedFilters.dateFrom}|${appliedFilters.dateTo}|${appliedFilters.cinemaId}|${appliedFilters.movieId}`;
  const urlDraft = useMemo(
    () => ({
      scopeKey: draftScopeKey,
      dateFrom: appliedFilters.dateFrom,
      dateTo: appliedFilters.dateTo,
      cinemaId: appliedFilters.cinemaId,
      movieId: appliedFilters.movieId,
      validationError: appliedDateValidation.valid
        ? {
            field: /** @type {"dateFrom" | "dateTo" | null} */ (null),
            message: /** @type {string | null} */ (null),
          }
        : {
            field: appliedDateValidation.field,
            message: appliedDateValidation.message,
          },
    }),
    [
      draftScopeKey,
      appliedFilters.dateFrom,
      appliedFilters.dateTo,
      appliedFilters.cinemaId,
      appliedFilters.movieId,
      appliedDateValidation.valid,
      appliedDateValidation.field,
      appliedDateValidation.message,
    ],
  );

  const [dirtyDraft, setDirtyDraft] = useState(
    /** @type {typeof urlDraft | null} */ (null),
  );
  const activeDraft =
    dirtyDraft && dirtyDraft.scopeKey === draftScopeKey ? dirtyDraft : urlDraft;

  /** @param {Partial<typeof urlDraft>} patch */
  function updateDraft(patch) {
    setDirtyDraft((prev) => {
      const base = prev && prev.scopeKey === draftScopeKey ? prev : urlDraft;
      return { ...base, ...patch, scopeKey: draftScopeKey };
    });
  }

  const navigateWithFilters = useCallback(
    /**
     * @param {{
     *   dateFrom: string,
     *   dateTo: string,
     *   cinemaId?: string,
     *   movieId?: string,
     *   groupBy: string,
     *   page?: number,
     * }} nextFilters
     * @param {{ replace?: boolean }} [options]
     */
    (nextFilters, { replace = false } = {}) => {
      setSearchParams(
        serializeReportSearchParams(
          {
            ...nextFilters,
            cinemaId: isAdmin ? (nextFilters.cinemaId ?? "") : "",
          },
          user?.role,
        ),
        replace ? { replace: true } : undefined,
      );
    },
    [isAdmin, setSearchParams, user?.role],
  );

  const optionsQuery = useReportOptionsQuery();
  const reportQuery = useBusinessReportQuery({
    dateFrom: appliedFilters.dateFrom,
    dateTo: appliedFilters.dateTo,
    cinemaId: appliedFilters.cinemaId,
    movieId: appliedFilters.movieId,
    groupBy: appliedFilters.groupBy,
    page: appliedFilters.page,
    pageSize: DEFAULT_REPORT_PAGE_SIZE,
    enabled: appliedDateValidation.valid,
  });

  const reportCooldownSeconds = useRetryCooldown(reportQuery.until);
  const optionsCooldownSeconds = useRetryCooldown(optionsQuery.until);
  const groupTabs = getAvailableGroupTabs(user?.role);

  const mergedOptions = useMemo(
    () => mergeReportOptionPages(optionsQuery.data?.pages),
    [optionsQuery.data?.pages],
  );
  const cinemas = mergedOptions.cinemas;
  const movies = mergedOptions.movies;
  const hasLoadedOptions = Boolean(optionsQuery.data?.pages?.length);
  const optionsError = optionsQuery.isError
    ? optionsQuery.error
    : optionsQuery.staleError;
  const optionsRefreshing = Boolean(
    hasLoadedOptions &&
    optionsQuery.isFetching &&
    !optionsQuery.isFetchingNextPage,
  );
  const optionsStale = Boolean(hasLoadedOptions && optionsError);
  const assignedCinemaName =
    mergedOptions.scope?.cinema?.name ??
    reportQuery.data?.scope?.cinema?.name ??
    "";

  const pageHeading = isAdmin
    ? "Báo cáo thống kê — Toàn hệ thống"
    : assignedCinemaName
      ? `Báo cáo thống kê — ${assignedCinemaName}`
      : "Báo cáo thống kê";

  const lockedClusterDisplay = assignedCinemaName
    ? `${assignedCinemaName} (Phạm vi Manager)`
    : optionsError
      ? "Không tải được tên cụm rạp (Phạm vi Manager)"
      : "Đang tải cụm rạp được phân công...";

  // Strictly pair rendered figures with the response's own `filters` & `scope` (`REPORT-01`).
  const displayedReport = reportQuery.isError
    ? null
    : (reportQuery.data ?? null);
  const isRecalculating = Boolean(
    displayedReport &&
    (reportQuery.isPlaceholderData || reportQuery.isFetching),
  );
  const isInitialLoading =
    appliedDateValidation.valid && reportQuery.isPending && !displayedReport;

  const normalizedError = reportQuery.isError
    ? normalizeApiError(reportQuery.error)
    : null;
  const reportFeedback = reportQuery.isError
    ? mapApiErrorToFeedback(reportQuery.error, { allowRetry: true })
    : null;
  const isOutOfScopeError =
    normalizedError?.status === 404 ||
    normalizedError?.code === ERROR_CODES.RESOURCE_NOT_FOUND;
  const isRateLimitedError =
    normalizedError?.status === 429 ||
    normalizedError?.code === ERROR_CODES.RATE_LIMIT_EXCEEDED;

  const displayedGroupMeta = getGroupTabMeta(
    displayedReport?.filters?.groupBy ?? appliedFilters.groupBy,
  );
  const displayedPeriodLabel = displayedReport
    ? formatReportPeriodLabel(
        displayedReport.filters.dateFrom,
        displayedReport.filters.dateTo,
      )
    : formatReportPeriodLabel(appliedFilters.dateFrom, appliedFilters.dateTo);

  const displayedScopeLabel = !displayedReport
    ? isAdmin
      ? "Toàn hệ thống — Tất cả cụm rạp"
      : assignedCinemaName || "Cụm rạp được phân công"
    : !displayedReport.scope.isSystemWide
      ? (displayedReport.scope.cinema?.name ?? "Cụm rạp được phân công")
      : displayedReport.scope.cinema
        ? `Toàn hệ thống — ${displayedReport.scope.cinema.name}`
        : "Toàn hệ thống — Tất cả cụm rạp";

  const displayedMovieLabel = resolveAppliedMovieLabel({
    movieId: displayedReport?.filters?.movieId ?? null,
    movies,
    breakdownItems: displayedReport?.breakdown?.items ?? [],
  });

  const selectedMovieFallbackLabel =
    activeDraft.movieId && !movies.some((m) => m.id === activeDraft.movieId)
      ? resolveAppliedMovieLabel({
          movieId: activeDraft.movieId,
          movies,
          breakdownItems: displayedReport?.breakdown?.items ?? [],
        })
      : null;

  const selectedCinemaFallbackLabel =
    isAdmin &&
    activeDraft.cinemaId &&
    !cinemas.some((c) => c.id === activeDraft.cinemaId)
      ? resolveAppliedCinemaLabel({
          cinemaId: activeDraft.cinemaId,
          cinemas,
          scopeCinema: displayedReport?.scope?.cinema ?? null,
          breakdownItems: displayedReport?.breakdown?.items ?? [],
        })
      : null;

  const clampedPage = getClampedReportPage(displayedReport?.breakdown);
  const isOutOfRangePage = clampedPage !== null;

  useEffect(() => {
    if (
      !clampedPage ||
      reportQuery.isFetching ||
      reportQuery.isPlaceholderData ||
      appliedFilters.page === clampedPage
    ) {
      return;
    }
    navigateWithFilters(
      { ...appliedFilters, page: clampedPage },
      { replace: true },
    );
  }, [
    appliedFilters,
    clampedPage,
    navigateWithFilters,
    reportQuery.isFetching,
    reportQuery.isPlaceholderData,
  ]);

  /** @param {import("react").FormEvent<HTMLFormElement>} event */
  function handleApplyFilters(event) {
    event.preventDefault();
    const check = validateReportDraftFilters({
      dateFrom: activeDraft.dateFrom,
      dateTo: activeDraft.dateTo,
    });
    if (!check.valid) {
      updateDraft({
        validationError: { field: check.field, message: check.message },
      });
      return;
    }
    setDirtyDraft(null);
    navigateWithFilters({
      dateFrom: activeDraft.dateFrom,
      dateTo: activeDraft.dateTo,
      cinemaId: activeDraft.cinemaId,
      movieId: activeDraft.movieId,
      groupBy: appliedFilters.groupBy,
      page: 1,
    });
  }

  function handleResetFilters() {
    const freshRange = getDefaultReportDateRange();
    setDirtyDraft(null);
    navigateWithFilters({
      dateFrom: freshRange.dateFrom,
      dateTo: freshRange.dateTo,
      cinemaId: "",
      movieId: "",
      groupBy: getDefaultGroupByForRole(user?.role),
      page: 1,
    });
  }

  /** @param {"movie" | "cinema" | "date" | "cinema_movie"} nextGroupBy */
  function handleGroupChange(nextGroupBy) {
    if (nextGroupBy === appliedFilters.groupBy) return;
    navigateWithFilters({ ...appliedFilters, groupBy: nextGroupBy, page: 1 });
  }

  /** @param {number} nextPage */
  function handlePageChange(nextPage) {
    navigateWithFilters({ ...appliedFilters, page: nextPage });
  }

  const isZeroCapacity = Boolean(
    displayedReport && displayedReport.totals.sellablePhysicalSeats === 0,
  );

  return (
    <section
      aria-labelledby="reports-page-heading"
      className="mx-auto w-full max-w-6xl space-y-5"
    >
      <header className="flex flex-wrap items-center justify-between gap-2">
        <h1
          id="reports-page-heading"
          className="text-2xl font-bold tracking-tight text-[var(--foreground)] md:text-[28px]"
        >
          {pageHeading}
        </h1>
      </header>

      <ReportFilterBar
        isAdmin={isAdmin}
        dateFrom={activeDraft.dateFrom}
        dateTo={activeDraft.dateTo}
        cinemaId={activeDraft.cinemaId}
        movieId={activeDraft.movieId}
        cinemas={cinemas}
        movies={movies}
        selectedCinemaFallbackLabel={selectedCinemaFallbackLabel}
        selectedMovieFallbackLabel={selectedMovieFallbackLabel}
        lockedClusterDisplay={lockedClusterDisplay}
        validationError={activeDraft.validationError}
        optionsError={optionsError}
        optionsCooldownSeconds={optionsCooldownSeconds}
        optionsFetching={optionsQuery.isFetching}
        optionsRefreshing={optionsRefreshing}
        optionsStale={optionsStale}
        hasMoreOptions={Boolean(optionsQuery.hasNextPage)}
        loadingMoreOptions={optionsQuery.isFetchingNextPage}
        onDateFromChange={(value) =>
          updateDraft({
            dateFrom: value,
            ...(activeDraft.validationError.message
              ? { validationError: { field: null, message: null } }
              : {}),
          })
        }
        onDateToChange={(value) =>
          updateDraft({
            dateTo: value,
            ...(activeDraft.validationError.message
              ? { validationError: { field: null, message: null } }
              : {}),
          })
        }
        onCinemaChange={(value) => updateDraft({ cinemaId: value })}
        onMovieChange={(value) => updateDraft({ movieId: value })}
        onApply={handleApplyFilters}
        onReset={handleResetFilters}
        onRetryOptions={() => {
          if (optionsCooldownSeconds > 0) return;
          if (optionsQuery.isFetchNextPageError && !optionsQuery.staleError) {
            void optionsQuery.fetchNextPage();
          } else {
            void optionsQuery.refetch();
          }
        }}
        onLoadMoreOptions={() => {
          if (
            optionsCooldownSeconds > 0 ||
            optionsQuery.isFetchingNextPage ||
            !optionsQuery.hasNextPage
          ) {
            return;
          }
          void optionsQuery.fetchNextPage();
        }}
      />

      {/* REPORT-04 API / Out-of-Scope / 429 Error Recovery (Figma 10-19992 — never fabricates 0s) */}
      {reportQuery.isError && (
        <div
          role="alert"
          aria-live="assertive"
          className="flex flex-col items-start justify-between gap-4 rounded-xl border border-red-300 bg-[#FEF2F2] p-5 text-[var(--error-fg)] sm:flex-row sm:items-center"
        >
          <div className="flex items-start gap-3">
            <AlertCircle
              aria-hidden="true"
              className="mt-0.5 h-5 w-5 shrink-0 text-[var(--primary)]"
            />
            <div className="space-y-1">
              <h2 className="text-base font-bold text-[#991B1B]">
                {isOutOfScopeError
                  ? "Không thể truy cập phạm vi báo cáo này"
                  : isRateLimitedError
                    ? (reportFeedback?.title ?? "Tạm thời giới hạn thao tác")
                    : "Không thể tải dữ liệu báo cáo"}
              </h2>
              <p className="text-sm text-[#991B1B]">
                {isOutOfScopeError
                  ? "Cụm rạp được yêu cầu không tồn tại hoặc nằm ngoài phạm vi quản lý được phân công của tài khoản."
                  : isRateLimitedError
                    ? retryGuidance(reportCooldownSeconds)
                    : "Vui lòng kiểm tra lại khoảng thời gian hợp lệ hoặc thử kết nối lại với máy chủ thống kê."}
              </p>
              {normalizedError?.requestId && (
                <p className="text-xs text-[#991B1B]/80">
                  Mã yêu cầu: <code>{normalizedError.requestId}</code>
                </p>
              )}
            </div>
          </div>

          <div className="flex shrink-0 flex-wrap gap-2">
            {isOutOfScopeError ? (
              <Button
                type="button"
                variant="primary"
                size="compact"
                onClick={handleResetFilters}
              >
                <RotateCcw aria-hidden="true" className="h-4 w-4 shrink-0" />
                Đặt lại về phạm vi được phép
              </Button>
            ) : (
              <Button
                type="button"
                variant="primary"
                size="compact"
                disabled={reportCooldownSeconds > 0 || reportQuery.isFetching}
                onClick={() => {
                  if (reportCooldownSeconds > 0) return;
                  void reportQuery.refetch();
                }}
              >
                <RefreshCw aria-hidden="true" className="h-4 w-4 shrink-0" />
                {formatRetryButtonLabel("Thử lại", reportCooldownSeconds)}
              </Button>
            )}
          </div>
        </div>
      )}

      {isInitialLoading && <InitialReportSkeleton />}

      {displayedReport && (
        <div
          data-testid="report-results-region"
          aria-busy={isRecalculating ? "true" : "false"}
          className={cn(
            "space-y-5 transition-opacity",
            isRecalculating && "opacity-75",
          )}
        >
          {/* Blue Scope & Formula Definition Banner (strictly bound to displayedReport.filters) */}
          <div className="flex flex-col gap-2 rounded-xl border border-blue-300 bg-[#EFF6FF] px-4 py-3 text-sm text-[#1E40AF]">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="flex items-start gap-2.5">
                <Info aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />
                <div className="space-y-0.5">
                  <p className="font-semibold">
                    Phạm vi thống kê: {displayedScopeLabel} • Phim:{" "}
                    {displayedMovieLabel} ({displayedPeriodLabel}, giờ địa
                    phương Asia/Ho_Chi_Minh).
                  </p>
                  <p className="text-xs leading-relaxed text-[#1E40AF]/90">
                    Ghi nhận suất chiếu đang mở bán, đang chiếu và đã kết thúc
                    (loại trừ suất nháp; giữ lại phim/phòng/cụm rạp đã lưu trữ).
                    Doanh thu thuần = Doanh thu gộp − Hoàn tiền đã hoàn tất
                    (hoàn tiền chờ xử lý tách riêng; loại trừ giao dịch đảo hoàn
                    thanh toán chưa xác nhận). Số vé đã bán tính 1 ghế đôi = 1
                    vé; Tỷ lệ lấp đầy tính theo ghế vật lý (1 ghế đôi = 2 ghế
                    vật lý, ghế đang giữ chỗ thuộc mẫu số sức chứa).
                  </p>
                </div>
              </div>

              {isRecalculating && (
                <span
                  role="status"
                  aria-live="polite"
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-white/90 px-3 py-1 text-xs font-semibold text-[#1E40AF] ring-1 ring-blue-300"
                >
                  <RefreshCw
                    aria-hidden="true"
                    className="h-3.5 w-3.5 animate-spin"
                  />
                  Đang cập nhật báo cáo...
                </span>
              )}
            </div>
          </div>

          <ReportKpiGrid
            isAllClusters={isAdmin && !displayedReport.scope.cinema}
            totals={displayedReport.totals}
          />

          {/* REPORT-03 Zero Capacity Empty Card (Figma 10-19908) */}
          {isZeroCapacity ? (
            <div className="flex flex-col items-center justify-center rounded-xl border border-[var(--border-subtle)] bg-[var(--card)] px-6 py-12 text-center shadow-xs">
              <span
                aria-hidden="true"
                className="flex h-12 w-12 items-center justify-center rounded-full bg-[var(--muted)] text-[var(--muted-foreground)]"
              >
                <BarChart3 className="h-6 w-6" />
              </span>
              <h2 className="mt-4 text-base font-bold text-[var(--foreground)]">
                Không có dữ liệu thống kê phù hợp
              </h2>
              <p className="mt-1 max-w-md text-sm text-[var(--muted-foreground)]">
                Không phát sinh vé bán hoặc suất chiếu đủ điều kiện nào trong
                khoảng thời gian đã chọn. Hãy thử đổi bộ lọc ngày
                {isAdmin ? ", cụm rạp" : ""} hoặc phim.
              </p>
              <Button
                type="button"
                variant="outline"
                size="compact"
                onClick={handleResetFilters}
                className="mt-5"
              >
                Đặt lại bộ lọc
              </Button>
            </div>
          ) : (
            <>
              <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--card)] p-5 shadow-xs">
                <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                  <h2 className="text-base font-bold text-[var(--foreground)]">
                    {displayedGroupMeta.chartHeading}
                  </h2>

                  <div
                    role="tablist"
                    aria-label="Chiều phân tích báo cáo"
                    className="inline-flex flex-wrap rounded-lg border border-[var(--border-subtle)] bg-[var(--muted)] p-1"
                  >
                    {groupTabs.map((tab, index) => {
                      const selected = appliedFilters.groupBy === tab.id;
                      return (
                        <button
                          key={tab.id}
                          type="button"
                          role="tab"
                          aria-selected={selected}
                          tabIndex={selected ? 0 : -1}
                          onKeyDown={(event) => {
                            const last = groupTabs.length - 1;
                            let next;
                            switch (event.key) {
                              case "ArrowLeft":
                                next = index === 0 ? last : index - 1;
                                break;
                              case "ArrowRight":
                                next = index === last ? 0 : index + 1;
                                break;
                              case "Home":
                                next = 0;
                                break;
                              case "End":
                                next = last;
                                break;
                              default:
                                return;
                            }
                            event.preventDefault();
                            const tabs =
                              event.currentTarget.parentElement?.querySelectorAll(
                                "button",
                              );
                            tabs?.[next]?.focus();
                            handleGroupChange(groupTabs[next].id);
                          }}
                          onClick={() => handleGroupChange(tab.id)}
                          className={cn(
                            "min-h-9 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors",
                            "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]",
                            selected
                              ? "bg-[var(--card)] text-[var(--primary)] shadow-xs"
                              : "text-[var(--muted-foreground)] hover:text-[var(--foreground)]",
                          )}
                        >
                          {tab.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {displayedReport.breakdown.items.length > 0 ? (
                  <Suspense fallback={<ChartLoadingSkeleton />}>
                    <LazyReportsBarChart
                      items={displayedReport.breakdown.items}
                      groupBy={displayedReport.filters.groupBy}
                      chartTitle={displayedGroupMeta.chartHeading}
                    />
                  </Suspense>
                ) : (
                  <p className="py-8 text-center text-sm text-[var(--muted-foreground)]">
                    Không có mục nào trên trang này.
                  </p>
                )}
              </div>

              {isOutOfRangePage ? (
                <div
                  role="status"
                  aria-live="polite"
                  className="rounded-xl border border-[var(--border-subtle)] bg-[var(--card)] px-5 py-8 text-center text-sm text-[var(--muted-foreground)] shadow-xs"
                >
                  Đang tự động điều chỉnh về trang báo cáo hợp lệ...
                </div>
              ) : (
                <ReportBreakdownTable
                  isAdmin={isAdmin}
                  groupBy={displayedReport.filters.groupBy}
                  itemLabel={displayedGroupMeta.itemLabel}
                  captionContext={`${displayedScopeLabel}, Phim: ${displayedMovieLabel}, ${displayedPeriodLabel}`}
                  breakdown={displayedReport.breakdown}
                  disabled={isRecalculating}
                  onPageChange={handlePageChange}
                />
              )}
            </>
          )}
        </div>
      )}
    </section>
  );
}
