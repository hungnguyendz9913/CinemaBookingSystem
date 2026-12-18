import { useAuthSession } from "../features/auth/auth-context.jsx";
import { Badge } from "../components/ui/badge.jsx";
import { Card } from "../components/ui/card.jsx";

/**
 * Lightweight scaffold view for downstream module screens mounted behind verified role guards.
 */
export function WorkspacePlaceholderPage({ screenId, title, description }) {
  const { user } = useAuthSession();

  return (
    <section aria-labelledby="workspace-page-heading" className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant="neutral">{screenId}</Badge>
        {user?.role && <Badge variant="info">{user.role}</Badge>}
      </div>
      <h1
        id="workspace-page-heading"
        className="text-[28px] font-bold leading-tight text-[var(--foreground)] md:text-[32px]"
      >
        {title}
      </h1>
      <Card className="space-y-2">
        <p className="text-base text-[var(--muted-foreground)]">{description}</p>
        {user && (
          <p className="text-sm text-[var(--muted-foreground)]">
            Tài khoản hiện tại:{" "}
            <strong className="text-[var(--foreground)]">
              {user.fullName}
            </strong>{" "}
            ({user.email})
          </p>
        )}
      </Card>
    </section>
  );
}
