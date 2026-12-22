import { Link } from "react-router";
import { useAuthSession } from "../../features/auth/auth-context.jsx";
import { useReauthenticate } from "../../features/auth/use-reauthenticate.js";

/**
 * Shared reauthentication `<Link>` for full and compact error recovery views.
 * Clears stale authenticated sessions before navigating so `GuestOnlyRoute` does not bounce away from `/sign-in`.
 * @param {{
 *   to: string,
 *   className?: string,
 *   children?: import("react").ReactNode,
 * }} props
 */
export function ReauthenticateLink({
  to,
  className = undefined,
  children = "Đăng nhập",
}) {
  const { isAuthenticated } = useAuthSession();
  const { reauthenticate, isReauthenticating } = useReauthenticate();

  function handleClick(event) {
    if (!isAuthenticated) {
      return;
    }
    if (
      event.defaultPrevented ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey ||
      event.button !== 0
    ) {
      return;
    }
    event.preventDefault();
    void reauthenticate(to);
  }

  return (
    <Link
      to={to}
      onClick={handleClick}
      aria-disabled={isReauthenticating ? "true" : undefined}
      className={className}
    >
      {children}
    </Link>
  );
}
