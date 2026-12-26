import { AlertCircle, Filter, Lock, RefreshCw, RotateCcw } from "lucide-react";
import { Alert } from "../../components/ui/alert.jsx";
import { Button } from "../../components/ui/button.jsx";
import { Input } from "../../components/ui/input.jsx";
import { Label } from "../../components/ui/label.jsx";
import { Select } from "../../components/ui/select.jsx";
import { mapApiErrorToFeedback } from "../../lib/api-error.js";
import {
  formatRetryButtonLabel,
  getRateLimitCooldownSeconds,
  retryGuidance,
} from "./helpers.js";

/**
 * Shared Manager (single-row Figma 10-19746) & Admin (2-row Figma 10-22308) filter card
 * with inline date validation (`REPORT-04`) and `OPS-13` options failure recovery (`COMMON-11`).
 *
 * @param {{
 *   isAdmin: boolean,
 *   dateFrom: string,
 *   dateTo: string,
 *   cinemaId: string,
 *   movieId: string,
 *   cinemas: Array<{ id: string, name: string, status: string }>,
 *   movies: Array<{ id: string, title: string, status: string }>,
 *   selectedCinemaFallbackLabel: string | null,
 *   selectedMovieFallbackLabel: string | null,
 *   lockedClusterDisplay: string,
 *   validationError: { field: "dateFrom" | "dateTo" | null, message: string | null },
 *   optionsError: unknown,
 *   optionsCooldownSeconds: number,
 *   optionsFetching: boolean,
 *   optionsRefreshing: boolean,
 *   optionsStale: boolean,
 *   hasMoreOptions: boolean,
 *   loadingMoreOptions: boolean,
 *   onDateFromChange: (value: string) => void,
 *   onDateToChange: (value: string) => void,
 *   onCinemaChange: (value: string) => void,
 *   onMovieChange: (value: string) => void,
 *   onApply: (event: import("react").FormEvent<HTMLFormElement>) => void,
 *   onReset: () => void,
 *   onRetryOptions: () => void,
 *   onLoadMoreOptions: () => void,
 * }} props
 */
