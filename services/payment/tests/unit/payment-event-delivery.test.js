import * as wire from "@cinema-booking-system/shared/payment-event-wire";
import { describe, expect, it } from "vitest";

describe("payment result delivery budget", () => {
  it.each([15, 60, 300, 900, 3600, null].map((delay, index) => [index + 1, delay]))(
    "applies DEC-10 delay at attempt %d",
    (attempt, delay) => {
      expect(wire.paymentEventRetryDelay?.(attempt, 503)).toBe(delay);
    },
  );

  it.each([401, 409, 422, 404])("stops after terminal HTTP %d", (status) => {
    expect(wire.paymentEventRetryDelay?.(1, status)).toBeNull();
  });

  it("uses the longer server retry delay for HTTP 429", () => {
    expect(wire.paymentEventRetryDelay?.(1, 429, "84")).toBe(84);
  });

  it("uses an HTTP date when retrying a 503", () => {
    const now = Date.parse("2026-12-22T00:00:00Z");
    expect(wire.paymentEventRetryDelay?.(1, 503, new Date(now + 90_000).toUTCString(), now)).toBe(90);
  });

  it("retries a network failure with an ordinary backoff", () => {
    expect(wire.paymentEventRetryDelay?.(2)).toBe(60);
  });
});
