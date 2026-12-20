import { useQuery } from "@tanstack/react-query";
import { useLocation } from "react-router";
import { ROLES } from "@cinema-booking-system/shared/contracts";
import { useAuthSession } from "../auth/auth-context.jsx";

export const showtimesPath = "/operations/showtimes";
export const cinemaOptionsPath = "/admin/cinema-clusters?pageSize=100";
export const businessZone = "Asia/Ho_Chi_Minh";
export const selectClass =
  "min-h-11 w-full appearance-none rounded-lg border border-input bg-card bg-[url('/showtimes/chevron.svg')] [background-position:right_0.75rem_center] bg-no-repeat py-2 pr-8 pl-3 text-sm disabled:bg-muted";
export const titleClass = "text-2xl font-bold tracking-tight sm:text-3xl";

export const statuses = {
  draft: { label: "Bản nháp", icon: "draft", variant: "neutral" },
  on_sale: { label: "Đang mở bán", icon: "on-sale", variant: "success" },
  started: { label: "Đang chiếu", icon: "started", variant: "info" },
  completed: { label: "Đã kết thúc", icon: "completed", variant: "neutral" },
};

const dateFormat = new Intl.DateTimeFormat("vi-VN", {
  timeZone: businessZone,
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
});
const timeFormat = new Intl.DateTimeFormat("vi-VN", {
  timeZone: businessZone,
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});
const localInputFormat = new Intl.DateTimeFormat("sv-SE", {
  timeZone: businessZone,
  dateStyle: "short",
  timeStyle: "short",
  hourCycle: "h23",
});

export function formatBusinessTime(instant) {
  const date = new Date(instant);
  return dateFormat.format(date) + " " + timeFormat.format(date);
}

export function localDateTime(instant) {
  return localInputFormat.format(new Date(instant)).replace(" ", "T");
}

export function useShowtimeAccess() {
  const auth = useAuthSession();
  return {
    ...auth,
    canManage:
      auth.user?.role === ROLES.MANAGER || auth.user?.role === ROLES.ADMIN,
    canViewAudience:
      auth.user?.role === ROLES.STAFF || auth.user?.role === ROLES.MANAGER,
    isAdmin: auth.user?.role === ROLES.ADMIN,
  };
}

export function useListReturn() {
  const { state } = useLocation();
  return (
    showtimesPath +
    (typeof state?.listSearch === "string" && state.listSearch.startsWith("?")
      ? state.listSearch
      : "")
  );
}

export function useShowtimeQuery(path, enabled = true) {
  const { user, authorizedRequest } = useAuthSession();
  return useQuery({
    queryKey: ["showtime-operations", user?.id, path],
    queryFn: ({ signal }) => authorizedRequest(path, { signal }),
    enabled: enabled && Boolean(user),
  });
}

export const blockLabels = {
  archived_reference: "Phim, phòng chiếu hoặc cụm rạp đã được lưu trữ.",
  protected_booking: "Suất chiếu có chỗ đang giữ hoặc đặt chỗ đã xác nhận.",
  seat_history: "Suất chiếu có lịch sử ghế cần được giữ lại.",
  invalid_state: "Trạng thái hiện tại không cho phép thao tác này.",
  too_early: "Chưa đến thời điểm thực hiện thao tác.",
  cutoff: "Đã đến giờ chiếu. Hãy cập nhật lịch trước khi mở bán.",
  invalid_layout: "Phòng chiếu chưa có sơ đồ ghế khả dụng.",
};
