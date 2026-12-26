import { useQueryClient } from "@tanstack/react-query";
import { accountQueryKeys } from "../account/queries.js";
import { useAuthSession } from "../auth/auth-context.jsx";
import { useCallback, useEffect, useRef, useState } from "react";
import { createIdempotencyKey } from "../../lib/idempotency-key.js";
import { requestJson } from "../auth/api.js";
import { cancelledSnapshot, matchesCancellationReceipt, mergeBookingDetail } from "./booking-cancellation-state.js";
import { bookingStatusLabels } from "./booking-display.js";

const requestTimeout = 10_000;
const accessErrors = [401, 403, 404];
const refusalMessages = {
  SHOWTIME_CLOSED: "Suất chiếu đã đóng yêu cầu hủy đặt vé.",
  CONFLICT: "Đặt chỗ không còn đủ điều kiện hủy. Hãy kiểm tra trạng thái đặt chỗ và vé.",
  IDEMPOTENCY_CONFLICT: "Yêu cầu hủy xung đột với một yêu cầu trước đó. Hãy kiểm tra lại trạng thái đặt chỗ.",
};
const timeUntil = (deadline) => Math.max(0, deadline - Date.now());
const retryAt = (error) => error.retryAfterSeconds ? Date.now() + error.retryAfterSeconds * 1_000 : 0;

function canCancel(booking) {
  return booking?.status === "confirmed" && booking.cancellation?.eligible === true;
}

function isUsableDetail(booking, bookingId) {
  return booking?.bookingId === bookingId && Object.hasOwn(bookingStatusLabels, booking.status) &&
    typeof booking.format === "string" && Array.isArray(booking.seats) &&
    Array.isArray(booking.concessions) && Array.isArray(booking.tickets);
}

