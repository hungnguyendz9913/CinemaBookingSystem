import {
  AlertCircle,
  CheckCircle2,
  Clock,
  RefreshCw,
  RotateCcw,
  Ticket,
  User,
  XCircle,
} from "lucide-react";
import { Link, useLocation, useSearchParams } from "react-router";
import { Alert } from "../../components/ui/alert.jsx";
import { Badge } from "../../components/ui/badge.jsx";
import { Button } from "../../components/ui/button.jsx";
import { Input } from "../../components/ui/input.jsx";
import { Label } from "../../components/ui/label.jsx";
import { Pagination } from "../../components/ui/pagination.jsx";
import { Select } from "../../components/ui/select.jsx";
import { Skeleton } from "../../components/ui/skeleton.jsx";
import {
  BOOKING_STATUS_META,
  buildBookingsSearchParams,
  formatBookingShowtime,
  formatBookingTotal,
  parseBookingsSearchParams,
  resolveAccountReadAlert,
} from "./helpers.js";
import { useAccountBookingsQuery, useAccountReadGuard } from "./queries.js";

/**
 * Render semantic status badge matching Figma `SCR-ACC-02` iconography & Light Mode tokens.
 * @param {{ status: string }} props
 */
function BookingStatusBadge({ status }) {
  const meta = BOOKING_STATUS_META[status] ?? {
    label: status,
    badgeVariant: /** @type {const} */ ("neutral"),
  };

  let Icon = Clock;
  if (status === "confirmed") Icon = CheckCircle2;
  else if (status === "cancelled") Icon = XCircle;
  else if (status === "expired") Icon = AlertCircle;

  return (
    <Badge variant={meta.badgeVariant} className="whitespace-nowrap">
      <Icon aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
      {meta.label}
    </Badge>
  );
}

/**
 * `SCR-ACC-02` — Authenticated Customer's own booking history
 * (`FR-10`, `UC-09`, `BR-103`, `SEC-03`, `SEC-08`, `COMMON-02/04/05`).
 * @param {{ hasBookingDetailRoute?: boolean }} [props]
 */
