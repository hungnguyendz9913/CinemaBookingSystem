import { useEffect, useId, useRef } from "react";
export function Confirm({ children, onCancel, onConfirm, confirmLabel }) {
  const dialog = useRef(null);
  const description = useId();
  useEffect(() => {
    const node = dialog.current;
    const trigger = document.activeElement;
    if (node.showModal) node.showModal();
    else node.setAttribute("open", "");
    return () => {
      node.close?.();
      if (trigger instanceof HTMLElement && trigger.isConnected)
        trigger.focus();
    };
  }, []);
  return (
    <dialog
      ref={dialog}
      aria-labelledby={description}
      className="venue-card"
      onCancel={(event) => {
        event.preventDefault();
        onCancel();
      }}
    >
      <p id={description}>{children}</p>
      <div className="flex justify-end gap-3 mt-6">
        <button type="button" className="venue-button" onClick={onCancel}>
          Ở lại
        </button>
        <button
          type="button"
          className="venue-button primary"
          onClick={onConfirm}
        >
          {confirmLabel}
        </button>
      </div>
    </dialog>
  );
}