export function ReportFilterBar({
  isAdmin,
  dateFrom,
  dateTo,
  cinemaId,
  movieId,
  cinemas,
  movies,
  selectedCinemaFallbackLabel,
  selectedMovieFallbackLabel,
  lockedClusterDisplay,
  validationError,
  optionsError,
  optionsCooldownSeconds,
  optionsFetching,
  optionsRefreshing,
  optionsStale,
  hasMoreOptions,
  loadingMoreOptions,
  onDateFromChange,
  onDateToChange,
  onCinemaChange,
  onMovieChange,
  onApply,
  onReset,
  onRetryOptions,
  onLoadMoreOptions,
}) {
  const optionsFeedback = optionsError
    ? mapApiErrorToFeedback(optionsError, { allowRetry: true })
    : null;

  const dateFromField = (
    <div className="space-y-1.5">
      <Label htmlFor="report-date-from">Từ ngày</Label>
      <Input
        id="report-date-from"
        type="date"
        value={dateFrom}
        invalid={validationError.field === "dateFrom"}
        aria-describedby={
          validationError.message ? "report-date-error" : undefined
        }
        onChange={(e) => onDateFromChange(e.target.value)}
      />
    </div>
  );

  const dateToField = (
    <div className="space-y-1.5">
      <Label htmlFor="report-date-to">Đến ngày</Label>
      <Input
        id="report-date-to"
        type="date"
        value={dateTo}
        invalid={validationError.field === "dateTo"}
        aria-describedby={
          validationError.message ? "report-date-error" : undefined
        }
        onChange={(e) => onDateToChange(e.target.value)}
      />
    </div>
  );

  const movieField = (
    <div className="space-y-1.5">
      <Label htmlFor="report-movie-select">Phim</Label>
      <Select
        id="report-movie-select"
        value={movieId}
        onChange={(e) => onMovieChange(e.target.value)}
      >
        <option value="">Tất cả phim</option>
        {movieId && selectedMovieFallbackLabel && (
          <option value={movieId}>{selectedMovieFallbackLabel}</option>
        )}
        {movies.map((movie) => (
          <option key={movie.id} value={movie.id}>
            {movie.title}
            {movie.status === "archived" ? " (Đã lưu trữ)" : ""}
          </option>
        ))}
      </Select>
    </div>
  );

  const cinemaField = isAdmin ? (
    <div className="space-y-1.5">
      <Label htmlFor="report-cinema-select">Cụm rạp</Label>
      <Select
        id="report-cinema-select"
        value={cinemaId}
        onChange={(e) => onCinemaChange(e.target.value)}
      >
        <option value="">Tất cả cụm rạp</option>
        {cinemaId && selectedCinemaFallbackLabel && (
          <option value={cinemaId}>{selectedCinemaFallbackLabel}</option>
        )}
        {cinemas.map((cinema) => (
          <option key={cinema.id} value={cinema.id}>
            {cinema.name}
            {cinema.status === "archived" ? " (Đã lưu trữ)" : ""}
          </option>
        ))}
      </Select>
    </div>
  ) : (
    <div className="space-y-1.5">
      <Label htmlFor="report-locked-cinema">Cụm rạp</Label>
      <div className="relative">
        <Lock
          aria-hidden="true"
          className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[var(--muted-foreground)]"
        />
        <Input
          id="report-locked-cinema"
          type="text"
          disabled
          readOnly
          value={lockedClusterDisplay}
          title={lockedClusterDisplay}
          className="pl-9 pr-2.5 text-[13px] text-[var(--muted-foreground)]"
        />
      </div>
    </div>
  );

  return (
    <form
      noValidate
      onSubmit={onApply}
      aria-label="Bộ lọc báo cáo thống kê"
      aria-busy={optionsRefreshing || loadingMoreOptions ? "true" : undefined}
      className="rounded-xl border border-[var(--border-subtle)] bg-[var(--card)] p-4 shadow-xs"
    >
      {isAdmin ? (
        <>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {dateFromField}
            {dateToField}
            {cinemaField}
            {movieField}
          </div>
          <div className="mt-3 flex flex-wrap justify-end gap-2 border-t border-[var(--border-subtle)] pt-3">
            <Button
              type="button"
              variant="outline"
              size="compact"
              onClick={onReset}
            >
              <RotateCcw aria-hidden="true" className="h-4 w-4 shrink-0" />
              Đặt lại
            </Button>
            <Button type="submit" variant="primary" size="compact">
              <Filter aria-hidden="true" className="h-4 w-4 shrink-0" />
              Áp dụng
            </Button>
          </div>
        </>
      ) : (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-[minmax(132px,0.9fr)_minmax(132px,0.9fr)_minmax(145px,1fr)_minmax(256px,1.95fr)_auto] lg:items-end">
          {dateFromField}
          {dateToField}
          {movieField}
          {cinemaField}
          <div className="flex flex-wrap items-center gap-2 pt-1 lg:pt-0">
            <Button type="submit" variant="primary" size="compact">
              Áp dụng
            </Button>
            <Button
              type="button"
              variant="outline"
              size="compact"
              onClick={onReset}
            >
              Đặt lại
            </Button>
          </div>
        </div>
      )}

      {validationError.message && (
        <p
          id="report-date-error"
          role="alert"
          className="mt-2.5 flex items-center gap-1.5 text-sm font-medium text-[var(--error-fg)]"
        >
          <AlertCircle aria-hidden="true" className="h-4 w-4 shrink-0" />
          <span>{validationError.message}</span>
        </p>
      )}

      {optionsRefreshing && (
        <p
          role="status"
          aria-live="polite"
          className="mt-2.5 inline-flex items-center gap-1.5 text-xs font-medium text-[#1E40AF]"
        >
          <RefreshCw aria-hidden="true" className="h-3.5 w-3.5 animate-spin" />
          <span>Đang làm mới bộ lọc...</span>
        </p>
      )}

      {hasMoreOptions && (
        <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-subtle)] pt-2.5 text-xs text-[var(--muted-foreground)]">
          <span>Còn thêm lựa chọn cụm rạp hoặc phim ở trang tiếp theo.</span>
          <Button
            type="button"
            variant="outline"
            size="compact"
            disabled={
              optionsCooldownSeconds > 0 ||
              optionsFetching ||
              loadingMoreOptions
            }
            onClick={onLoadMoreOptions}
          >
            <RefreshCw
              aria-hidden="true"
              className={
                loadingMoreOptions
                  ? "h-3.5 w-3.5 shrink-0 animate-spin"
                  : "h-3.5 w-3.5 shrink-0"
              }
            />
            {loadingMoreOptions
              ? "Đang tải thêm lựa chọn..."
              : "Tải thêm lựa chọn"}
          </Button>
        </div>
      )}

      {optionsFeedback && (
        <Alert
          variant={optionsFeedback.alertVariant}
          role="alert"
          title="Không thể tải danh sách bộ lọc cụm rạp và phim"
          className="mt-3"
        >
          <div className="flex flex-col items-start justify-between gap-3 sm:flex-row sm:items-center">
            <div className="space-y-0.5">
              {optionsStale && (
                <p className="font-medium">
                  Danh sách bộ lọc có thể đã cũ vì lần làm mới gần nhất không
                  thành công. Các lựa chọn từ lần tải trước vẫn được giữ tạm.
                </p>
              )}
              <p>
                {getRateLimitCooldownSeconds(optionsError)
                  ? retryGuidance(optionsCooldownSeconds)
                  : optionsFeedback.description}
              </p>
              {optionsFeedback.requestId && (
                <p className="text-xs opacity-80">
                  Mã yêu cầu: <code>{optionsFeedback.requestId}</code>
                </p>
              )}
            </div>
            <Button
              type="button"
              variant="outline"
              size="compact"
              disabled={optionsCooldownSeconds > 0 || optionsFetching}
              onClick={onRetryOptions}
              className="shrink-0 bg-[var(--card)]"
            >
              <RefreshCw aria-hidden="true" className="h-4 w-4 shrink-0" />
              {formatRetryButtonLabel(
                "Thử lại tải bộ lọc",
                optionsCooldownSeconds,
              )}
            </Button>
          </div>
        </Alert>
      )}
    </form>
  );
}
