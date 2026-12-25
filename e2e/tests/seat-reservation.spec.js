import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { DEMO_PASSWORD, expectNoHorizontalOverflow, signInViaUi } from "./helpers/auth-ui.js";
import { adminFixtureHeaders, publishSchedulingRoom } from "./helpers/showtime-fixtures.js";

/** @param {import("@playwright/test").APIRequestContext} request @param {string} origin */
async function openShowtime(request, origin) {
  const headers = await adminFixtureHeaders(request, origin);
  const cluster = await request.post("/api/v1/admin/cinema-clusters", {
    headers, data: { name: `Seats ${randomUUID()}`, location: "Quận 1" },
  });
  expect(cluster.status()).toBe(201);
  const { id: clusterId } = await cluster.json();
  // Other journeys deliberately leave overlapping global tables. Give this cinema a unique winner.
  const pricing = await request.post("/api/v1/admin/price-tables", {
    headers, data: {
      name: "Checkout " + randomUUID(), active: true, priority: 1000,
      criteria: { cinemaClusterId: clusterId, format: "2d", dayType: null, timeSlot: null, validFrom: null, validTo: null },
      regularPriceVnd: 75000, vipPriceVnd: 95000, couplePriceVnd: 150000,
    },
  });
  expect(pricing.status()).toBe(201);
  const room = await publishSchedulingRoom(request, headers, clusterId);
  const options = await request.get("/api/v1/operations/showtime-options?type=movie", { headers });
  expect(options.ok()).toBe(true);
  const { items: [movie] } = await options.json();
  const showtime = await request.post("/api/v1/operations/showtimes", { headers,
    data: { movieId: movie.id, roomId: room.id, format: "2d", scheduledStart: new Date(Date.now() + 3_600_000).toISOString() },
  });
  expect(showtime.status()).toBe(201);
  const { id } = await showtime.json();
  const opened = await request.post(`/api/v1/operations/showtimes/${id}/transitions`, {
    headers: { ...headers, "Idempotency-Key": randomUUID() }, data: { action: "open_sales" },
  });
  expect(opened.ok()).toBe(true);
  return `/showtimes/${id}/seats`;
}

/** @param {import("@playwright/test").Page} page @param {string} path */
async function verifyLockedRecovery(page, path) {
  const reviewUrl = page.url();
  const bookingId = new URL(reviewUrl).pathname.split("/")[2];
  const bookingPath = "/api/v1/bookings/" + bookingId;
  const writes = [];
  page.on("request", (req) => {
    if (req.method() !== "GET" && /\/(holds|checkout|checkout-confirmation)$/.test(req.url()))
      writes.push(req.postDataJSON());
  });
  await page.goBack();
  await expect(page.getByText(/Đặt chỗ đã được khóa/)).toBeVisible();
  await expect(page.getByRole("button", { name: /^Tăng / })).toHaveCount(0);
  await expect(page.getByLabel(/Email nhận vé/)).toHaveAttribute("readonly", "");
  await expectNoHorizontalOverflow(page);
  const recovery = page.waitForResponse((r) => new URL(r.url()).pathname === bookingPath);
  await page.goBack();
  await expect(page).toHaveURL(new URL(path, reviewUrl).href);
  const locked = await (await recovery).json();
  expect(locked.checkoutLocked).toBe(true);
  await expect(page.getByRole("button", { name: /A1.*Bạn đang giữ/ })).toBeDisabled();
  const resume = page.getByRole("button", { name: "Quay lại xem đặt chỗ" });
  await expect(page.getByText("Đặt chỗ đã được khóa và không thể đổi ghế.")).toBeVisible();
  for (const width of [1280, 768, 360]) {
    await page.setViewportSize({ width, height: 760 });
    await expect(resume).toBeEnabled();
    await expectNoHorizontalOverflow(page);
    await page.screenshot({ path: test.info().outputPath("locked-" + width + ".png"), fullPage: true });
  }
  const resumed = page.waitForResponse((r) => new URL(r.url()).pathname === bookingPath);
  await resume.focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(reviewUrl);
  await expect(page.getByText(/Đặt chỗ đã được khóa/)).toBeVisible();
  await expect(page.getByLabel(/Email nhận vé/)).toHaveAttribute("readonly", "");
  expect(await (await resumed).json()).toMatchObject({
    id: bookingId, checkoutLocked: true, holdExpiresAt: locked.holdExpiresAt, quote: locked.quote,
  });
  expect(writes).toEqual([]);

  // Advance only the browser clock. Model Core's release and new hold at that same instant.
  await page.clock.install();
  await page.goBack();
  await expect(resume).toBeEnabled();
  const deadline = Date.parse(locked.holdExpiresAt);
  const serverTime = new Date(deadline + 1000).toISOString();
  await page.route("**/api/v1" + path + "*", async (route) => {
    const response = await route.fetch();
    const json = await response.json();
    json.serverTime = serverTime;
    json.units[0].status = "available";
    await route.fulfill({ response, json });
  });
  const newId = randomUUID();
  await page.route("**/holds", (route) => route.fulfill({ status: 201, json: {
    bookingId: newId, bookingVersion: "new", showtimeId: locked.showtime.id,
    unitIds: locked.heldUnitIds, serverTime, expiresAt: new Date(deadline + 601000).toISOString(),
  } }));
  await page.clock.fastForward(601000);
  await expect(page.getByText(/Đã hết thời gian giữ ghế/)).toBeVisible();
  await expect(page.getByText("Chưa chọn ghế")).toBeVisible();
  await page.screenshot({ path: test.info().outputPath("expired-360.png"), fullPage: true });
  await page.getByRole("button", { name: /A1.*Còn trống/ }).click();
  await page.getByRole("button", { name: "Giữ ghế" }).click();
  await expect(page.getByText("Thời gian giữ ghế")).toBeVisible();
  expect(writes).toEqual([{ unitIds: locked.heldUnitIds }]);
}

