import { useQuery } from "@tanstack/react-query";
import { Navigate, Link, useParams } from "react-router";
import { screeningRoomParamsSchema } from "@cinema-booking-system/shared/schemas";
import { useAuthSession } from "../auth/auth-context.jsx";
import { Editor } from "./editor.jsx";
import "../venues/venues.css";
import "./seat-map.css";

export function SeatMapRoute() {
  const { roomId } = useParams(),
    { user, authorizedRequest } = useAuthSession();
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
    return <Navigate replace to={status === 401 ? "/sign-in" : "/forbidden"} />;
  if (!valid || status === 404)
    return (
      <p role="alert">
        Không tìm thấy phòng chiếu.{" "}
        <Link to="/admin/cinemas">Quay lại cụm rạp</Link>
      </p>
    );
  if (query.isError && !query.data)
    return (
      <p role="alert">
        Không thể tải sơ đồ ghế.{" "}
        <button onClick={() => query.refetch()}>Thử lại</button>
      </p>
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
