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
  const panelRef = useRef(null);
  const previousFocusRef = useRef(/** @type {HTMLElement | null} */ (null));

  useEffect(() => {
    if (!open) return undefined;

    previousFocusRef.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;

    const panel = panelRef.current;
    const focusables = panel
      ? Array.from(panel.querySelectorAll(FOCUSABLE_SELECTOR))
      : [];
    if (initialFocusRef?.current) {
      initialFocusRef.current.focus();
    } else if (focusables[0] instanceof HTMLElement) {
      focusables[0].focus();
    } else if (panel instanceof HTMLElement) {
      panel.focus();
    }

    function onKeyDown(event) {
      if (event.key === "Escape") {
        if (!disableClose) {
          event.preventDefault();
          onClose();
        }
        return;
      }

      if (event.key === "Tab" && panel) {
        const items = Array.from(panel.querySelectorAll(FOCUSABLE_SELECTOR));
        if (items.length === 0) {
          event.preventDefault();
          return;
        }
        const first = /** @type {HTMLElement} */ (items[0]);
        const last = /** @type {HTMLElement} */ (items[items.length - 1]);
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      }
    }

    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      if (
        previousFocusRef.current &&
        typeof previousFocusRef.current.focus === "function"
      ) {
        previousFocusRef.current.focus();
      }
    };
  }, [open, disableClose, initialFocusRef, onClose]);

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
