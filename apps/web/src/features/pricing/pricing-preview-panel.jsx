import { ChevronLeft, ChevronRight, RefreshCw } from "lucide-react";
import { useMemo, useState } from "react";
import { Link } from "react-router";
import { PRICE_RESOLUTION_STATUSES } from "@cinema-booking-system/shared/contracts";
import {
  formatDateTimeVn,
  formatVnd,
} from "@cinema-booking-system/shared/formatters";
import { Alert } from "../../components/ui/alert.jsx";
import { Badge } from "../../components/ui/badge.jsx";
import { Button } from "../../components/ui/button.jsx";
import { Card } from "../../components/ui/card.jsx";
import { Input } from "../../components/ui/input.jsx";
import { Label } from "../../components/ui/label.jsx";
import { Select } from "../../components/ui/select.jsx";
import {
  formatScreeningFormatLabel,
  mapPricingApiError,
} from "./helpers.js";
import {
  usePriceResolutionPreviewQuery,
  usePreviewShowtimeOptionsQuery,
} from "./queries.js";

const SHOWTIME_PAGE_SIZE = 50;

/**
 * Reusable Pricing Resolution Preview Panel (`ADM-17?previewShowtimeId=...` + `OPS-01`).
 * Runs its own dedicated preview query so preview 404/network errors never disrupt the main
 * SCR-ADM-09 price-table list. Supports OPS-01 search, pagination, and manual showtime ID input.
 *
 * @param {{
 *   selectedShowtimeId?: string,
 *   onSelectShowtimeId?: (id: string) => void,
 *   returnSearch?: string,
 *   standalone?: boolean,
 *   idPrefix?: string,
 * }} props
 */
