import { useState } from "react";
import { useSearchParams } from "react-router";
import { Alert } from "../../components/ui/alert.jsx";
import { Button } from "../../components/ui/button.jsx";
import { Card } from "../../components/ui/card.jsx";
import { Input } from "../../components/ui/input.jsx";
import {
  cinemaOptionsPath,
  formatBusinessTime,
  selectClass,
  showtimesPath,
  statuses,
  titleClass,
  useShowtimeAccess,
  useShowtimeQuery,
} from "./data.js";
import {
  LoadingOrError,
  ShowLink,
  ShowtimeIcon,
  ShowtimeStatus,
} from "./shared.jsx";

function entries(items, selected) {
  const options = new Map(items.map(({ id, label }) => [id, label]));
  if (selected && !options.has(selected))
    options.set(selected, "Lựa chọn hiện tại");
  return [...options];
}

function FilterSelect({ name, label, value, options, placeholder, onChange }) {
  return (
    <label className="grid min-w-0 gap-1.5 text-sm font-semibold">
      {label}
      <select
        className={selectClass}
        name={name}
        value={value}
        onChange={onChange}
      >
        <option value="">{placeholder}</option>
        {options.map(([id, title]) => (
          <option key={id} value={id}>
            {title}
          </option>
        ))}
      </select>
    </label>
  );
}

