import { useLocation, useParams } from "react-router";
import { Alert } from "../../components/ui/alert.jsx";
import { Card } from "../../components/ui/card.jsx";
import {
  formatBusinessTime,
  showtimesPath,
  titleClass,
  useListReturn,
  useShowtimeAccess,
  useShowtimeQuery,
} from "./data.js";
import {
  LoadingOrError,
  ShowLink,
  ShowtimeStatus,
} from "./shared.jsx";

export function ShowtimeDetail() {
  const { showtimeId } = useParams();
  const { state } = useLocation();
  const { canManage, canViewAudience } = useShowtimeAccess();
  const path = showtimesPath + "/" + showtimeId;
  const query = useShowtimeQuery(path);
  const listReturn = useListReturn();
  const detail = query.data;
  const title = detail
    ? detail.movie.title +
      " — " +
      detail.room.name +
      " (" +
      formatBusinessTime(detail.scheduledStart) +
      ")"
    : "Chi tiết suất chiếu";

  return (
    <section className="space-y-5">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <h1 className={titleClass}>{title}</h1>
          {detail && <ShowtimeStatus status={detail.status} />}
        </div>
        <ShowLink to={listReturn} icon="previous">
          Quay lại danh sách
        </ShowLink>
      </header>
      <LoadingOrError query={query} target="suất chiếu" />
      {detail && !query.isError && (
        <>
          {state?.saved && <Alert variant="success">Đã lưu suất chiếu.</Alert>}
          <Card className="space-y-4">
            <dl className="grid grid-cols-2 gap-4 sm:grid-cols-3">
              {[
                ["Phim", detail.movie.title],
                ["Cụm rạp", detail.cinema.name],
                ["Phòng chiếu", detail.room.name],
                ["Giờ bắt đầu", formatBusinessTime(detail.scheduledStart)],
                ["Định dạng", detail.format.toUpperCase()],
                [
                  "Giờ kết thúc dự kiến",
                  formatBusinessTime(detail.scheduledEnd),
                ],
              ].map(([label, value]) => (
                <div key={label}>
                  <dt className="text-sm font-semibold text-muted-foreground">
                    {label}
                  </dt>
                  <dd className="mt-1 font-semibold">{value}</dd>
                </div>
              ))}
            </dl>
            {(canViewAudience || (canManage && detail.canEdit)) && (
              <div className="flex flex-wrap gap-2 border-t border-border-subtle pt-4">
                {canViewAudience && (
                  <ShowLink
                    primary
                    icon="audience"
                    to={path + "/check-in"}
                    state={state}
                  >
                    Soát vé QR &amp; Danh sách khán giả
                  </ShowLink>
                )}
                {canManage && detail.canEdit && (
                  <ShowLink icon="edit" to={path + "/edit"} state={state}>
                    Chỉnh sửa thông tin
                  </ShowLink>
                )}
              </div>
            )}
          </Card>
        </>
      )}
    </section>
  );
}
