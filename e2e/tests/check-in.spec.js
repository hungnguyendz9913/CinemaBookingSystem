import { expect, test } from "@playwright/test";
import {
  DEMO_PASSWORD,
  expectEmptyWebStorage,
  expectNoHorizontalOverflow,
  signInViaUi,
} from "./helpers/auth-ui.js";

test.use({ trace: "off" });

const DEMO_Q1_ON_SALE_SHOWTIME_ID = "93333333-3333-4333-8333-333333333333";
const DEMO_Q1_PAST_CUTOFF_SHOWTIME_ID = "91111111-1111-4111-8111-111111111111";
const DEMO_TD_ON_SALE_SHOWTIME_ID = "9aaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

const DEMO_QR = {
  Q1_REGULAR_VALID: "tkt_demo_q1_regular_valid",
  Q1_COUPLE_VALID: "tkt_demo_q1_couple_valid",
  Q1_REGULAR_CANCELLED: "tkt_demo_q1_regular_cancelled",
  Q1_OTHER_SHOWTIME: "tkt_demo_q1_other_showtime",
  Q1_PAST_CUTOFF: "tkt_demo_q1_past_cutoff",
};

/**
 * Submit a QR string on SCR-OPS-04 and wait for the result region to update.
 * @param {import("@playwright/test").Page} page
 * @param {string} qrValue
 */
async function submitQr(page, qrValue) {
  const qrInput = page.getByLabel(/Mã QR vé/i);
  await qrInput.fill(qrValue);
  await page.getByRole("button", { name: /Xác nhận soát vé/i }).click();
}

