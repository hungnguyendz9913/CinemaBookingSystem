import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Fragment, useEffect, useRef, useState } from "react";
import { useLocation, useParams } from "react-router";
import { Alert } from "../../components/ui/alert.jsx";
import { Button } from "../../components/ui/button.jsx";
import { Card } from "../../components/ui/card.jsx";
import { createIdempotencyKey } from "../../lib/idempotency-key.js";
import {
  blockLabels,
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
  ShowtimeIcon,
  ShowtimeStatus,
} from "./shared.jsx";

const actions = [
  {
    id: "open_sales",
    label: "Mở bán",
    result: "on_sale",
    description: "Khách có thể đặt vé trước giờ chiếu.",
  },
  {
    id: "start",
    label: "Bắt đầu chiếu",
    result: "started",
    description:
      "Đặt chỗ đang chờ sẽ hết hạn và ghế đang giữ sẽ được giải phóng.",
  },
  {
    id: "complete",
    label: "Kết thúc suất",
    result: "completed",
    description: "Suất chiếu đã kết thúc không thể mở lại.",
  },
];
const stateOrder = ["draft", ...actions.map(({ result }) => result)];
/** @typedef {{step: typeof actions[number], requestKey: string}} LifecycleIntent */
/** @typedef {import("../auth/api.js").ApiError} ApiError */

function ConfirmAction({ step, title, pending, error, onCancel, onConfirm }) {
  const ref = useRef(null);
  function close() {
    if (typeof ref.current.close === "function") ref.current.close();
    onCancel();
  }
  useEffect(() => {
    const dialog = ref.current;
    if (typeof dialog.showModal === "function") dialog.showModal();
    else dialog.setAttribute("open", "");
    return () => {
      if (typeof dialog.close === "function") dialog.close();
    };
  }, []);
  return (
    <dialog
      ref={ref}
      aria-labelledby="confirm-showtime-title"
      className="m-auto w-[min(92vw,30rem)] rounded-xl bg-card p-6 text-foreground shadow-xl backdrop:bg-slate-950/50"
      onCancel={(event) => {
        event.preventDefault();
        if (!pending) close();
      }}
    >
      <h2 id="confirm-showtime-title" className="text-xl font-bold">
        {step.label} suất chiếu
      </h2>
      <p className="mt-3 font-semibold">{title}</p>
      <p className="mt-1 text-sm">{step.description}</p>
      {error && (
        <Alert className="mt-3" variant="error">
          Chưa xác nhận được kết quả. Hãy thử lại để kiểm tra cùng yêu cầu.
        </Alert>
      )}
      <div className="mt-5 flex flex-wrap justify-end gap-2">
        <Button variant="outline" autoFocus onClick={close} disabled={pending}>
          Hủy
        </Button>
        <Button onClick={onConfirm} loading={pending} loadingLabel="Đang gửi…">
          Xác nhận
        </Button>
      </div>
    </dialog>
  );
}

function Lifecycle({ detail, path, title, refreshing }) {
  const [intent, setIntent] = useState(
    /** @type {LifecycleIntent | null} */ (null),
  );
  const [notice, setNotice] = useState("");
  const trigger = useRef(/** @type {HTMLButtonElement | null} */ (null));
  const { user, authorizedRequest } = useShowtimeAccess();
  const client = useQueryClient();
  const key = ["showtime-operations", user.id, path];
  /** @type {import("@tanstack/react-query").UseMutationResult<unknown, ApiError, LifecycleIntent>} */
  const mutation = useMutation({
    mutationFn: ({ step, requestKey }) =>
      authorizedRequest(path + "/transitions", {
        method: "POST",
        body: { action: step.id },
        idempotencyKey: requestKey,
      }),
    onSuccess(updated) {
      client.setQueryData(key, updated);
      void client.invalidateQueries({
        queryKey: ["showtime-operations", user.id],
      });
      setIntent(null);
      setNotice("Đã cập nhật trạng thái suất chiếu.");
    },
    onError(error) {
      if (error.status > 0 && error.status < 500) {
        setIntent(null);
        setNotice(
          error.status === 409
            ? "Trạng thái suất chiếu đã thay đổi. Hãy kiểm tra các thao tác được phép."
            : "Không thể chuyển trạng thái suất chiếu. Hãy kiểm tra lại quyền và trạng thái.",
        );
        void client.invalidateQueries({ queryKey: key });
      }
    },
  });

  return (
    <Card className="space-y-4">
      <h2 className="text-xl font-bold">Chuyển trạng thái vận hành</h2>
      {notice && (
        <Alert variant={mutation.isError ? "warning" : "success"}>
          {notice}
        </Alert>
      )}
      <ol className="grid items-start gap-3 lg:grid-cols-[1fr_auto_1fr_auto_1fr]">
        {actions.map((step, index) => {
          const done =
            stateOrder.indexOf(detail.status) >=
            stateOrder.indexOf(step.result);
          const eligible = detail.allowedActions.includes(step.id);
          const block = detail.blocks?.find(({ target }) => target === step.id);
          return (
            <Fragment key={step.id}>
              {index > 0 && (
                <li aria-hidden="true" className="hidden pt-3 lg:block">
                  <ShowtimeIcon name="step-arrow" />
                </li>
              )}
              <li className="space-y-1 text-center">
                {eligible ? (
                  <Button
                    className="w-full"
                    disabled={mutation.isPending || refreshing}
                    onClick={(event) => {
                      mutation.reset();
                      setNotice("");
                      trigger.current = event.currentTarget;
                      setIntent({ step, requestKey: createIdempotencyKey() });
                    }}
                  >
                    <span className="inline-flex items-center gap-2">
                      <ShowtimeIcon name="step-active" />
                      {step.label}
                    </span>
                  </Button>
                ) : (
                  <p
                    className={
                      "flex min-h-11 items-center justify-center gap-2 rounded-lg px-3 font-semibold " +
                      (done
                        ? "bg-[var(--success-bg)] text-[var(--success-fg)]"
                        : "bg-secondary text-muted-foreground")
                    }
                  >
                    <ShowtimeIcon name={done ? "step-done" : "step-pending"} />
                    {step.label}
                  </p>
                )}
                <p className="text-sm text-muted-foreground">
                  {done
                    ? "Đã hoàn tất"
                    : eligible
                      ? step.description
                      : (blockLabels[block?.reason] ?? "Chưa tới lượt")}
                </p>
              </li>
            </Fragment>
          );
        })}
      </ol>
      <div className="flex items-center gap-2 rounded-lg border border-amber-300 bg-[var(--warning-bg)] p-3 text-sm text-[var(--warning-fg)]">
        <ShowtimeIcon name="warning" /> Khi đến giờ chiếu, hệ thống đóng đặt vé
        và soát vé. Mỗi lần chuyển trạng thái đều cần xác nhận.
      </div>
      {intent && (
        <ConfirmAction
          step={intent.step}
          title={title}
          pending={mutation.isPending}
          error={mutation.isError}
          onCancel={() => {
            setIntent(null);
            trigger.current?.focus();
          }}
          onConfirm={() => {
            if (!mutation.isPending) mutation.mutate(intent);
          }}
        />
      )}
    </Card>
  );
}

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
          {canManage && (
            <Lifecycle
              key={path}
              detail={detail}
              path={path}
              title={title}
              refreshing={query.isFetching}
            />
          )}
        </>
      )}
    </section>
  );
}
