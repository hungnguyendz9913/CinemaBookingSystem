import { expect, test } from "@playwright/test";
import {
  DEMO_PASSWORD,
  expectEmptyWebStorage,
  expectNoHorizontalOverflow,
  signInViaUi,
} from "./helpers/auth-ui.js";
import { waitForVerificationEmail } from "./helpers/mailpit.js";

test.describe("Auth & Shell E2E Journeys (UC-02, UF-01, UF-02, UF-11)", () => {
  test("UC-02 / UF-01 / UF-02 (1280px): register -> Mailpit email -> fragment cleanup & GET preserves proof -> verify without auto-login -> login -> reload auto-refresh -> forbidden/404 -> logout", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });

    const uniqueId = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;
    const customerEmail = `e2e.customer.${uniqueId}@example.com`;
    const customerName = "Nguyễn E2E Khách Hàng";
    const customerPassword = "E2eStrongPassword!2026";

    // 1. SCR-AUTH-02 (/register): strictly omits password field (DEC-03) and accepts name + email
    await page.goto("/register");
    await expect(
      page.getByRole("heading", { name: /đăng ký tài khoản customer/i }),
    ).toBeVisible();
    await expect(page.locator('input[type="password"]')).toHaveCount(0);

    await page.getByLabel(/họ tên/i).fill(customerName);
    await page.getByLabel(/email/i).fill(customerEmail);
    await page.getByRole("button", { name: /^đăng ký$/i }).click();

    await expect(page.getByRole("status")).toContainText(/kiểm tra email/i);
    await expect(
      page.getByRole("button", { name: /gửi lại email xác thực/i }),
    ).toBeDisabled();

    // 2. Read real verification email relayed by Core Outbox -> Notification SMTP -> Mailpit
    const emailRecord = await waitForVerificationEmail({
      recipientEmail: customerEmail,
    });
    expect(emailRecord.verificationUrl).toContain("/verify-email#token=");

    // 3. First GET on /verify-email#token=... strips fragment immediately and leaves proof unconsumed
    let verifyApiCalls = 0;
    page.on("request", (req) => {
      if (
        req.method() === "POST" &&
        req.url().includes("/api/v1/auth/verify-email")
      ) {
        verifyApiCalls += 1;
      }
    });

    await page.goto(emailRecord.verificationUrl);
    await expect(
      page.getByRole("heading", { name: /xác thực email/i }),
    ).toBeVisible();
    await expect(page).not.toHaveURL(/#token=/);
    expect(verifyApiCalls).toBe(0);

    // Navigate away without submitting and reopen the exact same link -> proof MUST still work
    await page.goto("/");
    await page.goto(emailRecord.verificationUrl);
    await expect(page).not.toHaveURL(/#token=/);

    // 4. Non-compliant password (matches email) fails with 422 while preserving proof in RAM for retry
    await page.getByLabel(/^mật khẩu mới/i).fill(customerEmail);
    await page.getByLabel(/xác nhận mật khẩu/i).fill(customerEmail);
    await page.getByRole("button", { name: /kích hoạt tài khoản/i }).click();
    await expect(
      page.getByText(/không được trùng với email hoặc họ tên/i),
    ).toBeVisible();

    // Retry with compliant password -> AUTH-04 verified & NO auto-login
    await page.getByLabel(/^mật khẩu mới/i).fill(customerPassword);
    await page.getByLabel(/xác nhận mật khẩu/i).fill(customerPassword);
    await page.getByRole("button", { name: /kích hoạt tài khoản/i }).click();

    await expect(page.getByRole("status")).toContainText(
      /xác thực thành công/i,
    );
    await expect(
      page.getByRole("link", { name: /đến trang đăng nhập/i }),
    ).toBeVisible();

    const navGuest = page.getByRole("navigation", {
      name: /điều hướng chính/i,
    });
    await expect(
      navGuest.getByRole("link", { name: "Đăng nhập" }),
    ).toBeVisible();
    await expectEmptyWebStorage(page);

    // Reusing the already-consumed proof fails safely with AUTH-05 (also exercises hashchange)
    await page.goto(emailRecord.verificationUrl);
    await expect(page).not.toHaveURL(/#token=/);
    await page.getByLabel(/^mật khẩu mới/i).fill("AnotherValidPass!99");
    await page.getByLabel(/xác nhận mật khẩu/i).fill("AnotherValidPass!99");
    await page.getByRole("button", { name: /kích hoạt tài khoản/i }).click();
    await expect(page.getByRole("alert")).toContainText(
      /không hợp lệ|đã được sử dụng|đã hết hạn/i,
    );

    // 5. SCR-AUTH-01 login with untrusted external returnTo -> ignores external URL & lands on "/"
    await signInViaUi(page, {
      email: customerEmail,
      password: customerPassword,
      query: "?returnTo=https%3A%2F%2Fevil.example%2Fphish",
    });

    await expect(page).toHaveURL(/\/$/);
    const navCustomer = page.getByRole("navigation", {
      name: /điều hướng chính/i,
    });
    await expect(navCustomer.getByRole("link", { name: "Phim" })).toBeVisible();
    await expect(
      navCustomer.getByRole("link", { name: "Hồ sơ" }),
    ).toBeVisible();
    await expect(
      navCustomer.getByRole("link", { name: "Lịch sử vé" }),
    ).toBeVisible();
    await expect(
      navCustomer.getByRole("button", { name: "Đăng xuất" }),
    ).toBeVisible();
    await expectEmptyWebStorage(page);

    // 6. Consecutive reloads on protected route -> single-use /refresh rotates cleanly without reuse revocation
    await navCustomer.getByRole("link", { name: "Lịch sử vé" }).click();
    await expect(page).toHaveURL(/\/account\/bookings$/);
    await expect(
      page.getByRole("heading", { name: /lịch sử đặt vé/i }),
    ).toBeVisible();

    await page.reload();
    await expect(page).toHaveURL(/\/account\/bookings$/);
    await expect(
      page.getByRole("heading", { name: /lịch sử đặt vé/i }),
    ).toBeVisible();

    await page.reload();
    await expect(
      page.getByRole("heading", { name: /lịch sử đặt vé/i }),
    ).toBeVisible();

    // 7. UF-11: Customer visiting Admin route -> SCR-SYS-01 (/forbidden), unknown route -> 404
    await page.goto("/admin/cinemas");
    await expect(page).toHaveURL(/\/forbidden$/);
    await expect(
      page.getByRole("heading", { name: /không có quyền truy cập/i }),
    ).toBeVisible();

    await page.goto("/duong-dan-khong-ton-tai-e2e");
    await expect(
      page.getByRole("heading", { name: /không tìm thấy trang/i }),
    ).toBeVisible();

    // 8. Logout -> revokes family, restores Guest nav, and rejects post-logout protected access
    await navCustomer.getByRole("button", { name: "Đăng xuất" }).click();
    await expect(page).toHaveURL(/\/$/);
    await expect(
      navGuest.getByRole("link", { name: "Đăng nhập" }),
    ).toBeVisible();

    await page.goto("/account/profile");
    await expect(page).toHaveURL(/\/sign-in\?returnTo=%2Faccount%2Fprofile$/);
  });

  test("OpsAdminShell role boundaries (1280px) & SCR-SYS-01 /forbidden for Staff, Manager, Admin", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });

    // Staff: ONLY "Suất chiếu"; blocked from /operations/reports
    await signInViaUi(page, {
      email: "staff.q1@cinema.local",
      password: DEMO_PASSWORD,
    });
    await expect(page).toHaveURL(/\/operations\/showtimes$/);
    const staffSidebar = page.getByRole("navigation", {
      name: /điều hướng vận hành/i,
    });
    await expect(staffSidebar.getByRole("link")).toHaveText(["Suất chiếu"]);

    await page.goto("/operations/reports");
    await expect(page).toHaveURL(/\/forbidden$/);
    await page.getByRole("link", { name: /về trang được phép/i }).click();
    await expect(page).toHaveURL(/\/operations\/showtimes$/);
    await page
      .locator("aside")
      .getByRole("button", { name: "Đăng xuất" })
      .click();
    await expect(page).toHaveURL(/\/sign-in$/);

    // Manager: "Suất chiếu", "Đặt chỗ", "Báo cáo"; blocked from /admin/cinemas
    await signInViaUi(page, {
      email: "manager.q1@cinema.local",
      password: DEMO_PASSWORD,
    });
    await expect(page).toHaveURL(/\/operations\/showtimes$/);
    const managerSidebar = page.getByRole("navigation", {
      name: /điều hướng vận hành/i,
    });
    await expect(managerSidebar.getByRole("link")).toHaveText([
      "Suất chiếu",
      "Đặt chỗ",
      "Báo cáo",
    ]);

    await page.goto("/admin/cinemas");
    await expect(page).toHaveURL(/\/forbidden$/);
    await page.getByRole("link", { name: /về trang được phép/i }).click();
    await page
      .locator("aside")
      .getByRole("button", { name: "Đăng xuất" })
      .click();
    await expect(page).toHaveURL(/\/sign-in$/);

    // Admin: 9 config/ops entries, NO check-in link, and blocked from check-in route (/forbidden)
    await signInViaUi(page, {
      email: "admin@cinema.local",
      password: DEMO_PASSWORD,
    });
    await expect(page).toHaveURL(/\/admin\/cinemas$/);
    const adminSidebar = page.getByRole("navigation", {
      name: /điều hướng vận hành/i,
    });
    await expect(adminSidebar.getByRole("link")).toHaveText([
      "Cụm rạp",
      "Thể loại",
      "Phim",
      "Bảng giá",
      "Combo bắp nước",
      "Suất chiếu",
      "Đặt chỗ",
      "Người dùng",
      "Báo cáo",
    ]);
    await expect(adminSidebar.getByText(/check-?in|soát vé/i)).toHaveCount(0);

    await page.goto("/operations/showtimes/demo-showtime-1/check-in");
    await expect(page).toHaveURL(/\/forbidden$/);
    await expect(
      page.getByRole("heading", { name: /không có quyền truy cập/i }),
    ).toBeVisible();
  });

  test("Responsive verification at 768px Tablet (OpsAdminShell drawer) and 360px Mobile (PublicShell Guest & Customer drawer)", async ({
    page,
  }) => {
    // 768px Tablet: OpsAdminShell collapsible drawer + no horizontal overflow
    await page.setViewportSize({ width: 768, height: 1024 });
    await signInViaUi(page, {
      email: "manager.q1@cinema.local",
      password: DEMO_PASSWORD,
    });
    await expect(page).toHaveURL(/\/operations\/showtimes$/);
    await expectNoHorizontalOverflow(page);

    const opsMenuBtn = page.getByRole("button", { name: /mở menu vận hành/i });
    await expect(opsMenuBtn).toBeVisible();
    await opsMenuBtn.click();

    const opsDrawer = page.getByRole("dialog", { name: /menu vận hành/i });
    await expect(opsDrawer.getByRole("link", { name: "Báo cáo" })).toBeVisible();
    await opsDrawer.getByRole("button", { name: "Đăng xuất" }).click();
    await expect(page).toHaveURL(/\/sign-in$/);

    // 360px Mobile: PublicShell Guest drawer, >= 44px touch targets, no horizontal overflow
    await page.setViewportSize({ width: 360, height: 740 });
    await page.goto("/");
    await expectNoHorizontalOverflow(page);

    const publicMenuBtn = page.getByRole("button", {
      name: /mở menu điều hướng/i,
    });
    await expect(publicMenuBtn).toBeVisible();
    const menuBox = await publicMenuBtn.boundingBox();
    expect(menuBox?.width ?? 0).toBeGreaterThanOrEqual(44);
    expect(menuBox?.height ?? 0).toBeGreaterThanOrEqual(44);

    await publicMenuBtn.click();
    const guestDrawer = page.getByRole("dialog", { name: /menu điều hướng/i });
    await expect(guestDrawer.getByRole("link", { name: "Phim" })).toBeVisible();
    await expect(
      guestDrawer.getByRole("link", { name: "Tra cứu vé" }),
    ).toBeVisible();
    await expect(
      guestDrawer.getByRole("link", { name: "Đăng nhập" }),
    ).toBeVisible();

    // Sign in as demo Customer on 360px Mobile -> Customer mobile drawer
    await guestDrawer.getByRole("link", { name: "Đăng nhập" }).click();
    await expect(page).toHaveURL(/\/sign-in$/);
    await expectNoHorizontalOverflow(page);

    await signInViaUi(page, {
      email: "customer@cinema.local",
      password: DEMO_PASSWORD,
    });
    await expect(page).toHaveURL(/\/$/);
    await expectNoHorizontalOverflow(page);

    await publicMenuBtn.click();
    const customerDrawer = page.getByRole("dialog", {
      name: /menu điều hướng/i,
    });
    await expect(
      customerDrawer.getByRole("link", { name: "Hồ sơ" }),
    ).toBeVisible();
    await expect(
      customerDrawer.getByRole("link", { name: "Lịch sử vé" }),
    ).toBeVisible();
    await expect(
      customerDrawer.getByRole("button", { name: "Đăng xuất" }),
    ).toBeVisible();
  });

  test("Cross-tab session synchronization (Issue #49): post-logout re-login syncs across tabs and explicit login supersedes an in-flight refresh", async ({
    context,
    page: tabA,
  }) => {
    await tabA.setViewportSize({ width: 1280, height: 800 });

    // 1. Sign in as Customer in Tab A and open sibling Tab B in the same browser context
    await signInViaUi(tabA, {
      email: "customer@cinema.local",
      password: DEMO_PASSWORD,
    });
    await expect(tabA).toHaveURL(/\/$/);

    const tabB = await context.newPage();
    await tabB.setViewportSize({ width: 1280, height: 800 });
    await tabB.goto("/");

    const navA = tabA.getByRole("navigation", { name: /điều hướng chính/i });
    const navB = tabB.getByRole("navigation", { name: /điều hướng chính/i });
    await expect(navB.getByRole("button", { name: "Đăng xuất" })).toBeVisible();

    // 2. Bug B: Tab A logs out -> Tab B clears -> Tab A signs in again -> Tab B MUST synchronize without reload
    await navA.getByRole("button", { name: "Đăng xuất" }).click();
    await expect(navA.getByRole("link", { name: "Đăng nhập" })).toBeVisible();
    await expect(navB.getByRole("link", { name: "Đăng nhập" })).toBeVisible();

    await signInViaUi(tabA, {
      email: "customer@cinema.local",
      password: DEMO_PASSWORD,
    });
    await expect(tabA).toHaveURL(/\/$/);
    await expect(navA.getByRole("button", { name: "Đăng xuất" })).toBeVisible();
    await expect(navB.getByRole("button", { name: "Đăng xuất" })).toBeVisible();
    await expect(navB.getByRole("link", { name: "Hồ sơ" })).toBeVisible();

    // 3. Bug A: Tab A starts a slow in-flight /refresh for Customer while Tab B signs in as Admin
    await navA.getByRole("link", { name: "Lịch sử vé" }).click();
    await expect(tabA).toHaveURL(/\/account\/bookings$/);

    // Prepare Tab B on /sign-in (simulating an open login tab before the switch)
    let interceptedTabBInit = false;
    await tabB.route("**/api/v1/auth/refresh", async (route) => {
      if (!interceptedTabBInit) {
        interceptedTabBInit = true;
        await route.fulfill({
          status: 401,
          contentType: "application/json",
          body: JSON.stringify({
            code: "AUTH_REFRESH_INVALID",
            message: "No refresh session",
          }),
        });
        return;
      }
      await route.continue();
    });
    await tabB.goto("/sign-in");
    await expect(
      tabB.getByRole("heading", { name: /đăng nhập tài khoản/i }),
    ).toBeVisible();
    await tabB.unroute("**/api/v1/auth/refresh");

    // Hold Tab A's next /refresh in flight so Tab B signs in concurrently
    /** @type {() => void} */
    let markRefreshStarted = () => {};
    const refreshStarted = new Promise((resolve) => {
      markRefreshStarted = () => resolve(undefined);
    });
    /** @type {() => void} */
    let releaseRefresh = () => {};
    const refreshGate = new Promise((resolve) => {
      releaseRefresh = () => resolve(undefined);
    });
    let tabARefreshAborted = false;
    tabA.on("requestfailed", (req) => {
      if (req.url().includes("/api/v1/auth/refresh")) {
        tabARefreshAborted = true;
      }
    });

    await tabA.route("**/api/v1/auth/refresh", async (route) => {
      markRefreshStarted();
      await refreshGate;
      try {
        await route.abort("aborted");
      } catch {
        // Request was already aborted by Tab A's AbortController on LOGIN_STARTED.
      }
    });

    try {
      const reloadPromise = tabA.reload({ waitUntil: "domcontentloaded" });
      await refreshStarted;

      // Tab B signs in to Admin while Tab A's Customer refresh is in flight
      await tabB.getByLabel(/email/i).fill("admin@cinema.local");
      await tabB.getByLabel(/^mật khẩu/i).fill(DEMO_PASSWORD);
      await tabB.getByRole("button", { name: /^đăng nhập$/i }).click();

      await expect(tabB).toHaveURL(/\/admin\/cinemas$/);
      await reloadPromise;

      // Tab A must adopt Admin (redirecting from Customer-only /account/bookings to /forbidden with /admin/cinemas home)
      await expect(tabA).toHaveURL(/\/forbidden$/);
      await expect(
        tabA.getByRole("link", { name: /về trang được phép/i }),
      ).toHaveAttribute("href", "/admin/cinemas");
      expect(tabARefreshAborted).toBe(true);
    } finally {
      releaseRefresh();
      await tabA.unroute("**/api/v1/auth/refresh");
    }

    // Reloading Tab B must remain Admin — proving the shared refresh cookie was not overwritten by Customer
    await tabB.reload();
    await expect(tabB).toHaveURL(/\/admin\/cinemas$/);
    await expectEmptyWebStorage(tabA);
    await expectEmptyWebStorage(tabB);

    await tabB.close();
  });
});
