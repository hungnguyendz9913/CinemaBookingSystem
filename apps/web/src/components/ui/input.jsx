import { cn } from "../../lib/cn.js";

/**
 * Shared accessible input control (design-system.md §§3, 4, 7.1: 16px body, #64748B border, #1D4ED8 ring).
 * @param {{
 *   ref?: import("react").Ref<HTMLInputElement>,
 *   className?: string,
 *   invalid?: boolean,
 *   type?: string,
 *   [key: string]: any,
 * }} props
 */
export function Input({
  ref,
  className,
  invalid = false,
  type = "text",
  ...props
}) {
  return (
    <input
      ref={ref}
      type={type}
      aria-invalid={invalid || undefined}
      className={cn(
        "flex min-h-11 w-full rounded-lg border bg-[var(--card)] px-3.5 py-2.5 text-base text-[var(--foreground)]",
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
