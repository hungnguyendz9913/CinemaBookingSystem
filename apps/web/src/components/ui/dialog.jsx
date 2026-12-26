import { useEffect, useId, useRef } from "react";
import { cn } from "../../lib/cn.js";

const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Accessible modal confirmation/form Dialog with focus trap, Escape handling,
 * and focus restoration (`design-system.md §§7.1, 9`).
 * @param {{
 *   open: boolean,
 *   onClose: () => void,
 *   title: string,
 *   description?: string,
 *   disableClose?: boolean,
 *   className?: string,
 *   bodyClassName?: string,
 *   initialFocusRef?: import("react").RefObject<HTMLElement | null>,
 *   children?: import("react").ReactNode,
 *   footer?: import("react").ReactNode,
 * }} props
 */
export function Dialog({
  open,
  onClose,
  title,
  description,
  disableClose = false,
  className,
  bodyClassName,
  initialFocusRef,
  children,
  footer,
}) {
  const titleId = useId();
  const descriptionId = useId();
  const panelRef = useRef(/** @type {HTMLDivElement | null} */ (null));

  useEffect(() => {
    const panel = panelRef.current;
    if (!open || !panel) return undefined;

    const previousFocus = document.activeElement;
    const first = panel.querySelector(FOCUSABLE_SELECTOR);
    const initial = initialFocusRef?.current ?? first;
    if (initial instanceof HTMLElement && !initial.matches(":disabled")) {
      initial.focus();
    } else {
      panel.focus();
    }

    return () => {
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected
          && previousFocus !== document.body && !previousFocus.matches(":disabled")) {
        previousFocus.focus();
      }
    };
  }, [open, initialFocusRef]);

  useEffect(() => {
    const panel = panelRef.current;
    if (!open || !panel) return undefined;

    if (disableClose) panel.focus();

    function onKeyDown(event) {
      if (event.key === "Escape" && !disableClose) {
        event.preventDefault();
        onClose();
        return;
      }
      if (event.key !== "Tab") return;

      const items = Array.from(panel.querySelectorAll(FOCUSABLE_SELECTOR));
      const first = /** @type {HTMLElement | undefined} */ (items[0]);
      const last = /** @type {HTMLElement | undefined} */ (items.at(-1));
      if (!first || !last) {
        event.preventDefault();
        panel.focus();
        return;
      }
      const focused = document.activeElement;
      if (!items.includes(focused) || (event.shiftKey ? focused === first : focused === last)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      }
    }

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, disableClose, onClose]);

  if (!open) {
    return null;
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !disableClose) {
          onClose();
        }
      }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={description ? descriptionId : undefined}
        tabIndex={-1}
        className={cn(
          "w-full max-w-lg rounded-xl border border-[var(--border-subtle)] bg-[var(--card)] p-6 text-[var(--card-foreground)] shadow-lg focus:outline-none",
          className,
        )}
      >
        <div className="space-y-2">
          <h2
            id={titleId}
            className="text-lg font-bold text-[var(--foreground)]"
          >
            {title}
          </h2>
          {description && (
            <p
              id={descriptionId}
              className="text-sm leading-6 text-[var(--muted-foreground)]"
            >
              {description}
            </p>
          )}
        </div>

        {children && <div className={cn("mt-4", bodyClassName)}>{children}</div>}

        {footer && (
          <div className="mt-6 flex flex-wrap items-center justify-end gap-3">
            {footer}
          </div>
        )}
      </div>
    </div>
  );
}
