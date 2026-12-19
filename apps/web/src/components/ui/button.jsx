import { cva } from "class-variance-authority";
import { cn } from "../../lib/cn.js";

const buttonVariants = cva(
  [
    "inline-flex items-center justify-center gap-2 rounded-lg font-semibold",
    "text-sm sm:text-base transition-colors duration-150",
    "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]",
    "disabled:pointer-events-none disabled:opacity-55 cursor-pointer",
  ].join(" "),
  {
    variants: {
      variant: {
        primary:
          "bg-[var(--primary)] text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)]",
        secondary:
          "bg-[var(--secondary)] text-[var(--secondary-foreground)] hover:bg-slate-300",
        outline:
          "border border-[var(--border)] bg-[var(--card)] text-[var(--foreground)] hover:bg-[var(--muted)]",
        ghost:
          "bg-transparent text-[var(--foreground)] hover:bg-[var(--muted)]",
        destructive:
          "bg-[var(--destructive)] text-[var(--destructive-foreground)] hover:bg-[var(--primary-hover)]",
      },
      size: {
        default: "min-h-11 px-4 py-2.5",
        compact: "min-h-11 px-3 py-2 text-sm",
        icon: "min-h-11 min-w-11 p-2",
      },
    },
    defaultVariants: {
      variant: "primary",
      size: "default",
    },
  },
);

/**
 * Shared accessible button primitive following design-system.md §§3, 7, 9 (>= 44px touch target).
 * @param {{
 *   ref?: import("react").Ref<HTMLButtonElement>,
 *   className?: string,
 *   variant?: "primary" | "secondary" | "outline" | "ghost" | "destructive",
 *   size?: "default" | "compact" | "icon",
 *   loading?: boolean,
 *   loadingLabel?: string,
 *   disabled?: boolean,
 *   type?: "button" | "submit" | "reset",
 *   children?: import("react").ReactNode,
 *   [key: string]: any,
 * }} props
 */
export function Button({
  ref,
  className,
  variant = "primary",
  size = "default",
  loading = false,
  loadingLabel,
  disabled = false,
  type = "button",
  children,
  ...props
}) {
  const isDisabled = disabled || loading;

  return (
    <button
      ref={ref}
      type={type}
      disabled={isDisabled}
      aria-busy={loading || undefined}
      className={cn(buttonVariants({ variant, size }), className)}
      {...props}
    >
      {loading && (
        <span
          aria-hidden="true"
          className="inline-block h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent"
        />
      )}
      {loading && loadingLabel ? <span>{loadingLabel}</span> : children}
    </button>
  );
}
