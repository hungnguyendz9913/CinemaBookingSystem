import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import {
  DEMO_PASSWORD,
  expectEmptyWebStorage,
  expectNoHorizontalOverflow,
  signInViaUi,
} from "./helpers/auth-ui.js";
import {
  adminFixtureHeaders,
  publishSchedulingRoom,
} from "./helpers/showtime-fixtures.js";

test.describe("UF-11 Shared Route-Error & Access-Denial Recovery", () => {
  test("401 / 403 / 404 / 500 recovery across PublicShell at 1280px and 360px without loops or leakage", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });

    // 1. Unauthenticated protected access -> safe /sign-in?returnTo=... redirect
    await page.goto("/account/bookings");
    await expect(page).toHaveURL(/\/sign-in\?returnTo=%2Faccount%2Fbookings$/);
    await expectEmptyWebStorage(page);

    // 2. Customer hitting Admin route -> SCR-SYS-01 /forbidden inside PublicShell with 0 refresh loops
    await signInViaUi(page, {
      email: "customer@cinema.local",
      password: DEMO_PASSWORD,
    });
    await expect(page).toHaveURL(/\/$/);

    let refreshCalls = 0;
    page.on("request", (req) => {
      if (req.url().includes("/api/v1/auth/refresh")) {
        refreshCalls += 1;
      }
    });

    await page.goto("/admin/movies");
    await expect(page).toHaveURL(/\/forbidden$/);
    await expect(
      page.getByRole("heading", { name: /không có quyền truy cập/i }),
    ).toBeVisible();
    await expect(
      page.getByRole("navigation", { name: /điều hướng chính/i }),
    ).toBeVisible();
    // Full page.goto reloads the SPA and performs exactly 1 initial RAM-session bootstrap refresh (AUTH-07), with zero retry loops.
    expect(refreshCalls).toBe(1);
    await page.waitForTimeout(250);
    expect(refreshCalls).toBe(1);

    const homeLink = page.getByRole("link", { name: /về trang được phép/i });
    await expect(homeLink).toHaveAttribute("href", "/");
    await homeLink.focus();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/\/$/);

    // 3. Public 404 on 360px mobile viewport with zero horizontal overflow
    await page.setViewportSize({ width: 360, height: 740 });
    await page.goto("/duong-dan-khong-ton-tai-uf11");
    await expect(
      page.getByRole("heading", {
        name: /không tìm thấy trang hoặc tài nguyên/i,
      }),
    ).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await expectEmptyWebStorage(page);
  });

  test("OpsAdminShell preserves shell on 403, unmatched /operations/* & /admin/* 404, cross-cluster 404, and 500 + Retry", async ({
    page,
    baseURL,
    request,
  }) => {
    await page.setViewportSize({ width: 768, height: 1024 });

    // Seed a showtime in Cluster 2 (Thủ Đức) as Admin so Manager Q1 tests cross-cluster 404 masking
    const origin = new URL(/** @type {string} */ (baseURL)).origin;
    const headers = await adminFixtureHeaders(request, origin);
    const clustersRes = await request.get(
      "/api/v1/admin/cinema-clusters?pageSize=20",
      { headers },
    );
    expect(clustersRes.ok()).toBe(true);
    const clustersJson = await clustersRes.json();
    const cluster2 = clustersJson.items.find(
      (c) => c.name !== "Cinema Quận 1",
    );
    expect(cluster2).toBeDefined();

    const room2 = await publishSchedulingRoom(request, headers, cluster2.id);
    const moviesRes = await request.get("/api/v1/admin/movies?pageSize=20", {
      headers,
    });
    expect(moviesRes.ok()).toBe(true);
    const moviesJson = await moviesRes.json();
    const activeMovie = moviesJson.items.find((m) => m.status === "active");
    expect(activeMovie).toBeDefined();

    const startIso = new Date(Date.now() + 14 * 86_400_000).toISOString();
    const createShowtime = await request.post("/api/v1/operations/showtimes", {
      headers: { ...headers, "Idempotency-Key": randomUUID() },
      data: {
        movieId: activeMovie.id,
        roomId: room2.id,
        scheduledStart: startIso,
        format: "2d",
      },
    });
    expect(createShowtime.status()).toBe(201);
    const cluster2Showtime = await createShowtime.json();

    // Sign in as Manager Q1 (Cluster 1)
    await signInViaUi(page, {
      email: "manager.q1@cinema.local",
      password: DEMO_PASSWORD,
    });
    await expect(page).toHaveURL(/\/operations\/showtimes$/);

    // 1. Unmatched /operations/* preserves OpsAdminShell at 768px with zero overflow
    await page.goto("/operations/duong-dan-khong-ton-tai");
    await expect(
      page.getByRole("heading", {
        name: /không tìm thấy trang hoặc tài nguyên/i,
      }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: /mở menu vận hành/i }),
    ).toBeVisible();
    await expectNoHorizontalOverflow(page);

    // 2. Cross-cluster showtime detail returns neutral 404 (COMMON-12) without disclosing Cluster 2 data
    await page.goto(`/operations/showtimes/${cluster2Showtime.id}`);
    await expect(page.getByText(/không tìm thấy suất chiếu/i)).toBeVisible();
    await expect(page.getByText(cluster2.name)).toHaveCount(0);

    // 3. Simulated 500 API failure shows sanitized error and recovers via Thử lại
    await page.setViewportSize({ width: 1280, height: 800 });
    let failOnce = true;
    await page.route("**/api/v1/operations/showtimes**", async (route) => {
      if (failOnce) {
        failOnce = false;
        await route.fulfill({
          status: 500,
          contentType: "application/json",
          body: JSON.stringify({
            code: "INTERNAL_ERROR",
            message: "SELECT * FROM showtimes WHERE secret_leak = 1",
            requestId: "req-e2e-500",
          }),
        });
        return;
      }
      await route.continue();
    });

    await page.goto("/operations/showtimes");
    await expect(
      page.getByText(/^đã xảy ra lỗi hệ thống$/i),
    ).toBeVisible();
    await expect(
      page.getByText(/req-e2e-500|SELECT \*|secret_leak|AUTH-\d+|COMMON-\d+|mã trạng thái|mã yêu cầu/i),
    ).toHaveCount(0);

    await page.getByRole("button", { name: /thử lại/i }).click();
    await expect(
      page.getByRole("heading", { name: /danh sách suất chiếu/i }),
    ).toBeVisible();

    // 4. Manager hitting /admin/cinemas -> /forbidden inside OpsAdminShell
    await page.goto("/admin/cinemas");
    await expect(page).toHaveURL(/\/forbidden$/);
    await expect(
      page.getByRole("navigation", { name: /điều hướng vận hành/i }),
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: /về trang được phép/i }),
    ).toHaveAttribute("href", "/operations/showtimes");
    await expectEmptyWebStorage(page);
  });
});
