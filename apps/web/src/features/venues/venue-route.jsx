import { useQuery } from "@tanstack/react-query";
import { Link, Navigate, useLocation, useParams } from "react-router";
import {
  cinemaClusterParamsSchema,
  screeningRoomParamsSchema,
  cinemaClusterListQuerySchema,
} from "@cinema-booking-system/shared/schemas";
import { ApiErrorFeedback } from "../../components/ui/api-error-feedback.jsx";
import { buildSafeSignInTarget } from "../../lib/api-error.js";
import { useAuthSession } from "../auth/auth-context.jsx";
import { VenueList } from "./venue-list.jsx";
import { venueLinks } from "./venue-state.js";
import { VenueEditor } from "./venue-editor.jsx";
import "./venues.css";

const cinemas = "/admin/cinemas";
const clusters = "/admin/cinema-clusters";

export function VenueRoute() {
  const { cinemaId, roomId } = useParams();
  const { pathname, search, state } = useLocation();
  const { user, authorizedRequest } = useAuthSession();
  const isRoom = pathname.includes("/rooms");
  const editing = /\/edit\/?$/.test(pathname);
  const isList = !editing && !/\/new\/?$/.test(pathname);
  const parentUrl = clusters + "/" + cinemaId;
  const collection = isRoom ? parentUrl + "/rooms" : clusters;
  const detail = isRoom ? "/admin/rooms/" + roomId : parentUrl;
  const { base, clusterList, back, context } = venueLinks(
    isRoom,
    cinemaId,
    search,
    state,
  );
  const invalid =
    (cinemaId &&
      !cinemaClusterParamsSchema.safeParse({ clusterId: cinemaId }).success) ||
    (roomId && !screeningRoomParamsSchema.safeParse({ roomId }).success);
  const query = cinemaClusterListQuerySchema.safeParse(
    Object.fromEntries(new URLSearchParams(search)),
  );
  const listUrl = collection + "?" + new URLSearchParams(search);
  const endpoint = isList ? listUrl : editing ? detail : null;
  const result = useQuery({
    queryKey: ["venues", user.id, pathname, search],
    enabled: !invalid && (!isList || query.success),
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    queryFn: async ({ signal }) => {
      const get = (url) => authorizedRequest(url, { signal });
      const [parent, data] = await Promise.all([
        isRoom && get(parentUrl),
        endpoint && get(endpoint),
      ]);
      if ((isRoom && !parent) || (endpoint && !data))
        throw new Error("Incomplete venue response");
      return { parent, data };
    },
  });
  const { parent, data } = result.data ?? {};
  const status = result.error?.["status"];
  if (status === 403) return <Navigate to="/forbidden" replace />;
  if (status === 401)
    return (
      <Navigate to={buildSafeSignInTarget({ pathname, search })} replace />
    );
  const wrongParent =
    isRoom &&
    data &&
    (isList ? data.items : [data]).some(
      (item) => item.cinemaClusterId !== cinemaId,
    );
  if (invalid || status === 404 || wrongParent)
    return (
      <ApiErrorFeedback
        compact
        role="alert"
        error={{ status: 404, code: "RESOURCE_NOT_FOUND" }}
        title="Không tìm thấy cụm rạp hoặc phòng chiếu."
        backTo={{ to: clusterList, label: "Quay lại danh sách" }}
      />
    );
  if (isList && !query.success)
    return (
      <div role="alert">
        Bộ lọc không hợp lệ.{" "}
        <Link className="underline" to={base} state={state}>
          Xóa bộ lọc
        </Link>
      </div>
    );
  if (result.isError && !result.data)
    return (
      <ApiErrorFeedback
        compact
        role="alert"
        error={result.error}
        onRetry={() => result.refetch()}
        backTo={{ to: clusterList, label: "Quay lại danh sách" }}
      />
    );
  if (result.isPending) return <p role="status">Đang tải…</p>;
  const current = isRoom ? (data?.name ?? "Tạo phòng") : "Tạo / Sửa cụm rạp";
  return (
    <section
      className={"venue" + (isList ? "" : " venue-editor")}
      key={user.id + pathname + search}
    >
      {(isRoom || !isList) && (
        <div className="venue-row venue-crumbs">
          <nav aria-label="Đường dẫn">
            <Link to={clusterList}>Cụm rạp</Link> &gt;{" "}
            {isRoom && (
              <>
                <Link to={cinemas + "/" + cinemaId + "/edit"} state={state}>
                  {parent.name}
                </Link>{" "}
                &gt;{" "}
              </>
            )}
            {isRoom && !isList && (
              <>
                <Link to={back} state={state}>
                  Phòng chiếu
                </Link>{" "}
                &gt;{" "}
              </>
            )}
            <strong>{isList ? "Phòng chiếu" : current}</strong>
          </nav>
          <Link
            className="venue-button"
            to={isList ? clusterList : back}
            state={isRoom ? { clusterQuery: state?.clusterQuery } : null}
          >
            {isList ? "← Quay lại cụm rạp" : "← Quay lại danh sách"}
          </Link>
        </div>
      )}
      {isList ? (
        <VenueList {...{ base, context, parent, data }} />
      ) : (
        <VenueEditor
          {...{ parent, back, base, collection, detail }}
          record={editing ? data : null}
          reload={result.refetch}
        />
      )}
    </section>
  );
}
