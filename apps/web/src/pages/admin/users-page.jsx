import { useQuery } from "@tanstack/react-query";
import { Link, useLocation, useSearchParams } from "react-router";
import { Badge } from "../../components/ui/badge.jsx";
import { Button } from "../../components/ui/button.jsx";
import { Card } from "../../components/ui/card.jsx";
import { Input } from "../../components/ui/input.jsx";
import { Label } from "../../components/ui/label.jsx";
import { Pagination } from "../../components/ui/pagination.jsx";
import { Select } from "../../components/ui/select.jsx";
import { useAuthSession } from "../../features/auth/auth-context.jsx";

import {
  useAdminUserClusters,
  userRoles,
} from "../../features/admin-users/queries.js";
const userStatuses = {
  pending: "Chờ kích hoạt",
  active: "Đang hoạt động",
  locked: "Đã khóa",
};

export function AdminUsersPage() {
  const { authorizedRequest } = useAuthSession();
  const [params, setParams] = useSearchParams();
  const { state } = useLocation();
  const page = Math.max(1, Number.parseInt(params.get("page") ?? "1", 10) || 1);
  const q = params.get("q") ?? "";
  const role = params.get("role") ?? "";
  const status = params.get("status") ?? "";
  const cinemaClusterId = params.get("cinemaClusterId") ?? "";
  const list = useQuery({
    queryKey: ["admin-users", "list", page, q, role, status, cinemaClusterId],
    queryFn: () => {
      const query = new URLSearchParams({ page: String(page) });
      for (const [key, value] of Object.entries({
        q,
        role,
        status,
        cinemaClusterId,
      })) {
        if (value) query.set(key, value);
      }
      return authorizedRequest(`/admin/users?${query}`);
    },
  });
  const venues = useAdminUserClusters();
  const clusterNames = new Map(
    venues.data?.map((/** @type {{id:string, name:string}} */ cluster) => [
      cluster.id,
      cluster.name,
    ]),
  );

  // Keep the URL selection mounted while its option label loads.
  const clusterOptions = [...clusterNames];
  if (cinemaClusterId && !clusterNames.has(cinemaClusterId)) {
    clusterOptions.push([
      cinemaClusterId,
      venues.isPending ? "Đang tải cụm rạp…" : "Cụm rạp đã chọn",
    ]);
  }

  return (
    <section className="space-y-4">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold">
          Quản lý tài khoản &amp; phân quyền
        </h1>
        <Link
          to="/admin/users/new"
          className="inline-flex min-h-11 items-center rounded-lg bg-[var(--primary)] px-4 py-2.5 font-semibold text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)]"
        >
          Mời nhân viên
        </Link>
      </header>
      {state?.accountSaved && <p role="status">{state.accountSaved}</p>}
      <Card className="p-4">
        <form
          key={params.toString()}
          className="grid gap-3 md:grid-cols-2 xl:grid-cols-4"
          onSubmit={(event) => {
            event.preventDefault();
            const next = new URLSearchParams();
            for (const [key, value] of new FormData(event.currentTarget)) {
              if (typeof value === "string" && value.trim())
                next.set(key, value.trim());
            }
            setParams(next);
          }}
        >
          <div>
            <Label htmlFor="users-q">Tìm theo họ tên hoặc email</Label>
            <Input
              placeholder="Nhập họ tên hoặc địa chỉ email…"
              id="users-q"
              name="q"
              defaultValue={q}
              maxLength={100}
            />
          </div>
          <div>
            <Label htmlFor="users-role">Vai trò</Label>
            <Select id="users-role" name="role" defaultValue={role}>
              <option value="">Tất cả</option>
              {Object.entries(userRoles).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </Select>
          </div>
          <div>
            <Label htmlFor="users-cluster">Cụm rạp</Label>
            <Select
              id="users-cluster"
              name="cinemaClusterId"
              defaultValue={cinemaClusterId}
            >
              <option value="">Tất cả</option>
              {clusterOptions.map(([id, name]) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </Select>
          </div>
          <div>
            <Label htmlFor="users-status">Trạng thái</Label>
            <Select id="users-status" name="status" defaultValue={status}>
              <option value="">Tất cả</option>
              {Object.entries(userStatuses).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </Select>
          </div>
          <div className="flex gap-2 md:col-span-2">
            <Button type="submit">Tìm</Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => setParams({})}
            >
              Xóa bộ lọc
            </Button>
          </div>
        </form>
        {venues.isError && (
          <p role="alert">
            Không tải được cụm rạp.{" "}
            <Button variant="outline" onClick={() => void venues.refetch()}>
              Thử lại
            </Button>
          </p>
        )}
      </Card>
      <Card className="overflow-hidden">
        {list.isPending && (
          <p role="status" className="p-4">
            Đang tải người dùng…
          </p>
        )}
        {list.isError && (
          <p role="alert" className="p-4">
            Không tải được danh sách.{" "}
            <Button variant="outline" onClick={() => void list.refetch()}>
              Thử lại
            </Button>
          </p>
        )}
        {list.data?.items.length === 0 && (
          <p className="p-4">Không tìm thấy người dùng.</p>
        )}
        {!!list.data?.items.length && (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-[var(--muted)]">
                <tr>
                  {[
                    "Họ tên",
                    "Email",
                    "Vai trò",
                    "Cụm rạp phụ trách",
                    "Trạng thái",
                    "Thao tác",
                  ].map((heading) => (
                    <th key={heading} scope="col" className="px-4 py-3">
                      {heading}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {list.data.items.map(
                  (
                    /** @type {import("zod").output<typeof import("@cinema-booking-system/shared/schemas").adminUserSchema>} */ user,
                  ) => (
                    <tr
                      key={user.id}
                      className="border-t border-[var(--border-subtle)]"
                    >
                      <td className="px-4 py-3 font-semibold">
                        {user.fullName}
                      </td>
                      <td className="break-all px-4 py-3">{user.email}</td>
                      <td className="px-4 py-3">
                        <Badge
                          variant={
                            user.role === "staff"
                              ? "info"
                              : user.role === "manager"
                                ? "warning"
                                : "neutral"
                          }
                        >
                          {userRoles[user.role]}
                        </Badge>
                      </td>
                      <td className="px-4 py-3">
                        {user.cinemaClusterId
                          ? (clusterNames.get(user.cinemaClusterId) ?? "…")
                          : "—"}
                      </td>
                      <td className="px-4 py-3">
                        <Badge variant="neutral">
                          {userStatuses[user.status]}
                        </Badge>
                      </td>
                      <td className="px-4 py-3 text-right">
                        <Link
                          className="inline-flex min-h-11 items-center whitespace-nowrap rounded-lg border border-[var(--border)] px-3 font-semibold hover:bg-[var(--muted)]"
                          aria-label={`Phân quyền / Sửa ${user.fullName}`}
                          to={`/admin/users/${user.id}`}
                          state={{ returnSearch: params.toString() }}
                        >
                          Phân quyền / Sửa
                        </Link>
                      </td>
                    </tr>
                  ),
                )}
              </tbody>
            </table>
          </div>
        )}
        {!!list.data?.items.length && (
          <Pagination
            {...list.data}
            itemLabel="người dùng"
            onPageChange={(nextPage) => {
              const next = new URLSearchParams(params);
              next.set("page", String(nextPage));
              setParams(next);
            }}
          />
        )}
      </Card>
    </section>
  );
}
