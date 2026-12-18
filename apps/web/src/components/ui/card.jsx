import { cn } from "../../lib/cn.js";

/**
 * Shared Card surface (design-system.md §§3.1, 5: #FFFFFF, 12px radius, 16px/24px padding).
 * @param {{
 *   className?: string,
 *   children?: import("react").ReactNode,
 *   [key: string]: any,
 * }} props
 */
export function Card({ className, children, ...props }) {
  return (
    <div
      className={cn(
        "rounded-xl border border-[var(--border-subtle)] bg-[var(--card)] p-4 text-[var(--card-foreground)] shadow-xs sm:p-6",
        className,
      )}
      {...props}
    >
      {children}
    </div>
  );
}
