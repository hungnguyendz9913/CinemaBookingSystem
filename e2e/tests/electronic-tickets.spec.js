import { randomUUID } from "node:crypto";
import { expectConfirmedBookingCodeAfterReload } from "./helpers/expect-confirmed-booking-code.js";
import { expect, test } from "@playwright/test";
import { expectNoHorizontalOverflow } from "./helpers/auth-ui.js";
import { getMailpitUrl, waitForTicketEmail } from "./helpers/mailpit.js";
import { adminFixtureHeaders } from "./helpers/showtime-fixtures.js";

// The OTP exchange includes credentials that must stay out of trace archives.
test.use({ trace: "off" });

const refundMode = process.env.REFUND_E2E_MODE;
const refundFixture = "http://refund-transport:4011/fixture/refund";

async function refundTransportState() {
  const response = await fetch(refundFixture);
  expect(response.status).toBe(200);
  return response.json();
}

/** @param {import('@playwright/test').APIRequestContext} request @param {string} showtimeId */
async function expectReleasedSeats(request, showtimeId) {
  const inventory = await request.get(`/api/v1/showtimes/${showtimeId}/seats`);
  expect(inventory.status()).toBe(200);
  const { units } = await inventory.json();
  expect(units).toHaveLength(2);
  expect(units.every((unit) => unit.status === "available")).toBe(true);
}

/**
 * Provision an isolated cluster, pricing table, room with 1 Regular + 1 Couple pair,
 * and an on_sale showtime for end-to-end ticket issuance & QR email delivery verification.
 * @param {import("@playwright/test").APIRequestContext} request
 * @param {string} origin
 */
async function createCoupleShowtimeFixture(request, origin) {
  const headers = await adminFixtureHeaders(request, origin);
  const clusterName = `Tickets ${randomUUID().slice(0, 8)}`;
  const clusterRes = await request.post("/api/v1/admin/cinema-clusters", {
    headers,
    data: { name: clusterName, location: "Quận 7, TP.HCM" },
  });
  expect(clusterRes.status()).toBe(201);
  const { id: clusterId } = await clusterRes.json();

  const priceRes = await request.post("/api/v1/admin/price-tables", {
    headers,
    data: {
      name: `Tickets Price ${randomUUID().slice(0, 8)}`,
      active: true,
      priority: 1000,
      criteria: {
        cinemaClusterId: clusterId,
        format: "2d",
        dayType: null,
        timeSlot: null,
        validFrom: null,
        validTo: null,
      },
      regularPriceVnd: 80000,
      vipPriceVnd: 110000,
      couplePriceVnd: 180000,
    },
  });
  expect(priceRes.status()).toBe(201);

  const roomName = `Phòng QR ${randomUUID().slice(0, 6)}`;
  const roomRes = await request.post(
    `/api/v1/admin/cinema-clusters/${clusterId}/rooms`,
    { headers, data: { name: roomName } },
  );
  expect(roomRes.status()).toBe(201);
  const { id: roomId } = await roomRes.json();

  const layoutRes = await request.post(
    `/api/v1/admin/rooms/${roomId}/seat-map/versions`,
    {
      headers: { ...headers, "Idempotency-Key": randomUUID() },
      data: {
        expectedVersion: null,
        seats: [
          {
            rowLabel: "A",
            seatNumber: 1,
            label: "A1",
            segmentIndex: 0,
            segmentOrder: 0,
            gridX: 0,
            gridY: 0,
            seatType: "regular",
            coupleGroup: null,
          },
          {
            rowLabel: "B",
            seatNumber: 1,
            label: "B1",
            segmentIndex: 0,
            segmentOrder: 0,
            gridX: 0,
            gridY: 1,
            seatType: "couple",
            coupleGroup: "B-1-2",
          },
          {
            rowLabel: "B",
            seatNumber: 2,
            label: "B2",
            segmentIndex: 0,
            segmentOrder: 1,
            gridX: 1,
            gridY: 1,
            seatType: "couple",
            coupleGroup: "B-1-2",
          },
        ],
      },
    },
  );
  expect(layoutRes.status()).toBe(201);

  const optionsRes = await request.get(
    "/api/v1/operations/showtime-options?type=movie",
    { headers },
  );
  expect(optionsRes.ok()).toBe(true);
  const {
    items: [movie],
  } = await optionsRes.json();

  const scheduledStart = new Date(Date.now() + 2 * 3_600_000).toISOString();
  const showtimeRes = await request.post("/api/v1/operations/showtimes", {
    headers,
    data: {
      movieId: movie.id,
      roomId,
      format: "2d",
      scheduledStart,
    },
  });
  expect(showtimeRes.status()).toBe(201);
  const { id: showtimeId } = await showtimeRes.json();

  const openRes = await request.post(
    `/api/v1/operations/showtimes/${showtimeId}/transitions`,
    {
      headers: { ...headers, "Idempotency-Key": randomUUID() },
      data: { action: "open_sales" },
    },
  );
  expect(openRes.ok()).toBe(true);

  return {
    showtimeId,
    clusterName,
    roomName,
    movieTitle: movie.label ?? movie.title ?? "",
    path: `/showtimes/${showtimeId}/seats`,
  };
}

