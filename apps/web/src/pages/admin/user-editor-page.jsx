import {
  ERROR_CODES,
  isClusterScopedRole,
  ROLES,
} from "@cinema-booking-system/shared/contracts";
import {
  adminUserInviteSchema,
  adminUserPatchSchema,
} from "@cinema-booking-system/shared/schemas";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router";
import { Button } from "../../components/ui/button.jsx";
import { Card } from "../../components/ui/card.jsx";
import { Input } from "../../components/ui/input.jsx";
import { Label } from "../../components/ui/label.jsx";
import { Select } from "../../components/ui/select.jsx";
import {
  useAdminUserClusters,
  userRoles,
} from "../../features/admin-users/queries.js";
import { useAuthSession } from "../../features/auth/auth-context.jsx";

/** @typedef {import("zod").output<typeof import("@cinema-booking-system/shared/schemas").adminUserSchema>} Account */
/** @typedef {{path:string,method:"PATCH"|"POST",body:object}} Command */

export function AdminUserEditorPage() {
  const { userId } = useParams();
  const { authorizedRequest } = useAuthSession();
  const { state } = useLocation();
  const back = state?.returnSearch
    ? `/admin/users?${state.returnSearch}`
    : "/admin/users";
  const account = useQuery({
    queryKey: ["admin-users", "detail", userId],
    queryFn: () => authorizedRequest(`/admin/users/${userId}`),
    enabled: Boolean(userId),
  });
  return (
    <section className="space-y-4">
      <Link to={back} className="underline">
        Quay lại danh sách
      </Link>
      <h1 className="text-2xl font-bold">
        {userId ? "Phân quyền tài khoản" : "Mời nhân viên"}
      </h1>
      {state?.inviteAccepted && <p role="status">Lời mời đã được tiếp nhận.</p>}
      {userId && account.isPending && <p role="status">Đang tải tài khoản…</p>}
      {userId && account.isError && (
        <p role="alert">
          Không tải được tài khoản.{" "}
          <Button variant="outline" onClick={() => void account.refetch()}>
            Thử lại
          </Button>
        </p>
      )}
      {(!userId || account.data) && (
        <AccountForm
          key={account.data?.id ?? "new"}
          account={account.data ?? null}
          back={back}
        />
      )}
    </section>
  );
}

