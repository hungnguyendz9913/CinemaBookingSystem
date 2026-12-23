import { useQuery } from "@tanstack/react-query";
import { Navigate, useLocation, useParams } from "react-router";
import { screeningRoomParamsSchema } from "@cinema-booking-system/shared/schemas";
import { ApiErrorFeedback } from "../../components/ui/api-error-feedback.jsx";
import { buildSafeSignInTarget } from "../../lib/api-error.js";
import { useAuthSession } from "../auth/auth-context.jsx";
import { Editor } from "./editor.jsx";
import "../venues/venues.css";
import "./seat-map.css";

export function SeatMapRoute() {
  const { roomId } = useParams();
  const location = useLocation();
  const { user, authorizedRequest } = useAuthSession();
  const valid = screeningRoomParamsSchema.safeParse({ roomId }).success;
  const path = "/admin/rooms/" + roomId;
  const query = useQuery({
    queryKey: ["seat-map", user.id, roomId],
    enabled: valid,
    retry: false,
    gcTime: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    queryFn: async ({ signal }) => {
      const get = (url) => authorizedRequest(url, { signal });
      const [room, layout] = await Promise.all([
        get(path),
        get(path + "/seat-map"),
      ]);
      const cluster = await get(
        "/admin/cinema-clusters/" + room.cinemaClusterId,
      );
      return { room, cluster, layout };
    },
  });
  const status = query.error?.["status"];
  if (status === 401 || status === 403)
    return (
      <Navigate
        replace
        to={status === 401 ? buildSafeSignInTarget(location) : "/forbidden"}
      />
    );
  if (!valid || status === 404)
    return (
      <ApiErrorFeedback
        compact
        role="alert"
        error={{ status: 404, code: "RESOURCE_NOT_FOUND" }}
        title="Không tìm thấy phòng chiếu."
        backTo={{ to: "/admin/cinemas", label: "Quay lại cụm rạp" }}
      />
    );
  if (query.isError && !query.data)
    return (
      <ApiErrorFeedback
        compact
        role="alert"
        error={query.error}
        onRetry={() => query.refetch()}
      />
    );
  if (!query.data) return <p role="status">Đang tải sơ đồ ghế…</p>;
  return (
    <Editor
      key={user.id + roomId}
      {...query.data}
      path={path}
      request={authorizedRequest}
    />
  );
}
