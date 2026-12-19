import { test, expect } from "@playwright/test";
import {
  signInViaUi,
  DEMO_PASSWORD,
  expectNoHorizontalOverflow,
} from "./helpers/auth-ui.js";
test("guest seat-map deep link requests sign-in", async ({ page }) => {
  await page.goto("/admin/rooms/00000000-0000-4000-8000-000000000002/seat-map");
  await expect(page).toHaveURL(/sign-in/);
});
test("publish, revise and reject stale seat maps at both widths", async ({
  page,
  browser,
}) => {
  const admin = { email: "admin@cinema.local", password: DEMO_PASSWORD };
  await signInViaUi(page, admin);
  await expect(page).toHaveURL(/admin\/cinemas$/);
  const cinemasUrl = page.url();
  const other = await browser.newContext({
    baseURL: new URL(cinemasUrl).origin,
  });
  try {
    const peer = await other.newPage();
    await signInViaUi(peer, admin);
    await expect(peer).toHaveURL(cinemasUrl);
    await page
      .getByRole("link", { name: "Phòng chiếu", exact: true })
      .first()
      .click();
    await page.getByText("+ Tạo phòng").click();
    const room = "Map " + Date.now();
    await page.getByLabel(/Tên phòng chiếu/).fill(room);
    await page.getByText("Lưu phòng chiếu").click();
    const editorLink = page
      .getByRole("row")
      .filter({ hasText: room })
      .getByRole("link", { name: "Sơ đồ ghế", exact: true });
    const url = new URL(await editorLink.getAttribute("href"), page.url()).href;
    await editorLink.click();
    await expect(page).toHaveURL(url);
    const action = (p, name) => p.getByRole("button", { name, exact: true });
    await action(page, "Thêm hàng").press("Enter");
    for (const width of [768, 1280]) {
      await test.step(`${width} px keyboard interaction`, async () => {
        await page.setViewportSize({ width, height: 1024 });
        await action(page, "A1").focus();
        await page.keyboard.press("ArrowRight");
        await page.keyboard.press("Space");
        await expect(action(page, "A2")).toHaveAttribute(
          "aria-pressed",
          "true",
        );
        await expectNoHorizontalOverflow(page);
      });
    }
    await page.goBack();
    await action(page, "Ở lại").click();
    await expect(page).toHaveURL(url);
    async function save(p, expectedStatus = 201) {
      await action(p, "Lưu sơ đồ ghế").click();
      const [response] = await Promise.all([
        p.waitForResponse(
          (response) =>
            response.url().endsWith("/seat-map/versions") &&
            response.request().method() === "POST",
          { timeout: 8000 },
        ),
        action(p, "Xác nhận").click(),
      ]);
      if (response.status() !== expectedStatus) {
        const body = await response.json();
        expect(response.status(), JSON.stringify(body)).toBe(expectedStatus);
      }
    }
    await save(page);
    await expect(page.getByText("Đã lưu phiên bản 1.")).toBeVisible();
    await expect(page.locator(".seat-editor")).toHaveAttribute(
      "aria-busy",
      "false",
    );
    await expect(action(page, "Lưu sơ đồ ghế")).toBeDisabled();
    await page.reload();
    await expect(page).toHaveURL(url);
    await expect(action(page, "A1")).toBeVisible();
    await peer.goto(url);
    await action(peer, "A1").click();
    await peer.getByLabel("VIP", { exact: true }).check();
    await action(page, "A1").click();
    await page.getByLabel("VIP", { exact: true }).check();
    await save(page);
    await expect(page.getByRole("status")).toContainText("Đã lưu");
    await save(peer, 409);
    await expect(peer.getByRole("alert")).toContainText("phiên bản");
    await peer.getByRole("link", { name: /Quay lại phòng chiếu/ }).click();
    await action(peer, "Rời trang").click();
    await expect(peer).toHaveURL(/\/admin\/cinemas\/[^/]+\/rooms/);
    await page.getByRole("link", { name: /Quay lại phòng chiếu/ }).click();
    await expect(page.getByRole("row").filter({ hasText: room })).toContainText(
      "Đã cấu hình",
    );
  } finally {
    await other.close();
  }
});
