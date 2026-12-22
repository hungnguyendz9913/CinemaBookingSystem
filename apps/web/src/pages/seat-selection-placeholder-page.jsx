import { ArrowLeft } from "lucide-react";
import { Link, useParams } from "react-router";
import { WorkspacePlaceholderPage } from "./workspace-placeholder-page.jsx";

/**
 * Lightweight placeholder screen for downstream `SCR-BKG-01` (`/showtimes/:showtimeId/seats`, `M-07`).
 */
export function SeatSelectionPlaceholderPage() {
  const { showtimeId = "" } = useParams();

  return (
    <div className="space-y-4">
      <div>
        <Link
          to="/"
          className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-[var(--border)] bg-[var(--card)] px-3.5 py-2 text-sm font-semibold text-[var(--foreground)] transition-colors hover:bg-[var(--muted)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]"
        >
          <ArrowLeft aria-hidden="true" className="h-4 w-4" />
          <span>Về danh sách phim</span>
        </Link>
      </div>

      <WorkspacePlaceholderPage
        screenId="SCR-BKG-01"
        title="Chọn ghế cho suất chiếu"
        description={`Màn hình chọn ghế đang giữ chỗ cho mã suất chiếu: ${showtimeId}`}
      />
    </div>
  );
}
