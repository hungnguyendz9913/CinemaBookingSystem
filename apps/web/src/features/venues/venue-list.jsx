import { ChevronLeft, ChevronRight, Search } from "lucide-react";
import { Link, Navigate, useLocation, useNavigate } from "react-router";
import { RoomStatus } from "./room-status.jsx";

export function VenueList({ base, context, parent, data }) {
  const { search, state } = useLocation();
  const navigate = useNavigate();
  const params = new URLSearchParams(search);
  const noun = parent ? "phòng chiếu" : "cụm rạp";
  const title = parent
    ? "Danh sách phòng chiếu — " + parent.name
    : "Quản lý cụm rạp";
  const { items, page, pageSize, totalItems } = data;
  const last = Math.max(1, Math.ceil(totalItems / pageSize));
  const filtered = params.has("q") || params.has("status");
  const returnState = { clusterQuery: state?.clusterQuery };
  function pageUrl(number) {
    const next = new URLSearchParams(params);
    next.set("page", number);
    return base + "?" + next;
  }
  if (page > last)
    return <Navigate to={pageUrl(last)} state={returnState} replace />;
  function filter(event) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const next = new URLSearchParams();
    for (const key of ["q", "status"]) {
      const value = String(fields.get(key)).trim();
      if (value) next.set(key, value);
    }
    navigate(
      { pathname: base, search: next.toString() },
      { state: returnState },
    );
  }
  return (
    <>
      <div className="venue-row">
        <h1>{title}</h1>
        <Link
          className="venue-button primary"
          to={base + "/new"}
          state={context}
        >
          {parent ? "+ Tạo phòng" : "+ Tạo cụm rạp"}
        </Link>
      </div>
      {state?.notice && (
        <p role="status" className="text-green-800">
          {state.notice}
        </p>
      )}
      {parent?.status === "archived" && (
        <p role="status">Cụm rạp đã lưu trữ, các phòng chưa thể xếp lịch.</p>
      )}
      <form className="venue-card venue-search" role="search" onSubmit={filter}>
        <label>
          Tìm kiếm {noun}
          <input
            name="q"
            type="search"
            maxLength={100}
            defaultValue={params.get("q") ?? ""}
            placeholder={
              parent
                ? "Tìm theo tên phòng chiếu"
                : "Tìm theo tên hoặc địa điểm cụm rạp"
            }
          />
        </label>
        <label>
          Trạng thái
          <select name="status" defaultValue={params.get("status") ?? ""}>
            <option value="">Tất cả</option>
            <option value="active">Hoạt động</option>
            <option value="archived">Đã lưu trữ</option>
          </select>
        </label>
        <button className="venue-button">
          <Search size={16} aria-hidden />
          Tìm
        </button>
      </form>
      <div className="venue-card">
        {!totalItems ? (
          <div className="p-6" role="status">
            {filtered ? (
              <>
                Không tìm thấy {noun}.{" "}
                <Link to={base} state={returnState} className="underline">
                  Xóa bộ lọc
                </Link>
              </>
            ) : (
              <>
                Chưa có {noun}. Hãy tạo {noun} đầu tiên.
              </>
            )}
          </div>
        ) : (
          <>
            <div
              className="overflow-x-auto"
              role="region"
              aria-label={title}
              tabIndex={0}
            >
              <table aria-label={title}>
                <thead>
                  <tr>
                    <th>Tên {noun}</th>
                    <th>{parent ? "Trạng thái sơ đồ ghế" : "Địa điểm"}</th>
                    <th>Trạng thái</th>
                    <th>Thao tác</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((item) => (
                    <tr key={item.id}>
                      <td>{item.name}</td>
                      <td>
                        {parent ? <RoomStatus room={item} /> : item.location}
                      </td>
                      <td>
                        {item.status === "active" ? "Hoạt động" : "Đã lưu trữ"}
                      </td>
                      <td>
                        <div className="flex justify-end gap-2">
                          <Link
                            className="venue-button"
                            state={context}
                            to={base + "/" + item.id + "/edit"}
                          >
                            Sửa
                          </Link>
                          {parent ? (
                            <Link
                              className="venue-button"
                              to={"/admin/rooms/" + item.id + "/seat-map"}
                              state={context}
                            >
                              Sơ đồ ghế
                            </Link>
                          ) : (
                            <Link
                              className="venue-button"
                              state={context}
                              to={base + "/" + item.id + "/rooms"}
                            >
                              Phòng chiếu
                            </Link>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="venue-row venue-footer">
              <span>
                Hiển thị {(page - 1) * pageSize + 1}–
                {(page - 1) * pageSize + items.length} trên {totalItems} {noun}
              </span>
              <nav className="flex gap-1" aria-label="Phân trang">
                <button
                  className="venue-button"
                  disabled={page === 1}
                  onClick={() =>
                    navigate(pageUrl(page - 1), { state: returnState })
                  }
                >
                  <ChevronLeft size={16} />
                  Trước
                </button>
                <span className="venue-button primary" aria-current="page">
                  {page}
                </span>
                <button
                  className="venue-button"
                  disabled={page === last}
                  onClick={() =>
                    navigate(pageUrl(page + 1), { state: returnState })
                  }
                >
                  Sau
                  <ChevronRight size={16} />
                </button>
              </nav>
            </div>
          </>
        )}
      </div>
    </>
  );
}
