import { expect, test } from "@playwright/test";
import { DEMO_PASSWORD, signInViaUi } from "./helpers/auth-ui.js";
import { openShowtime } from "./helpers/showtime-fixtures.js";

test.use({ trace: "off" });
const late = process.env.PAYMENT_E2E_LATE === "1";

test("reconciles a simulated payment after the customer closes checkout", async ({ page, request, baseURL }) => {
  test.setTimeout(90_000);
  const origin = new URL(baseURL).origin;
  const seatPath = await openShowtime(request, origin);
  await signInViaUi(page, {
    email: "customer@cinema.local", password: DEMO_PASSWORD,
    query: `?returnTo=${encodeURIComponent(seatPath)}`,
  });
  await page.getByRole("button", { name: /A1.*Còn trống/i }).click();
  await page.getByRole("button", { name: "Giữ ghế" }).click();
  await page.getByRole("button", { name: "Tiếp tục" }).click();
  await page.getByRole("button", { name: "Tiếp tục kiểm tra thông tin" }).click();
  await page.getByRole("button", { name: "Xác nhận & Thanh toán" }).click();
  await page.getByRole("link", { name: "Tiếp tục thanh toán" }).click();

  await page.route("**/api/v1/bookings/*/payment-attempts/*", (route) => route.abort());
  const accepted = page.waitForResponse((response) =>
    response.request().method() === "POST" && response.url().endsWith("/payment-attempts"));
  await page.getByRole("button", { name: "Thanh toán", exact: true }).click();
  const submission = await accepted;
  expect(submission.status()).toBe(202);
  const authorization = await submission.request().headerValue("authorization");
  const { bookingId } = await submission.json();
  await page.close();
  if (!authorization) throw new Error("Checkout was not authorized as the booking owner");

  // BKG-04 reads Core's projection. BKG-08 can itself recover a missing payment result.
  const observe = async () => {
    const response = await request.get(`/api/v1/bookings/${bookingId}`, { headers: { authorization } });
    expect(response.ok()).toBe(true);
    const { status, tickets, compensations } = await response.json();
    return { status, tickets, compensations };
  };
  if (late) {
    await expect.poll(observe, { timeout: 50_000, intervals: [500, 1000, 2000] }).toMatchObject({
      status: "expired", tickets: { available: false, count: 0, emailStatus: "not_queued" },
      compensations: [expect.objectContaining({ kind: "reversal", status: "completed" })],
    });
    return;
  }
  await expect.poll(observe, { timeout: 35_000, intervals: [500, 1000, 2000] })
    .toMatchObject({ status: "confirmed", tickets: { available: true, count: 1 } });
  expect((await observe()).tickets.emailStatus).not.toBe("not_queued");
});
