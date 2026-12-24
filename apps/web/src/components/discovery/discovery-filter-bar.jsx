import { SlidersHorizontal } from "lucide-react";
import { useId, useState } from "react";
import {
  DISCOVERY_SORT_OPTIONS,
  SHOWTIME_FORMATS,
  TIME_SLOTS,
} from "@cinema-booking-system/shared/contracts";
import { formatCinemaIsoDate } from "@cinema-booking-system/shared/formatters";
import { Badge } from "../ui/badge.jsx";
import { Button } from "../ui/button.jsx";
import { Dialog } from "../ui/dialog.jsx";
import { Input } from "../ui/input.jsx";
import { Label } from "../ui/label.jsx";
import { Select } from "../ui/select.jsx";

const TIME_SLOT_OPTIONS = [
  { value: "", label: "Tất cả khung giờ" },
  { value: TIME_SLOTS.MORNING, label: "Sáng (05:00–12:00)" },
  { value: TIME_SLOTS.AFTERNOON, label: "Chiều (12:00–17:00)" },
  { value: TIME_SLOTS.EVENING, label: "Tối (17:00–22:00)" },
  { value: TIME_SLOTS.LATE, label: "Khuya (22:00–05:00)" },
];

const FORMAT_OPTIONS = [
  { value: "", label: "Tất cả định dạng" },
  { value: SHOWTIME_FORMATS.TWO_D, label: "2D" },
  { value: SHOWTIME_FORMATS.THREE_D, label: "3D" },
  { value: SHOWTIME_FORMATS.IMAX, label: "IMAX" },
];

const SORT_OPTIONS = [
  { value: DISCOVERY_SORT_OPTIONS.NEXT_SHOWTIME, label: "Suất chiếu gần nhất" },
  { value: DISCOVERY_SORT_OPTIONS.TITLE, label: "Tên phim (A–Z)" },
];

/**
 * Shared form fields used across inline desktop bar and mobile Filter Sheet dialog.
 * @param {{
 *   idPrefix: string,
 *   clusters: Array<{ id: string, name: string }>,
 *   values: {
 *     cinemaClusterId: string,
 *     date: string,
 *     format: string,
 *     timeSlot: string,
 *     sort?: string,
 *   },
 *   showSort?: boolean,
 *   onFieldChange: (key: string, value: string) => void,
 * }} props
 */
