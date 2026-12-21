import { useEffect, useId, useRef } from "react";
import { createPortal } from "react-dom";
import { Button } from "../../components/ui/button.jsx";

const FOCUSABLE_SELECTOR = [
  'a[href]:not([tabindex="-1"])',
  'button:not([disabled]):not([tabindex="-1"])',
  'input:not([disabled]):not([type="hidden"]):not([tabindex="-1"])',
  'select:not([disabled]):not([tabindex="-1"])',
  'textarea:not([disabled]):not([tabindex="-1"])',
  '[tabindex]:not([tabindex="-1"])',
].join(", ");

/**
 * Return currently tabbable elements inside a modal container.
 * @param {HTMLElement | null} container
 * @returns {HTMLElement[]}
 */
function getFocusableElements(container) {
  if (!container) return [];
  return /** @type {HTMLElement[]} */ (
    Array.from(container.querySelectorAll(FOCUSABLE_SELECTOR))
  ).filter(
    (el) =>
      !el.hasAttribute("disabled") &&
      el.getAttribute("aria-hidden") !== "true",
  );
}

/**
 * Accessible confirmation modal dialog for Pricing & Combo editors
 * (`UI-02`, `COMMON-09`, `design-system.md §9`, `ui-states.md`).
 * Portals to `document.body`, traps Tab / Shift+Tab focus within the dialog,
 * marks background siblings `inert` + `aria-hidden="true"`, closes on Escape,
 * and restores focus to the trigger element on close.
 *
 * Kept under `features/pricing/` so shared `components/ui/confirm-dialog.jsx`
 * (`Confirm` used by `#32`) remains identical to `origin/main`.
 *
 * @param {{
 *   open: boolean,
 *   title: string,
 *   description: import("react").ReactNode,
 *   confirmLabel?: string,
 *   cancelLabel?: string,
 *   confirmVariant?: "primary" | "destructive" | "secondary" | "outline",
 *   isSubmitting?: boolean,
 *   loadingLabel?: string,
 *   onConfirm: () => void,
 *   onCancel: () => void,
 * }} props
 */
export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel = "Xác nhận",
  cancelLabel = "Hủy",
  confirmVariant = "destructive",
  isSubmitting = false,
  loadingLabel = "Đang xử lý...",
  onConfirm,
  onCancel,
}) {
  const titleId = useId();
  const descId = useId();
  const portalWrapperRef = useRef(null);
  const dialogRef = useRef(null);
  const cancelBtnRef = useRef(null);
  const previousFocusRef = useRef(null);
  const onCancelRef = useRef(onCancel);
  const isSubmittingRef = useRef(isSubmitting);

  useEffect(() => {
    onCancelRef.current = onCancel;
    isSubmittingRef.current = isSubmitting;
  }, [onCancel, isSubmitting]);

  useEffect(() => {
    if (!open) return undefined;

    previousFocusRef.current = /** @type {HTMLElement | null} */ (
      document.activeElement
    );

    const portalWrapper = portalWrapperRef.current;
    /** @type {Array<{ el: HTMLElement, prevAriaHidden: string | null, prevInert: boolean }>} */
    const backgroundSnapshots = [];
    for (const child of Array.from(document.body.children)) {
      if (child === portalWrapper) continue;
      if (!(child instanceof HTMLElement)) continue;
      backgroundSnapshots.push({
        el: child,
        prevAriaHidden: child.getAttribute("aria-hidden"),
        prevInert: Boolean(/** @type {any} */ (child).inert),
      });
      child.setAttribute("aria-hidden", "true");
      /** @type {any} */ (child).inert = true;
    }

    const previousBodyOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    if (cancelBtnRef.current) {
      cancelBtnRef.current.focus();
    } else {
      dialogRef.current?.focus();
    }

    /** @param {KeyboardEvent} event */
    function onKeyDown(event) {
      if (event.key === "Escape") {
        if (!isSubmittingRef.current) {
          event.preventDefault();
          onCancelRef.current();
        }
        return;
      }

      if (event.key !== "Tab") return;

      const focusables = getFocusableElements(dialogRef.current);
      if (focusables.length === 0) {
        event.preventDefault();
        dialogRef.current?.focus();
        return;
      }

      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      const active = document.activeElement;

      if (event.shiftKey) {
        if (
          active === first ||
          !dialogRef.current?.contains(/** @type {Node | null} */ (active))
        ) {
          event.preventDefault();
          last.focus();
        }
      } else if (
        active === last ||
        !dialogRef.current?.contains(/** @type {Node | null} */ (active))
      ) {
        event.preventDefault();
        first.focus();
      }
    }

    /** @param {FocusEvent} event */
    function onFocusIn(event) {
      const target = /** @type {Node | null} */ (event.target);
      if (!dialogRef.current || !target || dialogRef.current.contains(target)) {
        return;
      }
      const focusables = getFocusableElements(dialogRef.current);
      (focusables[0] ?? dialogRef.current).focus();
    }

    document.addEventListener("keydown", onKeyDown, true);
    document.addEventListener("focusin", onFocusIn, true);

    return () => {
      document.removeEventListener("keydown", onKeyDown, true);
      document.removeEventListener("focusin", onFocusIn, true);
      document.body.style.overflow = previousBodyOverflow;

      for (const snap of backgroundSnapshots) {
        if (snap.prevAriaHidden === null) {
          snap.el.removeAttribute("aria-hidden");
        } else {
          snap.el.setAttribute("aria-hidden", snap.prevAriaHidden);
        }
        /** @type {any} */ (snap.el).inert = snap.prevInert;
      }

      previousFocusRef.current?.focus?.();
    };
  }, [open]);

  if (!open) return null;

  const modalContent = (
    <div
      ref={portalWrapperRef}
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
    >
      <div
        aria-hidden="true"
        className="fixed inset-0 bg-slate-900/50"
        onClick={() => {
          if (!isSubmitting) onCancel();
        }}
      />
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descId}
        tabIndex={-1}
        className="relative z-10 max-h-[90vh] w-full max-w-md overflow-y-auto rounded-xl border border-[var(--border-subtle)] bg-[var(--card)] p-6 text-[var(--card-foreground)] shadow-xl focus:outline-none"
      >
        <h2
          id={titleId}
          className="text-xl font-semibold leading-snug text-[var(--foreground)]"
        >
          {title}
        </h2>
        <div
          id={descId}
          className="mt-3 space-y-2 text-sm leading-6 text-[var(--muted-foreground)]"
        >
          {description}
        </div>
        <div className="mt-6 flex flex-wrap justify-end gap-3">
          <Button
            ref={cancelBtnRef}
            type="button"
            variant="outline"
            disabled={isSubmitting}
            onClick={onCancel}
          >
            {cancelLabel}
          </Button>
          <Button
            type="button"
            variant={confirmVariant}
            loading={isSubmitting}
            loadingLabel={loadingLabel}
            onClick={onConfirm}
          >
            {confirmLabel}
          </Button>
        </div>
      </div>
    </div>
  );

  return createPortal(modalContent, document.body);
}