for (const flow of ["locked recovery", "payment"]) {
  test(`Guest reserves a seat while a second browser sees the committed hold — ${flow}`, async ({ page, browser, request, baseURL }) => {
    const path = await openShowtime(request, new URL(baseURL).origin);
    const watcherContext = await browser.newContext({ baseURL });
    try {
      const watcher = await watcherContext.newPage();
      await watcher.goto(path);
      await expect(watcher.getByText("Đang đồng bộ trực tiếp")).toBeVisible();
      await page.setViewportSize({ width: 360, height: 760 });
      await page.goto(path);
      await page.getByRole("button", { name: /A1.*Còn trống/i }).click();
      await page.getByRole("button", { name: "Giữ ghế" }).click();
      await expect(page.getByText("Thời gian giữ ghế")).toBeVisible();
      if (new URL(baseURL).protocol === "http:") {
        const cookies = await page.context().cookies(new URL("/api/v1", baseURL).href);
        expect(cookies).toContainEqual(expect.objectContaining({ name: "guest_checkout", secure: false }));
      }
      await expect(watcher.getByRole("button", { name: /A1.*Đang được giữ/i })).toBeDisabled({ timeout: 5000 });
      for (const width of [360, 768, 1280]) {
        await page.setViewportSize({ width, height: 760 });
        await expectNoHorizontalOverflow(page);
      }
      await page.getByRole("button", { name: "Tiếp tục" }).click();
      await expect(page.getByRole("heading", { name: "Chọn combo bắp nước (Tùy chọn)" })).toBeVisible();
      await expect(page.getByRole("button", { name: "Tiếp tục kiểm tra thông tin" })).toBeEnabled();
      for (const width of [1280, 768, 360]) {
        await page.setViewportSize({ width, height: 760 });
        await page.screenshot({ path: test.info().outputPath("combos-" + width + ".png"), fullPage: true });
        await expectNoHorizontalOverflow(page);
      }
      await page.getByRole("button", { name: "Tiếp tục kiểm tra thông tin" }).click();
      await page.getByLabel(/Họ và tên/).fill("An");
      await page.getByLabel(/Email nhận vé/).fill("an@example.test");
      await page.getByRole("button", { name: /Xác nhận & Thanh toán/ }).click();
      await expect(page.getByText(/Đã lưu thông tin/)).toBeVisible();
      for (const width of [1280, 768, 360]) {
        await page.setViewportSize({ width, height: 760 });
        await expectNoHorizontalOverflow(page);
        await page.screenshot({ path: test.info().outputPath("review-" + width + ".png"), fullPage: true });
      }
      await page.getByRole("button", { name: /Xác nhận & Thanh toán/ }).click();
      await expect(page.getByText(/Đặt chỗ đã được khóa/)).toBeVisible();
      await page.reload();
      await expect(page.getByText(/Đặt chỗ đã được khóa/)).toBeVisible();
      if (flow === "locked recovery") {
        await verifyLockedRecovery(page, path);
        return;
      }
      await openLockedPayment(page);
      const accepted = page.waitForResponse((response) =>
        response.request().method() === "POST" && response.url().endsWith("/payment-attempts"));
      const requests = [];
      page.on("request", (request) => {
        if (request.method() === "POST" && request.url().endsWith("/payment-attempts")) requests.push(request);
      });
      await page.getByRole("button", { name: "Thanh toán", exact: true }).dblclick();
      const response = await accepted;
      expect(response.status()).toBe(202);
      const attempt = await response.json();
      await expect(page).toHaveURL(/\/checkout\/[^/]+\/result$/);
      await expect(page.getByRole("heading", { name: "Kết quả đặt vé" })).toBeVisible();
      await expect(page.getByRole("heading", { name: "Kết quả đặt vé" })).toBeFocused();
      await reviewPaymentWidths(page, "payment-result");
      await page.reload();
      const current = await page.request.get("/api/v1/bookings/" + attempt.bookingId);
      expect(current.ok()).toBe(true);
      const booking = await current.json();
      expect(booking.latestAttempt.id).toBe(attempt.id);
      expect(requests).toHaveLength(1);

      // Issue #43 supplies real ticket issuance. Exercise its agreed response shape
      // here only after the real payment attempt and reload assertions above.
      const confirmed = {
        ...booking,
        status: "confirmed",
        canStartNewAttempt: false,
        latestAttempt: { ...booking.latestAttempt, status: "succeeded", confirmation: "accepted" },
        tickets: { available: true, count: 1, emailStatus: "queued" },
      };
      await page.route("**/api/v1/bookings/" + attempt.bookingId, async (route) => {
        await route.fulfill({ json: confirmed });
      });
      await page.route("**/api/v1/bookings/" + attempt.bookingId + "/payment-attempts/" + attempt.id, async (route) => {
        await route.fulfill({ json: { ...attempt, ...confirmed.latestAttempt, canStartNewAttempt: false } });
      });
      await page.reload();
      const successHeading = page.getByRole("heading", { name: "Đặt vé thành công" });
      await expect(successHeading).toBeFocused();
      await expect(successHeading).toHaveCSS("outline-style", "none");
      await expect(page.getByText("Mã đặt chỗ", { exact: true })).toBeVisible();
      await expect(page.getByRole("link", { name: "Xem vé điện tử & Mã QR" })).toHaveAttribute("href", `/bookings/${attempt.bookingId}`);
      await expect(page.getByRole("link", { name: "Về trang khám phá phim" })).toBeVisible();
      await reviewPaymentWidths(page, "confirmed-result-fixture");

      const failed = {
        ...booking,
        status: "pending",
        canStartNewAttempt: true,
        latestAttempt: { ...booking.latestAttempt, status: "failed", confirmation: "not_applicable" },
      };
      await page.route("**/api/v1/bookings/" + attempt.bookingId, async (route) => {
        await route.fulfill({ json: failed });
      });
      await page.route("**/api/v1/bookings/" + attempt.bookingId + "/payment-attempts/" + attempt.id, async (route) => {
        await route.fulfill({ json: { ...attempt, ...failed.latestAttempt, canStartNewAttempt: true } });
      });
      await page.reload();
      await expect(page.getByText("Thất bại", { exact: true })).toBeVisible();
      await expect(page.getByRole("link", { name: "Thử thanh toán lại" })).toBeVisible();
      await reviewPaymentWidths(page, "failed-result-fixture");
    } finally {
      await watcherContext.close();
    }
  });

  test(`Customer holds a seat and a browser with WebSocket blocked recovers through REST — ${flow}`, async ({ page, browser, request, baseURL }) => {
    const path = await openShowtime(request, new URL(baseURL).origin);
    const watcherContext = await browser.newContext({ baseURL });
    try {
      const watcher = await watcherContext.newPage();
      await watcher.routeWebSocket("**/ws", (socket) => socket.close());
      await watcher.goto(path);
      await expect(watcher.getByText("Đang cập nhật định kỳ")).toBeVisible();
      await signInViaUi(page, {
        email: "customer@cinema.local",
        password: DEMO_PASSWORD,
        query: `?returnTo=${encodeURIComponent(path)}`,
      });
      await expect(page).toHaveURL(new URL(path, baseURL).href);
      await page.getByRole("button", { name: /A1.*Còn trống/i }).click();
      const holdRequest = page.waitForRequest((request) =>
        request.method() === "POST" && new URL(request.url()).pathname.endsWith("/holds"));
      await page.getByRole("button", { name: "Giữ ghế" }).click();
      const authorization = await (await holdRequest).headerValue("authorization");
      expect(authorization?.startsWith("Bearer ")).toBe(true);
      await expect(page.getByText("Thời gian giữ ghế")).toBeVisible();
      await expect(watcher.getByRole("button", { name: /A1.*Đang được giữ/i })).toBeDisabled({ timeout: 7000 });
      await page.getByRole("button", { name: "Tiếp tục" }).click();
      await page.getByRole("button", { name: /^Tăng / }).first().click();
      await page.getByRole("button", { name: "Tiếp tục kiểm tra thông tin" }).click();
      await expect(page.getByText("Đã điền sẵn từ tài khoản Customer")).toBeVisible();
      await expect(page.getByLabel(/Họ và tên/)).toHaveValue("Nguyễn Khách Hàng");
      await expect(page.getByLabel(/Email nhận vé/)).toHaveValue("customer@cinema.local");
      await expect(page.getByLabel(/Số điện thoại/)).toHaveValue("0901000001");
      await page.getByRole("button", { name: "Xác nhận & Thanh toán" }).click();
      await expect(page.getByText(/Đặt chỗ đã được khóa/)).toBeVisible();
      if (flow === "locked recovery") {
        await verifyLockedRecovery(page, path);
        return;
      }
      await page.goBack();
      await expect(page.getByText(/Đặt chỗ đã được khóa/)).toBeVisible();
      await expect(page.getByRole("button",{name:/^Tăng /})).toHaveCount(0);
      await expect(page.getByLabel(/Email nhận vé/)).toHaveAttribute("readonly","");
      await expectNoHorizontalOverflow(page);
      await openLockedPayment(page);
      const accepted = page.waitForResponse((response) =>
        response.request().method() === "POST" && response.url().endsWith("/payment-attempts"));
      const pay = page.getByRole("button", { name: "Thanh toán", exact: true });
      await pay.focus();
      await pay.press("Enter");
      const response = await accepted;
      expect(response.status()).toBe(202);
      expect((await response.request().headerValue("authorization"))?.startsWith("Bearer ")).toBe(true);
      await expect(page).toHaveURL(/\/checkout\/[^/]+\/result$/);
      await expect(page.getByRole("heading", { name: "Kết quả đặt vé" })).toBeVisible();
    } finally {
      await watcherContext.close();
    }
  });
}

/** @param {import("@playwright/test").Page} page */
async function openLockedPayment(page) {
  const attempts = [];
  page.on("request", (request) => {
    if (request.method() === "POST" && request.url().endsWith("/payment-attempts")) {
      attempts.push(request);
    }
  });
  await page.getByRole("link", { name: "Tiếp tục thanh toán" }).click();
  await expect(page).toHaveURL(/\/checkout\/[^/]+\/payment$/);
  const heading = page.getByRole("heading", { name: "Xác nhận thanh toán đơn đặt vé" });
  await expect(heading).toBeVisible();
  await page.reload();
  await expect(heading).toBeVisible();
  await reviewPaymentWidths(page, "locked-payment");
  expect(attempts).toHaveLength(0);
}

/** @param {import("@playwright/test").Page} page @param {string} name */
async function reviewPaymentWidths(page, name) {
  for (const width of [360, 768, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    await expectNoHorizontalOverflow(page);
    await page.screenshot({ path: test.info().outputPath(name + "-" + width + ".png"), fullPage: true });
  }
}
