import { ArrowLeft, Calendar, Clock } from "lucide-react";
import { useId, useState } from "react";
import { Link, useLocation, useParams, useSearchParams } from "react-router";
import { ROLES } from "@cinema-booking-system/shared/contracts";
import {
  buildMovieSharePath,
  buildShowtimeSharePath,
} from "@cinema-booking-system/shared/domain";
import {
  formatCinemaDate,
  formatCinemaTime,
} from "@cinema-booking-system/shared/formatters";
import { DiscoveryFilterBar } from "../components/discovery/discovery-filter-bar.jsx";
import { ShareButton } from "../components/discovery/share-button.jsx";
import { Alert } from "../components/ui/alert.jsx";
import { Badge } from "../components/ui/badge.jsx";
import { Button } from "../components/ui/button.jsx";
import { Card } from "../components/ui/card.jsx";
import { EmptyState } from "../components/ui/empty-state.jsx";
import { Pagination } from "../components/ui/pagination.jsx";
import { PosterImage } from "../components/ui/poster-image.jsx";
import { Skeleton } from "../components/ui/skeleton.jsx";
import { Toast } from "../components/ui/toast.jsx";
import { useAuthSession } from "../features/auth/auth-context.jsx";
import { getDefaultHomeForRole } from "../features/auth/redirect.js";
import {
  usePublicCinemaClusters,
  usePublicMovieDetail,
  usePublicShowtimes,
} from "../features/discovery/hooks.js";
import {
  hasActiveShowtimeFilters,
  parseShowtimeFilterSearchParams,
  resolveDiscoveryBackSearch,
  updateShowtimeFilterSearchParams,
} from "../features/discovery/url-state.js";
import { mapDiscoveryApiError } from "../features/discovery/validation-messages.js";

/**
 * Group chronologically ordered showtimes into cinema-local Date -> Cluster — Room (Format).
 * @param {Array<{
 *   id: string,
 *   cinema: { id: string, name: string },
 *   roomName: string,
 *   scheduledStart: string,
 *   format: string,
 *   bookable: boolean,
 * }>} items
 */
function groupShowtimesByDateAndRoom(items) {
  /** @type {Map<string, Map<string, { label: string, showtimes: typeof items }>>} */
  const dateMap = new Map();

  for (const showtime of items) {
    const dateLabel = formatCinemaDate(showtime.scheduledStart);
    let roomMap = dateMap.get(dateLabel);
    if (!roomMap) {
      roomMap = new Map();
      dateMap.set(dateLabel, roomMap);
    }

    const formatText = String(showtime.format).toUpperCase();
    const roomKey = `${showtime.cinema.id}::${showtime.roomName}::${formatText}`;
    let roomGroup = roomMap.get(roomKey);
    if (!roomGroup) {
      roomGroup = {
        label: `${showtime.cinema.name} — ${showtime.roomName} (${formatText})`,
        showtimes: [],
      };
      roomMap.set(roomKey, roomGroup);
    }
    roomGroup.showtimes.push(showtime);
  }

  return Array.from(dateMap.entries()).map(([dateLabel, roomMap]) => ({
    dateLabel,
    rooms: Array.from(roomMap.entries()).map(([key, value]) => ({
      key,
      label: value.label,
      showtimes: value.showtimes,
    })),
  }));
}

const DESCRIPTION_PREVIEW_MAX_CHARS = 280;
const DESCRIPTION_PREVIEW_MAX_LINES = 4;

/**
 * Determine whether a movie description exceeds preview limits and needs expand/collapse controls.
 * @param {string} description
 * @returns {boolean}
 */
function isCollapsibleDescription(description) {
  if (typeof description !== "string") {
    return false;
  }
  return (
    description.length > DESCRIPTION_PREVIEW_MAX_CHARS ||
    description.split(/\r?\n/).length > DESCRIPTION_PREVIEW_MAX_LINES
  );
}

/**
 * Trim a long movie description cleanly to a word/line boundary for collapsed preview.
 * @param {string} description
 * @returns {string}
 */
