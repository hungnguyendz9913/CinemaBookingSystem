import { Grid2X2, LockKeyhole } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import {
  Link,
  Navigate,
  useBeforeUnload,
  useBlocker,
  useLocation,
  useNavigate,
} from "react-router";
import { editorState } from "./venue-state.js";
import { useAuthSession } from "../auth/auth-context.jsx";
import { RoomStatus } from "./room-status.jsx";

function Confirm({ children, onCancel, onConfirm, confirmLabel }) {
  const dialog = useRef(null);
  useEffect(() => {
    const node = dialog.current;
    const trigger = document.activeElement;
    if (node.showModal) node.showModal();
    else node.setAttribute("open", "");
    return () => {
      node.close?.();
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus();
    };
  }, []);
  return (
    <dialog
      ref={dialog}
      aria-labelledby="venue-confirm"
      className="venue-card"
      onCancel={onCancel}
    >
      <p id="venue-confirm">{children}</p>
      <div className="flex justify-end gap-3 mt-6">
        <button type="button" className="venue-button" onClick={onCancel}>
          Ở lại
        </button>
        <button
          type="button"
          className="venue-button primary"
          onClick={onConfirm}
        >
          {confirmLabel}
        </button>
      </div>
    </dialog>
  );
}

export function VenueEditor({
  parent,
  record,
  back,
  base,
  collection,
  detail,
  reload,
}) {
  const { authorizedRequest } = useAuthSession();
  const navigate = useNavigate();
  const { state } = useLocation();
  const noun = parent ? "phòng chiếu" : "cụm rạp";
  const [name, setName] = useState(record?.name ?? "");
  const [location, setLocation] = useState(record?.location ?? "");
  const [errors, setErrors] = useState(
    /** @type {Record<string,string>} */ ({}),
  );
  const [notice, setNotice] = useState("");
  const [confirm, setConfirm] = useState(false);
  const [pending, setPending] = useState(false);
  const [unknown, setUnknown] = useState(false);
  const [redirect, setRedirect] = useState("");
  const [missing, setMissing] = useState(false);
  const saved = useRef(false);
  const form = useRef(null);
  const {
    dirty,
    values,
    changes,
    valid,
    errors: validation,
  } = editorState(record, Boolean(parent), name, location);
  const blocker = useBlocker(
    () => !redirect && !missing && !saved.current && (dirty || pending),
  );
  useEffect(() => {
    if (pending && blocker.state === "blocked") blocker.reset();
  }, [pending, blocker]);
  useBeforeUnload((event) => {
    if (!missing && (dirty || pending)) {
      event.preventDefault();
      event.returnValue = true;
    }
  });
  const archived = record?.status === "archived";
  const action = archived ? "Khôi phục" : "Lưu trữ";
  function report(fields) {
    setErrors(fields);
    const first = ["name", "location"].find((field) => fields[field]);
    if (first) form.current.elements.namedItem(first)?.focus();
  }
  async function reconcile() {
    setPending(true);
    try {
      if (record) {
        const result = await reload();
        if (result.error) throw result.error;
      } else {
        await authorizedRequest(
          collection + "?q=" + encodeURIComponent(name.trim().slice(0, 100)),
        );
      }
      setUnknown(false);
      setErrors({
        general:
          "Chưa xác định kết quả lưu. Hãy kiểm tra " +
          (record ? "thông tin hiện tại" : "danh sách") +
          " trước khi gửi lại.",
      });
    } catch {
      setErrors({
        general: "Chưa xác định kết quả lưu. Không thể kiểm tra dữ liệu.",
      });
    } finally {
      setPending(false);
    }
  }
  async function write(body) {
    if (pending || unknown) return;
    setConfirm(false);
    setPending(true);
    setErrors({});
    setNotice("");
    try {
      const response = await authorizedRequest(record ? detail : collection, {
        method: record ? "PATCH" : "POST",
        body,
      });
      if (!response?.id) throw new Error("Missing result");
      if (body.status) {
        const refreshed = await reload();
        if (refreshed.error) {
          setErrors({
            general: "Đã cập nhật trạng thái. Không thể tải lại dữ liệu.",
          });
          setUnknown(true);
        } else setNotice(action + " thành công.");
      } else {
        saved.current = true;
        navigate(back, {
          replace: true,
          state: {
            clusterQuery: state?.clusterQuery,
            notice: "Đã lưu " + noun + ".",
          },
        });
      }
    } catch (error) {
      if (error.status === 401 || error.status === 403)
        setRedirect(error.status === 401 ? "/sign-in" : "/forbidden");
      else if (error.status === 404) setMissing(true);
      else if (error.code === "CATALOG_IN_USE") {
        setErrors({
          general:
            "Không thể lưu trữ vì có suất chiếu đang bán vé hoặc đang chiếu.",
        });
        await reload();
      } else if (error.code === "CONFLICT")
        report({ name: "Tên phòng chiếu đã tồn tại trong cụm rạp." });
      else if (error.status === 422) {
        const fields = {};
        for (const item of error.details ?? []) {
          if (Object.hasOwn(values, item.field))
            fields[item.field] = "Giá trị không hợp lệ.";
          else fields.general = "Vui lòng kiểm tra thông tin đã nhập.";
        }
        report(
          Object.keys(fields).length
            ? fields
            : { general: "Thông tin không hợp lệ." },
        );
      } else if (
        !error.status ||
        error.status === 408 ||
        error.status === 504
      ) {
        setUnknown(true);
        await reconcile();
      } else
        setErrors({ general: "Không thể lưu thay đổi. Vui lòng thử lại." });
    } finally {
      setPending(false);
    }
  }
  function submit(event) {
    event.preventDefault();
    if (!valid) report(validation);
    else if (Object.keys(changes).length) void write(changes);
  }
  if (redirect) return <Navigate to={redirect} replace />;
  if (missing)
    return (
      <p role="alert">
        Không tìm thấy cụm rạp hoặc phòng chiếu.{" "}
        <Link className="underline" to="/admin/cinemas">
          Quay lại danh sách
        </Link>
      </p>
    );
  function field(key, label, value, setValue) {
    return (
      <div className="venue-field">
        <label htmlFor={key}>{label} *</label>
        <input
          id={key}
          name={key}
          value={value}
          required
          readOnly={pending}
          aria-invalid={Boolean(errors[key])}
          aria-describedby={errors[key] ? key + "-error" : undefined}
          onChange={(event) => {
            setValue(event.target.value);
            setErrors({ ...errors, [key]: undefined });
          }}
        />
        {errors[key] && (
          <p id={key + "-error"} role="alert">
            {errors[key]}
          </p>
        )}
      </div>
    );
  }
  return (
    <>
      <h1>Thông tin {noun}</h1>
      <form
        aria-label={"Thông tin " + noun}
        className="venue-card venue-form"
        ref={form}
        noValidate
        onSubmit={submit}
      >
        {parent && (
          <div className="venue-field">
            <label htmlFor="parent">Cụm rạp quản lý *</label>
            <div className="relative">
              <LockKeyhole
                size={16}
                className="absolute top-3.5 left-3"
                aria-hidden
              />
              <input id="parent" readOnly value={parent.name} />
            </div>
            {parent.status === "archived" && (
              <p>Cụm rạp đã lưu trữ, phòng chưa thể xếp lịch.</p>
            )}
          </div>
        )}
        {field("name", "Tên " + noun, name, setName)}
        {!parent && field("location", "Địa điểm", location, setLocation)}
        {record && (
          <div className="venue-related">
            {parent ? (
              <>
                <Link
                  className="venue-button"
                  to={"/admin/rooms/" + record.id + "/seat-map"}
                >
                  <Grid2X2 size={16} color="var(--primary)" />
                  Mở trình biên tập sơ đồ ghế (SCR-ADM-05)
                </Link>
                <RoomStatus room={record} />
              </>
            ) : (
              <Link
                className="text-primary font-bold"
                state={state}
                to={base + "/" + record.id + "/rooms"}
              >
                Quản lý phòng chiếu thuộc cụm này →
              </Link>
            )}
          </div>
        )}
        {errors.general && <p role="alert">{errors.general}</p>}
        {notice && <p role="status">{notice}</p>}
        {pending && <p role="status">Vui lòng chờ phản hồi từ máy chủ.</p>}
        <div className="venue-actions">
          {record && (
            <button
              type="button"
              className="mr-auto text-primary font-bold"
              disabled={pending || dirty || unknown}
              onClick={() => setConfirm(true)}
            >
              {action}
            </button>
          )}
          <Link
            className="venue-button"
            to={back}
            state={{ clusterQuery: state?.clusterQuery }}
          >
            Hủy
          </Link>
          {unknown ? (
            <button
              type="button"
              disabled={pending}
              className="venue-button"
              onClick={reconcile}
            >
              Kiểm tra lại
            </button>
          ) : (
            <button
              type="submit"
              className="venue-button primary"
              disabled={
                pending || (record && valid && !Object.keys(changes).length)
              }
            >
              {pending ? "Đang lưu…" : "Lưu " + noun}
            </button>
          )}
        </div>
      </form>
      {confirm && (
        <Confirm
          confirmLabel="Xác nhận"
          onCancel={() => setConfirm(false)}
          onConfirm={() => write({ status: archived ? "active" : "archived" })}
        >
          {action} “{record.name}”?{" "}
          {archived
            ? "Khả năng xếp lịch phụ thuộc vào cụm rạp và sơ đồ ghế."
            : parent
              ? "Phòng sẽ ngừng nhận lịch mới."
              : "Các phòng sẽ ngừng nhận lịch mới và giữ nguyên trạng thái riêng."}
        </Confirm>
      )}
      {!pending && blocker.state === "blocked" && (
        <Confirm
          confirmLabel="Bỏ thay đổi"
          onCancel={blocker.reset}
          onConfirm={blocker.proceed}
        >
          Bạn có thay đổi chưa lưu. Rời trang?
        </Confirm>
      )}
    </>
  );
}
