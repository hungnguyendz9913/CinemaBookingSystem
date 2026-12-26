import { expect, test } from "@playwright/test";
import { DEMO_PASSWORD, expectNoHorizontalOverflow, signInViaUi } from "./helpers/auth-ui.js";
import { openShowtime } from "./helpers/showtime-fixtures.js";

test.use({ trace: "off" });

test("Operations booking list shows permitted filters at compact, tablet and desktop widths", async ({ page }) => {
  for (const { role, width } of [{ role: "manager", width: 360 }, { role: "manager", width: 768 }, { role: "admin", width: 1280 }]) {
    await page.context().clearCookies();
    await page.setViewportSize({ width, height: 900 });
    await signInViaUi(page, {
      email: role === "manager" ? "manager.q1@cinema.local" : "admin@cinema.local", password: DEMO_PASSWORD,
      query: "?returnTo=%2Foperations%2Fbookings",
    });
    await expect(page.getByRole("heading", { name: /Danh sách đặt chỗ/ })).toBeVisible();
    await expect(page.getByLabel("Mã đặt chỗ")).toBeVisible();
    await expect(page.getByLabel("Cụm rạp", { exact: true })).toHaveCount(role === "admin" ? 1 : 0);
    await expectNoHorizontalOverflow(page);
    if (role === "admin") {
      await page.goto("/operations/bookings?status=confirmed&page=1.5");
      await expect(page).toHaveURL(/\/operations\/bookings\?status=confirmed$/);
      await expect(page.getByLabel("Trạng thái đơn")).toHaveValue("confirmed");
    }
  }
});

test("Admin cancels a confirmed booking and sees the verified simulated refund", async ({ page, request, baseURL, browser }) => {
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
  await page.getByRole("button", { name: "Thanh toán", exact: true }).click();
  const ticketLink = page.getByRole("link", { name: "Xem vé điện tử & Mã QR" });
  const recheck = page.getByRole("button", { name: "Kiểm tra lại" });
  await expect(async () => {
    if (await ticketLink.isVisible()) return;
    if (await recheck.isVisible() && await recheck.isEnabled()) await recheck.click();
    await expect(ticketLink).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 25_000 });
  const bookingPath = "/operations" + await ticketLink.getAttribute("href");

  const operatorContext = await browser.newContext({ baseURL });
  try {
    const operator = await operatorContext.newPage();
    await signInViaUi(operator, {
      email: "admin@cinema.local", password: DEMO_PASSWORD,
      query: `?returnTo=${encodeURIComponent(bookingPath)}`,
    });
    const bookingCode = await operator.getByRole("heading", { level: 2 }).first().textContent();
    await operator.getByRole("button", { name: "Hủy toàn bộ đặt chỗ" }).click();
    const dialog = operator.getByRole("dialog", { name: "Xác nhận hủy toàn bộ đặt chỗ" });
    await expect(dialog).toContainText(bookingCode);
    await expect(dialog).toContainText(/hoàn toàn bộ.*thanh toán/i);
    await expect(dialog.getByRole("button", { name: "Xác nhận hủy" })).toBeDisabled();
    await dialog.getByLabel("Lý do hủy").fill("Khách yêu cầu");
    await dialog.getByRole("button", { name: "Xác nhận hủy" }).click();
    await expect(operator.getByText("Đã hủy", { exact: true })).toBeVisible();
    await expect(operator.getByRole("heading", { name: "Chi tiết đặt chỗ" })).toBeFocused();
    const completed = operator.getByText("Đã hoàn tiền", { exact: true });
    const verify = operator.getByRole("button", { name: "Kiểm tra hoàn tiền" });
    await expect(async () => {
      if (await completed.isVisible()) return;
      if (await verify.isVisible() && await verify.isEnabled()) await verify.click();
      await expect(completed).toBeVisible({ timeout: 1000 });
    }).toPass({ timeout: 25_000 });
  } finally {
    await operatorContext.close();
  }
});
