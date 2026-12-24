import { Link } from "react-router";
import { ApiErrorFeedback } from "../../components/ui/api-error-feedback.jsx";
import { Badge } from "../../components/ui/badge.jsx";
import { cn } from "../../lib/cn.js";
import { statuses } from "./data.js";

export function ShowtimeIcon({ name }) {
  return (
    <img
      className="inline-block shrink-0"
      alt=""
      src={"/showtimes/" + name + ".svg"}
    />
  );
}

export function ShowtimeStatus({ status }) {
  const item = statuses[status];
  return (
    <Badge variant={item.variant} className="whitespace-nowrap">
      <ShowtimeIcon name={item.icon} />
      {item.label}
    </Badge>
  );
}

export function ShowLink({
  to,
  state = undefined,
  primary = false,
  icon = undefined,
  children,
}) {
  return (
    <Link
      to={to}
      state={state}
      className={cn(
        "inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border px-3 py-2 text-center text-sm font-semibold",
        primary
          ? "border-primary bg-primary text-primary-foreground hover:bg-primary-hover"
          : "border-border bg-card hover:bg-muted",
      )}
    >
      {icon && <ShowtimeIcon name={icon} />}
      {children}
    </Link>
  );
}

export function LoadingOrError({ query, target }) {
  if (query.isPending) return <p role="status">Đang tải {target}…</p>;
  if (!query.isError) return null;
  const isNotFound = query.error?.status === 404;
  return (
    <ApiErrorFeedback
      compact
      error={query.error}
      title={isNotFound ? `Không tìm thấy ${target}.` : undefined}
      onRetry={() => void query.refetch()}
    />
  );
}
