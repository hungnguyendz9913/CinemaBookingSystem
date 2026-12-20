import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import {
  Link,
  useBeforeUnload,
  useBlocker,
  useLocation,
  useNavigate,
  useParams,
} from "react-router";
import { Alert } from "../../components/ui/alert.jsx";
import { Button } from "../../components/ui/button.jsx";
import { Card } from "../../components/ui/card.jsx";
import { Confirm } from "../../components/ui/confirm-dialog.jsx";
import { Input } from "../../components/ui/input.jsx";
import {
  blockLabels,
  cinemaOptionsPath,
  localDateTime,
  selectClass,
  showtimesPath,
  titleClass,
  useListReturn,
  useShowtimeAccess,
  useShowtimeQuery,
} from "./data.js";
import { LoadingOrError, ShowtimeIcon, ShowtimeStatus } from "./shared.jsx";

const editableFields = ["movieId", "roomId", "scheduledStart", "format"];
/** @typedef {{movieId?: string, roomId?: string, scheduledStart?: string, format?: string}} ScheduleInput */
/** @typedef {import("../auth/api.js").ApiError} ApiError */

function OptionsField({
  label,
  type,
  name,
  value,
  disabled,
  current,
  onChange,
  error,
}) {
  const [term, setTerm] = useState("");
  const { isAdmin } = useShowtimeAccess();
  const clusters = useShowtimeQuery(
    cinemaOptionsPath,
    type === "room" && isAdmin,
  );
  const query = useShowtimeQuery(
    "/operations/showtime-options?" +
      new URLSearchParams({
        type,
        pageSize: "100",
        ...(term.trim() ? { q: term.trim() } : {}),
      }),
  );
  const options = query.data?.items ?? [];
  const queryError = query.isError && !query.isFetching;
  const missingSelected = value && !options.some((item) => item.id === value);

  return (
    <div className="min-w-0 space-y-1.5">
      <label htmlFor={name} className="text-sm font-semibold">
        {label}
      </label>
      <select
        id={name}
        name={name}
        className={selectClass}
        value={value}
        disabled={disabled || query.isPending || queryError}
        aria-invalid={Boolean(error)}
        aria-describedby={error ? name + "-error" : undefined}
        onChange={onChange}
        required
      >
        <option value="">
          {query.isPending ? "Đang tải…" : "Chọn " + label.toLowerCase()}
        </option>
        {missingSelected && (
          <option value={value}>{current?.label ?? value}</option>
        )}
        {options.map((option) => (
          <option key={option.id} value={option.id}>
            {option.label}
            {type === "room" &&
              isAdmin &&
              option.cinemaClusterId &&
              " — " +
                (clusters.data?.items.find(
                  (cluster) => cluster.id === option.cinemaClusterId,
                )?.name ?? option.cinemaClusterId)}
          </option>
        ))}
      </select>
      {(query.data?.totalItems > options.length || term) && !disabled && (
        <Input
          aria-label={"Tìm " + label.toLowerCase()}
          value={term}
          onChange={(event) => setTerm(event.target.value)}
          maxLength={100}
        />
      )}
      {queryError && (
        <LoadingOrError query={query} target={label.toLowerCase()} />
      )}
      {query.isSuccess && !options.length && !disabled && (
        <p role="status" className="text-sm">
          Không có lựa chọn khả dụng.
        </p>
      )}
      {error && (
        <p className="text-sm text-[var(--error-fg)]" id={name + "-error"}>
          {error}
        </p>
      )}
    </div>
  );
}

function initialValues(detail) {
  return {
    movieId: detail?.movie.id ?? "",
    roomId: detail?.room.id ?? "",
    scheduledStart: detail ? localDateTime(detail.scheduledStart) : "",
    format: detail?.format ?? "2d",
  };
}