export function ShowtimeList() {
  const [search, setSearch] = useSearchParams();
  const dateFrom = search.get("dateFrom") ?? "";
  const dateTo = search.get("dateTo") ?? "";
  const invalidDates = dateFrom && dateTo && dateFrom > dateTo;
  const [pageError, setPageError] = useState("");
  const { canManage, canViewAudience, isAdmin } = useShowtimeAccess();
  const query = useShowtimeQuery(
    showtimesPath + "?" + search.toString(),
    !invalidDates,
  );
  const base = useShowtimeQuery(showtimesPath + "?pageSize=100");
  const movies = useShowtimeQuery(
    "/operations/showtime-options?type=movie&pageSize=100",
    canManage,
  );
  const rooms = useShowtimeQuery(
    "/operations/showtime-options?type=room&pageSize=100",
    canManage,
  );
  const clusters = useShowtimeQuery(cinemaOptionsPath, isAdmin);
  const page = query.data;
  const combined = [...(base.data?.items ?? []), ...(page?.items ?? [])];
  const state = { listSearch: search.size ? "?" + search.toString() : "" };

  function setFilter(event) {
    const { name, value } = event.target;
    setPageError("");
    setSearch(
      (previous) => {
        const next = new URLSearchParams(previous);
        if (value) next.set(name, value);
        else next.delete(name);
        next.delete("page");
        return next;
      },
      { replace: true },
    );
  }

  function goToPage(number) {
    setPageError("");
    setSearch((previous) => {
      const next = new URLSearchParams(previous);
      next.set("page", String(number));
      return next;
    });
  }

  const filters = [
    {
      name: "movieId",
      label: "Phim",
      placeholder: "Tất cả phim",
      options: [
        ...(movies.data?.items ?? []),
        ...combined.map(({ movie }) => ({ id: movie.id, label: movie.title })),
      ],
    },
    {
      name: "roomId",
      label: "Phòng chiếu",
      placeholder: "Tất cả phòng",
      options: [
        ...(rooms.data?.items ?? []).map((option) => ({
          id: option.id,
          label: isAdmin
            ? option.label +
              " — " +
              (clusters.data?.items.find(
                (cluster) => cluster.id === option.cinemaClusterId,
              )?.name ?? option.cinemaClusterId)
            : option.label,
        })),
        ...combined.map(({ room, cinema }) => ({
          id: room.id,
          label: isAdmin ? room.name + " — " + cinema.name : room.name,
        })),
      ],
    },
  ];
  if (isAdmin)
    filters.push({
      name: "cinemaClusterId",
      label: "Cụm rạp",
      placeholder: "Tất cả cụm rạp",
      options: [
        ...(clusters.data?.items ?? []).map(({ id, name }) => ({
          id,
          label: name,
        })),
        ...combined.map(({ cinema }) => ({
          id: cinema.id,
          label: cinema.name,
        })),
      ],
    });
  const cluster = !isAdmin && combined[0]?.cinema.name;
  const totalPages = page
    ? Math.max(1, Math.ceil(page.totalItems / page.pageSize))
    : 1;

  return (
    <section className="min-w-0 space-y-5">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className={titleClass}>
            Danh sách suất chiếu{cluster && " — " + cluster}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {isAdmin
              ? "Lịch chiếu của tất cả cụm rạp."
              : "Lịch chiếu trong cụm rạp được phân quyền."}
          </p>
        </div>
        {canManage && (
          <ShowLink
            to={showtimesPath + "/new"}
            state={state}
            primary
            icon="add"
          >
            Tạo suất chiếu mới
          </ShowLink>
        )}
      </header>
      <Card className="space-y-3">
        <div
          className={
            "grid items-end gap-3 sm:grid-cols-2 lg:grid-cols-3 " +
            (isAdmin ? "2xl:grid-cols-7" : "xl:grid-cols-6")
          }
        >
          <label className="grid min-w-0 gap-1.5 text-sm font-semibold">
            Từ ngày
            <Input
              className="min-w-0 px-2 text-sm font-normal"
              type="date"
              name="dateFrom"
              value={dateFrom}
              onChange={setFilter}
            />
          </label>
          <label className="grid min-w-0 gap-1.5 text-sm font-semibold">
            Đến ngày
            <Input
              className="min-w-0 px-2 text-sm font-normal"
              type="date"
              name="dateTo"
              value={dateTo}
              onChange={setFilter}
              min={dateFrom || undefined}
              invalid={Boolean(invalidDates)}
              aria-describedby={invalidDates ? "date-range-error" : undefined}
            />
          </label>
          {filters.map(({ name, label, options, placeholder }) => (
            <FilterSelect
              key={name}
              name={name}
              label={label}
              placeholder={placeholder}
              value={search.get(name) ?? ""}
              options={entries(options, search.get(name))}
              onChange={setFilter}
            />
          ))}
          <FilterSelect
            label="Trạng thái"
            name="status"
            placeholder="Tất cả trạng thái"
            value={search.get("status") ?? ""}
            onChange={setFilter}
            options={Object.entries(statuses).map(([value, item]) => [
              value,
              item.label,
            ])}
          />
          <Button
            variant="outline"
            onClick={() => {
              setPageError("");
              setSearch({});
            }}
          >
            <span className="inline-flex items-center gap-2">
              <ShowtimeIcon name="reset" />
              Đặt lại
            </span>
          </Button>
        </div>
        {invalidDates && (
          <Alert id="date-range-error" variant="error">
            Ngày kết thúc phải từ ngày bắt đầu trở đi.
          </Alert>
        )}
      </Card>
      {!invalidDates && (
        <LoadingOrError query={query} target="danh sách suất chiếu" />
      )}
      {!invalidDates && page && !query.isError && (
        <Card className="overflow-hidden p-0!">
          {page.items.length === 0 ? (
            <p className="p-5" role="status">
              Không có suất chiếu phù hợp.
            </p>
          ) : (
            <div
              className="overflow-x-auto"
              tabIndex={0}
              role="region"
              aria-label="Bảng suất chiếu"
            >
              <table className="w-full text-left text-sm">
                <thead className="bg-muted">
                  <tr>
                    {[
                      "Phim",
                      "Phòng chiếu",
                      "Ngày và giờ bắt đầu",
                      "Định dạng",
                      "Trạng thái",
                      "Thao tác",
                    ].map((title) => (
                      <th key={title} scope="col" className="px-3 py-3">
                        {title}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {page.items.map((item) => (
                    <tr key={item.id} className="border-b border-border-subtle">
                      <th scope="row" className="px-3 py-2 font-semibold">
                        {item.movie.title}
                      </th>
                      <td className="px-3 py-2">
                        {item.room.name}
                        {isAdmin && (
                          <div className="text-muted-foreground">
                            {item.cinema.name}
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-2">
                        <time dateTime={item.scheduledStart}>
                          {formatBusinessTime(item.scheduledStart)}
                        </time>
                      </td>
                      <td className="px-3 py-2">
                        <span className="rounded-full bg-muted px-2 py-1 font-semibold">
                          {item.format.toUpperCase()}
                        </span>
                      </td>
                      <td className="px-3 py-2">
                        <ShowtimeStatus status={item.status} />
                      </td>
                      <td className="px-3 py-2">
                        <div className="flex flex-wrap gap-2">
                          <ShowLink
                            to={showtimesPath + "/" + item.id}
                            state={state}
                          >
                            Chi tiết
                          </ShowLink>
                          {canManage &&
                            (item.status === "draft" ||
                              item.status === "on_sale") && (
                              <ShowLink
                                to={showtimesPath + "/" + item.id + "/edit"}
                                state={{ ...state, editFromList: true }}
                              >
                                Chỉnh sửa
                              </ShowLink>
                            )}
                          {canViewAudience && (
                            <ShowLink
                              to={showtimesPath + "/" + item.id + "/check-in"}
                              state={state}
                              primary
                            >
                              Soát vé
                            </ShowLink>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <nav
            aria-label="Phân trang suất chiếu"
            className="flex flex-wrap items-center justify-between gap-3 p-3 text-sm"
          >
            <span>
              {page.totalItems} suất chiếu · Trang {page.page}/{totalPages}
            </span>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="outline"
                size="compact"
                disabled={page.page <= 1}
                onClick={() => goToPage(page.page - 1)}
              >
                <span className="inline-flex items-center gap-1">
                  <ShowtimeIcon name="previous" />
                  Trước
                </span>
              </Button>
              <form
                onSubmit={(event) => {
                  event.preventDefault();
                  const number = Number(
                    new FormData(event.currentTarget).get("jump"),
                  );
                  if (
                    Number.isInteger(number) &&
                    number >= 1 &&
                    number <= totalPages
                  )
                    goToPage(number);
                  else setPageError("Số trang không hợp lệ.");
                }}
              >
                <Input
                  key={page.page}
                  className="w-20"
                  type="number"
                  name="jump"
                  min={1}
                  max={totalPages}
                  defaultValue={page.page}
                  aria-label="Đến trang"
                />
              </form>
              <Button
                variant="outline"
                size="compact"
                disabled={page.page >= totalPages}
                onClick={() => goToPage(page.page + 1)}
              >
                <span className="inline-flex items-center gap-1">
                  Sau
                  <ShowtimeIcon name="next" />
                </span>
              </Button>
            </div>
            {pageError && <p role="alert">{pageError}</p>}
          </nav>
        </Card>
      )}
    </section>
  );
}