/** @param {{account:Account|null, back:string}} props */
function AccountForm({ account, back }) {
  const { authorizedRequest, user: sessionUser } = useAuthSession();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const venues = useAdminUserClusters(true);
  const [fullName, setFullName] = useState(account?.fullName ?? "");
  const [email, setEmail] = useState(account?.email ?? "");
  const [role, setRole] = useState(account?.role ?? ROLES.STAFF);
  const [cluster, setCluster] = useState(account?.cinemaClusterId ?? "");
  const [locked, setLocked] = useState(account?.status === "locked");
  const [confirmed, setConfirmed] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [fieldErrors, setFieldErrors] = useState(
    /** @type {Record<string,string>} */ ({}),
  );
  const intent = useRef(
    /** @type {{signature:string,key:string}|null} */ (null),
  );
  const saving = useMutation({
    mutationFn: (/** @type {Command} */ command) => {
      const signature = JSON.stringify(command);
      if (intent.current?.signature !== signature)
        intent.current = { signature, key: crypto.randomUUID() };
      return authorizedRequest(command.path, {
        method: command.method,
        body: command.body,
        idempotencyKey: intent.current.key,
      });
    },
    onSuccess: (/** @type {Account} */ user, command) => {
      intent.current = null;
      queryClient.setQueryData(["admin-users", "detail", user.id], user);
      void queryClient.invalidateQueries({ queryKey: ["admin-users", "list"] });
      if (!account) {
        void navigate(`/admin/users/${user.id}`, {
          replace: true,
          state: { inviteAccepted: true, returnSearch: back.split("?")[1] },
        });
      } else if (command.method === "PATCH") {
        void navigate(back, {
          state: {
            accountSaved: securityChanged
              ? "Đã lưu tài khoản. Các phiên đăng nhập trước đó đã kết thúc."
              : "Đã lưu tài khoản.",
          },
        });
      } else {
        setFullName((value) =>
          value === account.fullName ? user.fullName : value,
        );
        setRole((value) => (value === account.role ? user.role : value));
        setCluster((value) =>
          value === (account.cinemaClusterId ?? "")
            ? (user.cinemaClusterId ?? "")
            : value,
        );
        setLocked((value) =>
          value === (account.status === "locked")
            ? user.status === "locked"
            : value,
        );
        setConfirmed(false);
        setNotice("Yêu cầu gửi lại lời mời đã được tiếp nhận.");
      }
    },
    onError: (failure) => {
      const apiError =
        /** @type {{status?:number,code?:string,retryAfterSeconds?:number,details?:{field:string}[]}} */ (
          failure
        );
      if (apiError.status === 422) {
        setFieldErrors(
          Object.fromEntries(
            (apiError.details ?? []).map(({ field }) => [
              field,
              "Kiểm tra giá trị đã nhập.",
            ]),
          ),
        );
        setError("Vui lòng kiểm tra thông tin đã nhập.");
      } else if (apiError.status === 429) {
        setError(
          apiError.retryAfterSeconds
            ? `Thử lại sau ${apiError.retryAfterSeconds} giây.`
            : "Đã đạt giới hạn gửi. Vui lòng thử lại sau.",
        );
      } else if (apiError.code === ERROR_CODES.CONFLICT) {
        setError(
          account
            ? "Thao tác không phù hợp với trạng thái tài khoản hiện tại."
            : "Email này đã được sử dụng.",
        );
      } else {
        setError(
          "Chưa thể xác nhận kết quả. Hãy thử lại thao tác hoặc tải lại thông tin tài khoản.",
        );
      }
    },
  });
  const needsCluster = isClusterScopedRole(role);
  const scope = needsCluster ? cluster || null : null;
  const securityChanged = Boolean(
    account &&
    (role !== account.role ||
      scope !== account.cinemaClusterId ||
      locked !== (account.status === "locked")),
  );
  const isSelf = Boolean(account && sessionUser?.id === account.id);
  const pendingOperational = Boolean(
    account && !account.emailVerified && isClusterScopedRole(account.role),
  );
  const canResend = pendingOperational && account?.status === "pending";
  const canAssign =
    !isSelf &&
    (!account ||
      account.emailVerified ||
      (pendingOperational && !locked && account.status !== "locked"));
  const clusterId = account?.cinemaClusterId;
  const assignedCluster = useQuery({
    queryKey: ["admin-users", "cluster", clusterId],
    queryFn: () => authorizedRequest(`/admin/cinema-clusters/${clusterId}`),
    enabled: Boolean(
      clusterId &&
      venues.data &&
      !venues.data.some(
        (/** @type {{id:string}} */ item) => item.id === clusterId,
      ),
    ),
  });

  /** @param {Command} command */
  function send(command) {
    setError("");
    setFieldErrors({});
    setNotice("");
    saving.mutate(command);
  }

  /** @param {import("react").FormEvent<HTMLFormElement>} event */
  function submit(event) {
    event.preventDefault();
    const body = account
      ? {
          ...(fullName !== account.fullName ? { fullName } : {}),
          ...(role !== account.role ? { role } : {}),
          ...(scope !== account.cinemaClusterId
            ? { cinemaClusterId: scope }
            : {}),
          ...(locked !== (account.status === "locked")
            ? { isLocked: locked }
            : {}),
        }
      : { fullName, email, role, cinemaClusterId: scope };
    const parsed = (
      account ? adminUserPatchSchema : adminUserInviteSchema
    ).safeParse(body);
    if (!parsed.success) {
      setFieldErrors(
        Object.fromEntries(
          parsed.error.issues.map(({ path }) => [
            String(path[0]),
            "Kiểm tra giá trị đã nhập.",
          ]),
        ),
      );
      setError("Vui lòng kiểm tra thông tin đã nhập.");
      return;
    }
    send({
      path: account ? `/admin/users/${account.id}` : "/admin/users/invitations",
      method: account ? "PATCH" : "POST",
      body: parsed.data,
    });
  }

  return (
    <Card className="space-y-4 p-4 md:max-w-3xl md:p-6">
      <form onSubmit={submit} className="space-y-4">
        <div className="grid gap-4 md:grid-cols-2">
          <div>
            <Label htmlFor="account-name">Họ và tên</Label>
            <Input
              id="account-name"
              required
              minLength={2}
              maxLength={150}
              value={fullName}
              invalid={Boolean(fieldErrors.fullName)}
              onChange={(event) => setFullName(event.target.value)}
            />
            {fieldErrors.fullName && <p role="alert">{fieldErrors.fullName}</p>}
          </div>
          <div>
            <Label htmlFor="account-email">Email</Label>
            <Input
              id="account-email"
              type="email"
              required
              maxLength={255}
              value={email}
              readOnly={Boolean(account)}
              className={account ? "bg-[var(--muted)]" : undefined}
              invalid={Boolean(fieldErrors.email)}
              onChange={(event) => setEmail(event.target.value)}
            />
            {fieldErrors.email && <p role="alert">{fieldErrors.email}</p>}
          </div>
          <fieldset
            disabled={!canAssign}
            className="space-y-2 border-t border-[var(--border-subtle)] pt-4 md:col-span-2"
          >
            <legend className="font-semibold">Vai trò tài khoản</legend>
            <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
              {Object.entries(userRoles)
                .filter(
                  ([value]) =>
                    account?.emailVerified ||
                    isClusterScopedRole(value) ||
                    value === account?.role,
                )
                .map(([value, label]) => (
                  <label
                    key={value}
                    className="flex min-h-11 items-center gap-2 rounded-lg border border-[var(--border-subtle)] px-3 has-[:checked]:border-[var(--primary)]"
                  >
                    <input
                      name="role"
                      type="radio"
                      checked={role === value}
                      value={value}
                      onChange={() => {
                        const next = /** @type {Account["role"]} */ (value);
                        setRole(next);
                        if (!isClusterScopedRole(next)) setCluster("");
                        setConfirmed(false);
                      }}
                    />{" "}
                    {label}
                  </label>
                ))}
            </div>
            {fieldErrors.role && <p role="alert">{fieldErrors.role}</p>}
          </fieldset>
          {needsCluster && (
            <div className="md:col-span-2">
              <Label htmlFor="account-cluster">Cụm rạp</Label>
              <Select
                id="account-cluster"
                required
                value={cluster}
                disabled={!canAssign || venues.isPending}
                invalid={Boolean(fieldErrors.cinemaClusterId)}
                onChange={(event) => {
                  setCluster(event.target.value);
                  setConfirmed(false);
                }}
              >
                <option value="">Chọn cụm rạp</option>
                {venues.data?.map(
                  (/** @type {{id:string,name:string}} */ item) => (
                    <option key={item.id} value={item.id}>
                      {item.name}
                    </option>
                  ),
                )}
                {clusterId &&
                  !venues.data?.some(
                    (/** @type {{id:string}} */ item) => item.id === clusterId,
                  ) && (
                    <option value={clusterId}>
                      {assignedCluster.data?.name ?? "Cụm rạp hiện tại"}
                    </option>
                  )}
              </Select>
              {fieldErrors.cinemaClusterId && (
                <p role="alert">{fieldErrors.cinemaClusterId}</p>
              )}
            </div>
          )}
        </div>
        {needsCluster && venues.isError && (
          <p role="alert">
            Không tải được cụm rạp.{" "}
            <Button
              type="button"
              variant="outline"
              onClick={() => void venues.refetch()}
            >
              Thử lại
            </Button>
          </p>
        )}
        {account && (
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={locked}
              disabled={isSelf}
              onChange={(event) => {
                setLocked(event.target.checked);
                setConfirmed(false);
                if (pendingOperational) {
                  setRole(account.role);
                  setCluster(account.cinemaClusterId ?? "");
                }
              }}
            />{" "}
            Khóa tài khoản
          </label>
        )}
        {securityChanged && (
          <label className="flex items-start gap-2">
            <input
              type="checkbox"
              required
              checked={confirmed}
              onChange={(event) => setConfirmed(event.target.checked)}
            />
            Tôi hiểu các phiên đăng nhập hiện tại sẽ kết thúc khi lưu thay đổi.
          </label>
        )}
        {account?.invitation && (
          <p>
            {account.invitation.status === "expired"
              ? "Lời mời đã hết hạn."
              : "Lời mời đang chờ kích hoạt."}
          </p>
        )}
        {notice && <p role="status">{notice}</p>}
        {error && <p role="alert">{error}</p>}
        <div className="flex flex-wrap justify-end gap-2 border-t border-[var(--border-subtle)] pt-4">
          <Link
            className="inline-flex min-h-11 items-center rounded-lg border border-[var(--border)] px-4 font-semibold"
            to={back}
          >
            Hủy
          </Link>
          <Button
            type="submit"
            disabled={
              saving.isPending ||
              Boolean(
                account && !securityChanged && fullName === account.fullName,
              ) ||
              (!account && venues.isPending)
            }
          >
            {saving.isPending
              ? "Đang xử lý…"
              : account
                ? "Lưu thay đổi"
                : "Gửi lời mời"}
          </Button>
          {canResend && (
            <Button
              type="button"
              variant="outline"
              disabled={saving.isPending}
              onClick={() =>
                send({
                  path: `/admin/users/${account.id}/invitations/resend`,
                  method: "POST",
                  body: {},
                })
              }
            >
              Gửi lại lời mời
            </Button>
          )}
        </div>
      </form>
    </Card>
  );
}