function DiscoveryFilterFields({
  idPrefix,
  clusters,
  values,
  showSort = true,
  onFieldChange,
}) {
  const minCinemaDate = formatCinemaIsoDate();

  return (
    <>
      <div className="space-y-1.5">
        <Label htmlFor={`${idPrefix}-cinema`}>Rạp</Label>
        <Select
          id={`${idPrefix}-cinema`}
          value={values.cinemaClusterId}
          onChange={(event) =>
            onFieldChange("cinemaClusterId", event.target.value)
          }
        >
          <option value="">Tất cả rạp</option>
          {clusters.map((cluster) => (
            <option key={cluster.id} value={cluster.id}>
              {cluster.name}
            </option>
          ))}
        </Select>
      </div>

      <div className="space-y-1.5">
        <Label htmlFor={`${idPrefix}-date`}>Ngày</Label>
        <Input
          id={`${idPrefix}-date`}
          type="date"
          min={minCinemaDate}
          value={values.date}
          onChange={(event) => onFieldChange("date", event.target.value)}
        />
      </div>

      <div className="space-y-1.5">
        <Label htmlFor={`${idPrefix}-format`}>Định dạng</Label>
        <Select
          id={`${idPrefix}-format`}
          value={values.format}
          onChange={(event) => onFieldChange("format", event.target.value)}
        >
          {FORMAT_OPTIONS.map((option) => (
            <option key={option.value || "all"} value={option.value}>
              {option.label}
            </option>
          ))}
        </Select>
      </div>

      <div className="space-y-1.5">
        <Label htmlFor={`${idPrefix}-timeslot`}>Khung giờ</Label>
        <Select
          id={`${idPrefix}-timeslot`}
          value={values.timeSlot}
          onChange={(event) => onFieldChange("timeSlot", event.target.value)}
        >
          {TIME_SLOT_OPTIONS.map((option) => (
            <option key={option.value || "all"} value={option.value}>
              {option.label}
            </option>
          ))}
        </Select>
      </div>

      {showSort && (
        <div className="space-y-1.5">
          <Label htmlFor={`${idPrefix}-sort`}>Sắp xếp</Label>
          <Select
            id={`${idPrefix}-sort`}
            value={values.sort ?? DISCOVERY_SORT_OPTIONS.NEXT_SHOWTIME}
            onChange={(event) => onFieldChange("sort", event.target.value)}
          >
            {SORT_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </Select>
        </div>
      )}
    </>
  );
}

/**
 * Responsive filter & sort bar (`SCR-PUB-01` & `SCR-PUB-02`, `DB-REV-01`, `M-06`).
 * Displays inline controls on tablet/desktop (`>= 768px`) and a compact Mobile Filter Sheet on `< 768px`.
 * @param {{
 *   clusters: Array<{ id: string, name: string }>,
 *   values: {
 *     cinemaClusterId: string,
 *     date: string,
 *     format: string,
 *     timeSlot: string,
 *     sort?: string,
 *   },
 *   showSort?: boolean,
 *   embedded?: boolean,
 *   hasActiveFilters: boolean,
 *   onChange: (patch: Record<string, string>) => void,
 *   onReset: () => void,
 * }} props
 */
export function DiscoveryFilterBar({
  clusters,
  values,
  showSort = true,
  embedded = false,
  hasActiveFilters,
  onChange,
  onReset,
}) {
  const desktopPrefix = useId();
  const sheetPrefix = useId();
  const [sheetOpen, setSheetOpen] = useState(false);
  const [draft, setDraft] = useState(values);

  const activeFilterCount = [
    values.cinemaClusterId,
    values.date,
    values.format,
    values.timeSlot,
  ].filter(Boolean).length;

  function openSheet() {
    setDraft(values);
    setSheetOpen(true);
  }

  return (
    <div
      className={
        embedded
          ? "space-y-3"
          : "space-y-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--card)] p-4 shadow-xs"
      }
    >
      {/* Mobile trigger row (< 768px) */}
      <div className="flex flex-wrap items-center justify-between gap-2 md:hidden">
        <Button
          type="button"
          variant="outline"
          onClick={openSheet}
          className="gap-2"
        >
          <SlidersHorizontal aria-hidden="true" className="h-4 w-4" />
          <span>Bộ lọc</span>
          {activeFilterCount > 0 && (
            <Badge variant="info">{activeFilterCount}</Badge>
          )}
        </Button>

        {showSort && (
          <div className="min-w-[180px] flex-1">
            <Select
              aria-label="Sắp xếp nhanh"
              value={values.sort ?? DISCOVERY_SORT_OPTIONS.NEXT_SHOWTIME}
              onChange={(event) => onChange({ sort: event.target.value })}
            >
              {SORT_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </Select>
          </div>
        )}
      </div>

      {/* Tablet / Desktop inline bar (>= 768px) */}
      <div className="hidden md:block">
        <div
          className={`grid grid-cols-1 gap-3 md:grid-cols-2 ${showSort ? "lg:grid-cols-5" : "lg:grid-cols-4"}`}
        >
          <DiscoveryFilterFields
            idPrefix={desktopPrefix}
            clusters={clusters}
            values={values}
            showSort={showSort}
            onFieldChange={(key, value) => onChange({ [key]: value })}
          />
        </div>
        {hasActiveFilters && (
          <div className="mt-3 flex justify-end border-t border-[var(--border-subtle)] pt-3">
            <Button
              type="button"
              variant="outline"
              size="compact"
              onClick={onReset}
            >
              Xóa bộ lọc
            </Button>
          </div>
        )}
      </div>

      {/* Mobile Filter Sheet Dialog */}
      <Dialog
        open={sheetOpen}
        onClose={() => setSheetOpen(false)}
        title="Bộ lọc suất chiếu"
        description="Chọn cụm rạp, ngày chiếu, định dạng và khung giờ phù hợp."
        footer={
          <>
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setSheetOpen(false);
                onReset();
              }}
            >
              Xóa bộ lọc
            </Button>
            <Button
              type="button"
              onClick={() => {
                setSheetOpen(false);
                onChange(draft);
              }}
            >
              Áp dụng
            </Button>
          </>
        }
      >
        <div className="grid grid-cols-1 gap-3">
          <DiscoveryFilterFields
            idPrefix={sheetPrefix}
            clusters={clusters}
            values={draft}
            showSort={showSort}
            onFieldChange={(key, value) =>
              setDraft((prev) => ({ ...prev, [key]: value }))
            }
          />
        </div>
      </Dialog>
    </div>
  );
}
