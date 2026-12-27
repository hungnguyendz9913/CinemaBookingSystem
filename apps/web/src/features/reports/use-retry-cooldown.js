import { useCallback, useSyncExternalStore } from "react";

/** @param {number} until Absolute retry deadline in milliseconds. */
export function useRetryCooldown(until) {
  const subscribe = useCallback(
    /** @param {() => void} notify */
    (notify) => {
      if (until <= Date.now()) return () => {};
      const timer = setInterval(() => {
        notify();
        if (Date.now() >= until) clearInterval(timer);
      }, 1000);
      return () => clearInterval(timer);
    },
    [until],
  );
  return useSyncExternalStore(subscribe, () =>
    Math.max(0, Math.ceil((until - Date.now()) / 1000)),
  );
}
