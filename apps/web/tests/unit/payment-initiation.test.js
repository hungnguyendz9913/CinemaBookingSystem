import { onlineManager, QueryClient } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { usePaymentInitiation } from "../../src/features/booking/use-payment-initiation.js";
import { getRouterBridge } from "../../src/features/auth/router-bridge.js";
import { resolveCheckoutRequester } from "../../src/features/booking/checkout-route.js";

vi.mock("react-router", () => ({
  useNavigate: () => navigate,
  useRevalidator: () => ({ revalidate, state: "idle" }),
}));
vi.mock("../../src/features/auth/router-bridge.js", () => ({
  getRouterBridge: vi.fn(),
}));
vi.mock("../../src/features/booking/checkout-route.js", () => ({
  resolveCheckoutRequester: vi.fn(),
}));

const navigate = vi.fn();
const revalidate = vi.fn();
const getAuth = vi.fn();
const send = vi.fn();
const queryClient = new QueryClient();
let bookingId;
let storageKey;

function mount() {
  return renderHook(() => usePaymentInitiation("guest", bookingId));
}

describe("payment initiation hook", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    bookingId = crypto.randomUUID();
    storageKey = "cinema:simulated-payment:guest:" + bookingId;
    getAuth.mockReturnValue({ user: null });
    revalidate.mockResolvedValue(undefined);
    vi.mocked(getRouterBridge).mockResolvedValue({
      id: Symbol("payment-initiation-test"),
      getAuth,
      queryClient,
      waitUntilAuthReady: vi.fn(),
    });
    vi.mocked(resolveCheckoutRequester).mockReturnValue(send);
  });

  afterEach(() => {
    sessionStorage.removeItem(storageKey);
    onlineManager.setOnline(true);
    vi.useRealTimers();
  });

  it("posts one simulated intent with a stable key even when activated twice", async () => {
    send.mockResolvedValue({ id: "attempt-1", bookingId });
    const { result } = mount();
    await act(async () => {
      await Promise.all([result.current.submit(), result.current.submit()]);
    });
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith(
      "/bookings/" + bookingId + "/payment-attempts",
      {
        body: { mode: "simulated" },
        idempotencyKey: expect.any(String),
        method: "POST",
        signal: expect.any(AbortSignal),
      },
    );
    expect(navigate).toHaveBeenCalledWith("/checkout/" + bookingId + "/result");
    expect(sessionStorage.getItem(storageKey)).toBeNull();
  });

  it("runs a read after a lost response and explicitly replays the saved key", async () => {
    send
      .mockRejectedValueOnce(new Error("network lost"))
      .mockResolvedValueOnce({
        id: "attempt-1",
        bookingId,
      });
    const { result } = mount();
    await act(result.current.submit);
    expect(revalidate).toHaveBeenCalledTimes(1);
    expect(result.current.hasKey).toBe(true);
    const key = sessionStorage.getItem(storageKey);
    expect(key).toBeTruthy();
    await act(result.current.submit);
    expect(
      send.mock.calls.map(([, options]) => options.idempotencyKey),
    ).toEqual([key, key]);
  });

  it("does not accept an attempt response for a different booking", async () => {
    send.mockResolvedValue({ id: "attempt-1", bookingId: "other" });
    const { result } = mount();
    await act(result.current.submit);
    expect(navigate).not.toHaveBeenCalled();
    expect(revalidate).toHaveBeenCalledTimes(1);
    expect(result.current.hasKey).toBe(true);
  });

  it("clears the rejected key when another payment is in progress and generates a new key after remount", async () => {
    send
      .mockRejectedValueOnce({ status: 409, code: "PAYMENT_IN_PROGRESS" })
      .mockResolvedValueOnce({ id: "attempt-2", bookingId });
    const payment = mount();
    await act(payment.result.current.submit);
    expect(navigate).toHaveBeenCalledWith("/checkout/" + bookingId + "/result");
    expect(sessionStorage.getItem(storageKey)).toBeNull();
    expect(payment.result.current.hasKey).toBe(false);
    const firstKey = send.mock.calls[0][1].idempotencyKey;
    payment.unmount();
    const retry = mount();
    expect(retry.result.current.hasKey).toBe(false);
    await act(retry.result.current.submit);
    expect(send.mock.calls[1][1].idempotencyKey).not.toBe(firstKey);
  });

  it("does not send while offline", async () => {
    onlineManager.setOnline(false);
    const { result } = mount();
    await act(result.current.submit);
    expect(send).not.toHaveBeenCalled();
  });

  it.each([
    [401, "/booking-lookup"],
    [403, "/forbidden"],
    [404, "/booking-lookup"],
  ])(
    "clears the intent and navigates safely when Core returns %s",
    async (status, path) => {
      send.mockRejectedValue({ status });
      const { result } = mount();
      await act(result.current.submit);
      expect(navigate).toHaveBeenCalledWith(path, { replace: true });
      expect(sessionStorage.getItem(storageKey)).toBeNull();
    },
  );

  it("revalidates when Retry-After expires before enabling another submission", async () => {
    vi.useFakeTimers();
    send.mockRejectedValue({ status: 429, retryAfterSeconds: 3 });
    const { result } = mount();
    await act(result.current.submit);
    expect(result.current.blocked).toBe(true);
    await act(result.current.submit);
    expect(send).toHaveBeenCalledTimes(1);
    expect(revalidate).not.toHaveBeenCalled();
    await act(async () => vi.advanceTimersByTimeAsync(3000));
    expect(revalidate).toHaveBeenCalledTimes(1);
    expect(result.current.blocked).toBe(false);
  });

  it("ignores a response after the actor has changed", async () => {
    getAuth
      .mockReturnValueOnce({ user: null })
      .mockReturnValue({ user: { id: "customer" } });
    send.mockImplementation(async () => ({ id: "attempt-1", bookingId }));
    const { result } = mount();
    await act(result.current.submit);
    expect(send).toHaveBeenCalledTimes(1);
    expect(navigate).not.toHaveBeenCalled();
    expect(sessionStorage.getItem(storageKey)).toBeNull();
  });
});
