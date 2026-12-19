import { cn } from "../../lib/cn.js";

/**
 * Loading skeleton placeholder (`COMMON-02`).
 * @param {{ className?: string, [key: string]: any }} props
 */
export function Skeleton({ className, ...props }) {
  return (
    <div
      aria-hidden="true"
      className={cn(
        "animate-pulse rounded-lg bg-slate-200/80",
        className,
      )}
      {...props}
    />
  );
}