test.describe("UC-22 Scoped Audience List & Atomic QR Check-in E2E (SCR-OPS-04)", () => {
  test("Staff completes Regular and Couple admission, sees Couple 1-row projection, and rejects duplicate, invalid, wrong-showtime, and cancelled scans without storing raw QR tokens", async ({
    browser,
    baseURL,
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await signInViaUi(page, {
      email: "staff.q1@cinema.local",
      password: DEMO_PASSWORD,
    });
    await expect(
      page.getByRole("heading", { name: /Danh sách suất chiếu/i }),
    ).toBeVisible();
    await expectEmptyWebStorage(page);

    // SCR-OPS-01 exposes the check-in CTA for cluster-scoped Staff
    await expect(
      page.getByRole("link", { name: /^Soát vé$/i }).first(),
    ).toBeVisible();

    // Navigate via SCR-OPS-03 -> SCR-OPS-04 for the seeded Q1 on_sale showtime
    await page.goto(`/operations/showtimes/${DEMO_Q1_ON_SALE_SHOWTIME_ID}`);
    await page
      .getByRole("link", { name: /Soát vé QR & Danh sách khán giả/i })
      .click();
    await expect(page).toHaveURL(
      new RegExp(`/operations/showtimes/${DEMO_Q1_ON_SALE_SHOWTIME_ID}/check-in$`),
    );

    await expect(
      page.getByRole("heading", { name: /Soát vé QR & danh sách khán giả/i }),
    ).toBeVisible();

    const audienceTable = page.getByRole("table", {
      name: /Danh sách vé khán giả của suất chiếu/i,
    });
    await expect(audienceTable.getByText("B1")).toBeVisible();
    await expect(audienceTable.getByText("D1, D2")).toBeVisible();
    await expect(
      audienceTable.getByText(/Ghế đôi • 1 mã QR cho cả cặp ghế/),
    ).toBeVisible();
    expect(await page.locator("body").textContent()).not.toContain("tkt_");

    // Verify tablet (768px) and desktop (1280px) responsive fit
    await expectNoHorizontalOverflow(page);
    await page.setViewportSize({ width: 768, height: 900 });
    await expectNoHorizontalOverflow(page);
    await page.setViewportSize({ width: 1280, height: 900 });

    const resultPanel = page.getByRole("region", { name: /Kết quả soát vé/i });

    // ADMISSION-02: incomplete QR stays local and guides Staff
    await submitQr(page, "   ");
    await expect(resultPanel.getByText(/Thiếu mã QR/i)).toBeVisible();

    // ADMISSION-04: valid Regular ticket check-in updates row & shows no undo CTA
    const admission = page.waitForResponse((response) =>
      response.request().method() === "POST" &&
      new URL(response.url()).pathname === "/api/v1/operations/showtimes/" + DEMO_Q1_ON_SALE_SHOWTIME_ID + "/check-in" &&
      response.ok(),
    );
    await submitQr(page, DEMO_QR.Q1_REGULAR_VALID);
    await expect(
      resultPanel.getByText(/Soát vé thành công — Cho phép vào rạp/i),
    ).toBeVisible();
    await expect(resultPanel.getByText("B1")).toBeVisible();
    await expect(
      resultPanel.getByText(/Không hỗ trợ hoàn tác soát vé/i),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: /hoàn tác|hủy đặt chỗ|hủy soát/i }),
    ).toHaveCount(0);
    await expect(
      audienceTable.getByRole("row", { name: /B1/ }).getByText("Đã soát vé"),
    ).toBeVisible();

    // ADMISSION-04: valid Couple ticket admits both D1, D2 cleanly as one unit
    await submitQr(page, DEMO_QR.Q1_COUPLE_VALID);
    await expect(
      resultPanel.getByText(/Soát vé thành công — Cho phép vào rạp/i),
    ).toBeVisible();
    await expect(resultPanel.getByText("D1, D2")).toBeVisible();
    await expect(
      audienceTable.getByRole("row", { name: /D1, D2/ }).getByText("Đã soát vé"),
    ).toBeVisible();

    const { bookingId, ticketId, checkedInAt } = await (await admission).json();
    const managerContext = await browser.newContext({ baseURL });
    try {
      const manager = await managerContext.newPage();
      const path = "/operations/bookings/" + bookingId;
      const detailResponse = manager.waitForResponse((response) =>
        response.request().method() === "GET" && new URL(response.url()).pathname === "/api/v1" + path && response.ok(),
      );
      await signInViaUi(manager, {
        email: "manager.q1@cinema.local",
        password: DEMO_PASSWORD,
        query: "?returnTo=" + encodeURIComponent(path),
      });
      const detail = await (await detailResponse).json();
      const timeZone = "Asia/Ho_Chi_Minh";
      const instant = new Date(checkedInAt);
      const date = new Intl.DateTimeFormat("vi-VN", { timeZone, day: "2-digit", month: "2-digit", year: "numeric" }).format(instant);
      const time = new Intl.DateTimeFormat("vi-VN", { timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(instant);
      const row = manager.getByRole("listitem").filter({ has: manager.getByText("B1", { exact: true }) });
      await expect(row.getByText(date + " " + time, { exact: true })).toBeVisible();
      expect(detail.tickets.find((entry) => entry.ticketId === ticketId)?.checkedInAt).toBe(checkedInAt);
    } finally {
      await managerContext.close();
    }

    // ADMISSION-07: duplicate rescan never reports success
    await submitQr(page, DEMO_QR.Q1_REGULAR_VALID);
    await expect(resultPanel.getByText(/Đã soát trước đó/i)).toBeVisible();
    await expect(
      resultPanel.getByText(/Soát vé thành công/i),
    ).toHaveCount(0);

    // ADMISSION-05: unknown/invalid QR
    await submitQr(page, "tkt_invalid_unknown_qr_code");
    await expect(resultPanel.getByText(/Vé không hợp lệ/i)).toBeVisible();

    // ADMISSION-06: ticket belonging to a different showtime
    await submitQr(page, DEMO_QR.Q1_OTHER_SHOWTIME);
    await expect(resultPanel.getByText(/Sai suất chiếu/i)).toBeVisible();

    // ADMISSION-08: cancelled booking ticket
    await submitQr(page, DEMO_QR.Q1_REGULAR_CANCELLED);
    await expect(resultPanel.getByText(/Vé đã hủy/i)).toBeVisible();

    expect(await page.locator("body").textContent()).not.toContain("tkt_");
    await expectEmptyWebStorage(page);
  });

  test("Manager sees cutoff rejection (ADMISSION-09) on past-cutoff showtime and Staff receives safe 404 for foreign cluster", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await signInViaUi(page, {
      email: "manager.q1@cinema.local",
      password: DEMO_PASSWORD,
      query: `?returnTo=${encodeURIComponent(`/operations/showtimes/${DEMO_Q1_PAST_CUTOFF_SHOWTIME_ID}/check-in`)}`,
    });

    await expect(
      page.getByRole("heading", { name: /Soát vé QR & danh sách khán giả/i }),
    ).toBeVisible();

    await submitQr(page, DEMO_QR.Q1_PAST_CUTOFF);
    const resultPanel = page.getByRole("region", { name: /Kết quả soát vé/i });
    await expect(resultPanel.getByText(/Hết giờ soát vé/i)).toBeVisible();

    // Cross-cluster Staff (Cluster Q1) attempting Cluster TD check-in receives safe 404
    await page.context().clearCookies();
    await signInViaUi(page, {
      email: "staff.q1@cinema.local",
      password: DEMO_PASSWORD,
      query: `?returnTo=${encodeURIComponent(`/operations/showtimes/${DEMO_TD_ON_SALE_SHOWTIME_ID}/check-in`)}`,
    });
    await expect(page.getByText(/Không tìm thấy suất chiếu/i)).toBeVisible();
  });

  test("Admin sees no check-in CTA on SCR-OPS-01/03 and is redirected to 403 /forbidden on direct navigation", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await signInViaUi(page, {
      email: "admin@cinema.local",
      password: DEMO_PASSWORD,
      query: "?returnTo=%2Foperations%2Fshowtimes",
    });

    await expect(
      page.getByRole("heading", { name: /Danh sách suất chiếu/i }),
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: /^Chi tiết$/i }).first(),
    ).toBeVisible();
    await expect(page.getByRole("link", { name: /Soát vé/i })).toHaveCount(0);

    await page.goto(`/operations/showtimes/${DEMO_Q1_ON_SALE_SHOWTIME_ID}`);
    await expect(page.getByText("Đang mở bán", { exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name: /Soát vé/i })).toHaveCount(0);

    await page.goto(
      `/operations/showtimes/${DEMO_Q1_ON_SALE_SHOWTIME_ID}/check-in`,
    );
    await expect(page).toHaveURL(/\/forbidden$/);
    await expectEmptyWebStorage(page);
  });
});
