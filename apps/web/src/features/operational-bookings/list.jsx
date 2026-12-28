import { useEffect, useId, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { ROLES } from "@cinema-booking-system/shared/contracts";
import { formatVnd } from "@cinema-booking-system/shared/formatters";
import { Alert } from "../../components/ui/alert.jsx";
import { Badge } from "../../components/ui/badge.jsx";
import { Button } from "../../components/ui/button.jsx";
import { Card } from "../../components/ui/card.jsx";
import { DataTable } from "../../components/ui/data-table.jsx";
import { Input } from "../../components/ui/input.jsx";
import { useAuthSession } from "../auth/auth-context.jsx";
import { bookingStatusLabels } from "../booking-lookup/booking-display.js";
import { cinemaOptionsPath, formatBusinessTime, selectClass, titleClass } from "../showtimes/data.js";
import { bookingsPath, operationalError, refundLabels, useCodeFilter, useOperationalBookingOptions, useOperationalBookingQuery } from "./data.js";

// Share label, control and feedback rows among fields at tablet and desktop widths.
const filterFieldClass = "grid min-w-0 items-stretch gap-1.5 md:row-span-3 md:grid-rows-subgrid";

function Filter({ name, label, options, value, onChange, optionQuery = undefined }) {
  const id = useId();
  return (
    <div className={filterFieldClass}>
      <label htmlFor={id} className="text-sm font-semibold">{label}</label>
      <select id={id} className={selectClass} name={name} value={value} onChange={onChange}>
        <option value="">Tất cả</option>
        {options.map(([id, text]) => <option key={id} value={id}>{text}</option>)}
        {value && !options.some(([id]) => id === value) && <option value={value}>Lựa chọn hiện tại</option>}
      </select>
      {optionQuery?.hasNextPage && <Button type="button" size="compact" variant="ghost"
        disabled={optionQuery.isFetchingNextPage} onClick={() => void optionQuery.fetchNextPage()}>
        Tải thêm {label.toLowerCase()}
      </Button>}
    </div>
  );
}

export function OperationalBookingsList() {
  const { user } = useAuthSession();
  const isAdmin = user?.role === ROLES.ADMIN;
  const bookingCodeId = useId();
  const [search, setSearch] = useSearchParams();
  const { bookingCode, setBookingCode } = useCodeFilter();
  const [draft, setDraft] = useState(bookingCode);
  const [codeError, setCodeError] = useState(false);
  const pageParam = search.get("page");
  const numericPage = Number(pageParam);
  const page = /^\d+$/.test(pageParam ?? "") && numericPage > 0 && numericPage <= Math.floor(Number.MAX_SAFE_INTEGER / 100)
    ? numericPage : 1;
  const status = search.get("status") ?? "";
  const showtimeId = search.get("showtimeId") ?? "";
  const cinemaClusterId = isAdmin ? search.get("cinemaClusterId") ?? "" : "";
  const query = useOperationalBookingQuery(bookingsPath + "/search", {
    body: {
      page, ...(status && { status }), ...(showtimeId && { showtimeId }),
      ...(cinemaClusterId && { cinemaClusterId }), ...(bookingCode && { bookingCode }),
    },
  });
  const pageSize = query.data?.pageSize ?? 20;
  const lastPage = query.isSuccess ? Math.max(1, Math.ceil(query.data.totalItems / pageSize)) : page;
  const currentPage = Math.min(page, lastPage);
  const canonicalPage = currentPage === 1 ? null : String(currentPage);

  useEffect(() => {
    if (pageParam === canonicalPage) return;
    const next = new URLSearchParams(search);
    if (canonicalPage === null) next.delete("page");
    else next.set("page", canonicalPage);
    setSearch(next, { replace: true });
  }, [canonicalPage, pageParam, search, setSearch]);

  const showtimes = useOperationalBookingOptions("/operations/showtimes?pageSize=100" +
    (cinemaClusterId ? "&cinemaClusterId=" + encodeURIComponent(cinemaClusterId) : ""));
  const cinemas = useOperationalBookingOptions(cinemaOptionsPath, isAdmin);
  const items = query.isError ? [] : query.data?.items ?? [];
  const showtimeOptions = [...new Map([...(showtimes.data?.pages.flatMap((page) => page.items) ?? []), ...items.map((item) => item.showtime)]
    .map((item) => [item.id, `${item.movie.title} · ${item.cinema.name} · ${formatBusinessTime(item.scheduledStart)}`]))];
  const cinemaOptions = (cinemas.data?.pages.flatMap((page) => page.items) ?? []).map((item) => [item.id, item.name]);

  function setFilter(event) {
    const { name, value } = event.target;
    setSearch((previous) => {
      const next = new URLSearchParams(previous);
      if (value) next.set(name, value);
      else next.delete(name);
      next.delete("page");
      if (name === "cinemaClusterId") next.delete("showtimeId");
      return next;
    }, { replace: true });
  }

  function submitCode(event) {
    event.preventDefault();
    const code = draft.trim();
    if (code && !/^[A-Za-z0-9-]{1,32}$/.test(code)) {
      setCodeError(true);
      return;
    }
    setBookingCode(code);
    setDraft(code);
    setCodeError(false);
    setSearch((previous) => {
      const next = new URLSearchParams(previous);
      next.delete("page");
      return next;
    }, { replace: true });
  }

  const listSearch = search.size ? "?" + search : "";
  const columns = [
    { key: "code", header: "Mã đặt chỗ", render: (item) =>
      <Link className="font-semibold text-primary underline-offset-4 hover:underline" to={`${bookingsPath}/${item.bookingId}`} state={{ listSearch }}>
        {item.bookingCode}
      </Link> },
    { key: "showtime", header: "Suất chiếu", render: (item) => <div>
      <strong>{item.showtime.movie.title}</strong>
      <div>{formatBusinessTime(item.showtime.scheduledStart)} · {item.showtime.cinema.name}</div>
    </div> },
    { key: "status", header: "Trạng thái", render: (item) => <Badge>{bookingStatusLabels[item.status]}</Badge> },
    { key: "amount", header: "Tổng tiền", render: (item) => formatVnd(item.totalVnd) },
    { key: "contact", header: "Liên hệ", render: (item) => <div>{item.maskedName ?? "—"}{item.maskedEmail && <div>{item.maskedEmail}</div>}</div> },
    { key: "refund", header: "Hoàn tiền", render: (item) => refundLabels[item.refundStatus] },
  ];

  return (
    <section className="min-w-0 space-y-5">
      <header>
        <h1 className={titleClass}>Danh sách đặt chỗ{isAdmin ? " toàn hệ thống" : ""}</h1>
        {!isAdmin && <p className="mt-1 text-sm text-muted-foreground">Chỉ xem đặt chỗ trong cụm rạp được phân quyền.</p>}
      </header>
      <Card>
        <form
          className={`grid gap-4 md:grid-cols-2 md:gap-y-1.5 ${isAdmin ? "xl:grid-cols-5" : "xl:grid-cols-4"}`}
          onSubmit={submitCode}
        >
          <div className={filterFieldClass}>
            <label htmlFor={bookingCodeId} className="text-sm font-semibold">Mã đặt chỗ</label>
            <Input id={bookingCodeId} value={draft} aria-invalid={codeError} aria-describedby={codeError ? "code-error" : undefined}
              onChange={(event) => { setDraft(event.target.value); setCodeError(false); }} />
            {codeError && <p className="text-sm text-destructive" role="alert" id="code-error">Nhập mã có tối đa 32 chữ cái, chữ số hoặc dấu gạch nối.</p>}
          </div>
          {isAdmin && <Filter name="cinemaClusterId" label="Cụm rạp" value={cinemaClusterId} options={cinemaOptions} onChange={setFilter} optionQuery={cinemas} />}
          <Filter name="showtimeId" label="Suất chiếu" value={showtimeId} options={showtimeOptions} onChange={setFilter} optionQuery={showtimes} />
          <Filter name="status" label="Trạng thái đơn" value={status} options={Object.entries(bookingStatusLabels)} onChange={setFilter} />
          <div className={filterFieldClass}>
            <Button type="submit" variant="outline" className="justify-self-start md:row-start-2">Lọc đặt chỗ</Button>
          </div>
        </form>
        {(showtimes.isError || (isAdmin && cinemas.isError)) && (
          <Alert variant="error" title="Không thể tải lựa chọn bộ lọc.">
            <Button onClick={() => { void showtimes.refetch(); if (isAdmin) void cinemas.refetch(); }}>Thử lại bộ lọc</Button>
          </Alert>
        )}
      </Card>
      <DataTable caption="Đặt chỗ" columns={columns} items={items} getRowKey={(item) => item.bookingId}
        isLoading={query.isPending || page > currentPage} isError={query.isError} errorMessage={operationalError(query.error)}
        onRetry={() => void query.refetch()} isFetching={query.isFetching}
        noMatchTitle="Không tìm thấy đặt chỗ phù hợp" emptyTitle="Chưa có đặt chỗ"
        emptyDescription="Các đặt chỗ thuộc phạm vi của bạn sẽ xuất hiện ở đây."
        hasActiveFilters={Boolean(bookingCode || cinemaClusterId || showtimeId || status)}
        page={page} pageSize={pageSize} totalItems={query.data?.totalItems ?? 0}
        itemLabel="đặt chỗ" onPageChange={(nextPage) => setSearch((previous) => {
          const next = new URLSearchParams(previous);
          next.set("page", String(nextPage));
          return next;
        })}
      />
    </section>
  );
}
