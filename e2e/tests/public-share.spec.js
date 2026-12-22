import { expect, test } from "@playwright/test";

const ACTIVE_MOVIE_ID = "cccc1111-1111-4111-8111-111111111111";
const ARCHIVED_MOVIE_ID = "cccc3333-3333-4333-8333-333333333333";
const BOOKABLE_SHOWTIME_ID = "92222222-2222-4222-8222-222222222222";
const MISSING_UUID = "ffffffff-ffff-4fff-8fff-ffffffffffff";

test.describe("Public SSR Sharing Pages & SCR-PUB-02 Share Integration (ARC-01, AD-09, Issue #62)", () => {
  test("SCR-PUB-02 copies concrete /share/movies/:id and /share/showtimes/:id URLs with Toast feedback", async ({
    page,
  }) => {
    await page.addInitScript(() => {
      /** @type {string[]} */
      const copied = [];
      /** @type {any} */ (window).__copiedShareUrls = copied;
      Object.defineProperty(navigator, "clipboard", {
        configurable: true,
        value: {
          /** @param {string} text */
          writeText: async (text) => {
            copied.push(text);
          },
        },
      });
    });

    await page.goto(`/movies/${ACTIVE_MOVIE_ID}`);
    await expect(
      page.getByRole("heading", { level: 1, name: "Dòng Sông Ký Ức" }),
    ).toBeVisible();

    await page.getByRole("button", { name: /chia sẻ phim/i }).click();
    await expect(page.getByRole("status")).toContainText(
      /đã sao chép liên kết chia sẻ phim/i,
    );

    const firstShowtimeShare = page
      .getByRole("button", { name: /chia sẻ suất chiếu/i })
      .first();
    await expect(firstShowtimeShare).toBeVisible();
    await firstShowtimeShare.click();
    await expect(page.getByRole("status")).toContainText(
      /đã sao chép liên kết chia sẻ suất chiếu/i,
    );

    /** @type {string[]} */
    const copiedUrls = await page.evaluate(
      () => /** @type {any} */ (window).__copiedShareUrls,
    );
    expect(copiedUrls[0]).toMatch(new RegExp(`/share/movies/${ACTIVE_MOVIE_ID}$`));
    expect(copiedUrls[1]).toMatch(/\/share\/showtimes\/[0-9a-f-]{36}$/i);
  });

  test("SSR /share/movies/:id and /share/showtimes/:id render complete content and Open Graph tags with JavaScript disabled", async ({
    browser,
    baseURL,
  }) => {
    const noJsContext = await browser.newContext({
      baseURL,
      javaScriptEnabled: false,
    });

    try {
      const page = await noJsContext.newPage();

      // 1. Movie sharing SSR page
      const movieRes = await page.goto(`/share/movies/${ACTIVE_MOVIE_ID}`);
      expect(movieRes?.status()).toBe(200);
      expect(movieRes?.headers()["content-type"]).toContain("text/html");
      expect(movieRes?.headers()["content-security-policy"]).toContain(
        "script-src 'none'",
      );

      await expect(page.locator("script")).toHaveCount(0);
      await expect(
        page.getByRole("heading", { level: 1, name: "Dòng Sông Ký Ức" }),
      ).toBeVisible();
      await expect(
        page.locator(`link[rel="canonical"][href$="/share/movies/${ACTIVE_MOVIE_ID}"]`),
      ).toHaveCount(1);
      await expect(page.locator('meta[property="og:title"]')).toHaveAttribute(
        "content",
        /Dòng Sông Ký Ức/,
      );
      await expect(page.locator('meta[property="og:url"]')).toHaveAttribute(
        "content",
        new RegExp(`/share/movies/${ACTIVE_MOVIE_ID}$`),
      );
      await expect(page.locator('meta[property="og:description"]')).toHaveAttribute(
        "content",
        /.+/,
      );
      await expect(
        page.locator(`a[href="/movies/${ACTIVE_MOVIE_ID}"]`),
      ).toBeVisible();

      // 2. Bookable showtime sharing SSR page
      const showtimeRes = await page.goto(
        `/share/showtimes/${BOOKABLE_SHOWTIME_ID}`,
      );
      expect(showtimeRes?.status()).toBe(200);
      expect(showtimeRes?.headers()["content-type"]).toContain("text/html");
      expect(showtimeRes?.headers()["content-security-policy"]).toContain(
        "script-src 'none'",
      );

      await expect(page.locator("script")).toHaveCount(0);
      await expect(
        page.getByRole("heading", { level: 1, name: "Dòng Sông Ký Ức" }),
      ).toBeVisible();
      await expect(
        page.locator(
          `link[rel="canonical"][href$="/share/showtimes/${BOOKABLE_SHOWTIME_ID}"]`,
        ),
      ).toHaveCount(1);
      await expect(page.locator('meta[property="og:url"]')).toHaveAttribute(
        "content",
        new RegExp(`/share/showtimes/${BOOKABLE_SHOWTIME_ID}$`),
      );
      await expect(
        page.locator(`a[href="/showtimes/${BOOKABLE_SHOWTIME_ID}/seats"]`),
      ).toBeVisible();
      await expect(
        page.locator(`a[href="/movies/${ACTIVE_MOVIE_ID}"]`),
      ).toBeVisible();

      // 3. 404 HTML for archived movie, malformed ID, and missing UUID
      for (const path of [
        `/share/movies/${ARCHIVED_MOVIE_ID}`,
        "/share/movies/not-a-uuid",
        `/share/showtimes/${MISSING_UUID}`,
      ]) {
        const res = await page.goto(path);
        expect(res?.status(), `Expected 404 HTML for ${path}`).toBe(404);
        expect(res?.headers()["content-type"]).toContain("text/html");
        await expect(page.locator("script")).toHaveCount(0);
        await expect(
          page.getByRole("heading", {
            level: 1,
            name: /không tìm thấy nội dung chia sẻ/i,
          }),
        ).toBeVisible();
      }
    } finally {
      await noJsContext.close();
    }
  });

  test("deep links from both SSR sharing pages navigate cleanly into the React CSR application", async ({
    page,
  }) => {
    await page.goto(`/share/movies/${ACTIVE_MOVIE_ID}`);
    await page.getByRole("link", { name: /xem chi tiết & lịch chiếu/i }).click();
    await expect(page).toHaveURL(new RegExp(`/movies/${ACTIVE_MOVIE_ID}$`));
    await expect(
      page.getByRole("heading", { level: 1, name: "Dòng Sông Ký Ức" }),
    ).toBeVisible();

    await page.goto(`/share/showtimes/${BOOKABLE_SHOWTIME_ID}`);
    await page.getByRole("link", { name: /chọn ghế & đặt vé/i }).click();
    await expect(page).toHaveURL(
      new RegExp(`/showtimes/${BOOKABLE_SHOWTIME_ID}/seats$`),
    );
    await expect(
      page.getByRole("heading", { level: 1 }),
    ).toBeVisible();
  });
});