function buildCollapsedDescription(description) {
  const lines = description.split(/\r?\n/);
  let preview =
    lines.length > DESCRIPTION_PREVIEW_MAX_LINES
      ? lines.slice(0, DESCRIPTION_PREVIEW_MAX_LINES).join("\n")
      : description;

  if (preview.length > DESCRIPTION_PREVIEW_MAX_CHARS) {
    const sliced = preview.slice(0, DESCRIPTION_PREVIEW_MAX_CHARS);
    const lastSpace = sliced.lastIndexOf(" ");
    preview = (lastSpace > 180 ? sliced.slice(0, lastSpace) : sliced).trimEnd();
  }

  return `${preview.replace(/[.,;:!?\s]+$/u, "")}...`;
}

/**
 * Render movie synopsis with automatic collapse and accessible Xem thêm / Thu gọn toggle
 * when content exceeds preview limits (`SCR-PUB-02`).
 * @param {{ description: string }} props
 */
function MovieDescription({ description }) {
  const descriptionId = useId();
  const [expanded, setExpanded] = useState(false);

  const collapsible = isCollapsibleDescription(description);
  const isExpanded = !collapsible || expanded;
  const displayedText = isExpanded
    ? description
    : buildCollapsedDescription(description);

  return (
    <div className="space-y-1.5 border-t border-[var(--border-subtle)] pt-4">
      <h2 className="text-sm font-semibold uppercase tracking-wide text-[var(--muted-foreground)]">
        Nội dung phim
      </h2>
      <p
        id={descriptionId}
        className="max-w-3xl whitespace-pre-line text-base leading-relaxed text-[var(--foreground)]"
      >
        {displayedText}
      </p>
      {collapsible && (
        <div>
          <button
            type="button"
            aria-expanded={isExpanded}
            aria-controls={descriptionId}
            onClick={() => setExpanded((prev) => !prev)}
            className="inline-flex min-h-11 items-center rounded-md px-1 text-sm font-semibold text-[var(--primary)] hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]"
          >
            {isExpanded ? "Thu gọn" : "Xem thêm"}
          </button>
        </div>
      )}
    </div>
  );
}

/**
 * Movie detail & showtime schedule page (`SCR-PUB-02`, `/movies/:movieId`).
 */