export function useBookingDetail(bookingId, { kind, token, expiresAt, authorizedRequest }, onDenied) {
  const [view, setView] = useState({
    status: "loading", booking: null, submitting: false, intent: null, notice: null,
    readRetryAt: 0, writeRetryAt: 0,
  });
  const client = useQueryClient();
  const { user } = useAuthSession();
  const ownerId = kind === "owner" ? user?.id : null;
  const clearHistory = useCallback(() => {
    if (!ownerId) return;
    // A cancellation changes totals and page boundaries across every status filter.
    const queryKey = accountQueryKeys.historyPrefix(ownerId);
    client.removeQueries({ queryKey, type: "inactive" });
    void client.invalidateQueries({ queryKey, type: "active" });
  }, [client, ownerId]);
  const reading = useRef(null);
  const writing = useRef(null);

  const expired = useCallback(() => expiresAt && Date.parse(expiresAt) <= Date.now(), [expiresAt]);
  const request = useCallback((operation, controller, options = {}) => {
    const path = `/bookings/${encodeURIComponent(bookingId)}/${operation}`;
    const requestOptions = {
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(requestTimeout)]),
      ...options,
    };
    if (kind === "owner") {
      return authorizedRequest(path, { ...requestOptions, credentials: "omit" });
    }
    return requestJson(path, {
      ...requestOptions,
      bookingAccessToken: kind === "otp" ? token : undefined,
      credentials: kind === "checkout" ? "include" : "omit",
    });
  }, [bookingId, kind, token, authorizedRequest]);

  const load = useCallback(async () => {
    if (reading.current || writing.current) return;
    if (expired()) { onDenied(); return; }
    const controller = new AbortController();
    reading.current = controller;
    setView((current) => ({ ...current, status: "loading", submitting: false }));
    try {
      const detail = await request("detail", controller);
      if (controller.signal.aborted) return;
      if (expired() || (detail?.bookingId && detail.bookingId !== bookingId)) { onDenied(); return; }
      if (!isUsableDetail(detail, bookingId)) throw new Error("Invalid booking detail");
      if (detail.status === "cancelled") clearHistory();
      setView((current) => {
        const booking = mergeBookingDetail(current.booking, detail);
        return {
          ...current, status: "ready", booking,
          intent: booking.status === "cancelled" ? null : current.intent,
          notice: booking.status === "cancelled" ? null : current.notice,
        };
      });
    } catch (error) {
      if (controller.signal.aborted) return;
      if (expired() || [...accessErrors, 400, 422].includes(error.status)) { onDenied(); return; }
      setView((current) => ({
        ...current, status: "error", readRetryAt: retryAt(error),
        booking: current.booking?.status === "cancelled" ? current.booking : null,
      }));
    } finally {
      if (reading.current === controller) reading.current = null;
    }
  }, [bookingId, expired, onDenied, request, clearHistory]);

  useEffect(() => {
    const start = setTimeout(() => void load(), 0);
    return () => {
      clearTimeout(start);
      reading.current?.abort();
      writing.current?.abort();
      reading.current = null;
      writing.current = null;
    };
  }, [load]);

  const deadlines = [view.readRetryAt, view.writeRetryAt].filter(Boolean);
  const nextDeadline = deadlines.length ? Math.min(...deadlines) : 0;
  useEffect(() => {
    if (!nextDeadline) return;
    let timer;
    function scheduleRetryCheck() {
      timer = setTimeout(() => {
        if (timeUntil(nextDeadline)) {
          scheduleRetryCheck();
          return;
        }
        setView((current) => ({
          ...current,
          readRetryAt: timeUntil(current.readRetryAt) ? current.readRetryAt : 0,
          writeRetryAt: timeUntil(current.writeRetryAt) ? current.writeRetryAt : 0,
        }));
      }, Math.min(timeUntil(nextDeadline), 2_147_483_647));
    }
    scheduleRetryCheck();
    return () => clearTimeout(timer);
  }, [nextDeadline]);

  const eligible = canCancel(view.booking);
  const ready = eligible && view.status === "ready" && !view.submitting;

  async function cancel() {
    if (kind === "checkout" || !ready || timeUntil(view.writeRetryAt) || reading.current || writing.current) return;
    if (expired()) { onDenied(); return; }

    const controller = new AbortController();
    writing.current = controller;
    const intent = view.intent ?? createIdempotencyKey();
    setView((current) => ({ ...current, intent, submitting: true, notice: null }));
    try {
      const receipt = await request("cancel", controller, {
        method: "POST", body: { confirm: true }, idempotencyKey: intent,
      });
      if (controller.signal.aborted) return;
      if (expired()) { onDenied(); return; }
      if (matchesCancellationReceipt(receipt, bookingId)) {
        clearHistory();
        setView((current) => ({
          ...current, booking: cancelledSnapshot(current.booking, receipt.refundStatus), intent: null,
        }));
      }
    } catch (error) {
      if (controller.signal.aborted) return;
      if (expired() || accessErrors.includes(error.status)) { onDenied(); return; }
      const uncertain = error.status === 0 || error.status >= 500 || error.code === "OPERATION_PENDING";
      setView((current) => ({
        ...current, intent: uncertain ? intent : null, writeRetryAt: retryAt(error),
        notice: uncertain ? null : error.status === 429
          ? "Đã gửi quá nhiều yêu cầu hủy. Vui lòng chờ trước khi thử lại."
          : refusalMessages[error.code] ?? "Không thể hủy đặt vé. Hãy kiểm tra lại trạng thái đặt chỗ.",
      }));
    } finally {
      if (writing.current === controller) writing.current = null;
    }
    void load();
  }

  return {
    booking: view.booking, status: view.status, load, cancel,
    refreshingBlocked: view.submitting || Boolean(view.readRetryAt),
    eligible, submitting: view.submitting, notice: view.notice,
    unverified: Boolean(view.intent) && !view.submitting,
    showRetry: Boolean(view.intent) && ready,
    canSubmit: ready && !view.writeRetryAt,
  };
}
