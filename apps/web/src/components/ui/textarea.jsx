import { cn } from "../../lib/cn.js";

/**
 * Shared accessible multi-line textarea control matching Input tokens (design-system.md §§3, 7.1).
 * @param {{
 *   ref?: import("react").Ref<HTMLTextAreaElement>,
 *   className?: string,
 *   invalid?: boolean,
 *   rows?: number,
 *   [key: string]: any,
 * }} props
 */
export function Textarea({
  ref,
  className,
  invalid = false,
  rows = 4,
  ...props
}) {
  return (
    <textarea
      ref={ref}
      rows={rows}
      aria-invalid={invalid || undefined}
      className={cn(
        "flex min-h-24 w-full rounded-lg border bg-[var(--card)] px-3.5 py-2.5 text-base text-[var(--foreground)]",
        "placeholder:text-[var(--muted-foreground)]",
        "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]",
        "disabled:cursor-not-allowed disabled:bg-[var(--muted)] disabled:opacity-70",
        invalid
          ? "border-[var(--error-fg)] ring-1 ring-[var(--error-fg)]"
          : "border-[var(--input)]",
        className,
      )}
      {...props}
    />
  );
}
