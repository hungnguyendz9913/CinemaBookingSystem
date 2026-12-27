import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import {
  DEMO_PASSWORD,
  expectEmptyWebStorage,
  expectNoHorizontalOverflow,
  signInViaUi,
} from "./helpers/auth-ui.js";

const CLUSTER_TD_ID = "22222222-2222-4222-8222-222222222222";
const SCREENSHOT_DIR = process.env.CAPTURE_REPORT_SCREENSHOTS_DIR ?? "";

/**
 * Optionally capture a full-page screenshot when CAPTURE_REPORT_SCREENSHOTS_DIR is configured.
 * @param {import("@playwright/test").Page} page
 * @param {string} filename
 */
async function maybeCapture(page, filename) {
  if (!SCREENSHOT_DIR) return;
  mkdirSync(SCREENSHOT_DIR, { recursive: true });
  await page.screenshot({
    path: join(SCREENSHOT_DIR, filename),
    fullPage: true,
  });
}

test.describe("SCR-OPS-07 Business Reports & Statistics E2E (FR-18, UC-23, BR-94..BR-97)", () => {
  test("Manager scoped reporting, REPORT-03/04 states, foreign cinemaId 404 recovery, and responsive 1280/768/360px", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 900 });

    await signInViaUi(page, {
      email: "manager.q1@cinema.local",
      password: DEMO_PASSWORD,
    });

    await expect(page).toHaveURL(/\/operations\/showtimes/);
    await page.getByRole("link", { name: "Báo cáo" }).click();
    await expect(page).toHaveURL(/\/operations\/reports/);

    await expect(
      page.getByRole("heading", { name: /Báo cáo thống kê — Cinema Quận 1/i }),
    ).toBeVisible();

    // Locked read-only cluster control for Manager (`BR-92`, Figma 10-19746)
    const lockedCluster = page.getByLabel("Cụm rạp", { exact: true });
    await expect(lockedCluster).toBeDisabled();
    await expect(lockedCluster).toHaveValue("Cinema Quận 1 (Phạm vi Manager)");

    // Manager tabs only (no cross-cluster comparison)
    await expect(page.getByRole("tab", { name: "Theo phim" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await expect(
      page.getByRole("tab", { name: "Theo ngày chiếu" }),
    ).toBeVisible();
    await expect(page.getByRole("tab", { name: "Theo cụm rạp" })).toHaveCount(
      0,
    );

    // Seeded Q1 report totals + lazy Recharts + accessible breakdown table (`UI-04`)
    await expect(page.getByTestId("kpi-net-revenue-value")).toBeVisible();
    await expect(page.getByTestId("kpi-gross-revenue-value")).toBeVisible();
    await expect(page.getByTestId("kpi-completed-refunds-value")).toBeVisible();
    await expect(page.getByTestId("kpi-pending-refunds-value")).toBeVisible();
    await expect(page.getByTestId("reports-recharts-container")).toBeVisible();
    await expect(
      page.locator(
        '[data-testid="reports-recharts-container"] svg.recharts-surface',
      ),
    ).toBeVisible();

    const table = page.getByRole("table");
    await expect(table).toBeVisible();
    await expect(
      table.getByText("Dòng Sông Ký Ức", { exact: true }),
    ).toBeVisible();
    await expect(table.getByText("Biệt Đội Ánh Sáng")).toBeVisible();
    await expect(table.getByText("Phim Lưu Trữ Mùa Cũ")).toBeVisible();
    await expect(table.getByText("Đã lưu trữ")).toBeVisible();

    await expectNoHorizontalOverflow(page);
    await expectEmptyWebStorage(page);
    await maybeCapture(page, "manager-1280.png");

    // Responsive 768px (Tablet) & 360px (Compact Mobile) checks (`UI-03`)
    await page.setViewportSize({ width: 768, height: 1024 });
    await expectNoHorizontalOverflow(page);
    await maybeCapture(page, "manager-768.png");

    await page.setViewportSize({ width: 360, height: 800 });
    await expectNoHorizontalOverflow(page);
    await maybeCapture(page, "manager-360.png");

    await page.setViewportSize({ width: 1280, height: 900 });

    const movie = page.getByLabel("Phim", { exact: true });
    await movie.selectOption({ label: "Dòng Sông Ký Ức" });
    await page.getByRole("button", { name: /^Áp dụng$/i }).click();
    await expect(table.getByText("Biệt Đội Ánh Sáng")).toHaveCount(0);
    await expect(
      table.getByText("Dòng Sông Ký Ức", { exact: true }),
    ).toBeVisible();
    await movie.selectOption("");

    // REPORT-03 empty range -> occupancy displays "—" (never 0%) + reset button
    await page.getByLabel("Từ ngày").fill("2024-01-01");
    await page.getByLabel("Đến ngày").fill("2024-01-05");
    await page.getByRole("button", { name: /^Áp dụng$/i }).click();

    await expect(
      page.getByText("Không có dữ liệu thống kê phù hợp"),
    ).toBeVisible();
    await expect(page.getByTestId("kpi-occupancy-value")).toHaveText("—");
    await maybeCapture(page, "report-03-empty-1280.png");

    await page.getByRole("button", { name: "Đặt lại bộ lọc" }).click();
    await expect(page.getByRole("table")).toBeVisible();

    // REPORT-04 inline reversed date range blocks API submission
    await page.getByLabel("Từ ngày").fill("2026-12-20");
    await page.getByLabel("Đến ngày").fill("2026-12-01");
    await page.getByRole("button", { name: /^Áp dụng$/i }).click();

    await expect(
      page.getByText("Ngày kết thúc phải lớn hơn hoặc bằng ngày bắt đầu"),
    ).toBeVisible();
    await expect(page.getByLabel("Đến ngày")).toHaveAttribute(
      "aria-invalid",
      "true",
    );
    await maybeCapture(page, "report-04-invalid-1280.png");

    // REPORT-04 server 500 error recovery card (never fabricates 0s)
    await page.route("**/api/v1/operations/reports?*", async (route) => {
      await route.fulfill({
        status: 500,
        contentType: "application/json",
        headers: { "Cache-Control": "no-store" },
        body: JSON.stringify({
          code: "INTERNAL_ERROR",
          message: "Simulated report failure",
          requestId: "e2e-report-500",
        }),
      });
    });
    await page.getByLabel("Từ ngày").fill("2025-05-01");
    await page.getByLabel("Đến ngày").fill("2025-05-10");
    await page.getByRole("button", { name: /^Áp dụng$/i }).click();
    await expect(page.getByText("Không thể tải dữ liệu báo cáo")).toBeVisible();
    await expect(page.getByTestId("kpi-net-revenue-value")).toHaveCount(0);
    await maybeCapture(page, "report-04-server-error-1280.png");

    await page.unroute("**/api/v1/operations/reports?*");
    await page.getByRole("button", { name: /Thử lại/i }).click();
    await expect(page.getByTestId("kpi-net-revenue-value")).toBeVisible();

    // Manager foreign cinemaId URL -> server 404 RESOURCE_NOT_FOUND recovery
    await page.goto(
      `/operations/reports?dateFrom=2025-01-01&dateTo=2026-12-31&cinemaId=${CLUSTER_TD_ID}`,
    );
    await expect(
      page.getByText(/Không thể truy cập phạm vi báo cáo này/i),
    ).toBeVisible();
    await page
      .getByRole("button", { name: /Đặt lại về phạm vi được phép/i })
      .click();
    await expect(page.getByRole("table")).toBeVisible();
  });

  test("Admin system-wide reporting, cluster filter, dimension tabs, and Staff 403 guard", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 900 });

    await signInViaUi(page, {
      email: "admin@cinema.local",
      password: DEMO_PASSWORD,
    });

    await expect(page).toHaveURL(/\/admin\/cinemas/);
    await page.getByRole("link", { name: "Báo cáo" }).click();
    await expect(page).toHaveURL(/\/operations\/reports/);

    await expect(
      page.getByRole("heading", { name: /Báo cáo thống kê — Toàn hệ thống/i }),
    ).toBeVisible();

    const cinemaSelect = page.getByLabel("Cụm rạp", { exact: true });
    await expect(cinemaSelect).toBeEnabled();
    await expect(
      page.getByRole("tab", { name: "Cụm rạp & phim" }),
    ).toHaveAttribute("aria-selected", "true");
    await expect(page.getByRole("tab", { name: "Theo cụm rạp" })).toBeVisible();

    const table = page.getByRole("table");
    await expect(table).toBeVisible();
    await expect(table.getByText("Cinema Quận 1").first()).toBeVisible();
    await expect(table.getByText("Cinema Thủ Đức").first()).toBeVisible();
    await expect(
      page.locator(
        '[data-testid="reports-recharts-container"] svg.recharts-surface',
      ),
    ).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await maybeCapture(page, "admin-1280.png");

    // Filter to Cinema Thủ Đức only
    await cinemaSelect.selectOption(CLUSTER_TD_ID);
    await page.getByRole("button", { name: /Áp dụng/i }).click();

    await expect(table.getByText("Cinema Quận 1")).toHaveCount(0);
    await expect(table.getByText("Cinema Thủ Đức").first()).toBeVisible();
    await expect(page.getByTestId("kpi-net-revenue-value")).toContainText(
      "250.000",
    );
    await expect(page.getByTestId("kpi-net-tickets-value")).toHaveText("3 vé");
    // Three booked seats over ten reporting seats plus the cancelled history seat.
    await expect(page.getByTestId("kpi-occupancy-value")).toHaveText("27,27%");

    // Switch grouping to daily view ("Theo ngày chiếu")
    await page.getByRole("tab", { name: "Cụm rạp & phim" }).press("End");
    await expect(
      page.getByRole("tab", { name: "Theo ngày chiếu" }),
    ).toBeFocused();
    await expect(
      page.getByRole("columnheader", { name: "Ngày chiếu" }),
    ).toBeVisible();

    // Sign out and verify Staff is blocked from /operations/reports
    await page
      .getByRole("button", { name: /Đăng xuất/i })
      .first()
      .click();
    await expect(page).toHaveURL(/\/sign-in/);

    await signInViaUi(page, {
      email: "staff.q1@cinema.local",
      password: DEMO_PASSWORD,
    });
    await expect(page).toHaveURL(/\/operations\/showtimes/);
    await page.goto("/operations/reports");
    await expect(page).toHaveURL(/\/forbidden/);
  });
});

test("Manager pages through real breakdown rows and returns to the first page", async ({
  page,
}) => {
  // The demo has three movie groups. Ask Core for one per page without adding fake rows.
  await page.route("**/api/v1/operations/reports?*", (route) => {
    const url = new URL(route.request().url());
    url.searchParams.set("pageSize", "1");
    return route.continue({ url: url.href });
  });
  await signInViaUi(page, {
    email: "manager.q1@cinema.local",
    password: DEMO_PASSWORD,
  });
  await page.getByRole("link", { name: "Báo cáo" }).click();
  // The showtimes table stays on screen while the reports page loads.
  await expect(page.getByTestId("kpi-net-revenue-value")).toBeVisible();
  const table = page.getByRole("table");
  await expect(table.getByText("Dòng Sông Ký Ức")).toBeVisible();
  await page.getByRole("button", { name: "Trang sau" }).click();
  await expect(page).toHaveURL(/page=2/);
  await expect(table.getByText("Biệt Đội Ánh Sáng")).toBeVisible();
  await page.getByRole("button", { name: "Trang trước" }).click();
  await expect(table.getByText("Dòng Sông Ký Ức")).toBeVisible();
});
