import { useEffect, useId, useRef } from "react";
import { Button } from "./button.jsx";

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
      className="m-auto w-[min(90vw,440px)] break-words rounded-xl border border-border-subtle bg-card p-6 text-foreground shadow-xl backdrop:bg-slate-950/50"
      onCancel={(event) => {
        event.preventDefault();
        onCancel();
      }}
    >
      <p id={description}>{children}</p>
      <div className="mt-6 flex flex-wrap justify-end gap-3">
        <Button variant="outline" autoFocus onClick={onCancel}>
          Ở lại
        </Button>
        <Button onClick={onConfirm}>{confirmLabel}</Button>
      </div>
    </dialog>
  );
}
