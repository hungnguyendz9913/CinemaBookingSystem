import { expect, test } from "@playwright/test";
import {
  DEMO_PASSWORD,
  expectNoHorizontalOverflow,
  signInViaUi,
} from "./helpers/auth-ui.js";
import {
  adminFixtureHeaders,
  publishSchedulingRoom,
} from "./helpers/showtime-fixtures.js";

test("Manager schedules and opens sales and Staff sees the same showtime read-only", async ({
  page,
  browser,
  baseURL,
  request,
}) => {
  const headers = await adminFixtureHeaders(request, new URL(baseURL).origin);
  const cinemas = await request.get(
    "/api/v1/admin/cinema-clusters?q=Cinema%20Qu%E1%BA%ADn%201",
    { headers },
  );
  expect(cinemas.ok()).toBe(true);
  const { items } = await cinemas.json();
  const cinema = items.find(({ name }) => name === "Cinema Quận 1");
  expect(cinema).toBeDefined();

  const publishedRoom = await publishSchedulingRoom(request, headers, cinema.id);
  await signInViaUi(page, {
    email: "manager.q1@cinema.local",
    password: DEMO_PASSWORD,
  });
  const create = page.getByRole("link", { name: /tạo suất chiếu mới/i });
  await create.click();

  const format = page.getByLabel("Định dạng chiếu");
  const breadcrumb = page
    .getByRole("main")
    .getByRole("link", { name: "Suất chiếu", exact: true });
  const leaveDialog = page.getByRole("dialog", { name: /thay đổi chưa lưu/i });
  await format.selectOption("3d");
  await breadcrumb.click();
  await expect(leaveDialog).toBeVisible();
  await expect(leaveDialog.getByRole("button", { name: "Ở lại" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(leaveDialog).toHaveCount(0);
  await expect(breadcrumb).toBeFocused();
  await expect(format).toHaveValue("3d");
  await breadcrumb.click();
  await leaveDialog.getByRole("button", { name: "Bỏ thay đổi" }).click();
  await create.click();
  await expect(format).toHaveValue("2d");

  const movie = page.getByLabel("Phim", { exact: true });
  const room = page.getByLabel("Phòng chiếu", { exact: true });
  await expect(movie.locator("option").nth(1)).toBeAttached();
  await expect(
    room.getByRole("option", { name: publishedRoom.name }),
  ).toBeAttached();
  await movie.selectOption({ index: 1 });
  await room.selectOption(publishedRoom.id);
  const localStart = new Date(
    Date.now() + 30 * 24 * 60 * 60 * 1000 + 7 * 60 * 60 * 1000,
  )
    .toISOString()
    .slice(0, 16);
  await page.getByLabel(/ngày và giờ bắt đầu/i).fill(localStart);
  await expectNoHorizontalOverflow(page);
  await page.getByRole("button", { name: /lưu suất chiếu/i }).click();
  await expect(page.getByText("Bản nháp", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Mở bán", exact: true }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Xác nhận" })
    .click();
  await expect(page.getByText("Đang mở bán", { exact: true })).toBeVisible();
  const detailPath = new URL(page.url()).pathname;

  const staffPage = await browser.newPage({
    baseURL,
    viewport: { width: 768, height: 940 },
  });
  try {
    await signInViaUi(staffPage, {
      email: "staff.q1@cinema.local",
      password: DEMO_PASSWORD,
      query: "?returnTo=" + encodeURIComponent(detailPath),
    });
    await expect(
      staffPage.getByText("Đang mở bán", { exact: true }),
    ).toBeVisible();
    await expect(
      staffPage.getByRole("link", { name: /chỉnh sửa/i }),
    ).toHaveCount(0);
    await expect(
      staffPage.getByRole("heading", { name: /chuyển trạng thái/i }),
    ).toHaveCount(0);
    await expect(
      staffPage.getByRole("link", { name: /danh sách khán giả/i }),
    ).toBeVisible();
    await expectNoHorizontalOverflow(staffPage);
  } finally {
    await staffPage.close();
  }
});
