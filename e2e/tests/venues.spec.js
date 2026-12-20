import { expect, test } from "@playwright/test";
import {
  DEMO_PASSWORD,
  expectNoHorizontalOverflow,
  signInViaUi,
} from "./helpers/auth-ui.js";

test("Manager cannot open a venue editor", async ({ page }) => {
  await signInViaUi(page, {
    email: "manager.q1@cinema.local",
    password: DEMO_PASSWORD,
  });
  await expect(page).toHaveURL(/operations\/showtimes/);
  await page.goto("/admin/cinemas/new");
  await expect(page).toHaveURL(/\/forbidden/);
});

for (const width of [1280, 768]) {
  test("UC-16 venue journey " + width, async ({ page }) => {
    await page.setViewportSize({ width, height: 1024 });
    await signInViaUi(page, {
      email: "admin@cinema.local",
      password: DEMO_PASSWORD,
    });
    const name = "Cinema " + width + " " + Date.now();
    const link = (text) => page.getByRole("link", { name: text, exact: true });
    const button = (text) =>
      page.getByRole("button", { name: text, exact: true });
    await expect(page).toHaveURL(/admin\/cinemas$/);
    await link("+ Tạo cụm rạp").press("Enter");
    await button("Lưu cụm rạp").click();
    await expect(page.getByLabel(/Tên cụm rạp/)).toBeFocused();
    await page.getByLabel(/Tên cụm rạp/).fill(name);
    await page.getByLabel(/Địa điểm/).fill("Hà Nội");
    await expectNoHorizontalOverflow(page);
    await button("Lưu cụm rạp").press("Enter");
    const search = page.getByLabel("Tìm kiếm cụm rạp");
    await search.fill(name);
    await search.press("Enter");
    await expect(page).toHaveURL(/q=/);
    await expect(link("Sửa")).toHaveCount(1);
    await link("Sửa").click();
    await page.getByLabel(/Địa điểm/).fill("Quận 1");
    await button("Lưu cụm rạp").click();
    await expect(page.getByRole("cell", { name: "Quận 1" })).toBeVisible();
    await link("Phòng chiếu").click();
    await link("+ Tạo phòng").click();
    await page.getByLabel(/Tên phòng chiếu/).fill("Phòng 01");
    await page.goBack();
    await button("Ở lại").click();
    await expect(page.getByLabel(/Tên phòng chiếu/)).toHaveValue("Phòng 01");
    await page.goBack();
    await button("Bỏ thay đổi").click();
    await link("+ Tạo phòng").click();
    await page.getByLabel(/Tên phòng chiếu/).fill("Phòng 01");
    await button("Lưu phòng chiếu").click();
    await expect(link("Sơ đồ ghế")).toHaveAttribute(
      "href",
      /^\/admin\/rooms\/[\w-]+\/seat-map$/,
    );
    await expectNoHorizontalOverflow(page);
    await link("Sửa").click();
    await page.getByLabel(/Tên phòng chiếu/).fill("Phòng 02");
    await button("Lưu phòng chiếu").click();
    await expect(page.getByRole("cell", { name: "Phòng 02" })).toBeVisible();
    await link("← Quay lại cụm rạp").click();
    await expect(search).toHaveValue(name);
    await expectNoHorizontalOverflow(page);
  });
}

// #36 supplies isolated fixtures keyed by reference state, each with clusterId and roomId.
const fixtures = JSON.parse(process.env.VENUE_SHOWTIME_FIXTURES ?? "{}");
for (const state of ["free", "draft", "on_sale", "started"]) {
  for (const kind of ["cluster", "room"]) {
    test("BR-106 " + kind + " " + state, async ({ page }) => {
      test.skip(!fixtures[state], "Requires #36 showtime fixtures");
      const { clusterId, roomId } = fixtures[state];
      await signInViaUi(page, {
        email: "admin@cinema.local",
        password: DEMO_PASSWORD,
      });
      await expect(page).toHaveURL(/admin\/cinemas$/);
      const root = "/admin/cinemas/" + clusterId;
      const child = root + "/rooms/" + roomId + "/edit";
      const target = kind === "room" ? child : root + "/edit";
      const action = (name) => page.getByRole("button", { name, exact: true });
      await page.goto(target);
      await action("Lưu trữ").click();
      const response = page.waitForResponse(
        (res) => res.request().method() === "PATCH",
      );
      await action("Xác nhận").click();
      const result = await response;
      if (state === "on_sale" || state === "started") {
        expect(result.status()).toBe(409);
        expect((await result.json()).code).toBe("CATALOG_IN_USE");
        await expect(page.getByRole("alert")).toContainText("suất chiếu");
      } else {
        expect(result.status()).toBe(200);
        await page.goto(child);
        await expect(page.getByText("Chưa thể xếp lịch")).toBeVisible();
        if (kind === "cluster") await expect(action("Lưu trữ")).toBeVisible();
        await page.goto(target);
        await action("Khôi phục").click();
        await action("Xác nhận").click();
        await expect(action("Lưu trữ")).toBeVisible();
      }
      await page.reload();
      await expect(action("Lưu trữ")).toBeVisible();
    });
  }
}