test.describe("Electronic Ticket Issuance & QR Email Delivery E2E (FR-08, UC-13)", () => {
  test("confirms Regular + Couple booking via simulated payment, updates SCR-BKG-05 to 2 tickets & submitted email, preserves across reload, and delivers inline QR PNGs to Mailpit", async ({
    page,
    request,
    baseURL,
  }) => {
    if (refundMode) test.setTimeout(150_000);
    const fixture = await createCoupleShowtimeFixture(
      request,
      new URL(baseURL).origin,
    );
    const buyerEmail = `e2e.tickets.${Date.now()}-${Math.floor(Math.random() * 10000)}@example.test`;

    // 1. Select 1 Regular seat (A1) + 1 Couple pair (B1, B2) -> 3 physical seats, 2 ticket units
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(fixture.path);
    await page.getByRole("button", { name: /A1.*Còn trống/i }).click();
    await page.getByRole("button", { name: /B1.*Còn trống/i }).click();
    await page.getByRole("button", { name: "Giữ ghế" }).click();
    await expect(page.getByText("Thời gian giữ ghế")).toBeVisible();

    // 2. Continue through concessions -> review -> lock checkout
    await page.getByRole("button", { name: "Tiếp tục" }).click();
    await expect(
      page.getByRole("heading", { name: "Chọn combo bắp nước (Tùy chọn)" }),
    ).toBeVisible();
    await page
      .getByRole("button", { name: "Tiếp tục kiểm tra thông tin" })
      .click();
    await page.getByLabel(/Họ và tên/).fill("Nguyễn Vé Điện Tử");
    await page.getByLabel(/Email nhận vé/).fill(buyerEmail);
    await page.getByRole("button", { name: /Xác nhận & Thanh toán/ }).click();
    await expect(page.getByText(/Đã lưu thông tin/)).toBeVisible();
    await page.getByRole("button", { name: /Xác nhận & Thanh toán/ }).click();
    await expect(page.getByText(/Đặt chỗ đã được khóa/)).toBeVisible();

    // 3. Submit simulated payment
    await page.getByRole("link", { name: "Tiếp tục thanh toán" }).click();
    await expect(page).toHaveURL(/\/checkout\/[^/]+\/payment$/);
    await page.getByRole("button", { name: "Thanh toán", exact: true }).click();
    await expect(page).toHaveURL(/\/checkout\/[^/]+\/result$/);

    // 4. Wait for real simulated payment confirmation -> ticket issuance -> Core outbox -> Notification S2S-06 -> SMTP -> S2S-07
    const deadline = Date.now() + 30_000;
    while (Date.now() < deadline) {
      const submittedVisible = await page
        .getByText("Máy chủ email đã tiếp nhận")
        .isVisible()
        .catch(() => false);
      if (submittedVisible) break;
      const recheck = page.getByRole("button", { name: "Kiểm tra lại" });
      if (await recheck.isVisible().catch(() => false)) {
        if (await recheck.isEnabled().catch(() => false)) {
          await recheck.click();
        }
      } else {
        await page.reload();
      }
      await page.waitForTimeout(1000);
    }

    await expect(
      page.getByRole("heading", { name: "Đặt vé thành công" }),
    ).toBeVisible();
    await expect(page.getByText("Đã phát hành")).toBeVisible();
    await expect(page.getByText("2 vé điện tử")).toBeVisible();
    await expect(page.getByText("Máy chủ email đã tiếp nhận")).toBeVisible();
    // SCR-BKG-05 must never render QR codes directly
    await expect(page.getByRole("img", { name: /mã qr/i })).toHaveCount(0);

    // Responsive check across 360 / 768 / 1280
    for (const width of [360, 768, 1280]) {
      await page.setViewportSize({ width, height: 800 });
      await expectNoHorizontalOverflow(page);
    }

    // 5. Reload SCR-BKG-05 and verify confirmed state & ticket count survive cleanly
    await page.reload();
    await expect(
      page.getByRole("heading", { name: "Đặt vé thành công" }),
    ).toBeVisible();
    await expect(page.getByText("2 vé điện tử")).toBeVisible();
    await expect(page.getByText("Máy chủ email đã tiếp nhận")).toBeVisible();

    await expectConfirmedBookingCodeAfterReload(page);

    // 6. Verify real Mailpit delivery: exactly 1 email, Couple 1-QR, booking details, 2 inline PNG QR attachments
    const email = await waitForTicketEmail({ recipientEmail: buyerEmail });
    expect(email.totalMatchingMessages).toBe(1);
    expect(email.html).toContain(fixture.clusterName);
    expect(email.html).toContain(fixture.roomName);
    expect(email.html).toContain("A1");
    expect(email.html).toContain("B1, B2");
    expect(email.html).toMatch(/Vé ghế đôi/i);
    expect(email.text).toContain("B1, B2");
    expect(email.text).toMatch(/\d{2}\/\d{2}\/\d{4}\s+\d{2}:\d{2}/);
    // Exactly 2 QR PNGs (1 Regular + 1 Couple pair = 2 tickets)
    expect(email.pngParts).toHaveLength(2);
    const pngSignature = Buffer.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    ]);
    for (const part of email.pngParts) {
      expect(part.bytes.subarray(0, 8)).toEqual(pngSignature);
    }

    await test.step("Open authorized tickets from the checkout result", async () => {
      await page.getByRole("link", { name: "Xem vé điện tử & Mã QR" }).click({ timeout: 5000 });
      await expect(page).toHaveURL(/\/bookings\/[^/]+$/);
      await expect(page.getByRole("img", { name: /mã qr/i })).toHaveCount(2);
      await page.getByRole("link", { name: "Quay lại kết quả đặt vé" }).click();
      await expect(page).toHaveURL(/\/checkout\/[^/]+\/result$/);
    });

    // Opening a new browser context forces the lookup path to use the OTP grant.
    const lookupContext = await page.context().browser().newContext({ baseURL });
    try {
      const lookupPage = await lookupContext.newPage();
      await test.step("Recover the confirmed booking from a separate session using email OTP", async () => {
        const bookingCode = email.text.match(/Mã đặt vé:\s*([A-Za-z0-9-]+)/)?.[1];
        expect(Boolean(bookingCode)).toBe(true);
        await lookupPage.goto("/booking-lookup");
        const codeField = lookupPage.getByRole("textbox", { name: "Mã đặt chỗ", exact: true });
        await expect(codeField).toHaveAttribute("required", "");
        await expect(lookupPage.locator('label[for="booking-code"] [aria-hidden="true"]')).toHaveText("*");
        await codeField.fill(`CBS-missing-${randomUUID().slice(0, 8)}`);
        await lookupPage.getByRole("button", { name: "Tra cứu đặt chỗ" }).click();
        await expect(lookupPage.getByRole("alert")).toContainText("Không tìm thấy thông tin đặt chỗ phù hợp");
        for (const width of [360, 768, 1280]) {
          await lookupPage.setViewportSize({ width, height: 800 });
          await expectNoHorizontalOverflow(lookupPage);
        }
        await codeField.fill(bookingCode);
        await lookupPage.getByRole("button", { name: "Tra cứu đặt chỗ" }).click();
        await expect(lookupPage.getByText(fixture.clusterName, { exact: true })).toBeVisible();
        await expect(lookupPage.getByRole("img", { name: /mã qr/i })).toHaveCount(0);
        const challengeResponse = lookupPage.waitForResponse((response) => response.url().endsWith("/api/v1/booking-lookup/challenges"));
        await lookupPage.getByRole("button", { name: "Gửi mã xác minh" }).click();
        const challenge = await challengeResponse;
        expect(challenge.status()).toBe(202);
        const { challengeId } = await challenge.json();

        let otp;
        await expect.poll(async () => {
          const mailbox = await fetch(`${getMailpitUrl()}/api/v1/messages`);
          if (!mailbox.ok) return false;
          const { messages } = await mailbox.json();
          const matches = messages.filter((message) =>
            message.Subject === "Mã xác minh tra cứu vé" &&
            message.To?.some((recipient) => recipient.Address === buyerEmail),
          );
          if (matches.length === 0) return false;
          expect(matches.length).toBe(1);
          const message = await fetch(`${getMailpitUrl()}/api/v1/message/${encodeURIComponent(matches[0].ID)}`);
          if (!message.ok) return false;
          const { Text } = await message.json();
          otp = Text?.match(/\b[0-9]{6}\b/)?.[0];
          return Boolean(otp);
        }, { timeout: 20_000 }).toBe(true);

        const proof = { challengeId, otp };
        const verificationResponse = lookupPage.waitForResponse((response) => response.url().endsWith("/api/v1/booking-lookup/challenges/verify"));
        const otpField = lookupPage.getByRole("textbox", { name: "Mã xác minh (OTP)", exact: true });
        await expect(otpField).toHaveAttribute("required", "");
        await expect(otpField).toBeFocused();
        await expect(lookupPage.locator('label[for="booking-otp"] [aria-hidden="true"]')).toHaveText("*");
        await otpField.fill(otp);
        await lookupPage.getByRole("button", { name: "Xác minh và xem vé" }).click();
        const verified = await verificationResponse;
        expect(verified.status()).toBe(200);
        const grant = await verified.json();
        await expect(lookupPage).toHaveURL(new RegExp(`/bookings/${grant.bookingId}$`));
        await expect(lookupPage.getByRole("img", { name: /mã qr/i })).toHaveCount(2);
        for (const width of [360, 768, 1280]) {
          await lookupPage.setViewportSize({ width, height: 800 });
          await expectNoHorizontalOverflow(lookupPage);
        }
        const detail = await request.get(`/api/v1/bookings/${grant.bookingId}/detail`, {
          headers: { "X-Booking-Access": grant.bookingAccessToken },
        });
        expect(detail.status()).toBe(200);
        const booking = await detail.json();
        expect(booking.status).toBe("confirmed");
        expect(booking.tickets.filter((ticket) => Boolean(ticket.qrPayload))).toHaveLength(2);
        const replay = await request.post("/api/v1/booking-lookup/challenges/verify", { data: proof });
        expect(replay.status()).toBe(422);

        await test.step("Cancel the whole booking and verify its refund using the OTP grant", async () => {
          const cancelAction = lookupPage.getByRole("button", { name: "Hủy đặt vé", exact: true });
          await expect(cancelAction).toBeVisible();
          await cancelAction.click();
          const dialog = lookupPage.getByRole("dialog", { name: "Xác nhận hủy đặt vé" });
          await expect(dialog.getByRole("button", { name: "Giữ đặt chỗ" })).toBeFocused();
          await lookupPage.keyboard.press("Escape");
          await expect(dialog).toBeHidden();
          await expect(cancelAction).toBeFocused();
          for (const width of [360, 768, 1280]) {
            await lookupPage.setViewportSize({ width, height: width === 360 ? 410 : 800 });
            await cancelAction.click();
            await expectNoHorizontalOverflow(lookupPage);
            const actions = dialog.getByRole("button");
            for (const button of await actions.all()) {
              expect((await button.boundingBox()).height).toBeGreaterThanOrEqual(44);
            }
            if (width === 360) {
              const items = dialog.getByRole("list", { name: "Ghế và bắp nước trong đơn" });
              await items.evaluate((list) => {
                for (let index = 1; index <= 16; index += 1) {
                  const item = document.createElement("li");
                  item.textContent = `Ghế kiểm tra ${index}`;
                  list.append(item);
                }
              });
              await lookupPage.keyboard.press("Shift+Tab");
              await expect(items).toBeFocused();
              await lookupPage.keyboard.press("End");
              await expect.poll(() => items.evaluate((list) => list.scrollTop)).toBeGreaterThan(0);
              await expect(dialog.getByRole("button", { name: "Xác nhận hủy đặt vé" })).toBeInViewport();
            }
            await lookupPage.keyboard.press("Escape");
            await expect(cancelAction).toBeFocused();
          }
          const headers = { "X-Booking-Access": grant.bookingAccessToken };
          const cancelPath = `/api/v1/bookings/${grant.bookingId}/cancel`;
          await cancelAction.click();
          const [cancelled] = await Promise.all([
            lookupPage.waitForResponse((response) => response.url().endsWith(cancelPath) && response.request().method() === "POST", { timeout: 8_000 }),
            dialog.getByRole("button", { name: "Xác nhận hủy đặt vé" }).click(),
          ]);
          const cancellationRequest = cancelled.request();
          const writtenHeaders = cancellationRequest.headers();
          expect(writtenHeaders.authorization).toBeUndefined();
          expect(writtenHeaders["x-booking-access"] === grant.bookingAccessToken).toBe(true);
          expect(cancellationRequest.postDataJSON()).toEqual({ confirm: true });
          const intent = {
            headers: { ...headers, "Idempotency-Key": writtenHeaders["idempotency-key"] },
            data: { confirm: true },
          };
          expect(cancelled.status()).toBe(200);
          const cancellation = await cancelled.json();
          expect(cancellation).toMatchObject({ bookingId: grant.bookingId, status: "cancelled", refundStatus: "required" });
          const detailPath = `/api/v1/bookings/${grant.bookingId}/detail`;
          await expect(dialog).toBeHidden();
          await expect(lookupPage.getByRole("heading", { name: /Chi tiết đặt chỗ/ })).toBeFocused();
          await expect(cancelAction).toBeHidden();
          await expect(lookupPage.getByRole("img", { name: /mã qr/i })).toHaveCount(0);
          if (refundMode) {
            const refundPanel = lookupPage.getByRole("status").filter({ hasText: "Trạng thái hoàn tiền giả lập" });
            const refundAmount = new Intl.NumberFormat("vi-VN").format(booking.totalVnd);
            for (const width of [360, 768, 1280]) {
              await lookupPage.setViewportSize({ width, height: 800 });
              await expect(refundPanel.getByText(/Đang chờ xác minh hoàn tiền/)).toBeVisible();
              await expect(refundPanel).toContainText(refundAmount);
              await expectNoHorizontalOverflow(lookupPage);
            }
            await expect.poll(async () => (await refundTransportState()).heldResults).toBeGreaterThan(0);
            const pending = await request.get(detailPath, { headers });
            expect(pending.status()).toBe(200);
            const { status, refundStatus } = await pending.json();
            expect({ status, refundStatus }).toEqual({ status: "cancelled", refundStatus: "required" });
            await expectReleasedSeats(request, fixture.showtimeId);
            await expect.poll(async () => (await refundTransportState()).recovered, {
              timeout: 25_000, message: "S2S-04 recovers the original refund after its acknowledgement is lost",
            }).toBe(true);
            expect((await refundTransportState()).submits).toBe(1);
            expect((await fetch(`${refundFixture}/release`, { method: "POST" })).status).toBe(204);
          }
          await expect.poll(async () => {
            const response = await request.get(detailPath, { headers });
            if (!response.ok()) return `HTTP ${response.status()}`;
            const { refundStatus } = await response.json();
            return refundStatus;
          }, { timeout: refundMode === "recover" ? 85_000 : 25_000, message: "BKG-12 reports the verified refund completion" }).toBe("completed");

          if (refundMode) {
            await expect.poll(async () => (await refundTransportState()).completionReceipts).toEqual([204, 204]);
          }

          const repeated = await request.post(cancelPath, intent);
          expect(repeated.status()).toBe(200);
          expect(await repeated.json()).toMatchObject({
            bookingId: grant.bookingId, status: "cancelled", cancelledAt: cancellation.cancelledAt, refundStatus: "completed",
          });
          const after = await request.get(detailPath, { headers });
          expect(after.status()).toBe(200);
          const detailAfter = await after.json();
          expect(detailAfter.status).toBe("cancelled");
          expect(detailAfter.totalVnd).toBe(booking.totalVnd);
          expect(detailAfter.tickets.map((ticket) => ticket.ticketId).sort())
            .toEqual(booking.tickets.map((ticket) => ticket.ticketId).sort());
          expect(detailAfter.tickets.every((ticket) => ticket.status === "cancelled" && !Object.hasOwn(ticket, "qrPayload"))).toBe(true);
          await expectReleasedSeats(request, fixture.showtimeId);
          await lookupPage.getByRole("button", { name: "Làm mới trạng thái" }).click();
          await expect(lookupPage.getByRole("heading", { name: /Chi tiết đặt chỗ/ })).toBeVisible();
          await expect(lookupPage.getByText("Đã hủy", { exact: true }).first()).toBeVisible();
          const refundPanel = lookupPage.getByRole("status").filter({ hasText: "Trạng thái hoàn tiền giả lập" });
          await expect(lookupPage.getByRole("img", { name: /mã qr/i })).toHaveCount(0);
          await expect(lookupPage.getByText(detailAfter.tickets[0].ticketId, { exact: false }).first()).toBeVisible();
          for (const width of [360, 768, 1280]) {
            await lookupPage.setViewportSize({ width, height: 800 });
            await expect(refundPanel.getByText(/Đã hoàn tiền giả lập/)).toBeVisible();
            await expect(refundPanel).toContainText(new Intl.NumberFormat("vi-VN").format(booking.totalVnd));
            await expectNoHorizontalOverflow(lookupPage);
          }
          await lookupPage.reload();
          await expect(lookupPage.getByText(/Xác minh lại để xem đặt chỗ/)).toBeVisible();
          await expect(lookupPage.getByRole("img", { name: /mã qr/i })).toHaveCount(0);
        });
      });
    } finally {
      await lookupContext.close();
    }
  });
});
