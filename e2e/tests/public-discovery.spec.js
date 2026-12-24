import { expect, test } from "@playwright/test";
import {
  DEMO_PASSWORD,
  expectNoHorizontalOverflow,
  signInViaUi,
} from "./helpers/auth-ui.js";

const ACTIVE_MOVIE_1_ID = "cccc1111-1111-4111-8111-111111111111";
const ARCHIVED_MOVIE_ID = "cccc3333-3333-4333-8333-333333333333";
const CLUSTER_Q1_ID = "11111111-1111-4111-8111-111111111111";
const BOOKABLE_SHOWTIME_ID = "92222222-2222-4222-8222-222222222222";

function ictDateOffset(daysFromToday) {
  const shifted = new Date(
    Date.now() + 7 * 60 * 60 * 1000 + daysFromToday * 24 * 60 * 60 * 1000,
  );
  return shifted.toISOString().slice(0, 10);
}

test.describe("Public Movie & Showtime Discovery E2E (UC-06, SCR-PUB-01, SCR-PUB-02)", () => {
  test("Guest browses, uses autocomplete, combines filters + sort, checks 404/CHECKOUT-07/SCR-BKG-01, preserves Back filters, and passes 360/768/1280px layouts", async ({
    page,
  }) => {
    const todayDate = ictDateOffset(0);
    const yesterdayDateLabel = ictDateOffset(-1).split("-").reverse().join("/");
    const tomorrowDate = ictDateOffset(1);

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/");

    await expect(
      page.getByRole("heading", { level: 1, name: /khám phá phim và suất chiếu/i }),
    ).toBeVisible();
    await expect(page.getByText("Dòng Sông Ký Ức")).toBeVisible();
    await expect(page.getByText("Biệt Đội Ánh Sáng")).toBeVisible();
    await expect(page.getByText("Phim Lưu Trữ Mùa Cũ")).toHaveCount(0);
    await expectNoHorizontalOverflow(page);

    // Pagination across seeded active catalog (15 active movies -> 2 pages at pageSize=12)
    await page.getByRole("button", { name: /trang sau/i }).click();
    await expect(page).toHaveURL(/page=2/);
    await expect(page.getByText("Cuộc Đua Xuyên Đêm")).toBeVisible();
    await page.getByRole("button", { name: /trang trước/i }).click();
    await expect(page).toHaveURL(/\/(\?page=1)?$/);

    // Autocomplete >= 2 unaccented chars + keyboard Escape + selecting suggestion navigates to SCR-PUB-02
    const combobox = page.getByRole("combobox", {
      name: /tìm phim hoặc rạp chiếu/i,
    });
    await combobox.fill("Dong Song");
    const listbox = page.getByRole("listbox", {
      name: /gợi ý phim/i,
    });
    await expect(listbox).toBeVisible();
    await expect(listbox.getByText(/Dòng Sông Ký Ức/).first()).toBeVisible();
    await combobox.press("Escape");
    await expect(listbox).toHaveCount(0);

    await combobox.fill("Quận 1");
    await expect(listbox).toBeVisible();
    await listbox.getByRole("option", { name: /Dòng Sông Ký Ức/i }).first().click();
    await expect(page).toHaveURL(new RegExp(`/movies/${ACTIVE_MOVIE_1_ID}$`));
    await page.getByRole("link", { name: /quay lại danh sách/i }).click();
    await expect(page).toHaveURL(/\/$/);
    await combobox.fill("");

    // Combined showtime filters + sort switch on desktop
    await expect(page.getByLabel(/^ngày$/i)).toHaveAttribute("min", todayDate);
    await page.getByLabel(/^rạp$/i).selectOption(CLUSTER_Q1_ID);
    await page.getByLabel(/^ngày$/i).fill(tomorrowDate);
    await page.getByLabel(/^định dạng$/i).selectOption("imax");
    await page.getByLabel(/^khung giờ$/i).selectOption("evening");
    await page.getByLabel(/^sắp xếp$/i).selectOption("title");

    await expect(page).toHaveURL(/format=imax/);
    await expect(page).toHaveURL(/timeSlot=evening/);
    await expect(page).toHaveURL(/sort=title/);
    await expect(page.getByText("Dòng Sông Ký Ức")).toBeVisible();
    await expect(page.getByText("Biệt Đội Ánh Sáng")).toHaveCount(0);

    // Open movie detail from filtered list: carries showtime filters (page 1) and Back preserves full SCR-PUB-01 state
    const firstScheduleRequestPromise = page.waitForRequest((req) => {
      if (req.method() !== "GET") return false;
      const reqUrl = new URL(req.url());
      return (
        reqUrl.pathname === "/api/v1/showtimes" &&
        reqUrl.searchParams.get("movieId") === ACTIVE_MOVIE_1_ID
      );
    });
    await page.getByRole("link", { name: /xem chi tiết/i }).first().click();
    const expectedDetailSearch = new RegExp(
      `/movies/${ACTIVE_MOVIE_1_ID}\\?cinemaClusterId=${CLUSTER_Q1_ID}&date=${tomorrowDate}&format=imax&timeSlot=evening$`,
    );
    await expect(page).toHaveURL(expectedDetailSearch);
    const firstScheduleRequest = await firstScheduleRequestPromise;
    const firstScheduleUrl = new URL(firstScheduleRequest.url());
    expect(firstScheduleUrl.searchParams.get("page")).toBe("1");
    expect(firstScheduleUrl.searchParams.get("cinemaClusterId")).toBe(CLUSTER_Q1_ID);
    expect(firstScheduleUrl.searchParams.get("date")).toBe(tomorrowDate);
    expect(firstScheduleUrl.searchParams.get("format")).toBe("imax");
    expect(firstScheduleUrl.searchParams.get("timeSlot")).toBe("evening");
    await expect(
      page.getByRole("heading", { level: 1, name: "Dòng Sông Ký Ức" }),
    ).toBeVisible();
    await expect(page.getByText(/112 phút/)).toBeVisible();
    await expect(page.getByLabel(/^rạp$/i)).toHaveValue(CLUSTER_Q1_ID);
    await expect(page.getByLabel(/^ngày$/i)).toHaveValue(tomorrowDate);
    await expect(page.getByLabel(/^định dạng$/i)).toHaveValue("imax");
    await expect(page.getByLabel(/^khung giờ$/i)).toHaveValue("evening");

    // Long movie description expands via Xem thêm and collapses via Thu gọn
    const expandBtn = page.getByRole("button", { name: /xem thêm/i });
    await expect(expandBtn).toBeVisible();
    await expandBtn.click();
    const collapseBtn = page.getByRole("button", { name: /thu gọn/i });
    await expect(collapseBtn).toBeVisible();
    await collapseBtn.click();
    await expect(page.getByRole("button", { name: /xem thêm/i })).toBeVisible();

    // Changing showtime filter and reloading SCR-PUB-02 still preserves original SCR-PUB-01 state on Back
    await page.getByLabel(/^định dạng$/i).selectOption("2d");
    await expect(page).toHaveURL(/format=2d/);
    await page.reload();
    await page.getByRole("link", { name: /quay lại danh sách/i }).click();
    await expect(page).toHaveURL(new RegExp(`cinemaClusterId=${CLUSTER_Q1_ID}`));
    await expect(page).toHaveURL(new RegExp(`date=${tomorrowDate}`));
    await expect(page).toHaveURL(/format=imax/);
    await expect(page).toHaveURL(/timeSlot=evening/);
    await expect(page).toHaveURL(/sort=title/);

    // Clear filters -> visit Movie 1 detail to check disabled CHECKOUT-07 + bookable SCR-BKG-01
    await page.getByRole("button", { name: /xóa bộ lọc/i }).click();
    await page.goto(`/movies/${ACTIVE_MOVIE_1_ID}`);
    await expect(
      page.getByRole("heading", { level: 1, name: "Dòng Sông Ký Ức" }),
    ).toBeVisible();
    await expect(page.getByLabel(/^ngày$/i)).toHaveAttribute("min", todayDate);
    await expect(
      page.getByRole("heading", { level: 3, name: yesterdayDateLabel }),
    ).toHaveCount(0);

    const disabledShowtime = page
      .getByRole("button", { name: /ngừng mở bán/i })
      .first();
    await expect(disabledShowtime).toBeDisabled();

    // Showtime schedule pagination on SCR-PUB-02 (25 public showtimes -> 2 pages at pageSize=20)
    await page.getByRole("button", { name: /trang sau/i }).click();
    await expect(page).toHaveURL(/page=2/);
    await page.getByRole("button", { name: /trang trước/i }).click();
    await expect(page).toHaveURL(new RegExp(`/movies/${ACTIVE_MOVIE_1_ID}(\\?page=1)?$`));

    const bookableLink = page.locator(
      `a[href="/showtimes/${BOOKABLE_SHOWTIME_ID}/seats"]`,
    );
    await expect(bookableLink).toBeVisible();
    await bookableLink.click();

    await expect(page).toHaveURL(
      new RegExp(`/showtimes/${BOOKABLE_SHOWTIME_ID}/seats$`),
    );
    await expect(
      page.getByRole("heading", { level: 1, name: "Dòng Sông Ký Ức" }),
    ).toBeVisible();
    await expect(
      page.getByRole("heading", { level: 2, name: /ghế đã chọn/i }),
    ).toBeVisible();

    // Archived movie returns COMMON-12 404 state
    await page.goto(`/movies/${ARCHIVED_MOVIE_ID}`);
    await expect(page.getByText(/không tìm thấy nội dung/i)).toBeVisible();
    await expect(
      page.getByRole("link", { name: /về trang chủ/i }),
    ).toBeVisible();

    // Responsive check at 768px and 360px (with Mobile Filter Sheet)
    await page.setViewportSize({ width: 768, height: 900 });
    await page.goto("/");
    await expect(page.getByText("Dòng Sông Ký Ức")).toBeVisible();
    await expectNoHorizontalOverflow(page);

    await page.setViewportSize({ width: 360, height: 800 });
    await expectNoHorizontalOverflow(page);
    await page.getByRole("button", { name: /^bộ lọc/i }).click();
    const filterSheet = page.getByRole("dialog", {
      name: /bộ lọc suất chiếu/i,
    });
    await expect(filterSheet).toBeVisible();
    await expect(filterSheet.getByLabel(/^ngày$/i)).toHaveAttribute(
      "min",
      todayDate,
    );
    await filterSheet.getByRole("button", { name: /áp dụng/i }).click();
    await expect(filterSheet).toHaveCount(0);

    await page.goto(`/movies/${ACTIVE_MOVIE_1_ID}`);
    await expect(
      page.getByRole("heading", { level: 1, name: "Dòng Sông Ký Ức" }),
    ).toBeVisible();
    await expectNoHorizontalOverflow(page);
  });

  test("Customer navigates to seat selection while Staff sees read-only view without booking CTAs", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });

    // Customer flow
    await signInViaUi(page, {
      email: "customer@cinema.local",
      password: DEMO_PASSWORD,
    });
    await expect(page).toHaveURL(/\/$/);
    const customerSeatLink = page
      .locator(`a[href="/showtimes/${BOOKABLE_SHOWTIME_ID}/seats"]`)
      .first();
    await expect(customerSeatLink).toBeVisible();
    await customerSeatLink.click();
    await expect(page).toHaveURL(
      new RegExp(`/showtimes/${BOOKABLE_SHOWTIME_ID}/seats$`),
    );
    await expect(
      page.getByRole("heading", { level: 1, name: "Dòng Sông Ký Ức" }),
    ).toBeVisible();
    await expect(
      page.getByRole("heading", { level: 2, name: /ghế đã chọn/i }),
    ).toBeVisible();

    // Sign out -> Staff flow
    await page.getByRole("button", { name: /đăng xuất/i }).click();
    await expect(page).toHaveURL(/\/$/);
    await signInViaUi(page, {
      email: "staff.q1@cinema.local",
      password: DEMO_PASSWORD,
    });
    await expect(page).toHaveURL(/\/operations\/showtimes$/);

    await page.goto("/");
    await expect(page.getByText(/chỉ xem công khai/i)).toBeVisible();
    await expect(
      page.locator('a[href^="/showtimes/"][href$="/seats"]'),
    ).toHaveCount(0);

    await page.goto(`/movies/${ACTIVE_MOVIE_1_ID}`);
    await expect(page.getByText(/chỉ xem công khai/i)).toBeVisible();
    await expect(
      page.locator('a[href^="/showtimes/"][href$="/seats"]'),
    ).toHaveCount(0);

    // Direct entry to seat selection blocked for Staff
    await page.goto(`/showtimes/${BOOKABLE_SHOWTIME_ID}/seats`);
    await expect(page).toHaveURL(/\/forbidden$/);
  });
});