function EditorForm({ detail, listReturn, returnTo }) {
  const navigate = useNavigate();
  const { state } = useLocation();
  const { authorizedRequest, user } = useShowtimeAccess();
  const client = useQueryClient();
  const [initial] = useState(() => initialValues(detail));
  const [values, setValues] = useState(initial);
  const saved = useRef(false);
  const [validation, setValidation] = useState(
    /** @type {Record<string, string | undefined>} */ ({}),
  );
  const allowed = detail ? (detail.editableFields ?? []) : editableFields;
  const patch = Object.fromEntries(
    allowed
      .filter((name) => values[name] !== initial[name])
      .map((name) => [name, values[name]]),
  );
  const dirty = Object.keys(patch).length > 0;
  const detailPath = detail ? showtimesPath + "/" + detail.id : null;

  /** @type {import("@tanstack/react-query").UseMutationResult<{id: string}, ApiError, ScheduleInput>} */
  const save = useMutation({
    mutationFn: (body) =>
      authorizedRequest(detailPath ?? showtimesPath, {
        method: detail ? "PATCH" : "POST",
        body,
      }),
    onSuccess(record) {
      const path = showtimesPath + "/" + record.id;
      void client.invalidateQueries({
        queryKey: ["showtime-operations", user.id],
      });
      client.setQueryData(["showtime-operations", user.id, path], record);
      saved.current = true;
      void navigate(path, {
        state: { listSearch: state?.listSearch, saved: true },
        replace: true,
      });
    },
    onError(error) {
      if (detailPath && error.status === 409) {
        void client.invalidateQueries({
          queryKey: ["showtime-operations", user.id, detailPath],
        });
      }
    },
  });

  const blocker = useBlocker(() => dirty && !saved.current);
  useEffect(() => {
    if (save.isPending && blocker.state === "blocked") blocker.reset();
  }, [blocker, save.isPending]);

  useBeforeUnload((event) => {
    if (dirty && !saved.current) {
      event.preventDefault();
      event.returnValue = true;
    }
  });

  function update(event) {
    const { name, value } = event.target;
    setValues((previous) => ({ ...previous, [name]: value }));
    setValidation((previous) => ({ ...previous, [name]: undefined }));
  }

  function submit(event) {
    event.preventDefault();
    if (save.isPending || (detail && !dirty)) return;
    const missing = allowed.filter((field) => !values[field]);
    const body = { ...(detail ? patch : values) };
    if (body.scheduledStart) {
      // Operational dates are entered in Vietnam local time (API design §2).
      const instant = new Date(body.scheduledStart + "+07:00");
      if (Number.isNaN(instant.valueOf())) missing.push("scheduledStart");
      else body.scheduledStart = instant.toISOString();
    }
    if (missing.length) {
      setValidation(
        Object.fromEntries(
          missing.map((name) => [name, "Vui lòng nhập giá trị hợp lệ."]),
        ),
      );
      document.getElementById(missing[0])?.focus();
      return;
    }
    save.mutate(body);
  }

  /** @type {Record<string, string | undefined>} */
  const fieldErrors = {
    ...Object.fromEntries(
      (save.error?.details ?? []).map(({ field, message }) => [field, message]),
    ),
    ...validation,
  };
  const failure = {
    SHOWTIME_OVERLAP:
      "Phòng chiếu đã có suất chiếu trùng lịch. Hãy chọn phòng hoặc giờ khác.",
    SHOWTIME_SEAT_HISTORY: blockLabels.seat_history,
    CONFLICT:
      "Lịch chiếu hiện tại không cho phép thay đổi này. Hãy kiểm tra lại thông tin.",
    RESOURCE_NOT_FOUND:
      "Không tìm thấy phim, phòng chiếu hoặc suất chiếu trong phạm vi được phép.",
  }[save.error?.code];
  const isDisabled = (name) => save.isPending || !allowed.includes(name);

  return (
    <Card className="w-full max-w-3xl">
      <form className="space-y-5" onSubmit={submit} noValidate>
        {detail && (
          <div className="flex flex-wrap items-center gap-2">
            <ShowtimeStatus status={detail.status} />
            <span className="text-sm text-muted-foreground">
              {detail.cinema.name}
            </span>
          </div>
        )}
        {detail?.blocks
          ?.filter(({ target }) => target === "edit")
          .map(({ reason }) => (
            <Alert key={reason} variant="warning">
              {blockLabels[reason]}
            </Alert>
          ))}
        {save.isError && (
          <Alert variant="error">
            {failure ??
              (save.error.status === 0
                ? "Mất kết nối. Hãy kiểm tra danh sách suất chiếu trước khi lưu lại."
                : "Không thể lưu suất chiếu. Hãy kiểm tra thông tin và thử lại.")}
          </Alert>
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          <OptionsField
            label="Phim"
            name="movieId"
            type="movie"
            value={values.movieId}
            onChange={update}
            error={fieldErrors.movieId}
            disabled={isDisabled("movieId")}
            current={detail && { label: detail.movie.title }}
          />
          <OptionsField
            label="Phòng chiếu"
            name="roomId"
            type="room"
            value={values.roomId}
            onChange={update}
            error={fieldErrors.roomId}
            disabled={isDisabled("roomId")}
            current={detail && { label: detail.room.name }}
          />
          <label
            className="grid gap-1.5 text-sm font-semibold"
            htmlFor="scheduledStart"
          >
            Ngày và giờ bắt đầu
            <Input
              id="scheduledStart"
              name="scheduledStart"
              type="datetime-local"
              value={values.scheduledStart}
              aria-describedby={
                fieldErrors.scheduledStart
                  ? "scheduledStart-error"
                  : "showtime-zone"
              }
              invalid={Boolean(fieldErrors.scheduledStart)}
              disabled={isDisabled("scheduledStart")}
              onChange={update}
              required
            />
            {fieldErrors.scheduledStart && (
              <span
                className="text-[var(--error-fg)]"
                id="scheduledStart-error"
              >
                {fieldErrors.scheduledStart}
              </span>
            )}
            <span
              className="font-normal text-muted-foreground"
              id="showtime-zone"
            >
              Giờ Việt Nam (UTC+7)
            </span>
          </label>
          <label className="grid content-start gap-1.5 text-sm font-semibold">
            Định dạng chiếu
            <select
              className={selectClass}
              name="format"
              value={values.format}
              onChange={update}
              disabled={isDisabled("format")}
            >
              {["2d", "3d", "imax"].map((format) => (
                <option value={format} key={format}>
                  {format.toUpperCase()}
                </option>
              ))}
            </select>
          </label>
        </div>
        {!detail && (
          <div className="flex items-center gap-2 rounded-lg bg-muted p-3 text-sm text-muted-foreground">
            <ShowtimeIcon name="info" /> Suất chiếu được lưu ở trạng thái bản
            nháp. Bạn có thể mở bán ở trang chi tiết.
          </div>
        )}
        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border-subtle pt-4">
          {dirty && (
            <p className="mr-auto text-sm text-muted-foreground">
              Có thay đổi chưa lưu
            </p>
          )}
          <Button
            variant="outline"
            disabled={save.isPending}
            onClick={() => void navigate(returnTo ?? listReturn, { state })}
          >
            Hủy
          </Button>
          <Button
            type="submit"
            loading={save.isPending}
            loadingLabel="Đang lưu…"
            disabled={Boolean(detail && !dirty)}
          >
            {detail ? "Lưu thay đổi" : "Lưu suất chiếu (Bản nháp)"}
          </Button>
        </div>
      </form>
      {!save.isPending && blocker.state === "blocked" && (
        <Confirm
          confirmLabel="Bỏ thay đổi"
          onCancel={blocker.reset}
          onConfirm={blocker.proceed}
        >
          Bạn có thay đổi chưa lưu. Bạn có muốn rời trang và bỏ các thay đổi này?
        </Confirm>
      )}
    </Card>
  );
}

export function ShowtimeEditor() {
  const { showtimeId } = useParams();
  const { state } = useLocation();
  const listReturn = useListReturn();
  const query = useShowtimeQuery(
    showtimesPath + "/" + showtimeId,
    Boolean(showtimeId),
  );
  const detail = showtimeId && query.data;
  const heading = detail
    ? "Chỉnh sửa suất chiếu — " + detail.cinema.name
    : showtimeId
      ? "Chỉnh sửa suất chiếu"
      : "Tạo suất chiếu mới";

  return (
    <section className="space-y-5">
      <header className="space-y-2">
        <Link
          to={listReturn}
          className="text-sm font-semibold text-muted-foreground underline"
        >
          Suất chiếu
        </Link>
        <h1 className={titleClass}>{heading}</h1>
      </header>
      {showtimeId && <LoadingOrError query={query} target="suất chiếu" />}
      {(!showtimeId || (detail && !query.isError)) && (
        <EditorForm
          key={showtimeId ?? "new"}
          detail={detail}
          listReturn={listReturn}
          returnTo={
            detail && !state?.editFromList
              ? showtimesPath + "/" + detail.id
              : null
          }
        />
      )}
    </section>
  );
}
