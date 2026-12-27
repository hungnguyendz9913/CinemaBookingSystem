import { expect, test } from "@playwright/test";
import { expectConfirmedBookingCodeAfterReload } from "./helpers/expect-confirmed-booking-code.js";
import { DEMO_PASSWORD, signInViaUi } from "./helpers/auth-ui.js";
import { openShowtime } from "./helpers/showtime-fixtures.js";

// Keep bearer tokens and ticket data out of trace archives.
test.use({ trace: "off" });

test("renews an expired Customer session for owned booking detail and cancellation", async ({ page, request, baseURL }) => {
  const path = await openShowtime(request, new URL(baseURL).origin);
  await signInViaUi(page, {
    email: "customer@cinema.local", password: DEMO_PASSWORD,
    query: `?returnTo=${encodeURIComponent(path)}`,
  });
  await expect(page).toHaveURL(new URL(path, baseURL).href);
  await page.getByRole("button", { name: /A1.*Còn trống/i }).click();
  await page.getByRole("button", { name: "Giữ ghế" }).click();
  await page.getByRole("button", { name: "Tiếp tục" }).click();
  await page.getByRole("button", { name: "Tiếp tục kiểm tra thông tin" }).click();
  await expect(page.getByText("Đã điền sẵn từ tài khoản Customer")).toBeVisible();
  await page.getByRole("button", { name: "Xác nhận & Thanh toán" }).click();
  await page.getByRole("link", { name: "Tiếp tục thanh toán" }).click();
  await page.getByRole("button", { name: "Thanh toán", exact: true }).click();
  await expect(page).toHaveURL(/\/checkout\/[^/]+\/result$/);
  const ticketLink = page.getByRole("link", { name: "Xem vé điện tử & Mã QR" });
  const recheck = page.getByRole("button", { name: "Kiểm tra lại" });
  await expect(async () => {
    if (await ticketLink.isVisible()) return;
    if (await recheck.isVisible() && await recheck.isEnabled()) await recheck.click();
    await expect(ticketLink).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 25_000 });

  await expectConfirmedBookingCodeAfterReload(page);

  const bookingPath = `/api/v1${await ticketLink.getAttribute("href")}`;
  const detailPath = `**${bookingPath}/detail`;
  const cancelPath = `**${bookingPath}/cancel`;
  const simulateExpiry = (route) => route.fulfill({ status: 401, json: { code: "AUTH_TOKEN_EXPIRED" } });
  await page.route(detailPath, simulateExpiry, { times: 1 });
  await page.route(cancelPath, simulateExpiry, { times: 1 });

  /** @type {import('@playwright/test').Request[]} */
  const seen = [];
  page.on("request", (event) => {
    const pathname = new URL(event.url()).pathname;
    if ([`${bookingPath}/detail`, `${bookingPath}/cancel`, "/api/v1/auth/refresh"].includes(pathname)) seen.push(event);
  });

  await ticketLink.click();
  await expect(page.getByRole("img", { name: /mã qr/i })).toHaveCount(1);
  expect(seen.map((event) => new URL(event.url()).pathname)).toEqual([
    `${bookingPath}/detail`, "/api/v1/auth/refresh", `${bookingPath}/detail`,
  ]);
  const originalBearer = await seen[0].headerValue("authorization");
  const renewedBearer = await seen[2].headerValue("authorization");
  expect(Boolean(originalBearer && renewedBearer && originalBearer !== renewedBearer)).toBe(true);
  expect(await seen[2].headerValue("x-booking-access")).toBeNull();

  await page.getByRole("button", { name: "Hủy đặt vé", exact: true }).click();
  await page.getByRole("dialog", { name: "Xác nhận hủy đặt vé" })
    .getByRole("button", { name: "Xác nhận hủy đặt vé" }).click();
  await expect(page.getByText(/Toàn bộ vé điện tử/)).toBeVisible();
  await expect(page.getByRole("img", { name: /mã qr/i })).toHaveCount(0);
  expect(seen.map((event) => new URL(event.url()).pathname)).toEqual([
    `${bookingPath}/detail`, "/api/v1/auth/refresh", `${bookingPath}/detail`,
    `${bookingPath}/cancel`, "/api/v1/auth/refresh", `${bookingPath}/cancel`, `${bookingPath}/detail`,
  ]);
  const [firstCancel, retry] = [seen[3], seen[5]];
  const key = await firstCancel.headerValue("idempotency-key");
  expect(Boolean(key && await retry.headerValue("idempotency-key") === key)).toBe(true);
  expect(firstCancel.postDataJSON()).toEqual({ confirm: true });
  expect(retry.postDataJSON()).toEqual(firstCancel.postDataJSON());
  const retryBearer = await retry.headerValue("authorization");
  expect(Boolean(retryBearer && retryBearer !== renewedBearer)).toBe(true);
  expect(await retry.headerValue("x-booking-access")).toBeNull();
});
