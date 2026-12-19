import { cn } from "../../lib/cn.js";

/**
 * Shared accessible select control matching Input tokens (design-system.md §§3, 7.1).
 * @param {{
 *   ref?: import("react").Ref<HTMLSelectElement>,
 *   className?: string,
 *   invalid?: boolean,
 *   children?: import("react").ReactNode,
 *   [key: string]: any,
 * }} props
 */
export function Select({
  ref,
  className,
  invalid = false,
  children,
  ...props
}) {
  return (
    <select
      ref={ref}
      aria-invalid={invalid || undefined}
      className={cn(
        "flex min-h-11 w-full rounded-lg border bg-[var(--card)] px-3 py-2 text-base text-[var(--foreground)]",
        "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]",
        "disabled:cursor-not-allowed disabled:bg-[var(--muted)] disabled:opacity-70",
        invalid
          ? "border-[var(--error-fg)] ring-1 ring-[var(--error-fg)]"
          : "border-[var(--input)]",
        className,
      )}
      {...props}
    >
      {children}
    </select>
  );
}
