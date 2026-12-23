import { QueryClient } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { loadPaymentCheckout } from "../../src/features/booking/payment-checkout-route.js";
import {
  checkoutLoader,
  resolveCheckoutRequester,
} from "../../src/features/booking/checkout-route.js";
import { getRouterBridge } from "../../src/features/auth/router-bridge.js";

vi.mock("../../src/features/booking/checkout-route.js", () => ({
  checkoutLoader: vi.fn(),
  resolveCheckoutRequester: vi.fn(),
}));
vi.mock("../../src/features/auth/router-bridge.js", () => ({
  getRouterBridge: vi.fn(),
}));

const requestAttempt = vi.fn();
const queryClient = new QueryClient();
const removeQueries = vi.spyOn(queryClient, "removeQueries");
const getAuth = vi.fn();
const latestAttempt = { id: "attempt-1", confirmation: "pending" };

function loadedBooking(overrides = {}) {
  return {
    kind: "ok",
    actorKey: "guest",
    bookingId: "booking-1",
    fetchedAt: 0,
    data: {
      at: 0,
      value: {
        status: "pending",
        checkoutLocked: true,
        canStartNewAttempt: true,
        latestAttempt: null,
        ...overrides,
      },
    },
  };
}

/** @param {Awaited<ReturnType<typeof load>>} response */
function redirectTarget(response) {
  return response instanceof Response && response.headers.get("Location");
}

function load(step = "result", signal = new AbortController().signal) {
  return loadPaymentCheckout({
    request: new Request("http://localhost/checkout/booking-1/" + step, {
      signal,
    }),
    params: { bookingId: "booking-1" },
  });
}

describe("payment checkout loader", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    getAuth.mockReturnValue({ user: null });
    vi.mocked(getRouterBridge).mockResolvedValue({
      id: Symbol("payment-route-test"),
      getAuth,
      queryClient,
      waitUntilAuthReady: vi.fn(),
    });
    vi.mocked(resolveCheckoutRequester).mockReturnValue(requestAttempt);
  });

  it.each([
    ["forbidden", "/forbidden"],
    ["stale_actor", "/booking-lookup"],
  ])("redirects %s without reading an attempt", async (kind, destination) => {
    vi.mocked(checkoutLoader).mockResolvedValue({
      kind,
      bookingId: "booking-1",
    });
    expect(redirectTarget(await load())).toBe(destination);
    expect(requestAttempt).not.toHaveBeenCalled();
  });

  it("returns an editable booking to review", async () => {
    vi.mocked(checkoutLoader).mockResolvedValue(
      loadedBooking({ checkoutLocked: false }),
    );
    expect(redirectTarget(await load("payment"))).toBe(
      "/checkout/booking-1/review",
    );
  });

  it("sends a locked booking with an unresolved attempt to result", async () => {
    vi.mocked(checkoutLoader).mockResolvedValue(
      loadedBooking({ latestAttempt, canStartNewAttempt: false }),
    );
    expect(redirectTarget(await load("payment"))).toBe(
      "/checkout/booking-1/result",
    );
    expect(requestAttempt).not.toHaveBeenCalled();
  });

  it("allows an eligible retry after the previous attempt", async () => {
    const booking = loadedBooking({
      latestAttempt: { ...latestAttempt, status: "failed" },
    });
    vi.mocked(checkoutLoader).mockResolvedValue(booking);
    expect(await load("payment")).toBe(booking);
    expect(checkoutLoader).toHaveBeenCalledWith(
      expect.objectContaining({ cancelOnNavigation: true }),
    );
    expect(requestAttempt).not.toHaveBeenCalled();
  });

  it("uses the refreshed Core projection after reading the authoritative attempt", async () => {
    const current = loadedBooking({
      latestAttempt: { ...latestAttempt, confirmation: "accepted" },
    });
    vi.mocked(checkoutLoader)
      .mockResolvedValueOnce(loadedBooking({ latestAttempt }))
      .mockResolvedValueOnce(current);
    requestAttempt.mockResolvedValue({
      ...latestAttempt,
      amountCollectedVnd: 75000,
    });

    expect(await load()).toEqual({
      ...current,
      attempt: {
        id: "attempt-1",
        confirmation: "accepted",
        amountCollectedVnd: 75000,
      },
    });
    expect(requestAttempt).toHaveBeenCalledWith(
      "/bookings/booking-1/payment-attempts/attempt-1",
      { signal: expect.any(AbortSignal) },
    );
  });

  it("marks verification incomplete when the latest attempt changes during the read", async () => {
    const newer = loadedBooking({ latestAttempt: { id: "attempt-2" } });
    vi.mocked(checkoutLoader)
      .mockResolvedValueOnce(loadedBooking({ latestAttempt }))
      .mockResolvedValueOnce(newer);
    requestAttempt.mockResolvedValue(latestAttempt);
    expect(await load()).toEqual({ ...newer, checkIncomplete: true });
  });

  it.each([401, 404])(
    "evicts scoped data when the attempt read returns %s",
    async (status) => {
      vi.mocked(checkoutLoader).mockResolvedValue(
        loadedBooking({ latestAttempt }),
      );
      requestAttempt.mockRejectedValue({ status });
      expect(redirectTarget(await load())).toBe("/booking-lookup");
      expect(removeQueries).toHaveBeenCalledWith({
        queryKey: ["checkout", "guest", "booking-1"],
      });
    },
  );

  it("preserves the last booking and Retry-After after a throttled read", async () => {
    const booking = loadedBooking({ latestAttempt });
    vi.mocked(checkoutLoader).mockResolvedValue(booking);
    requestAttempt.mockRejectedValue({ status: 429, retryAfterSeconds: 12 });
    expect(await load()).toEqual({
      ...booking,
      checkIncomplete: true,
      retryAfterSeconds: 12,
    });
  });

  it("discards an attempt if navigation is cancelled before the response arrives", async () => {
    const controller = new AbortController();
    vi.mocked(checkoutLoader).mockResolvedValue(
      loadedBooking({ latestAttempt }),
    );
    requestAttempt.mockImplementation(async () => {
      controller.abort();
      return latestAttempt;
    });
    await expect(load("result", controller.signal)).rejects.toMatchObject({
      name: "AbortError",
    });
    expect(checkoutLoader).toHaveBeenCalledTimes(1);
  });
});