export function MovieDetailPage() {
  const { movieId = "" } = useParams();
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  const { user, isAuthenticated } = useAuthSession();
  const [shareToastMessage, setShareToastMessage] = useState(
    /** @type {string | null} */ (null),
  );
  const [shareFallback, setShareFallback] = useState(
    /** @type {{ label: string, url: string } | null} */ (null),
  );

  const isOperational =
    isAuthenticated &&
    (user?.role === ROLES.STAFF ||
      user?.role === ROLES.MANAGER ||
      user?.role === ROLES.ADMIN);

  const preservedFromSearch = resolveDiscoveryBackSearch(location.state);
  const backToListUrl = preservedFromSearch
    ? `/${preservedFromSearch}`
    : "/";

  const showtimeState = parseShowtimeFilterSearchParams(searchParams);
  const activeShowtimeFilters = hasActiveShowtimeFilters(showtimeState);

  const movieQuery = usePublicMovieDetail(movieId);
  const movie = movieQuery.data;
  const mappedMovieError = movieQuery.isError
    ? mapDiscoveryApiError(movieQuery.error, { context: "detail" })
    : null;

  const clustersQuery = usePublicCinemaClusters(undefined, {
    enabled: Boolean(movie),
  });
  const showtimesQuery = usePublicShowtimes(
    {
      page: showtimeState.page,
      pageSize: 20,
      movieId,
      cinemaClusterId: showtimeState.cinemaClusterId,
      date: showtimeState.date,
      format: showtimeState.format,
      timeSlot: showtimeState.timeSlot,
    },
    { enabled: Boolean(movie) },
  );

  const clusters = clustersQuery.data?.items ?? [];
  const showtimesData = showtimesQuery.data;
  const showtimeItems = showtimesData?.items ?? [];
  const groupedShowtimes = groupShowtimesByDateAndRoom(showtimeItems);
  const mappedShowtimeError = showtimesQuery.isError
    ? mapDiscoveryApiError(showtimesQuery.error, { context: "showtimes" })
    : null;

  /** @param {Partial<typeof showtimeState>} patch */
  function applyShowtimePatch(patch) {
    setSearchParams(updateShowtimeFilterSearchParams(searchParams, patch), {
      state: { fromSearch: preservedFromSearch },
    });
  }

  function handleResetShowtimeFilters() {
    setSearchParams(new URLSearchParams(), {
      state: { fromSearch: preservedFromSearch },
    });
  }

  /** @param {string} message */
  function handleShareCopied(message) {
    setShareFallback(null);
    setShareToastMessage(message);
  }

  /**
   * @param {string} label
   * @param {string} url
   */
  function handleShareFallback(label, url) {
    setShareToastMessage(null);
    setShareFallback({ label, url });
  }

  return (
    <section
      aria-labelledby={movie ? "movie-detail-heading" : "movie-detail-status"}
      className="space-y-6"
    >
      <div>
        <Link
          to={backToListUrl}
          className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-[var(--border)] bg-[var(--card)] px-3.5 py-2 text-sm font-semibold text-[var(--foreground)] transition-colors hover:bg-[var(--muted)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]"
        >
          <ArrowLeft aria-hidden="true" className="h-4 w-4" />
          <span>Quay lại danh sách</span>
        </Link>
      </div>

      <Toast
        message={shareToastMessage}
        onDismiss={() => setShareToastMessage(null)}
        className="fixed inset-x-4 bottom-4 z-50 shadow-lg md:inset-x-auto md:right-6 md:bottom-6 md:w-full md:max-w-md"
      />

      {shareFallback && (
        <Alert
          variant="warning"
          title={`Không thể tự động sao chép liên kết chia sẻ ${shareFallback.label}`}
          className="fixed inset-x-4 bottom-4 z-50 shadow-lg md:inset-x-auto md:right-6 md:bottom-6 md:w-full md:max-w-md"
        >
          <p className="break-all">
            Vui lòng sao chép thủ công:{" "}
            <a
              href={shareFallback.url}
              className="font-semibold underline"
            >
              {shareFallback.url}
            </a>
          </p>
          <div className="mt-2">
            <Button
              type="button"
              variant="outline"
              size="compact"
              onClick={() => setShareFallback(null)}
            >
              Đóng
            </Button>
          </div>
        </Alert>
      )}

      {isOperational && user && (
        <Alert
          variant="info"
          title={`Chỉ xem công khai — Tài khoản ${user.fullName}`}
        >
          Tài khoản vận hành chỉ xem thông tin phim và lịch chiếu, không sử dụng
          luồng đặt vé. Chuyển về{" "}
          <Link
            to={getDefaultHomeForRole(user.role)}
            className="font-semibold underline"
          >
            khu vực làm việc được phân quyền
          </Link>
          .
        </Alert>
      )}

      {movieQuery.isLoading ? (
        <Card
          aria-label="Đang tải thông tin phim"
          aria-busy="true"
          className="grid grid-cols-1 gap-6 p-6 md:grid-cols-[240px_1fr]"
        >
          <Skeleton className="aspect-[2/3] w-full" />
          <div className="space-y-4">
            <Skeleton className="h-8 w-2/3" />
            <Skeleton className="h-5 w-1/3" />
            <Skeleton className="h-24 w-full" />
          </div>
        </Card>
      ) : mappedMovieError ? (
        <div id="movie-detail-status" className="space-y-4">
          <Alert
            variant={mappedMovieError.variant}
            title={mappedMovieError.title}
          >
            <p>{mappedMovieError.message}</p>
            <div className="mt-4 flex flex-wrap gap-3">
              <Link
                to="/"
                className="inline-flex min-h-11 items-center justify-center rounded-lg bg-[var(--primary)] px-4 py-2 text-sm font-semibold text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]"
              >
                Về trang chủ
              </Link>
              {mappedMovieError.kind === "load_error" && (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => movieQuery.refetch()}
                >
                  Thử tải lại
                </Button>
              )}
            </div>
          </Alert>
        </div>
      ) : movie ? (
        <>
          <Card className="grid grid-cols-1 gap-6 p-6 md:grid-cols-[240px_1fr]">
            <div className="mx-auto w-full max-w-[240px] md:mx-0">
              <PosterImage posterUrl={movie.posterUrl} title={movie.title} />
            </div>

            <div className="space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-2">
                  <h1
                    id="movie-detail-heading"
                    className="text-[28px] font-bold leading-tight text-[var(--foreground)] md:text-[32px]"
                  >
                    {movie.title}
                  </h1>

                  <div className="flex flex-wrap items-center gap-2 text-sm text-[var(--muted-foreground)]">
                    <span className="inline-flex items-center gap-1.5 font-medium text-[var(--foreground)]">
                      <Clock aria-hidden="true" className="h-4 w-4" />
                      <span>{movie.durationMinutes} phút</span>
                    </span>
                  </div>
                </div>

                <ShareButton
                  sharePath={buildMovieSharePath(movie.id)}
                  label="Chia sẻ phim"
                  ariaLabel={`Chia sẻ phim ${movie.title}`}
                  onCopied={() =>
                    handleShareCopied("Đã sao chép liên kết chia sẻ phim.")
                  }
                  onFallback={(url) => handleShareFallback("phim", url)}
                />
              </div>

              {movie.genres && movie.genres.length > 0 && (
                <ul className="flex flex-wrap gap-1.5" aria-label="Thể loại phim">
                  {movie.genres.map((genre) => (
                    <li key={genre.id}>
                      <Badge variant="neutral">{genre.name}</Badge>
                    </li>
                  ))}
                </ul>
              )}

              <MovieDescription key={movie.id} description={movie.description} />
            </div>
          </Card>

          <section aria-labelledby="showtimes-heading" className="space-y-4">
            <h2
              id="showtimes-heading"
              className="text-xl font-bold text-[var(--foreground)]"
            >
              Lịch suất chiếu
            </h2>

            <DiscoveryFilterBar
              clusters={clusters}
              values={{
                cinemaClusterId: showtimeState.cinemaClusterId,
                date: showtimeState.date,
                format: showtimeState.format,
                timeSlot: showtimeState.timeSlot,
              }}
              showSort={false}
              hasActiveFilters={activeShowtimeFilters}
              onChange={applyShowtimePatch}
              onReset={handleResetShowtimeFilters}
            />

            {showtimesQuery.isLoading ? (
              <Card
                aria-label="Đang tải suất chiếu"
                aria-busy="true"
                className="space-y-3 p-4"
              >
                <Skeleton className="h-6 w-40" />
                <div className="flex flex-wrap gap-2">
                  <Skeleton className="h-11 w-32" />
                  <Skeleton className="h-11 w-32" />
                  <Skeleton className="h-11 w-32" />
                </div>
              </Card>
            ) : mappedShowtimeError ? (
              <Alert
                variant={mappedShowtimeError.variant}
                title={mappedShowtimeError.title}
              >
                <p>{mappedShowtimeError.message}</p>
                <div className="mt-3">
                  {mappedShowtimeError.kind === "validation" ? (
                    <Button
                      type="button"
                      variant="outline"
                      size="compact"
                      onClick={handleResetShowtimeFilters}
                    >
                      Xóa bộ lọc
                    </Button>
                  ) : (
                    <Button
                      type="button"
                      variant="outline"
                      size="compact"
                      onClick={() => showtimesQuery.refetch()}
                    >
                      Thử tải lại
                    </Button>
                  )}
                </div>
              </Alert>
            ) : groupedShowtimes.length === 0 ? (
              <EmptyState
                title="Không có suất chiếu phù hợp"
                description={
                  activeShowtimeFilters
                    ? "Thử thay đổi rạp, ngày, định dạng hoặc khung giờ để xem thêm suất chiếu."
                    : "Hiện chưa có suất chiếu công khai nào cho phim này."
                }
                actionLabel={activeShowtimeFilters ? "Xóa bộ lọc" : undefined}
                onAction={
                  activeShowtimeFilters ? handleResetShowtimeFilters : undefined
                }
              />
            ) : (
              <div className="space-y-4">
                {groupedShowtimes.map((dateGroup) => (
                  <Card key={dateGroup.dateLabel} className="space-y-4 p-5">
                    <div className="flex items-center gap-2 border-b border-[var(--border-subtle)] pb-2">
                      <Calendar
                        aria-hidden="true"
                        className="h-4 w-4 text-[var(--primary)]"
                      />
                      <h3 className="text-base font-bold text-[var(--foreground)]">
                        {dateGroup.dateLabel}
                      </h3>
                    </div>

                    <div className="space-y-4">
                      {dateGroup.rooms.map((roomGroup) => (
                        <div key={roomGroup.key} className="space-y-2">
                          <h4 className="text-sm font-semibold text-[var(--muted-foreground)]">
                            {roomGroup.label}
                          </h4>

                          <div className="flex flex-wrap gap-2.5">
                            {roomGroup.showtimes.map((showtime) => {
                              const timeText = formatCinemaTime(
                                showtime.scheduledStart,
                              );
                              const renderShareSegment = (dividerClassName) => (
                                <ShareButton
                                  compact
                                  variant="segmented"
                                  className={dividerClassName}
                                  sharePath={buildShowtimeSharePath(showtime.id)}
                                  ariaLabel={`Chia sẻ suất chiếu ${timeText} · ${String(showtime.format).toUpperCase()} · ${showtime.cinema.name}`}
                                  onCopied={() =>
                                    handleShareCopied(
                                      `Đã sao chép liên kết chia sẻ suất chiếu ${timeText}.`,
                                    )
                                  }
                                  onFallback={(url) =>
                                    handleShareFallback(
                                      `suất chiếu ${timeText}`,
                                      url,
                                    )
                                  }
                                />
                              );

                              if (!showtime.bookable) {
                                return (
                                  <div
                                    key={showtime.id}
                                    className="inline-flex items-stretch rounded-lg border border-[var(--border-subtle)] bg-[var(--muted)] opacity-65 transition-opacity hover:opacity-90"
                                  >
                                    <button
                                      type="button"
                                      disabled
                                      className="inline-flex min-h-11 min-w-11 cursor-not-allowed items-center justify-center rounded-l-[7px] px-3.5 py-2 text-sm font-medium text-[var(--muted-foreground)]"
                                    >
                                      {`${timeText} · Ngừng mở bán`}
                                    </button>
                                    {renderShareSegment(
                                      "border-[var(--border-subtle)] hover:bg-[var(--card)]",
                                    )}
                                  </div>
                                );
                              }

                              if (isOperational) {
                                return (
                                  <div
                                    key={showtime.id}
                                    className="inline-flex items-stretch rounded-lg border border-[var(--border)] bg-[var(--muted)]"
                                  >
                                    <span className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-l-[7px] px-3.5 py-2 text-sm font-semibold text-[var(--foreground)]">
                                      {`${timeText} · Mở bán`}
                                    </span>
                                    {renderShareSegment(
                                      "border-[var(--border)]/30 hover:bg-[var(--card)]",
                                    )}
                                  </div>
                                );
                              }

                              return (
                                <div
                                  key={showtime.id}
                                  className="inline-flex items-stretch rounded-lg border border-[var(--primary)] bg-[var(--card)]"
                                >
                                  <Link
                                    to={`/showtimes/${showtime.id}/seats`}
                                    className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-l-[7px] px-3.5 py-2 text-sm font-semibold text-[var(--primary)] transition-colors hover:bg-[var(--primary)] hover:text-[var(--primary-foreground)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]"
                                  >
                                    {`${timeText} · Đặt vé`}
                                  </Link>
                                  {renderShareSegment(
                                    "border-[var(--primary)]/25",
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      ))}
                    </div>
                  </Card>
                ))}

                {showtimesData && (
                  <Pagination
                    page={showtimeState.page}
                    pageSize={showtimesData.pageSize}
                    totalItems={showtimesData.totalItems}
                    itemCount={showtimeItems.length}
                    itemLabel="suất chiếu"
                    onPageChange={(nextPage) =>
                      applyShowtimePatch({ page: nextPage })
                    }
                  />
                )}
              </div>
            )}
          </section>
        </>
      ) : null}
    </section>
  );
}