export function PricingPreviewPanel({
  selectedShowtimeId: controlledShowtimeId,
  onSelectShowtimeId,
  returnSearch = "",
  standalone = false,
  idPrefix = "pricing-preview",
}) {
  const [internalShowtimeId, setInternalShowtimeId] = useState("");
  const [manualShowtimeInput, setManualShowtimeInput] = useState("");
  const [showtimeFilter, setShowtimeFilter] = useState("");
  const [showtimePage, setShowtimePage] = useState(1);

  const activeShowtimeId = standalone
    ? internalShowtimeId
    : (controlledShowtimeId ?? "");

  const setShowtimeId = (nextId) => {
    if (standalone) {
      setInternalShowtimeId(nextId);
    } else if (onSelectShowtimeId) {
      onSelectShowtimeId(nextId);
    }
  };

  const showtimesQuery = usePreviewShowtimeOptionsQuery({
    page: showtimePage,
    pageSize: SHOWTIME_PAGE_SIZE,
  });
  const previewQuery = usePriceResolutionPreviewQuery(activeShowtimeId);

  const showtimesAvailable = showtimesQuery.data?.available !== false;
  const showtimes = useMemo(
    () => showtimesQuery.data?.items ?? [],
    [showtimesQuery.data],
  );
  const filteredShowtimes = useMemo(() => {
    const keyword = showtimeFilter.trim().toLowerCase();
    if (!keyword) return showtimes;
    return showtimes.filter((showtime) => {
      const haystack = [
        showtime.movie?.title,
        showtime.cinema?.name,
        showtime.room?.name,
        showtime.format,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return haystack.includes(keyword) || showtime.id === activeShowtimeId;
    });
  }, [showtimes, showtimeFilter, activeShowtimeId]);
  const totalShowtimes = showtimesQuery.data?.totalItems ?? showtimes.length;
  const totalShowtimePages = Math.max(
    1,
    Math.ceil(totalShowtimes / SHOWTIME_PAGE_SIZE),
  );

  const resolution = previewQuery.data?.resolution ?? null;
  const previewTables = previewQuery.data?.items ?? [];
  // Winners can fall outside this page. A filtered list has a different
  // snapshot, so only the preview response may supply names and prices.
  const tablesById = new Map(
    previewTables.map((t) => /** @type {[string, any]} */ ([t.id, t])),
  );

  const effectiveLoading = previewQuery.isFetching;
  const effectiveError = previewQuery.error;
  const effectiveStatus = /** @type {any} */ (effectiveError)?.status;

  const handleManualApply = (event) => {
    event.preventDefault();
    setShowtimeId(manualShowtimeInput.trim().toLowerCase());
  };

  const linkState = returnSearch ? { returnSearch } : undefined;

  return (
    <Card className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 flex-1 space-y-0.5">
          <h2 className="text-base font-semibold text-[var(--foreground)]">
            Xem trước giá áp dụng theo suất chiếu
          </h2>
          <p className="text-xs text-[var(--muted-foreground)]">
            Kiểm tra bảng giá được chọn trên toàn bộ các bảng giá đang áp dụng.
          </p>
        </div>
        {activeShowtimeId && (
          <Button
            type="button"
            variant="outline"
            size="compact"
            onClick={() => void previewQuery.refetch()}
            loading={effectiveLoading}
            loadingLabel="Đang kiểm tra..."
          >
            <RefreshCw aria-hidden="true" className="h-4 w-4" />
            Làm mới
          </Button>
        )}
      </div>

      {showtimesAvailable && showtimes.length > 0 ? (
        <div className="space-y-3">
          {(totalShowtimes > SHOWTIME_PAGE_SIZE || showtimes.length > 10) && (
            <div className="flex flex-wrap items-end gap-2">
              <div className="min-w-[220px] flex-1 space-y-1">
                <Label htmlFor={`${idPrefix}-showtime-filter`}>
                  Lọc suất chiếu trong trang hiện tại
                </Label>
                <Input
                  id={`${idPrefix}-showtime-filter`}
                  value={showtimeFilter}
                  onChange={(event) => setShowtimeFilter(event.target.value)}
                  placeholder="Lọc nhanh theo phim, cụm rạp hoặc phòng..."
                />
              </div>
              {totalShowtimePages > 1 && (
                <div className="flex items-center gap-1.5">
                  <Button
                    type="button"
                    variant="outline"
                    size="compact"
                    disabled={showtimePage <= 1 || showtimesQuery.isFetching}
                    onClick={() => setShowtimePage((p) => Math.max(1, p - 1))}
                    aria-label="Trang suất chiếu trước"
                  >
                    <ChevronLeft aria-hidden="true" className="h-4 w-4" />
                  </Button>
                  <span className="px-1 text-xs text-[var(--muted-foreground)]">
                    Trang {showtimePage}/{totalShowtimePages} ({totalShowtimes} suất)
                  </span>
                  <Button
                    type="button"
                    variant="outline"
                    size="compact"
                    disabled={
                      showtimePage >= totalShowtimePages ||
                      showtimesQuery.isFetching
                    }
                    onClick={() =>
                      setShowtimePage((p) => Math.min(totalShowtimePages, p + 1))
                    }
                    aria-label="Trang suất chiếu sau"
                  >
                    <ChevronRight aria-hidden="true" className="h-4 w-4" />
                  </Button>
                </div>
              )}
            </div>
          )}

          <div className="grid gap-3 md:grid-cols-[1fr_auto] md:items-end">
            <div className="space-y-1.5">
              <Label htmlFor={`${idPrefix}-select`}>
                Chọn suất chiếu xem trước
              </Label>
              <Select
                id={`${idPrefix}-select`}
                value={activeShowtimeId}
                onChange={(event) => setShowtimeId(event.target.value)}
              >
                <option value="">-- Chọn suất chiếu --</option>
                {filteredShowtimes.map((showtime) => (
                  <option key={showtime.id} value={showtime.id}>
                    {showtime.movie?.title ?? "Phim"} ·{" "}
                    {showtime.cinema?.name ?? "Rạp"} (
                    {showtime.room?.name ?? "Phòng"}) ·{" "}
                    {formatDateTimeVn(showtime.scheduledStart)} ·{" "}
                    {formatScreeningFormatLabel(showtime.format)}
                  </option>
                ))}
              </Select>
            </div>
            {activeShowtimeId && (
              <Button
                type="button"
                variant="ghost"
                size="compact"
                onClick={() => setShowtimeId("")}
              >
                Bỏ chọn
              </Button>
            )}
          </div>
        </div>
      ) : (
        <div className="space-y-2.5">
          <form
            onSubmit={handleManualApply}
            className="grid gap-3 md:grid-cols-[1fr_auto] md:items-end"
          >
            <div className="space-y-1.5">
              <Label htmlFor={`${idPrefix}-manual-id`}>
                Mã suất chiếu xem trước
              </Label>
              <Input
                id={`${idPrefix}-manual-id`}
                value={manualShowtimeInput}
                onChange={(event) => setManualShowtimeInput(event.target.value)}
                placeholder="Nhập mã suất chiếu để kiểm tra bảng giá áp dụng"
              />
            </div>
            <div className="flex gap-2">
              <Button
                type="submit"
                variant="outline"
                size="compact"
                disabled={!manualShowtimeInput.trim()}
              >
                Kiểm tra giá
              </Button>
              {activeShowtimeId && (
                <Button
                  type="button"
                  variant="ghost"
                  size="compact"
                  onClick={() => {
                    setManualShowtimeInput("");
                    setShowtimeId("");
                  }}
                >
                  Xóa
                </Button>
              )}
            </div>
          </form>
          {!showtimesQuery.isLoading && !showtimesAvailable && (
            <p className="text-xs text-[var(--muted-foreground)]">
              Danh sách suất chiếu chưa sẵn sàng. Bạn có thể nhập trực tiếp mã
              suất chiếu để kiểm tra.
            </p>
          )}
        </div>
      )}

      {effectiveLoading && activeShowtimeId && (
        <p
          role="status"
          aria-live="polite"
          className="text-sm text-[var(--muted-foreground)]"
        >
          Đang tính toán bảng giá áp dụng cho suất chiếu...
        </p>
      )}

      {effectiveError && activeShowtimeId && (
        <Alert
          variant={effectiveStatus === 404 ? "warning" : "error"}
          title={
            effectiveStatus === 404
              ? "Không tìm thấy suất chiếu xem trước"
              : mapPricingApiError(effectiveError).title
          }
        >
          {effectiveStatus === 404
            ? "Suất chiếu đã chọn không tồn tại hoặc chưa có dữ liệu trên máy chủ."
            : mapPricingApiError(effectiveError).message}
        </Alert>
      )}

      {!effectiveError && resolution && (
        <div>
          {resolution.status === PRICE_RESOLUTION_STATUSES.RESOLVED && (
            <Alert
              variant="success"
              title="Đã xác định bảng giá áp dụng duy nhất"
            >
              {(() => {
                const winnerId = resolution.tableIds[0];
                const winner = tablesById.get(winnerId);
                return (
                  <div className="space-y-1.5">
                    <p>
                      Bảng giá áp dụng:{" "}
                      <Link
                        to={`/admin/prices/${winnerId}/edit`}
                        state={linkState}
                        className="font-semibold underline underline-offset-2"
                      >
                        {winner?.name ?? "Xem bảng giá áp dụng"}
                      </Link>
                      {winner && (
                        <>
                          {" "}
                          <Badge variant="success">
                            Ưu tiên {winner.priority}
                          </Badge>
                        </>
                      )}
                    </p>
                    {winner && (
                      <p className="text-xs">
                        Thường:{" "}
                        <strong>{formatVnd(winner.regularPriceVnd)}</strong> ·
                        VIP: <strong>{formatVnd(winner.vipPriceVnd)}</strong> ·
                        Đôi:{" "}
                        <strong>{formatVnd(winner.couplePriceVnd)}</strong>
                      </p>
                    )}
                  </div>
                );
              })()}
            </Alert>
          )}

          {resolution.status === PRICE_RESOLUTION_STATUSES.NO_MATCH && (
            <Alert variant="error" title="Chưa có bảng giá áp dụng">
              Không có bảng giá đang áp dụng nào khớp với tiêu chí của suất chiếu
              này. Khách hàng sẽ không thể thanh toán cho đến khi bạn cấu hình ít
              nhất một bảng giá phù hợp.
            </Alert>
          )}

          {resolution.status === PRICE_RESOLUTION_STATUSES.AMBIGUOUS && (
            <Alert variant="warning" title="Xung đột bảng giá">
              <p>
                Có {resolution.tableIds.length} bảng giá cùng độ ưu tiên cao nhất
                khớp với suất chiếu này. Hệ thống không tự chọn giá thấp nhất và sẽ
                chặn thanh toán cho đến khi bạn điều chỉnh độ ưu tiên hoặc thu hẹp
                tiêu chí:
              </p>
              <ul className="mt-2 list-disc pl-5">
                {resolution.tableIds.map((tableId, index) => {
                  const matched = tablesById.get(tableId);
                  return (
                    <li key={tableId}>
                      <Link
                        to={`/admin/prices/${tableId}/edit`}
                        state={linkState}
                        className="font-semibold underline underline-offset-2"
                      >
                        {matched?.name ?? `Bảng giá xung đột #${index + 1}`}
                      </Link>
                      {matched && ` (Ưu tiên ${matched.priority})`}
                    </li>
                  );
                })}
              </ul>
            </Alert>
          )}
        </div>
      )}
    </Card>
  );
}
