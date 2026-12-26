import { useCallback, useEffect, useRef, useState } from "react";
import { formatVnd } from "@cinema-booking-system/shared/formatters";
import { useQueryClient } from "@tanstack/react-query";
import { Alert } from "../../components/ui/alert.jsx";
import { Button } from "../../components/ui/button.jsx";
import { Dialog } from "../../components/ui/dialog.jsx";
import { Textarea } from "../../components/ui/textarea.jsx";
import { createIdempotencyKey } from "../../lib/idempotency-key.js";
import { useAuthSession } from "../auth/auth-context.jsx";
import { bookingsPath, operationalBookingQueryKey } from "./data.js";

export function OperationalCancellation({ detail, refresh, unavailable, fallbackFocusRef }) {
  const { authorizedRequest } = useAuthSession();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [notice, setNotice] = useState("");
  const intent = useRef(null);
  const reasonField = useRef(null);
  const running = useRef(false);
  const focusOutcome = useRef(false);
  const close = useCallback(() => setOpen(false), []);
  const normalized = reason.trim();
  const validReason = normalized.length >= 1 && normalized.length <= 255;

  useEffect(() => {
    if (!open && focusOutcome.current) {
      fallbackFocusRef.current?.focus();
      focusOutcome.current = false;
    }
  }, [open, fallbackFocusRef]);

  async function confirm() {
    if (!validReason || running.current || unavailable || !detail.cancellation?.eligible) return;
    running.current = true;
    setSubmitting(true);
    setNotice("");
    if (intent.current?.reason !== normalized) {
      intent.current = { reason: normalized, key: createIdempotencyKey() };
    }
    let failed = false;
    try {
      await authorizedRequest(`${bookingsPath}/${detail.bookingId}/cancel`, {
        method: "POST", body: { reason: normalized }, idempotencyKey: intent.current.key,
      });
    } catch (error) {
      failed = true;
      setNotice(error?.status === 409
        ? "Trạng thái đặt chỗ đã thay đổi. Hệ thống đang kiểm tra lại."
        : "Chưa xác minh được kết quả hủy. Hệ thống đang kiểm tra lại.");
    }

    try {
      const updated = await refresh();
      focusOutcome.current = updated.isError || !updated.data?.cancellation?.eligible;
      void queryClient.invalidateQueries({
        predicate: ({ queryKey }) =>
          queryKey[0] === operationalBookingQueryKey && queryKey[4] === bookingsPath + "/search",
      });
      if (updated.isError) {
        setNotice("Chưa xác minh được kết quả hủy. Hãy thử tải lại đặt chỗ.");
      } else if (updated.data?.status === "cancelled") {
        setNotice("");
      } else if (failed) {
        setNotice("Trạng thái đặt chỗ đã thay đổi hoặc yêu cầu hủy chưa hoàn tất. Hãy kiểm tra thông tin hiện tại.");
      }
    } finally {
      close();
      running.current = false;
      setSubmitting(false);
    }
  }

  return (
    <>
      {notice && <Alert variant="warning" title={notice} />}
      {!unavailable && detail.cancellation?.eligible && (
        <Button type="button" variant="destructive" onClick={() => { setNotice(""); setOpen(true); }}>
          Hủy toàn bộ đặt chỗ
        </Button>
      )}
      <Dialog open={open} onClose={close} disableClose={submitting} initialFocusRef={reasonField}
        className="max-h-[calc(100dvh-2rem)] overflow-y-auto"
        title="Xác nhận hủy toàn bộ đặt chỗ"
        description={`Tất cả vé của đặt chỗ ${detail.bookingCode} sẽ bị vô hiệu hóa. Khoản hoàn toàn bộ số tiền đã thanh toán (${formatVnd(detail.totalVnd)}) được xử lý và xác nhận riêng.`}
        footer={<>
          <Button type="button" variant="outline" onClick={close} disabled={submitting}>Giữ đặt chỗ</Button>
          <Button type="submit" form="operational-cancellation" variant="destructive"
            disabled={!validReason || submitting || unavailable}>
            {submitting ? "Đang kiểm tra…" : "Xác nhận hủy"}
          </Button>
        </>}
      >
        <form id="operational-cancellation" className="space-y-3" onSubmit={(event) => { event.preventDefault(); void confirm(); }}>
          <ul className="space-y-1 text-sm">
            <li>Ghế {detail.seats.flatMap((seat) => seat.seatLabels).join(", ") || "—"}</li>
            <li>Combo {detail.concessions.map((combo) => `${combo.quantity} × ${combo.name}`).join(", ") || "—"}</li>
          </ul>
          <label className="grid gap-1.5 text-sm font-semibold">
            Lý do hủy
            <Textarea ref={reasonField} value={reason} required maxLength={255} disabled={submitting}
              onChange={(event) => setReason(event.target.value)} />
          </label>
        </form>
      </Dialog>
    </>
  );
}