export function AccountBookingsPage({ hasBookingDetailRoute = false } = {}) {
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  const filters = parseBookingsSearchParams(searchParams);
  const bookingsQuery = useAccountBookingsQuery(filters);
  const bookingsRead = useAccountReadGuard("bookings-load");
  const bookingsLoadAlert = resolveAccountReadAlert(
    bookingsRead.alert,
    bookingsQuery.isError,
    bookingsQuery.error,
    "bookings-load",
  );

  const currentUrl = `${location.pathname}${location.search}`;
  const data = bookingsQuery.data;
  const items = data?.items ?? [];
  const totalItems = data?.totalItems ?? 0;
  const totalPages = Math.max(1, Math.ceil(totalItems / filters.pageSize));
  const isOutOfRangePage =
    Boolean(data) && totalItems > 0 && items.length === 0 && filters.page > 1;

  /** @param {Partial<{ page: number, status: string, dateFrom: string, dateTo: string }>} patch */
  function updateFilters(patch) {
    const next = {
      page: patch.page ?? 1,
      status: patch.status !== undefined ? patch.status : filters.status,
      dateFrom:
        patch.dateFrom !== undefined ? patch.dateFrom : filters.dateFrom,
      dateTo: patch.dateTo !== undefined ? patch.dateTo : filters.dateTo,
    };
    setSearchParams(buildBookingsSearchParams(next));
  }

  function handleResetFilters() {
    setSearchParams(new URLSearchParams());
  }

  /** @param {string} bookingId */
  function renderRowAction(bookingId) {
    if (hasBookingDetailRoute) {
      return (
        <Link
          to={`/bookings/${bookingId}`}
          state={{ bookingOrigin: "history", from: currentUrl }}
          className="inline-flex min-h-11 items-center rounded-lg px-2 text-sm font-semibold text-[var(--primary)] underline underline-offset-2 hover:text-[var(--primary-hover)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]"
        >
          Xem chi tiết
        </Link>
      );
    }

    return (
      <Button
        type="button"
        variant="ghost"
        size="compact"
        disabled
        aria-describedby="booking-detail-unavailable-note"
        className="text-[var(--muted-foreground)]"
      >
        Xem chi tiết
      </Button>
    );
  }

  return (
    <section
      aria-labelledby="account-bookings-heading"
      className="mx-auto w-full max-w-6xl space-y-6"
    >
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <h1
            id="account-bookings-heading"
            className="text-2xl font-bold tracking-tight text-[var(--foreground)] md:text-[32px]"
          >
            Lịch sử đặt vé của tôi
          </h1>
          <p className="text-sm text-[var(--muted-foreground)]">
            Chỉ hiển thị các đặt vé thuộc tài khoản của bạn.
          </p>
        </div>

        <Link
          to="/account/profile"
          className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-[var(--border)] bg-[var(--card)] px-3.5 py-2 text-sm font-semibold text-[var(--foreground)] transition-colors hover:bg-[var(--muted)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]"
        >
          <User aria-hidden="true" className="h-4 w-4" />
          Hồ sơ cá nhân
        </Link>
      </div>

      {/* Filter toolbar (aligned strictly with ACC-03 allowlisted query parameters) */}
      <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--card)] p-4">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_auto] lg:items-end">
          <div className="space-y-1.5">
            <Label htmlFor="bookings-filter-status">Trạng thái</Label>
            <Select
              id="bookings-filter-status"
              value={filters.status}
              onChange={(event) =>
                updateFilters({ status: event.target.value, page: 1 })
              }
            >
              <option value="">Tất cả</option>
              <option value="confirmed">Đã xác nhận</option>
              <option value="pending">Đang chờ thanh toán</option>
              <option value="expired">Đã hết hạn</option>
              <option value="cancelled">Đã hủy</option>
            </Select>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="bookings-filter-from">Từ ngày (giờ VN)</Label>
            <Input
              id="bookings-filter-from"
              type="date"
              value={filters.dateFrom}
              invalid={filters.hasInvalidDateRange}
              onChange={(event) =>
                updateFilters({ dateFrom: event.target.value, page: 1 })
              }
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="bookings-filter-to">Đến ngày (giờ VN)</Label>
            <Input
              id="bookings-filter-to"
              type="date"
              value={filters.dateTo}
              invalid={filters.hasInvalidDateRange}
              onChange={(event) =>
                updateFilters({ dateTo: event.target.value, page: 1 })
              }
            />
          </div>

          <Button
            type="button"
            variant="secondary"
            onClick={handleResetFilters}
            disabled={!filters.hasActiveFilters && filters.page === 1}
            className="w-full lg:w-auto"
          >
            <RotateCcw aria-hidden="true" className="h-4 w-4" />
            Đặt lại
          </Button>
        </div>

        {filters.hasInvalidDateRange && (
          <Alert
            variant="error"
            title="Khoảng ngày không hợp lệ"
            className="mt-4"
          >
            Ngày bắt đầu phải nhỏ hơn hoặc bằng ngày kết thúc. Vui lòng điều
            chỉnh lại bộ lọc ngày.
          </Alert>
        )}
      </div>

      {!hasBookingDetailRoute && items.length > 0 && (
        <p
          id="booking-detail-unavailable-note"
          className="text-xs text-[var(--muted-foreground)]"
        >
          Màn hình chi tiết đơn đặt vé và vé QR sẽ được kích hoạt khi phân hệ
          chi tiết đặt vé sẵn sàng.
        </p>
      )}

      {/* Loading skeleton (COMMON-02) */}
      {!filters.hasInvalidDateRange && bookingsQuery.isPending && (
        <div
          role="status"
          aria-live="polite"
          aria-label="Đang tải lịch sử đặt vé"
          className="space-y-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--card)] p-4"
        >
          <Skeleton className="h-12 w-full" />
          <Skeleton className="h-12 w-full" />
          <Skeleton className="h-12 w-full" />
        </div>
      )}

      {/* Refreshing cue (COMMON-03) */}
      {!filters.hasInvalidDateRange &&
        data &&
        bookingsQuery.isFetching &&
        !bookingsQuery.isPending && (
          <p
            role="status"
            aria-live="polite"
            className="text-xs font-medium text-[var(--muted-foreground)]"
          >
            Đang cập nhật danh sách đặt vé...
          </p>
        )}

      {/* Error state (COMMON-05 / COMMON-11) */}
      {!filters.hasInvalidDateRange && bookingsLoadAlert && (
        <Alert
          variant={bookingsLoadAlert.variant}
          title={bookingsLoadAlert.title}
        >
          <p>{bookingsLoadAlert.message}</p>
            {data && (
              <p className="mt-1 text-xs">
                Danh sách hiển thị bên dưới được tải trước đó và có thể đã cũ.
              </p>
            )}
            <div className="mt-3">
              <Button
                type="button"
                variant="outline"
                size="compact"
                disabled={bookingsRead.blocked || bookingsQuery.isFetching}
                onClick={() => {
                  if (!bookingsRead.isBlockedNow())
                    void bookingsQuery.refetch();
                }}
              >
                <RefreshCw aria-hidden="true" className="h-4 w-4" />
                Thử lại
              </Button>
            </div>
          </Alert>
        )}

      {/* Out-of-range page recovery (R5) */}
      {!filters.hasInvalidDateRange && isOutOfRangePage && (
        <div className="flex flex-col items-center justify-center rounded-xl border border-[var(--border-subtle)] bg-[var(--card)] px-6 py-10 text-center">
          <h2 className="text-base font-semibold text-[var(--foreground)]">
            Trang {filters.page} không có dữ liệu
          </h2>
          <p className="mt-1 max-w-md text-sm text-[var(--muted-foreground)]">
            Danh sách hiện có {totalPages} trang kết quả. Bạn có thể quay về
            trang cuối hợp lệ để xem các đặt vé của mình.
          </p>
          <Button
            type="button"
            variant="outline"
            size="compact"
            className="mt-4"
            onClick={() => updateFilters({ page: totalPages })}
          >
            Về trang {totalPages}
          </Button>
        </div>
      )}

      {/* Empty states (COMMON-04: initial empty vs filtered no-match) */}
      {!filters.hasInvalidDateRange &&
        data &&
        totalItems === 0 &&
        !bookingsQuery.isError && (
          <div className="mx-auto flex max-w-2xl flex-col items-center justify-center rounded-xl border border-[var(--border-subtle)] bg-[var(--card)] px-6 py-12 text-center">
            <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-[var(--muted)] text-[var(--muted-foreground)]">
              <Ticket aria-hidden="true" className="h-6 w-6" />
            </div>
            {filters.hasActiveFilters ? (
              <>
                <h2 className="text-lg font-bold text-[var(--foreground)]">
                  Không tìm thấy đặt vé phù hợp
                </h2>
                <p className="mt-1 max-w-md text-sm text-[var(--muted-foreground)]">
                  Không có đơn đặt vé nào khớp với trạng thái hoặc khoảng ngày
                  bạn đã chọn.
                </p>
                <Button
                  type="button"
                  variant="outline"
                  className="mt-5"
                  onClick={handleResetFilters}
                >
                  Đặt lại bộ lọc
                </Button>
              </>
            ) : (
              <>
                <h2 className="text-lg font-bold text-[var(--foreground)]">
                  Bạn chưa có đặt vé nào
                </h2>
                <p className="mt-1 max-w-md text-sm text-[var(--muted-foreground)]">
                  Khi bạn đặt vé thành công bằng tài khoản này, thông tin suất
                  chiếu và trạng thái đơn đặt vé sẽ xuất hiện tại đây.
                </p>
                <Link
                  to="/"
                  className="mt-5 inline-flex min-h-11 items-center justify-center rounded-lg bg-[var(--primary)] px-5 py-2.5 text-sm font-semibold text-[var(--primary-foreground)] transition-colors hover:bg-[var(--primary-hover)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]"
                >
                  Khám phá phim
                </Link>
              </>
            )}
          </div>
        )}

      {/* Responsive Desktop Table + Mobile Cards + Pagination */}
      {!filters.hasInvalidDateRange && data && items.length > 0 && (
        <div
          aria-busy={bookingsQuery.isFetching}
          className="overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--card)]"
        >
          {/* Desktop / Tablet Table */}
          <div className="hidden overflow-x-auto md:block">
            <table className="w-full border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-[var(--border-subtle)] bg-[var(--muted)]/50 text-xs font-semibold uppercase tracking-wide text-[var(--muted-foreground)]">
                  <th scope="col" className="px-4 py-3.5">
                    Phim / Suất chiếu
                  </th>
                  <th scope="col" className="px-4 py-3.5">
                    Ghế
                  </th>
                  <th scope="col" className="px-4 py-3.5 text-right">
                    Tổng tiền (VND)
                  </th>
                  <th scope="col" className="px-4 py-3.5">
                    Trạng thái
                  </th>
                  <th scope="col" className="px-4 py-3.5 text-right">
                    Thao tác
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]">
                {items.map((item) => (
                  <tr
                    key={item.id}
                    className="transition-colors hover:bg-[var(--muted)]/30"
                  >
                    <td className="px-4 py-4">
                      <p className="font-semibold text-[var(--foreground)]">
                        {item.movieTitle}
                      </p>
                      <p className="mt-0.5 text-xs text-[var(--muted-foreground)]">
                        {item.cinemaName} •{" "}
                        {formatBookingShowtime(item.scheduledStart)}
                      </p>
                    </td>
                    <td className="px-4 py-4 text-[var(--foreground)]">
                      {item.seatLabels.length > 0
                        ? item.seatLabels.join(", ")
                        : "—"}
                    </td>
                    <td className="px-4 py-4 text-right font-semibold tabular-nums text-[var(--foreground)]">
                      {formatBookingTotal(item.totalVnd)}
                    </td>
                    <td className="px-4 py-4">
                      <BookingStatusBadge status={item.status} />
                    </td>
                    <td className="px-4 py-4 text-right">
                      {renderRowAction(item.id)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Mobile Stacked Cards (360px safe, zero horizontal overflow) */}
          <ul
            aria-label="Danh sách lịch sử đặt vé"
            className="divide-y divide-[var(--border-subtle)] md:hidden"
          >
            {items.map((item) => (
              <li key={item.id} className="space-y-3 p-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold text-[var(--foreground)]">
                      {item.movieTitle}
                    </p>
                    <p className="mt-0.5 text-xs text-[var(--muted-foreground)]">
                      {item.cinemaName} •{" "}
                      {formatBookingShowtime(item.scheduledStart)}
                    </p>
                  </div>
                  <BookingStatusBadge status={item.status} />
                </div>

                <dl className="grid grid-cols-2 gap-2 text-sm">
                  <div>
                    <dt className="text-xs text-[var(--muted-foreground)]">
                      Ghế
                    </dt>
                    <dd className="font-medium text-[var(--foreground)]">
                      {item.seatLabels.length > 0
                        ? item.seatLabels.join(", ")
                        : "—"}
                    </dd>
                  </div>
                  <div className="text-right">
                    <dt className="text-xs text-[var(--muted-foreground)]">
                      Tổng tiền
                    </dt>
                    <dd className="font-semibold tabular-nums text-[var(--foreground)]">
                      {formatBookingTotal(item.totalVnd)}
                    </dd>
                  </div>
                </dl>

                <div className="flex justify-end border-t border-[var(--border-subtle)] pt-2">
                  {renderRowAction(item.id)}
                </div>
              </li>
            ))}
          </ul>

          <Pagination
            page={data.page}
            pageSize={data.pageSize}
            totalItems={data.totalItems}
            itemCount={items.length}
            itemLabel="đặt vé"
            disabled={bookingsQuery.isFetching}
            onPageChange={(nextPage) => updateFilters({ page: nextPage })}
          />
        </div>
      )}
    </section>
  );
}
