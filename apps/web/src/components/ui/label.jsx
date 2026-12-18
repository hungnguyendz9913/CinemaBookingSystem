import { cn } from "../../lib/cn.js";

/**
 * Accessible form label with clear visual + textual required cue (design-system.md §9).
 * @param {{
 *   className?: string,
 *   required?: boolean,
 *   htmlFor?: string,
 *   children?: import("react").ReactNode,
 *   [key: string]: any,
 * }} props
 */
export function Label({ className, required = false, children, ...props }) {
  return (
    <label
      className={cn(
        "block text-sm font-semibold leading-6 text-[var(--foreground)]",
        className,
      )}
      {...props}
    >
      {children}
      {required && (
        <span className="ml-1 text-[var(--error-fg)]" aria-hidden="true">
          *
        </span>
      )}
    </label>
  );
}
