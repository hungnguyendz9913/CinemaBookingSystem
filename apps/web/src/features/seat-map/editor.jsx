import { useEffect, useRef, useState } from "react";
import {
  Link,
  Navigate,
  useBlocker,
  useBeforeUnload,
  useLocation,
} from "react-router";
import { useQueryClient } from "@tanstack/react-query";
import { publishSeatMapSchema } from "@cinema-booking-system/shared/schemas";
import { Confirm } from "../../components/ui/confirm-dialog.jsx";
import { createIdempotencyKey } from "../../lib/idempotency-key.js";
import { Info, Keyboard, Link2, Minus, Plus, Unlink2 } from "lucide-react";
import {
  addRow,
  appendSeat,
  removeSeat,
  pair,
  split,
  aisle,
  units,
  neighbours,
  identifySlots,
  physicalSlots,
  renameRow,
} from "./model.js";
import { SeatGrid } from "./map.jsx";

function retryDeadline(seconds) {
  return Date.now() + seconds * 1000;
}

function describeSlotError(seats, field, message) {
  const match = /^seats\.(\d+)(?:\.(\w+))?/.exec(field);
  const seat = match && seats[Number(match[1])];
  return seat
    ? `${seat.label || "Ghế " + (Number(match[1]) + 1)} — ${message}`
    : message;
}

