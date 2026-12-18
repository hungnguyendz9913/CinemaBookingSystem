import { cva } from "class-variance-authority";
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Info,
} from "lucide-react";
import { cn } from "../../lib/cn.js";

const alertVariants = cva(
  "flex items-start gap-3 rounded-xl border px-4 py-3 text-sm leading-6",
  {
    variants: {
      variant: {
        neutral:
          "border-[var(--border-subtle)] bg-[var(--muted)] text-[var(--foreground)]",
        success:
          "border-green-300 bg-[var(--success-bg)] text-[var(--success-fg)]",
        warning:
          "border-amber-300 bg-[var(--warning-bg)] text-[var(--warning-fg)]",
        error: "border-red-300 bg-[var(--error-bg)] text-[var(--error-fg)]",
        info: "border-blue-300 bg-[var(--info-bg)] text-[var(--info-fg)]",
      },
    },
    defaultVariants: {
      variant: "neutral",
    },
  },
);

const VARIANT_ICONS = {
  neutral: Info,
  info: Info,
  success: CheckCircle2,
  warning: AlertTriangle,
  error: AlertCircle,
};

/**
 * Semantic Alert combining icon + text + accessible live region (design-system.md §§3.2, 9).
 * @param {{
 *   className?: string,
 *   variant?: "neutral" | "success" | "warning" | "error" | "info",
 *   title?: string,
 *   role?: "status" | "alert",
 *   ariaLive?: "polite" | "assertive" | "off",
 *   children?: import("react").ReactNode,
 *   [key: string]: any,
 * }} props
 */
export function Alert({
  className,
  variant = "neutral",
  title,
  role,
  ariaLive,
  children,
  ...props
}) {
  const Icon = VARIANT_ICONS[variant] ?? Info;
  const resolvedRole =
    role ?? (variant === "error" || variant === "warning" ? "alert" : "status");
  const resolvedLive =
    ariaLive ?? (resolvedRole === "alert" ? "assertive" : "polite");

  return (
    <div
      role={resolvedRole}
      aria-live={resolvedLive}
      className={cn(alertVariants({ variant }), className)}
      {...props}
    >
      <Icon aria-hidden="true" className="mt-0.5 h-5 w-5 shrink-0" />
      <div className="min-w-0 flex-1 space-y-1">
        {title && <p className="font-semibold">{title}</p>}
        <div>{children}</div>
      </div>
    </div>
  );
}
