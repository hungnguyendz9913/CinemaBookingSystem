import { onlineManager } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { useNavigate, useRevalidator } from "react-router";
import { createIdempotencyKey } from "../../lib/idempotency-key.js";
import { getRouterBridge } from "../auth/router-bridge.js";
import { resolveCheckoutRequester } from "./checkout-route.js";

const pendingKeys = new Map();

/** @param {string} scope @param {string | null} key */
function saveKey(scope, key) {
  if (key) pendingKeys.set(scope, key);
  else pendingKeys.delete(scope);
  try {
    if (key) sessionStorage.setItem(scope, key);
    else sessionStorage.removeItem(scope);
  } catch {
    // A tab that blocks storage can still retain the key while the app is mounted.
  }
}

/** @param {string} scope */
function readKey(scope) {
  try {
    return pendingKeys.get(scope) ?? sessionStorage.getItem(scope);
  } catch {
    return pendingKeys.get(scope) ?? null;
  }
}

/** @param {string} actorKey @param {string} bookingId */
export function usePaymentInitiation(actorKey, bookingId) {
  const navigate = useNavigate();
  const { revalidate, state } = useRevalidator();
  const scope = "cinema:simulated-payment:" + actorKey + ":" + bookingId;
  const [key, setKey] = useState(() => readKey(scope));
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [blockedUntil, setBlockedUntil] = useState(0);
  const controller = useRef(/** @type {AbortController | null} */ (null));
  const bookingPath = "/bookings/" + encodeURIComponent(bookingId);
  const checkout = "/checkout/" + encodeURIComponent(bookingId);

  useEffect(() => () => controller.current?.abort(), []);
  useEffect(() => {
    if (!blockedUntil) return;
    const timer = setTimeout(
      () => {
        if (!onlineManager.isOnline()) {
          setBlockedUntil(0);
          return;
        }
        void revalidate().finally(() => setBlockedUntil(0));
      },
      Math.max(0, blockedUntil - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [blockedUntil, revalidate]);

  async function submit() {
    if (
      controller.current ||
      state !== "idle" ||
      blockedUntil > Date.now() ||
      !onlineManager.isOnline()
    )
      return;
    const operation = new AbortController();
    controller.current = operation;
    setBusy(true);
    const currentKey = key ?? createIdempotencyKey();
    try {
      const bridge = await getRouterBridge(operation.signal);
      const getAuth = () => {
        const auth = bridge.getAuth();
        if (
          auth.status === "error" ||
          auth.isChecking ||
          (auth.user?.id ?? "guest") !== actorKey
        ) {
          saveKey(scope, null);
          return null;
        }
        return auth;
      };
      const auth = getAuth();
      if (!auth || operation.signal.aborted || !onlineManager.isOnline())
        return;
      saveKey(scope, currentKey);
      setKey(currentKey);
      setNotice("");
      try {
        const attempt = await resolveCheckoutRequester(auth)(
          bookingPath + "/payment-attempts",
          {
            method: "POST",
            body: { mode: "simulated" },
            idempotencyKey: currentKey,
            signal: operation.signal,
          },
        );
        if (operation.signal.aborted || !getAuth()) return;
        if (!attempt?.id || attempt.bookingId !== bookingId) {
          setNotice("Đang xác minh yêu cầu thanh toán.");
          await revalidate();
          return;
        }
        saveKey(scope, null);
        await navigate(checkout + "/result");
      } catch (error) {
        if (operation.signal.aborted || !getAuth()) return;
        const { code, status, retryAfterSeconds } =
          /** @type {any} */ (error) ?? {};
        if (status === 401 || status === 404 || status === 403) {
          saveKey(scope, null);
          await navigate(status === 403 ? "/forbidden" : "/booking-lookup", {
            replace: true,
          });
          return;
        }
        if (status === 429 || code === "OPERATION_PENDING") {
          const delay = retryAfterSeconds ?? 5;
          setBlockedUntil(Date.now() + delay * 1000);
          setNotice("Vui lòng kiểm tra lại sau " + delay + " giây.");
          return;
        }
        if (code === "PAYMENT_IN_PROGRESS") {
          saveKey(scope, null);
          setKey(null);
          setNotice("Đang xác minh lần thanh toán hiện có.");
          await navigate(checkout + "/result");
          return;
        }
        if (status === 409 || status === 422) {
          if (code !== "IDEMPOTENCY_CONFLICT") {
            saveKey(scope, null);
            setKey(null);
          }
          setNotice(
            "Core chưa chấp nhận yêu cầu thanh toán. Hãy kiểm tra lại đơn đặt vé.",
          );
          await revalidate();
          return;
        }
        setNotice("Đang xác minh yêu cầu thanh toán.");
        await revalidate();
      }
    } finally {
      controller.current = null;
      if (!operation.signal.aborted) setBusy(false);
    }
  }
  return {
    submit,
    busy: busy || state !== "idle",
    blocked: blockedUntil !== 0,
    notice,
    hasKey: Boolean(key),
  };
}