export function Editor({ room, cluster, layout, path, request }) {
  const cache = useQueryClient(),
    { state } = useLocation();
  const [base, setBase] = useState(layout),
    [seats, setSeats] = useState(() => identifySlots(layout.seats)),
    [index, select] = useState(0);
  const [row, setRow] = useState("A"),
    [count, setCount] = useState(8),
    [pairing, setPairing] = useState(false);
  const [focusRequest, setFocusRequest] = useState(null);
  const [dialog, setDialog] = useState(""),
    [error, setError] = useState(""),
    [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false),
    [intent, setIntent] = useState(null),
    [conflict, setConflict] = useState(false);
  const [waitUntil, setWaitUntil] = useState(0),
    [redirect, setRedirect] = useState("");
  const locked = useRef(false),
    alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  useEffect(() => {
    if (!waitUntil) return;
    const t = setTimeout(
      () => setWaitUntil(0),
      Math.max(0, waitUntil - Date.now()),
    );
    return () => clearTimeout(t);
  }, [waitUntil]);
  const snapshot = physicalSlots(seats);
  const dirty = JSON.stringify(snapshot) !== JSON.stringify(base.seats);
  const blocked = useBlocker(() => !redirect && (busy || dirty || !!intent));
  useBeforeUnload((e) => {
    if (busy || dirty || intent) {
      e.preventDefault();
      e.returnValue = true;
    }
  });
  const list =
    "/admin/cinemas/" + cluster.id + "/rooms" + (state?.roomQuery ?? "");
  const preview = units(seats),
    unit = preview.find((u) => u.members.includes(index)),
    seat = seats[index];
  const payload = { expectedVersion: base.currentVersion, seats: snapshot };
  const validation = publishSeatMapSchema.safeParse(payload);
  function restore(next) {
    setBase(next);
    setSeats(identifySlots(next.seats));
    select(0);
    setPairing(false);
    setConflict(false);
    setIntent(null);
    setWaitUntil(0);
    setError("");
  }
  function edit(fn) {
    try {
      const next = fn();
      setSeats(identifySlots(next));
      select(Math.max(0, Math.min(index, next.length - 1)));
      setError("");
      setNotice("");
      return true;
    } catch (e) {
      setError(e.message);
      return false;
    }
  }
  function change(i, patch) {
    edit(() => seats.map((s, j) => (i === j ? { ...s, ...patch } : s)));
  }
  function choose(i) {
    if (pairing) {
      if (edit(() => pair(seats, index, i))) {
        setPairing(false);
        const first = seats[i].gridX < seat.gridX ? seats[i] : seat;
        setFocusRequest({ id: first.draftId });
        setNotice("Đã ghép cặp.");
      }
    } else select(i);
  }
  function startPair() {
    if (!seats.some((s) => neighbours(seat, s)))
      setError("Không có ghế liền kề phù hợp.");
    else {
      setPairing(true);
      setNotice("Chọn ghế liền kề để ghép cặp.");
    }
  }
  function access(e) {
    if ([401, 403, 404].includes(e.status)) {
      setRedirect(
        e.status === 401
          ? "/sign-in"
          : e.status === 403
            ? "/forbidden"
            : "missing",
      );
      return true;
    }
    return false;
  }
  async function refresh() {
    const next = await request(path + "/seat-map");
    if (alive.current) restore(next);
  }
  async function submit(now) {
    if (locked.current || waitUntil) return;
    const attempt = intent ?? {
      body: structuredClone(payload),
      idempotencyKey: createIdempotencyKey(),
      time: now,
    };
    if (now - attempt.time >= 86400000) {
      setConflict(true);
      setIntent(null);
      setError("Đã hết thời hạn thử lại. Hãy tải phiên bản hiện tại.");
      return;
    }
    locked.current = true;
    setBusy(true);
    setIntent(attempt);
    setDialog("");
    setError("");
    try {
      const result = await request(path + "/seat-map/versions", {
        method: "POST",
        body: attempt.body,
        idempotencyKey: attempt.idempotencyKey,
      });
      if (!alive.current) return;
      restore(result);
      setNotice("Đã lưu phiên bản " + result.currentVersion + ".");
      void cache.invalidateQueries({ queryKey: ["venues"] });
      try {
        await refresh();
      } catch (e) {
        if (alive.current && !access(e)) {
          setConflict(true);
          setError("Đã lưu nhưng chưa tải lại được phiên bản hiện tại.");
        }
      }
    } catch (e) {
      if (!alive.current || access(e)) return;
      if (
        e.code === "OPERATION_PENDING" ||
        !e.status ||
        e.status >= 500 ||
        e.status === 408
      ) {
        setError("Chưa xác định kết quả lưu. Thử lại cùng yêu cầu.");
        if (e.retryAfterSeconds)
          setWaitUntil(retryDeadline(e.retryAfterSeconds));
      } else {
        setIntent(null);
        if (e.status === 409) {
          setConflict(true);
          setError(
            e.code === "IDEMPOTENCY_CONFLICT"
              ? "Khóa lưu không khớp. Hãy tải lại phiên bản."
              : "Đã có phiên bản khác. Hãy kiểm tra trước khi tải lại.",
          );
        } else
          setError(
            (e.details ?? [])
              .map(({ field, message }) =>
                describeSlotError(attempt.body.seats, field, message),
              )
              .join(". ") || "Yêu cầu lưu không hợp lệ.",
          );
      }
    } finally {
      locked.current = false;
      if (alive.current) setBusy(false);
    }
  }
  async function confirm(now) {
    const action = dialog;
    setDialog("");
    if (action === "save") return submit(now);
    if (action === "discard") {
      restore(base);
      setNotice("Đã hủy thay đổi.");
    }
    if (action === "reload") {
      setBusy(true);
      try {
        await refresh();
      } catch (e) {
        if (alive.current && !access(e)) setError("Không thể tải lại sơ đồ.");
      } finally {
        if (alive.current) setBusy(false);
      }
    }
  }
  if (redirect === "missing")
    return (
      <p role="alert">
        Không tìm thấy phòng chiếu.{" "}
        <Link to={list} state={state}>
          Quay lại danh sách phòng
        </Link>
      </p>
    );
  if (redirect) return <Navigate replace to={redirect} />;
  const frozen = busy || !!intent || conflict;
  return (
    <section className="venue seat-editor" aria-busy={busy}>
      <div className="venue-row venue-crumbs">
        <nav aria-label="Đường dẫn">
          <Link to="/admin/cinemas">Cụm rạp</Link> &gt;{" "}
          <Link to={list}>{cluster.name}</Link> &gt; {room.name} &gt;{" "}
          <strong>Sơ đồ ghế</strong>
        </nav>
        <Link className="venue-button" to={list} state={state}>
          ← Quay lại phòng chiếu
        </Link>
      </div>
      <header>
        <h1>
          Sơ đồ ghế: {cluster.name} — {room.name}
        </h1>
        <p>
          <Keyboard aria-hidden size={15} /> Hỗ trợ chọn và di chuyển bằng phím
          mũi tên + Enter/Space.
        </p>
      </header>
      <aside className="map-info">
        <Info aria-hidden size={18} />
        <span>
          Ghế đôi cần đủ hai ghế vật lý liền kề. Phiên bản mới áp dụng cho suất
          chiếu tạo sau. Suất chiếu hiện có giữ nguyên sơ đồ ghế.
        </span>
      </aside>
      <div className="map-columns">
        <SeatGrid
          items={preview}
          selected={index}
          focusRequest={focusRequest}
          choose={(i) => {
            if (!frozen) choose(i);
          }}
        />
        <section className="venue-card map-tools">
          <h2>Thuộc tính ghế / cụm đang chọn</h2>
          <fieldset disabled={frozen}>
            {unit && (
              <>
                <div>
                  <strong>Nhãn hàng / ghế đang chọn</strong>
                  <div className="map-labels">
                    {unit.members.map((i, k) => (
                      <input
                        key={seats[i].draftId}
                        aria-label={
                          unit.members.length === 1
                            ? "Nhãn hàng / ghế đang chọn"
                            : k === 0
                              ? "Nhãn ghế thứ nhất"
                              : "Nhãn ghế thứ hai"
                        }
                        value={seats[i].label}
                        onChange={(e) => change(i, { label: e.target.value })}
                      />
                    ))}
                  </div>
                </div>
                <fieldset>
                  <legend>Loại ghế</legend>
                  {[
                    ["regular", "Thường"],
                    ["vip", "VIP"],
                    ["couple", "Ghế đôi"],
                  ].map(([type, label]) => (
                    <label className="map-radio" key={type}>
                      <input
                        type="radio"
                        name="type"
                        checked={seat.seatType === type}
                        disabled={!!seat.coupleGroup && type !== "couple"}
                        onChange={() =>
                          type === "couple"
                            ? startPair()
                            : change(index, { seatType: type })
                        }
                      />
                      {label}
                    </label>
                  ))}
                </fieldset>
                <h3>Công cụ cấu trúc</h3>
                <button
                  className="venue-button"
                  disabled={!!seat.coupleGroup}
                  onClick={startPair}
                >
                  <Link2 size={16} aria-hidden /> Ghép cặp ghế đôi
                </button>
                {pairing && (
                  <button onClick={() => setPairing(false)}>
                    Hủy ghép cặp
                  </button>
                )}
                <button
                  className="venue-button"
                  disabled={!seat.coupleGroup}
                  onClick={() => {
                    if (edit(() => split(seats, index))) {
                      setFocusRequest({ id: seat.draftId });
                      setNotice("Đã tách cặp.");
                    }
                  }}
                >
                  <Unlink2 size={16} aria-hidden /> Tách cặp ghế đôi
                </button>
                <div className="flex gap-2">
                  {[true, false].map((insert) => (
                    <button
                      key={String(insert)}
                      className="venue-button"
                      onClick={() => edit(() => aisle(seats, index, insert))}
                    >
                      {insert ? (
                        <Plus size={16} aria-hidden />
                      ) : (
                        <Minus size={16} aria-hidden />
                      )}
                      {insert ? "Thêm" : "Bớt"} lối đi
                    </button>
                  ))}
                </div>
              </>
            )}
            <details open={!seats.length || undefined}>
              <summary>Chỉnh hàng và vị trí ghế</summary>
              <label>
                Nhãn hàng mới
                <input value={row} onChange={(e) => setRow(e.target.value)} />
              </label>
              <label>
                Số ghế
                <input
                  type="number"
                  min="1"
                  value={count}
                  onChange={(e) => setCount(Number(e.target.value))}
                />
              </label>
              <button
                className="venue-button"
                onClick={() => {
                  if (edit(() => addRow(seats, row, count))) {
                    select(seats.length);
                    setRow(String.fromCharCode(row.charCodeAt(0) + 1));
                  }
                }}
              >
                Thêm hàng
              </button>
              {seat && (
                <>
                  <form
                    key={seat.rowLabel}
                    onSubmit={(event) => {
                      event.preventDefault();
                      const label = String(
                        new FormData(event.currentTarget).get("rowLabel"),
                      );
                      if (edit(() => renameRow(seats, seat.rowLabel, label)))
                        setNotice("Đã đổi nhãn hàng.");
                    }}
                  >
                    <label>
                      Nhãn hàng hiện tại
                      <input name="rowLabel" defaultValue={seat.rowLabel} />
                    </label>
                    <button className="venue-button">Đổi nhãn hàng</button>
                  </form>
                  <button
                    className="venue-button"
                    onClick={() => edit(() => appendSeat(seats, index))}
                  >
                    Thêm ghế
                  </button>
                  <button
                    className="venue-button"
                    onClick={() => edit(() => removeSeat(seats, index))}
                  >
                    Bỏ ghế
                  </button>
                  {["gridX", "gridY", "segmentIndex", "segmentOrder"].map(
                    (key, k) => (
                      <label key={key}>
                        {
                          [
                            "Cột",
                            "Hàng trên lưới",
                            "Đoạn",
                            "Thứ tự trong đoạn",
                          ][k]
                        }
                        <input
                          disabled={!!seat.coupleGroup}
                          type="number"
                          min="0"
                          value={seat[key]}
                          onChange={(e) =>
                            change(index, { [key]: Number(e.target.value) })
                          }
                        />
                      </label>
                    ),
                  )}
                </>
              )}
            </details>
          </fieldset>
          {dirty && !validation.success && (
            <p role="alert" tabIndex={0}>
              {validation.error.issues
                .map(({ path, message }) =>
                  describeSlotError(seats, path.join("."), message),
                )
                .join(". ")}
            </p>
          )}
          {error && <p role="alert">{error}</p>}
          {notice && <p role="status">{notice}</p>}
          {intent && (
            <button
              className="venue-button"
              disabled={busy || !!waitUntil}
              onClick={() => submit(Date.now())}
            >
              Thử lại
            </button>
          )}
          {conflict && (
            <button
              className="venue-button"
              disabled={busy}
              onClick={() => setDialog("reload")}
            >
              Tải phiên bản mới
            </button>
          )}
          <button
            className="venue-button primary"
            disabled={frozen || !dirty || !validation.success}
            onClick={() => setDialog("save")}
          >
            Lưu sơ đồ ghế
          </button>
          <button
            className="venue-button"
            disabled={frozen || !dirty}
            onClick={() => setDialog("discard")}
          >
            Hủy thay đổi
          </button>
        </section>
      </div>
      {dialog && (
        <Confirm
          confirmLabel="Xác nhận"
          onCancel={() => setDialog("")}
          onConfirm={() => confirm(Date.now())}
        >
          {dialog === "save"
            ? "Xuất bản phiên bản mới? Mọi suất chiếu hiện có giữ nguyên sơ đồ ghế."
            : dialog === "reload"
              ? "Tải phiên bản mới và bỏ thay đổi cục bộ?"
              : "Khôi phục sơ đồ trước khi chỉnh sửa?"}
        </Confirm>
      )}
      {blocked.state === "blocked" && (
        <Confirm
          confirmLabel={busy ? "Chờ lưu" : "Rời trang"}
          onCancel={blocked.reset}
          onConfirm={busy ? blocked.reset : blocked.proceed}
        >
          {busy ? "Đang lưu sơ đồ ghế." : "Rời trang và bỏ bản nháp hiện tại?"}
        </Confirm>
      )}
    </section>
  );
}
