import { useLayoutEffect, useRef } from "react";

/**
 * Disabling a focused button during a request can move focus to the body.
 * A cached page change can also disable the trigger without a loading phase.
 * @param {boolean} busy
 * @param {number} [page]
 */
export function useActionFocus(busy, page) {
  const trigger = useRef(/** @type {HTMLButtonElement | null} */ (null));

  useLayoutEffect(() => {
    if (busy) return;
    const button = trigger.current;
    trigger.current = null;
    if (!button?.isConnected) return;
    const active = document.activeElement;
    if (active !== document.body && active !== button) return;

    // At a page boundary only the opposite direction remains available.
    if (button.disabled) {
      const fallback = button.closest("nav")?.querySelector("button:enabled");
      if (fallback instanceof HTMLButtonElement) fallback.focus();
    } else if (active !== button) {
      button.focus();
    }
  }, [busy, page]);

  return function rememberActionFocus() {
    const active = document.activeElement;
    trigger.current = active instanceof HTMLButtonElement ? active : null;
  };
}
