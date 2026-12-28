import { expect, test } from "@playwright/test";
import { expectNoHorizontalOverflow } from "./helpers/auth-ui.js";

const clusterId = "00000000-0000-4000-8000-000000000071";
const showtimeId = "00000000-0000-4000-8000-000000000072";
const movieTitle = "Chuyến phiêu lưu qua thung lũng và những thành phố bên kia đại dương";
const cinemaName = "Cụm rạp trung tâm thương mại quảng trường phía Tây thành phố";
const screening = {
  id: showtimeId,
  movie: { title: movieTitle },
  cinema: { name: cinemaName },
  scheduledStart: "2026-12-31T13:00:00Z",
};

for (const role of ["manager", "admin"]) {
  for (const width of [360, 768, 1280]) {
    test(`${role} booking filters fit at ${width}px and keep the action aligned`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 900 });
      const searches = [];
      await page.route("**/api/v1/auth/refresh", (route) => route.fulfill({
        json: {
          accessToken: "layout-test-token",
          expiresInSeconds: 600,
          user: {
            id: clusterId,
            role,
            cinemaClusterId: role === "manager" ? clusterId : null,
            fullName: "Demo operator",
            email: "booking-layout@example.test",
          },
        },
      }));
      await page.route("**/api/v1/operations/bookings/search", (route) => {
        const search = route.request().postDataJSON();
        searches.push(search);
        return route.fulfill({ json: { items: [], page: search.page, pageSize: 20, totalItems: 0 } });
      });
      await page.route("**/api/v1/operations/showtimes?*", (route) => {
        const page = Number(new URL(route.request().url()).searchParams.get("page"));
        const option = page === 1 ? screening : { ...screening, id: clusterId };
        return route.fulfill({ json: { items: [option], page, pageSize: 1, totalItems: 2 } });
      });
      await page.route("**/api/v1/admin/cinema-clusters?*", (route) => route.fulfill({
        json: { items: [{ id: clusterId, name: cinemaName }], page: 1, pageSize: 100, totalItems: 1 },
      }));

      await page.goto("/operations/bookings");
      const submit = page.getByRole("button", { name: "Lọc đặt chỗ" });
      const form = page.locator("form").filter({ has: submit });
      const code = form.getByLabel("Mã đặt chỗ");
      const cinema = form.getByLabel("Cụm rạp");
      const showtime = form.getByLabel("Suất chiếu");
      const status = form.getByLabel("Trạng thái đơn");
      const more = form.getByRole("button", { name: "Tải thêm suất chiếu" });
      await expect(more).toBeVisible();
      await expect(cinema).toHaveCount(role === "admin" ? 1 : 0);
      await expect(showtime.locator("option").nth(1)).toContainText(movieTitle);
      await expectNoHorizontalOverflow(page);

      const controls = [code, ...(role === "admin" ? [cinema] : []), showtime, status];
      const checkAlignment = async () => {
        const actionBox = await submit.boundingBox();
        expect(actionBox).not.toBeNull();
        for (const field of controls) {
          const box = await field.boundingBox();
          expect(box).not.toBeNull();
          expect(Math.abs(box.y - actionBox.y)).toBeLessThanOrEqual(1);
          expect(Math.abs((box.y + box.height) - (actionBox.y + actionBox.height))).toBeLessThanOrEqual(1);
        }
      };

      if (process.env.BOOKING_FILTER_SCREENSHOTS) {
        await form.screenshot({ path: testInfo.outputPath("booking-filter.png") });
      }
      if (width === 1280) await checkAlignment();

      await code.fill("invalid!");
      await code.press("Enter");
      const error = form.getByRole("alert");
      await expect(error).toContainText("Nhập mã");
      await expect(code).toHaveAccessibleDescription(/Nhập mã/);
      expect(searches.some(({ bookingCode }) => bookingCode === "invalid!")).toBe(false);
      await expectNoHorizontalOverflow(page);
      if (width === 1280) await checkAlignment();

      await more.click();
      await expect(showtime.locator("option")).toHaveCount(3);
      await expect(more).toHaveCount(0);
      if (width === 1280) await checkAlignment();

      if (role === "admin") await cinema.selectOption(clusterId);
      await showtime.selectOption(showtimeId);
      await status.selectOption("confirmed");
      await expectNoHorizontalOverflow(page);
      await status.press("Tab");
      await expect(submit).toBeFocused();
      await code.fill("BK-KEYBOARD");
      await code.press("Enter");
      const filters = { page: 1, showtimeId, status: "confirmed", ...(role === "admin" && { cinemaClusterId: clusterId }) };
      await expect.poll(() => searches).toContainEqual({ ...filters, bookingCode: "BK-KEYBOARD" });

      await code.fill("BK-POINTER");
      await submit.click();
      await expect.poll(() => searches).toContainEqual({ ...filters, bookingCode: "BK-POINTER" });
      await expect(error).toHaveCount(0);
    });
  }
}
