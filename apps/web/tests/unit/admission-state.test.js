import { describe, expect, it } from "vitest";
import { ERROR_CODES } from "@cinema-booking-system/shared/contracts";
import {
  ADMISSION_PHASES,
  admissionReducer,
  createInitialAdmissionState,
  mapCheckInErrorToOutcome,
  validateQrInputBeforeSubmit,
} from "../../src/features/check-in/admission-state.js";

const SAMPLE_RESULT = {
  ticketId: "d1111111-1111-4111-8111-000000000001",
  bookingId: "b1111111-1111-4111-8111-111111111111",
  showtimeId: "93333333-3333-4333-8333-333333333333",
  seatLabels: ["D1", "D2"],
  seatType: "couple",
  status: "checked_in",
  checkedInAt: "2026-12-20T11:45:00Z",
  checkedInBy: {
    id: "aaaa2222-2222-4222-8222-222222222222",
    fullName: "Trần Nhân Viên Q1",
  },
  replayed: false,
};

describe("SCR-OPS-04 admission state machine (ADMISSION-01..ADMISSION-11)", () => {
  it("starts in ADMISSION-01 ready phase with empty input and no pending intent", () => {
    const state = createInitialAdmissionState();
    expect(state.phase).toBe(ADMISSION_PHASES.READY);
    expect(state.qrInput).toBe("");
    expect(state.pendingIntent).toBeNull();
    expect(state.result).toBeNull();
    expect(state.feedback).toBeNull();
  });

  it("transitions to ADMISSION-02 when QR input is empty or whitespace and clears back to ready on typing", () => {
    expect(validateQrInputBeforeSubmit("")).toEqual({
      valid: false,
      qrPayload: "",
    });
    expect(validateQrInputBeforeSubmit("   ")).toEqual({
      valid: false,
      qrPayload: "",
    });
    expect(validateQrInputBeforeSubmit("  tkt_valid_1  ")).toEqual({
      valid: true,
      qrPayload: "tkt_valid_1",
    });

    const initial = createInitialAdmissionState();
    const incomplete = admissionReducer(initial, { type: "SUBMIT_INCOMPLETE" });
    expect(incomplete.phase).toBe(ADMISSION_PHASES.INCOMPLETE_INPUT);
    expect(incomplete.feedback?.badgeLabel).toBe("Thiếu mã QR");

    const typed = admissionReducer(incomplete, {
      type: "SET_INPUT",
      value: "tkt_",
    });
    expect(typed.phase).toBe(ADMISSION_PHASES.READY);
    expect(typed.qrInput).toBe("tkt_");
    expect(typed.feedback).toBeNull();
  });

  it("transitions to ADMISSION-03 verifying and locks against duplicate concurrent submits", () => {
    const ready = admissionReducer(createInitialAdmissionState(), {
      type: "SET_INPUT",
      value: "tkt_valid_1",
    });
    const verifying = admissionReducer(ready, {
      type: "START_VERIFY",
      qrPayload: "tkt_valid_1",
      idempotencyKey: "key-1234567890123456",
    });
    expect(verifying.phase).toBe(ADMISSION_PHASES.VERIFYING);
    expect(verifying.pendingIntent).toEqual({
      qrPayload: "tkt_valid_1",
      idempotencyKey: "key-1234567890123456",
    });

    const duplicateAttempt = admissionReducer(verifying, {
      type: "START_VERIFY",
      qrPayload: "tkt_other",
      idempotencyKey: "key-9999999999999999",
    });
    expect(duplicateAttempt).toBe(verifying);
  });

  it("transitions to ADMISSION-04 on admission success, clears input & pendingIntent, and prepares next scan", () => {
    const verifying = admissionReducer(createInitialAdmissionState(), {
      type: "START_VERIFY",
      qrPayload: "tkt_couple",
      idempotencyKey: "key-1234567890123456",
    });
    const admitted = admissionReducer(verifying, {
      type: "ADMIT_SUCCESS",
      payload: SAMPLE_RESULT,
    });
    expect(admitted.phase).toBe(ADMISSION_PHASES.ADMITTED);
    expect(admitted.qrInput).toBe("");
    expect(admitted.pendingIntent).toBeNull();
    expect(admitted.result).toEqual(SAMPLE_RESULT);
    expect(admitted.feedback?.variant).toBe("success");
    expect(admitted.feedback?.badgeLabel).toBe("Đã soát vé");

    const reset = admissionReducer(admitted, { type: "RESET_FOR_NEXT_SCAN" });
    expect(reset.phase).toBe(ADMISSION_PHASES.READY);
    expect(reset.result).toBeNull();
    expect(reset.feedback).toBeNull();
  });

  it("maps TICKET_INVALID to ADMISSION-05 and TICKET_WRONG_SHOWTIME to ADMISSION-06", () => {
    const verifying = admissionReducer(createInitialAdmissionState(), {
      type: "START_VERIFY",
      qrPayload: "tkt_bad",
      idempotencyKey: "key-1234567890123456",
    });

    const invalid = admissionReducer(verifying, {
      type: "ADMIT_ERROR",
      error: { status: 422, code: ERROR_CODES.TICKET_INVALID, requestId: "req-1" },
    });
    expect(invalid.phase).toBe(ADMISSION_PHASES.INVALID_QR);
    expect(invalid.feedback?.variant).toBe("error");
    expect(invalid.feedback?.badgeLabel).toBe("Vé không hợp lệ");
    expect(invalid.pendingIntent).toBeNull();

    const wrong = admissionReducer(verifying, {
      type: "ADMIT_ERROR",
      error: {
        status: 409,
        code: ERROR_CODES.TICKET_WRONG_SHOWTIME,
        requestId: "req-2",
      },
    });
    expect(wrong.phase).toBe(ADMISSION_PHASES.WRONG_SHOWTIME);
    expect(wrong.feedback?.variant).toBe("warning");
    expect(wrong.feedback?.badgeLabel).toBe("Sai suất chiếu");
  });

  it("maps TICKET_ALREADY_CHECKED_IN to ADMISSION-07 with prior details and never labels duplicate as success", () => {
    const verifying = admissionReducer(createInitialAdmissionState(), {
      type: "START_VERIFY",
      qrPayload: "tkt_dup",
      idempotencyKey: "key-1234567890123456",
    });
    const dup = admissionReducer(verifying, {
      type: "ADMIT_ERROR",
      error: {
        status: 409,
        code: ERROR_CODES.TICKET_ALREADY_CHECKED_IN,
        requestId: "req-dup",
        details: [
          { field: "checkedInAt", message: "2026-12-20T11:15:00Z" },
          { field: "checkedInBy", message: "Trần Nhân Viên Q1" },
          { field: "seatLabels", message: "D1, D2" },
        ],
      },
    });
    expect(dup.phase).toBe(ADMISSION_PHASES.DUPLICATE);
    expect(dup.feedback?.variant).toBe("warning");
    expect(dup.feedback?.badgeLabel).toBe("Đã soát trước đó");
    expect(dup.feedback?.priorCheckedInBy).toBe("Trần Nhân Viên Q1");
    expect(dup.feedback?.priorSeatLabels).toBe("D1, D2");
    expect(dup.feedback?.priorCheckInAt).toBe("2026-12-20T11:15:00Z");
  });

  it("maps TICKET_CANCELLED to ADMISSION-08 and SHOWTIME_CLOSED to ADMISSION-09", () => {
    const verifying = admissionReducer(createInitialAdmissionState(), {
      type: "START_VERIFY",
      qrPayload: "tkt_x",
      idempotencyKey: "key-1234567890123456",
    });

    const cancelled = admissionReducer(verifying, {
      type: "ADMIT_ERROR",
      error: { status: 409, code: ERROR_CODES.TICKET_CANCELLED },
    });
    expect(cancelled.phase).toBe(ADMISSION_PHASES.CANCELLED);
    expect(cancelled.feedback?.badgeLabel).toBe("Vé đã hủy");

    const cutoff = admissionReducer(verifying, {
      type: "ADMIT_ERROR",
      error: { status: 409, code: ERROR_CODES.SHOWTIME_CLOSED },
    });
    expect(cutoff.phase).toBe(ADMISSION_PHASES.CUTOFF);
    expect(cutoff.feedback?.badgeLabel).toBe("Hết giờ soát vé");
  });

  it("preserves pendingIntent on network/timeout/5xx for ADMISSION-10 reconciliation and resolves ADMISSION-04 or ADMISSION-11 on retry", () => {
    const verifying = admissionReducer(createInitialAdmissionState(), {
      type: "START_VERIFY",
      qrPayload: "tkt_timeout",
      idempotencyKey: "key-timeout-123456789",
    });

    const unknown = admissionReducer(verifying, {
      type: "ADMIT_ERROR",
      error: { status: 0, code: "NETWORK_ERROR" },
    });
    expect(unknown.phase).toBe(ADMISSION_PHASES.UNKNOWN_OUTCOME);
    expect(unknown.pendingIntent).toEqual({
      qrPayload: "tkt_timeout",
      idempotencyKey: "key-timeout-123456789",
    });
    expect(unknown.feedback?.badgeLabel).toBe("Chưa rõ kết quả");

    // Reconcile using the same pending key/payload -> if cancellation won race, show ADMISSION-11
    const retrying = admissionReducer(unknown, {
      type: "START_VERIFY",
      qrPayload: unknown.pendingIntent.qrPayload,
      idempotencyKey: unknown.pendingIntent.idempotencyKey,
      reconciling: true,
    });
    expect(retrying.phase).toBe(ADMISSION_PHASES.VERIFYING);
    expect(retrying.reconciling).toBe(true);

    const raceCancelled = admissionReducer(retrying, {
      type: "ADMIT_ERROR",
      error: { status: 409, code: ERROR_CODES.TICKET_CANCELLED },
    });
    expect(raceCancelled.phase).toBe(ADMISSION_PHASES.CONCURRENT_CANCELLED);
    expect(raceCancelled.feedback?.badgeLabel).toBe("Vé vừa bị hủy");
    expect(raceCancelled.pendingIntent).toBeNull();
  });

  it("blocks reset, input edits, and new non-reconciling submits while pendingIntent is unresolved", () => {
    const verifying = admissionReducer(createInitialAdmissionState(), {
      type: "START_VERIFY",
      qrPayload: "tkt_unresolved",
      idempotencyKey: "key-unresolved-123456",
      attemptId: 1,
    });
    const unknown = admissionReducer(verifying, {
      type: "ADMIT_ERROR",
      error: { status: 408, code: "REQUEST_TIMEOUT" },
      attemptId: 1,
    });
    expect(unknown.phase).toBe(ADMISSION_PHASES.UNKNOWN_OUTCOME);
    expect(unknown.pendingIntent).toEqual({
      qrPayload: "tkt_unresolved",
      idempotencyKey: "key-unresolved-123456",
    });

    expect(admissionReducer(unknown, { type: "RESET_FOR_NEXT_SCAN" })).toBe(
      unknown,
    );
    expect(
      admissionReducer(unknown, { type: "SET_INPUT", value: "tkt_other" }),
    ).toBe(unknown);
    expect(admissionReducer(unknown, { type: "SUBMIT_INCOMPLETE" })).toBe(
      unknown,
    );
    expect(
      admissionReducer(unknown, {
        type: "START_VERIFY",
        qrPayload: "tkt_new_qr",
        idempotencyKey: "key-new-999999999999",
        reconciling: false,
        attemptId: 2,
      }),
    ).toBe(unknown);
  });

  it("preserves pendingIntent when reconciliation receives 429 and resolves on subsequent replay, ignoring stale attempt outcomes", () => {
    const verifying = admissionReducer(createInitialAdmissionState(), {
      type: "START_VERIFY",
      qrPayload: "tkt_timeout",
      idempotencyKey: "key-timeout-429-123456",
      attemptId: 1,
    });
    const unknown = admissionReducer(verifying, {
      type: "ADMIT_ERROR",
      error: { status: 0, code: "NETWORK_ERROR" },
      attemptId: 1,
    });

    const reconcilingAttempt = admissionReducer(unknown, {
      type: "START_VERIFY",
      qrPayload: unknown.pendingIntent.qrPayload,
      idempotencyKey: unknown.pendingIntent.idempotencyKey,
      reconciling: true,
      attemptId: 2,
    });
    const throttled = admissionReducer(reconcilingAttempt, {
      type: "ADMIT_ERROR",
      error: {
        status: 429,
        code: ERROR_CODES.RATE_LIMIT_EXCEEDED,
        retryAfterSeconds: 2,
      },
      attemptId: 2,
    });

    expect(throttled.phase).toBe(ADMISSION_PHASES.RATE_LIMITED);
    expect(throttled.pendingIntent).toEqual({
      qrPayload: "tkt_timeout",
      idempotencyKey: "key-timeout-429-123456",
    });
    expect(throttled.feedback?.retryAfterSeconds).toBe(2);
    expect(admissionReducer(throttled, { type: "RESET_FOR_NEXT_SCAN" })).toBe(
      throttled,
    );

    const replayVerifying = admissionReducer(throttled, {
      type: "START_VERIFY",
      qrPayload: throttled.pendingIntent.qrPayload,
      idempotencyKey: throttled.pendingIntent.idempotencyKey,
      reconciling: true,
      attemptId: 3,
    });
    // Late outcome from stale attemptId=1 cannot overwrite attemptId=3
    expect(
      admissionReducer(replayVerifying, {
        type: "ADMIT_ERROR",
        error: { status: 422, code: ERROR_CODES.TICKET_INVALID },
        attemptId: 1,
      }),
    ).toBe(replayVerifying);

    const replayed = admissionReducer(replayVerifying, {
      type: "ADMIT_SUCCESS",
      payload: { ...SAMPLE_RESULT, replayed: true },
      attemptId: 3,
    });
    expect(replayed.phase).toBe(ADMISSION_PHASES.ADMITTED);
    expect(replayed.pendingIntent).toBeNull();
  });

  it("maps 429 RATE_LIMIT_EXCEEDED to rate_limited with Retry-After and keeps internal IDs out of copy", () => {
    const outcome = mapCheckInErrorToOutcome({
      status: 429,
      code: ERROR_CODES.RATE_LIMIT_EXCEEDED,
      retryAfterSeconds: 45,
      requestId: "req-rate-1",
    });
    expect(outcome.phase).toBe(ADMISSION_PHASES.RATE_LIMITED);
    expect(outcome.feedback.retryAfterSeconds).toBe(45);
    expect(outcome.feedback.description).toContain("45 giây");
    expect(JSON.stringify(outcome)).not.toMatch(/ADMISSION-\d+|COMMON-\d+/);
  });

  it("handles replay success from ADMISSION-10 reconciliation cleanly", () => {
    const verifying = admissionReducer(createInitialAdmissionState(), {
      type: "START_VERIFY",
      qrPayload: "tkt_timeout",
      idempotencyKey: "key-timeout-123456789",
      reconciling: true,
    });
    const replayed = admissionReducer(verifying, {
      type: "ADMIT_SUCCESS",
      payload: { ...SAMPLE_RESULT, replayed: true },
    });
    expect(replayed.phase).toBe(ADMISSION_PHASES.ADMITTED);
    expect(replayed.result?.replayed).toBe(true);
    expect(replayed.feedback?.variant).toBe("success");
    expect(replayed.pendingIntent).toBeNull();
  });
});
