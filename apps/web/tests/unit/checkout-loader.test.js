import { onlineManager, QueryClient } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ROLES } from "@cinema-booking-system/shared/contracts";
import { checkoutLoader } from "../../src/features/booking/checkout-route.js";
import { getRouterBridge } from "../../src/features/auth/router-bridge.js";

vi.mock("../../src/features/auth/router-bridge.js", () => ({
  getRouterBridge: vi.fn(),
}));

const guestRequest = vi.fn();
const customerRequest = vi.fn();
const getAuth = vi.fn();
const queryClient = new QueryClient();
const guest = {
  status: "guest",
  user: null,
  authApi: { requestAuthorized: guestRequest },
};
const customer = {
  status: "authenticated",
  user: { id: "customer-1", role: ROLES.CUSTOMER },
  authorizedRequest: customerRequest,
};
const bookingId = "booking-1";
const booking = { id: bookingId, checkoutLocked: true };

function load(options = {}) {
  const { signal, cancelOnNavigation } = options;
  return checkoutLoader({
    params: { bookingId },
    request: new Request("http://localhost/checkout/booking-1/payment", {
      signal,
    }),
    cancelOnNavigation,
  });
}

describe("shared checkout loader used by payment", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    getAuth.mockReturnValue(guest);
    guestRequest.mockResolvedValue(booking);
    customerRequest.mockResolvedValue(booking);
    vi.mocked(getRouterBridge).mockResolvedValue({
      id: Symbol("checkout-test"),
      getAuth,
      waitUntilAuthReady: vi.fn(),
      queryClient,
    });
  });

  afterEach(() => {
    queryClient.clear();
    onlineManager.setOnline(true);
  });

  it("loads a Guest booking with a null bearer and primes only the Guest cache", async () => {
    expect(await load()).toMatchObject({
      kind: "ok",
      actorKey: "guest",
      data: { value: booking },
    });
    expect(guestRequest).toHaveBeenCalledWith(
      "/bookings/booking-1",
      { signal: expect.any(AbortSignal) },
      null,
    );
    expect(
      queryClient.getQueryData(["checkout", "guest", bookingId]),
    ).toMatchObject({ value: booking });
    expect(
      queryClient.getQueryData(["checkout", "customer-1", bookingId]),
    ).toBeUndefined();
  });

  it("loads the Customer booking through the authenticated requester", async () => {
    getAuth.mockReturnValue(customer);
    expect(await load()).toMatchObject({ kind: "ok", actorKey: "customer-1" });
    expect(customerRequest).toHaveBeenCalledTimes(1);
    expect(guestRequest).not.toHaveBeenCalled();
  });

  it("returns offline without calling Core", async () => {
    onlineManager.setOnline(false);
    expect(await load()).toMatchObject({ kind: "offline" });
    expect(guestRequest).not.toHaveBeenCalled();
  });

  it.each([401, 404])(
    "evicts the cached booking when Core returns %s",
    async (status) => {
      queryClient.setQueryData(["checkout", "guest", bookingId], {
        value: booking,
      });
      guestRequest.mockRejectedValue({ status });
      const response = await load();
      expect(
        response instanceof Response && response.headers.get("Location"),
      ).toBe("/booking-lookup");
      expect(
        queryClient.getQueryData(["checkout", "guest", bookingId]),
      ).toBeUndefined();
    },
  );

  it("evicts the previous actor's read when the session changes", async () => {
    getAuth.mockReturnValueOnce(guest).mockReturnValue(customer);
    expect(await load()).toMatchObject({
      kind: "stale_actor",
      actorKey: "customer-1",
    });
    expect(
      queryClient.getQueryData(["checkout", "guest", bookingId]),
    ).toBeUndefined();
  });

  it("aborts payment navigation and suppresses a late reply even when the requester ignores abort", async () => {
    const controller = new AbortController();
    guestRequest.mockImplementation(async (_path, { signal }) => {
      controller.abort();
      expect(signal.aborted).toBe(true);
      return booking;
    });
    await expect(
      load({ signal: controller.signal, cancelOnNavigation: true }),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(
      queryClient.getQueryData(["checkout", "guest", bookingId]),
    ).toBeUndefined();
  });

  it("preserves the existing shared query behavior when navigation cancellation is not requested", async () => {
    const controller = new AbortController();
    guestRequest.mockImplementation(async (_path, { signal }) => {
      controller.abort();
      expect(signal.aborted).toBe(false);
      return booking;
    });
    expect(await load({ signal: controller.signal })).toMatchObject({
      kind: "ok",
      data: { value: booking },
    });
  });
});
