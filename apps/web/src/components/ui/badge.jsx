import { cva } from "class-variance-authority";
import { cn } from "../../lib/cn.js";

const badgeVariants = cva(
  "inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold leading-5",
  {
    variants: {
      variant: {
        neutral: "bg-[var(--secondary)] text-[var(--secondary-foreground)]",
        success: "bg-[var(--success-bg)] text-[var(--success-fg)]",
        warning: "bg-[var(--warning-bg)] text-[var(--warning-fg)]",
        error: "bg-[var(--error-bg)] text-[var(--error-fg)]",
        info: "bg-[var(--info-bg)] text-[var(--info-fg)]",
      },
    },
    defaultVariants: {
      variant: "neutral",
    },
  },
);

/**
 * Semantic pill badge (design-system.md §§3.2, 5, 7.1).
 * @param {{
 *   className?: string,
 *   variant?: "neutral" | "success" | "warning" | "error" | "info",
 *   children?: import("react").ReactNode,
 *   [key: string]: any,
 * }} props
 */
export function Badge({ className, variant = "neutral", children, ...props }) {
  return (
    <span className={cn(badgeVariants({ variant }), className)} {...props}>
      {children}
    </span>
  );
}
