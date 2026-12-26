import { createContext, useContext } from "react";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { useAuthSession } from "../auth/auth-context.jsx";

export const bookingsPath = "/operations/bookings";
export const operationalBookingQueryKey = "operational-bookings";
export const CodeFilterContext = createContext({
  bookingCode: "",
  setBookingCode: /** @param {string} _value */ (_value) => {},
});

export function useCodeFilter() {
  return useContext(CodeFilterContext);
}

export function useOperationalBookingQuery(path, { body = undefined, enabled = true } = {}) {
  const { user, authorizedRequest } = useAuthSession();
  return useQuery({
    queryKey: [operationalBookingQueryKey, user?.id, user?.role, user?.cinemaClusterId, path, body],
    queryFn: ({ signal }) => authorizedRequest(path, { signal, ...(body && { method: "POST", body }) }),
    enabled: enabled && Boolean(user),
    retry: false,
  });
}

export function operationalError(error) {
  if (error?.status === 404) return "Không tìm thấy đặt chỗ.";
  if (error?.status === 403) return "Bạn không có quyền xem đặt chỗ này.";
  return "Không thể tải thông tin đặt chỗ.";
}

export const refundLabels = {
  none: "—",
  required: "Đang hoàn tiền",
  completed: "Đã hoàn tiền",
};

export function useOperationalBookingOptions(path, enabled = true) {
  const { user, authorizedRequest } = useAuthSession();
  return useInfiniteQuery({
    queryKey: [operationalBookingQueryKey, user?.id, user?.role, user?.cinemaClusterId, path, "options"],
    queryFn: ({ signal, pageParam }) => authorizedRequest(`${path}&page=${pageParam}`, { signal }),
    initialPageParam: 1,
    getNextPageParam: ({ page, pageSize, totalItems }) => page * pageSize < totalItems ? page + 1 : undefined,
    enabled: enabled && Boolean(user),
    retry: false,
  });
}
