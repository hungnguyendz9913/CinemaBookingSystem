import { expect, test } from "@playwright/test";
import {
  DEMO_PASSWORD,
  expectEmptyWebStorage,
  expectNoHorizontalOverflow,
  signInViaUi,
} from "./helpers/auth-ui.js";
import {
  waitForEmailChangeNoticeEmail,
  waitForEmailChangeConfirmationEmail,
} from "./helpers/account-mailpit.js";
import { waitForVerificationEmail } from "./helpers/mailpit.js";

/**
 * Register a fresh Customer, verify via Mailpit, sign in, and initiate a dual-mailbox email change.
 * @param {import("@playwright/test").Page} page
 * @param {string} tag
 */
async function registerAndStartEmailChange(page, tag) {
  const uniqueId = `${tag}-${Date.now()}-${Math.floor(Math.random() * 10000)}`;
  const oldEmail = `e2e.acc.old.${uniqueId}@example.com`;
  const newEmail = `e2e.acc.new.${uniqueId}@example.com`;
  const password = "AccountE2ePassword!2026";

  await page.goto("/register");
  await page.getByLabel(/họ tên/i).fill("Khách Hàng Thử Nghiệm");
  await page.getByLabel(/email/i).fill(oldEmail);
  await page.getByRole("button", { name: /^đăng ký$/i }).click();
  await expect(page.getByRole("status")).toContainText(/kiểm tra email/i);

  const verifyMail = await waitForVerificationEmail({
    recipientEmail: oldEmail,
  });
  await page.goto(verifyMail.verificationUrl);
  await page.getByLabel(/^mật khẩu mới/i).fill(password);
  await page.getByLabel(/xác nhận mật khẩu/i).fill(password);
  await page.getByRole("button", { name: /kích hoạt tài khoản/i }).click();
  await expect(page.getByRole("status")).toContainText(/xác thực thành công/i);

  await signInViaUi(page, { email: oldEmail, password });
  await expect(page).toHaveURL(/\/$/);

  await page.goto("/account/profile");
  await page.getByRole("button", { name: /đổi email/i }).click();
  await page.getByLabel(/email mới/i).fill(newEmail);
  await page.getByLabel(/mật khẩu hiện tại/i).fill(password);
  await page.getByRole("button", { name: /gửi liên kết xác nhận/i }).click();
  await expect(
    page.getByText(/đang chờ xác nhận cả hai hộp thư/i),
  ).toBeVisible();

  const [currentMail, proposedMail] = await Promise.all([
    waitForEmailChangeConfirmationEmail({ recipientEmail: oldEmail }),
    waitForEmailChangeConfirmationEmail({ recipientEmail: newEmail }),
  ]);

  return {
    oldEmail,
    newEmail,
    password,
    currentParsed: new URL(currentMail.confirmationUrl),
    proposedParsed: new URL(proposedMail.confirmationUrl),
  };
}

test.describe("Customer Profile, Dual-Mailbox Email Change & Booking History (DEV-03-01, UC-09)", () => {
  test("SCR-ACC-02: demo Customer sees owned seeded bookings, filters by status/date without bookingCode, and stays overflow-free at 1280/768/360px", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });

    await signInViaUi(page, {
      email: "customer@cinema.local",
      password: DEMO_PASSWORD,
    });
    await expect(page).toHaveURL(/\/$/);

    await page
      .getByRole("navigation", { name: /điều hướng chính/i })
      .getByRole("link", { name: "Lịch sử vé" })
      .click();
    await expect(page).toHaveURL(/\/account\/bookings$/);
    await expect(
      page.getByRole("heading", { name: /lịch sử đặt vé của tôi/i }),
    ).toBeVisible();

    // Seeded demo historical bookings appear in desktop table (confirmed & cancelled)
    await expect(page.locator("tbody tr")).toHaveCount(2);
    await expect(page.getByPlaceholder(/mã đặt chỗ/i)).toHaveCount(0);
    await expectNoHorizontalOverflow(page);

    // Filter by status=cancelled -> URL updates & narrows to 1 row
    await page.getByLabel(/trạng thái/i).selectOption("cancelled");
    await expect(page).toHaveURL(/status=cancelled/);
    await expect(page.locator("tbody tr")).toHaveCount(1);
    await expect(page.locator("tbody tr").first()).toContainText(/đã hủy/i);

    // Follow the real SCR-BKG-07 owner route and return to the filtered history.
    const filteredHistory = page.url();
    const response = page.waitForResponse(
      (res) =>
        res
          .url()
          .endsWith(
            "/api/v1/bookings/b2222222-2222-4222-8222-222222222222/detail",
          ) && res.request().method() === "GET",
    );
    await page
      .locator("tbody")
      .getByRole("link", { name: /xem chi tiết/i })
      .click();
    expect((await response).status()).toBe(200);
    await expect(
      page.getByRole("heading", { name: /DEMO-HIST-CANCELLED-02/ }),
    ).toBeVisible();
    await page.getByRole("link", { name: /quay lại lịch sử đặt vé/i }).click();
    await expect(page).toHaveURL(filteredHistory);
    await expect(page.locator("tbody tr")).toHaveCount(1);
    await expect(page.getByLabel(/trạng thái/i)).toHaveValue("cancelled");

    // Client-side reversed date range guard
    await page.getByLabel(/từ ngày/i).fill("2026-12-25");
    await page.getByLabel(/đến ngày/i).fill("2026-12-20");
    await expect(page.getByRole("alert")).toContainText(
      /khoảng ngày không hợp lệ/i,
    );

    // Reset restores full list cleanly
    await page.getByRole("button", { name: /đặt lại/i }).click();
    await expect(page).toHaveURL(/\/account\/bookings$/);
    await expect(page.locator("tbody tr")).toHaveCount(2);

    // Responsive check at 768px Tablet and 360px Mobile
    await page.setViewportSize({ width: 768, height: 1024 });
    await expectNoHorizontalOverflow(page);

    await page.setViewportSize({ width: 360, height: 740 });
    await expectNoHorizontalOverflow(page);
    await expect(
      page.getByRole("list", { name: /danh sách lịch sử đặt vé/i }),
    ).toBeVisible();
  });

  test("SCR-ACC-01 & /account/confirm-email: profile edits persist across reload, and dual-mailbox email change completes with signed-out RAM proof handoff, session revocation, and Mailpit notices", async ({
    browser,
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });

    const uniqueId = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;
    const oldEmail = `e2e.acc.old.${uniqueId}@example.com`;
    const newEmail = `e2e.acc.new.${uniqueId}@example.com`;
    const password = "AccountE2ePassword!2026";

    // 1. Register and activate a fresh Customer account
    await page.goto("/register");
    await page.getByLabel(/họ tên/i).fill("Khách Hàng Thử Nghiệm");
    await page.getByLabel(/email/i).fill(oldEmail);
    await page.getByRole("button", { name: /^đăng ký$/i }).click();
    await expect(page.getByRole("status")).toContainText(/kiểm tra email/i);

    const verifyMail = await waitForVerificationEmail({
      recipientEmail: oldEmail,
    });
    await page.goto(verifyMail.verificationUrl);
    await page.getByLabel(/^mật khẩu mới/i).fill(password);
    await page.getByLabel(/xác nhận mật khẩu/i).fill(password);
    await page.getByRole("button", { name: /kích hoạt tài khoản/i }).click();
    await expect(page.getByRole("status")).toContainText(
      /xác thực thành công/i,
    );

    // 2. Sign in and visit SCR-ACC-01 (/account/profile)
    await signInViaUi(page, { email: oldEmail, password });
    await expect(page).toHaveURL(/\/$/);

    await page
      .getByRole("navigation", { name: /điều hướng chính/i })
      .getByRole("link", { name: "Hồ sơ" })
      .click();
    await expect(page).toHaveURL(/\/account\/profile$/);
    await expect(
      page.getByRole("heading", { name: /hồ sơ cá nhân/i }),
    ).toBeVisible();
    await expect(page.getByText(/email: đã xác thực/i)).toBeVisible();
    await expectNoHorizontalOverflow(page);

    // Fresh customer has empty booking history CTA linking to discovery
    await page.getByRole("link", { name: /^lịch sử đặt vé$/i }).click();
    await expect(page).toHaveURL(/\/account\/bookings$/);
    await expect(
      page.getByRole("heading", { name: /bạn chưa có đặt vé nào/i }),
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: /khám phá phim/i }),
    ).toHaveAttribute("href", "/");

    // Return to profile and edit fullName + phone
    await page.getByRole("link", { name: /hồ sơ cá nhân/i }).click();
    await expect(page).toHaveURL(/\/account\/profile$/);

    const nameInput = page.getByLabel(/họ và tên/i);
    const phoneInput = page.getByLabel(/số điện thoại/i);
    await nameInput.fill("Nguyễn An Cập Nhật");
    await phoneInput.fill("0901 234 567");
    await page.getByRole("button", { name: /lưu thay đổi/i }).click();
    await expect(page.getByRole("status")).toContainText(
      /đã cập nhật hồ sơ thành công/i,
    );

    // Reload verifies persistence + normalized phone
    await page.reload();
    await expect(page.getByLabel(/họ và tên/i)).toHaveValue(
      "Nguyễn An Cập Nhật",
    );
    await expect(page.getByLabel(/số điện thoại/i)).toHaveValue("0901234567");

    // Clear phone -> persists as empty
    await page.getByLabel(/số điện thoại/i).fill("");
    await page.getByRole("button", { name: /lưu thay đổi/i }).click();
    await expect(page.getByRole("status")).toContainText(
      /đã cập nhật hồ sơ thành công/i,
    );
    await page.reload();
    await expect(page.getByLabel(/số điện thoại/i)).toHaveValue("");

    // COMMON-13: lose a real committed PATCH, fail one verification GET and verify again.
    const profileUrl = "**/api/v1/account/profile";
    let writes = 0;
    let reads = 0;
    await page.route(profileUrl, async (route) => {
      if (route.request().method() === "PATCH") {
        writes += 1;
        const response = await route.fetch();
        expect(response.status()).toBe(200);
        await route.abort();
      } else if (++reads === 1) {
        await route.fulfill({ status: 503, json: { code: "INTERNAL_ERROR" } });
      } else {
        await route.continue();
      }
    });
    await phoneInput.fill("0901 234 567");
    const save = page.getByRole("button", { name: /lưu thay đổi/i });
    await save.click();
    const check = page.getByRole("button", {
      name: /kiểm tra trạng thái mới nhất/i,
    });
    await expect(check).toBeVisible();
    await expect(save).toBeDisabled();
    await check.click();
    await expect(
      page.getByText(/không thể tải thông tin hồ sơ/i),
    ).toBeVisible();
    await expect(save).toBeDisabled();
    await check.click();
    await expect(phoneInput).toHaveValue("0901234567");
    await expect(save).toBeDisabled();
    expect(writes).toBe(1);
    expect(reads).toBe(2);
    await page.unroute(profileUrl);

    // Responsive check on profile at 360px
    await page.setViewportSize({ width: 360, height: 740 });
    await expectNoHorizontalOverflow(page);
    await page.setViewportSize({ width: 1280, height: 800 });

    // 3. Initiate dual-mailbox email change
    await page.getByRole("button", { name: /đổi email/i }).click();
    await page.getByLabel(/email mới/i).fill(newEmail);
    await page.getByLabel(/mật khẩu hiện tại/i).fill("WrongPassword!123");
    await page.getByRole("button", { name: /gửi liên kết xác nhận/i }).click();
    await expect(page.getByRole("alert")).toContainText(
      /mật khẩu hiện tại không đúng/i,
    );

    await page.getByLabel(/mật khẩu hiện tại/i).fill(password);
    await page.getByRole("button", { name: /gửi liên kết xác nhận/i }).click();
    await expect(
      page.getByText(/đang chờ xác nhận cả hai hộp thư/i),
    ).toBeVisible();

    // Wait for BOTH real confirmation emails from Mailpit (Core outbox -> Notification -> SMTP)
    const [currentMail, proposedMail] = await Promise.all([
      waitForEmailChangeConfirmationEmail({ recipientEmail: oldEmail }),
      waitForEmailChangeConfirmationEmail({ recipientEmail: newEmail }),
    ]);
    expect(currentMail.confirmationUrl).toMatch(
      /^https?:\/\/[^/]+\/account\/confirm-email#proof=[A-Za-z0-9_-]+$/,
    );
    expect(proposedMail.confirmationUrl).toMatch(
      /^https?:\/\/[^/]+\/account\/confirm-email#proof=[A-Za-z0-9_-]+$/,
    );
    const currentParsed = new URL(currentMail.confirmationUrl);
    const proposedParsed = new URL(proposedMail.confirmationUrl);

    // 4. Confirm proposed mailbox FIRST in signed-in browser (fragment stripped, explicit click required)
    let confirmCalls = 0;
    page.on("request", (req) => {
      if (
        req.method() === "POST" &&
        req.url().includes("/api/v1/account/email-changes/confirm")
      ) {
        confirmCalls += 1;
      }
    });

    await page.goto(`${proposedParsed.pathname}${proposedParsed.hash}`);
    await expect(page).not.toHaveURL(/#proof=/);
    await expect(
      page.getByRole("heading", { name: /xác nhận thay đổi email/i }),
    ).toBeVisible();
    for (const width of [768, 360, 1280]) {
      await page.setViewportSize({ width, height: 800 });
      await expectNoHorizontalOverflow(page);
    }
    expect(confirmCalls).toBe(0);

    await page.getByRole("button", { name: /xác nhận đổi email/i }).click();
    await expect(
      page.getByRole("heading", { name: /đã xác nhận 1 trong 2 hộp thư/i }),
    ).toBeVisible();

    // 5. Open current mailbox link in a SIGNED-OUT context -> proof preserved in RAM across sign-in!
    const signedOutContext = await browser.newContext({
      viewport: { width: 1280, height: 800 },
    });
    const secondPage = await signedOutContext.newPage();

    try {
      await secondPage.goto(`${currentParsed.pathname}${currentParsed.hash}`);
      await expect(secondPage).toHaveURL(
        /\/sign-in\?returnTo=%2Faccount%2Fconfirm-email$/,
      );
      await expect(secondPage).not.toHaveURL(/#proof=/);
      await expectEmptyWebStorage(secondPage);

      // Sign in with OLD email -> returns to /account/confirm-email with RAM proof intact
      await expect(
        secondPage.getByRole("heading", { name: /đăng nhập/i }),
      ).toBeVisible();
      await secondPage.getByRole("textbox", { name: /^email/i }).fill(oldEmail);
      await secondPage.getByLabel(/^mật khẩu/i).fill(password);
      await secondPage.getByRole("button", { name: /^đăng nhập$/i }).click();

      await expect(secondPage).toHaveURL(/\/account\/confirm-email$/);
      await expect(
        secondPage.getByRole("heading", { name: /xác nhận thay đổi email/i }),
      ).toBeVisible();

      // Click confirm -> completes change & wipes private session (AUTH-12)
      await secondPage
        .getByRole("button", { name: /xác nhận đổi email/i })
        .click();
      await expect(
        secondPage.getByRole("heading", { name: /đổi email thành công/i }),
      ).toBeVisible();
      await expectEmptyWebStorage(secondPage);

      // Click sign in with new email -> verify old email rejected & new email succeeds!
      await secondPage
        .getByRole("link", { name: /đăng nhập bằng email mới/i })
        .click();
      await expect(secondPage).toHaveURL(/\/sign-in$/);
      await expect(
        secondPage.getByRole("heading", { name: /đăng nhập/i }),
      ).toBeVisible();

      await secondPage.getByRole("textbox", { name: /^email/i }).fill(oldEmail);
      await secondPage.getByLabel(/^mật khẩu/i).fill(password);
      await secondPage.getByRole("button", { name: /^đăng nhập$/i }).click();
      await expect(secondPage.getByRole("alert")).toContainText(
        /không thể đăng nhập/i,
      );

      await secondPage.getByRole("textbox", { name: /^email/i }).fill(newEmail);
      await secondPage.getByLabel(/^mật khẩu/i).fill(password);
      await secondPage.getByRole("button", { name: /^đăng nhập$/i }).click();
      await expect(secondPage).toHaveURL(/\/$/);

      await secondPage.goto("/account/profile");
      await expect(secondPage.getByLabel(/^email$/i)).toHaveValue(newEmail);
    } finally {
      await signedOutContext.close();
    }

    // 6. Both completion notices arrived in Mailpit (old & new addresses)
    const notices = await Promise.all([
      waitForEmailChangeNoticeEmail({ recipientEmail: oldEmail }),
      waitForEmailChangeNoticeEmail({ recipientEmail: newEmail }),
    ]);

    for (const notice of notices) {
      expect(notice.text).toContain("Địa chỉ email của tài khoản");
      expect(notice.text).toContain("đã được cập nhật");
    }

    // 7. Original tab's old session is revoked on reload
    await page.goto("/account/profile");
    await expect(page).toHaveURL(/\/sign-in\?returnTo=%2Faccount%2Fprofile$/);
  });

  for (const order of [
    {
      name: "current → proposed",
      firstKey: "currentParsed",
      secondKey: "proposedParsed",
      confirmedBadge: /Hộp thư hiện tại: Đã xác nhận/i,
      waitingBadge: /Hộp thư mới: Chờ xác nhận/i,
    },
    {
      name: "proposed → current",
      firstKey: "proposedParsed",
      secondKey: "currentParsed",
      confirmedBadge: /Hộp thư mới: Đã xác nhận/i,
      waitingBadge: /Hộp thư hiện tại: Chờ xác nhận/i,
    },
  ]) {
    test(`FIX-ACCOUNT-01 (${order.name}): preserves unused second-mailbox proof after network failure before Core and completes on retry without reopening email`, async ({
      page,
    }) => {
      await page.setViewportSize({ width: 1280, height: 800 });
      const ctx = await registerAndStartEmailChange(
        page,
        order.firstKey === "currentParsed" ? "fix86-cp" : "fix86-pc",
      );
      const firstLink = ctx[order.firstKey];
      const secondLink = ctx[order.secondKey];

      // 1. Confirm first mailbox cleanly
      await page.goto(`${firstLink.pathname}${firstLink.hash}`);
      await expect(page).not.toHaveURL(/#proof=/);
      await page.getByRole("button", { name: /xác nhận đổi email/i }).click();
      await expect(
        page.getByRole("heading", { name: /đã xác nhận 1 trong 2 hộp thư/i }),
      ).toBeVisible();

      // 2. Open second mailbox link and abort its first POST before reaching Core
      await page.goto(`${secondLink.pathname}${secondLink.hash}`);
      await expect(page).not.toHaveURL(/#proof=/);
      await expectEmptyWebStorage(page);

      const confirmUrl = "**/api/v1/account/email-changes/confirm";
      let abortedFirst = false;
      await page.route(confirmUrl, async (route) => {
        if (route.request().method() === "POST" && !abortedFirst) {
          abortedFirst = true;
          await route.abort("failed");
          return;
        }
        await route.continue();
      });

      await page.getByRole("button", { name: /xác nhận đổi email/i }).click();
      const checkBtn = page.getByRole("button", {
        name: /kiểm tra trạng thái mới nhất/i,
      });
      await expect(checkBtn).toBeVisible();
      expect(abortedFirst).toBe(true);

      // 3. Reconcile via real ACC-01 -> unused proof stays in RAM and confirm CTA returns
      await checkBtn.click();
      await expect(page.getByText(order.confirmedBadge)).toBeVisible();
      await expect(page.getByText(order.waitingBadge)).toBeVisible();
      await expect(
        page.getByRole("heading", { name: /đổi email thành công/i }),
      ).toHaveCount(0);
      await expectEmptyWebStorage(page);

      const retryConfirmBtn = page.getByRole("button", {
        name: /xác nhận đổi email/i,
      });
      await expect(retryConfirmBtn).toBeEnabled();

      // Responsive overflow verification on reconciled recovery state
      for (const width of [768, 360, 1280]) {
        await page.setViewportSize({ width, height: 800 });
        await expectNoHorizontalOverflow(page);
      }

      // 4. Retry directly without reopening email -> real Core completes & revokes sessions
      await page.unroute(confirmUrl);
      await retryConfirmBtn.click();
      await expect(
        page.getByRole("heading", { name: /đổi email thành công/i }),
      ).toBeVisible();
      await expectEmptyWebStorage(page);

      // 5. Reauthenticate with new email (old email rejected)
      await page
        .getByRole("link", { name: /đăng nhập bằng email mới/i })
        .click();
      await expect(page).toHaveURL(/\/sign-in$/);
      await page.getByRole("textbox", { name: /^email/i }).fill(ctx.oldEmail);
      await page.getByLabel(/^mật khẩu/i).fill(ctx.password);
      await page.getByRole("button", { name: /^đăng nhập$/i }).click();
      await expect(page.getByRole("alert")).toContainText(
        /không thể đăng nhập/i,
      );

      await page.getByRole("textbox", { name: /^email/i }).fill(ctx.newEmail);
      await page.getByLabel(/^mật khẩu/i).fill(ctx.password);
      await page.getByRole("button", { name: /^đăng nhập$/i }).click();
      await expect(page).toHaveURL(/\/$/);
      await page.goto("/account/profile");
      await expect(page.getByLabel(/^email$/i)).toHaveValue(ctx.newEmail);
    });
  }

  test("FIX-ACCOUNT-01 (lost responses after Core consumption): handles consumed first-mailbox proof and completed second-mailbox revocation safely without claiming completion", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    const ctx = await registerAndStartEmailChange(page, "fix86-lost");
    const confirmUrl = "**/api/v1/account/email-changes/confirm";

    // Part A: Core consumes first-mailbox proof (200 pending), then response is lost
    await page.goto(`${ctx.currentParsed.pathname}${ctx.currentParsed.hash}`);
    await expect(page).not.toHaveURL(/#proof=/);

    let droppedFirst = false;
    await page.route(confirmUrl, async (route) => {
      if (route.request().method() === "POST" && !droppedFirst) {
        droppedFirst = true;
        const response = await route.fetch();
        expect(response.status()).toBe(200);
        await route.abort("failed");
        return;
      }
      await route.continue();
    });

    await page.getByRole("button", { name: /xác nhận đổi email/i }).click();
    const checkFirst = page.getByRole("button", {
      name: /kiểm tra trạng thái mới nhất/i,
    });
    await expect(checkFirst).toBeVisible();
    await checkFirst.click();

    await expect(page.getByText(/Hộp thư hiện tại: Đã xác nhận/i)).toBeVisible();
    await expect(page.getByText(/Hộp thư mới: Chờ xác nhận/i)).toBeVisible();
    await expect(
      page.getByRole("heading", { name: /đổi email thành công/i }),
    ).toHaveCount(0);

    // Retrying the already-consumed first proof is safely rejected by Core (422) without breaking the pending request
    await page.unroute(confirmUrl);
    await page.getByRole("button", { name: /xác nhận đổi email/i }).click();
    await expect(
      page.getByRole("heading", { name: /liên kết xác nhận không hợp lệ/i }),
    ).toBeVisible();
    await expect(
      page.getByRole("heading", { name: /đổi email thành công/i }),
    ).toHaveCount(0);

    // Part B: Core consumes second-mailbox proof (200 completed + revokes session), then response is lost
    await page.goto(`${ctx.proposedParsed.pathname}${ctx.proposedParsed.hash}`);
    await expect(page).not.toHaveURL(/#proof=/);

    let droppedSecond = false;
    await page.route(confirmUrl, async (route) => {
      if (route.request().method() === "POST" && !droppedSecond) {
        droppedSecond = true;
        const response = await route.fetch();
        expect(response.status()).toBe(200);
        await route.abort("failed");
        return;
      }
      await route.continue();
    });

    await page.getByRole("button", { name: /xác nhận đổi email/i }).click();
    const checkSecond = page.getByRole("button", {
      name: /kiểm tra trạng thái mới nhất/i,
    });
    await expect(checkSecond).toBeVisible();

    // Real ACC-01 returns 401 AUTH_SESSION_REVOKED -> clears session & proof, routes to sign-in without false completion claim
    await page.unroute(confirmUrl);
    await checkSecond.click();
    await expect(page).toHaveURL(/\/sign-in\?returnTo=%2Faccount%2Fprofile$/);
    await expect(
      page.getByText(/phiên đăng nhập trước đã kết thúc để bảo vệ tài khoản/i),
    ).toBeVisible();
    await expect(page.getByText(/đổi email thành công/i)).toHaveCount(0);
    await expectEmptyWebStorage(page);

    // Signing in with new email lands directly on /account/profile showing the updated email
    await page.getByRole("textbox", { name: /^email/i }).fill(ctx.newEmail);
    await page.getByLabel(/^mật khẩu/i).fill(ctx.password);
    await page.getByRole("button", { name: /^đăng nhập$/i }).click();
    await expect(page).toHaveURL(/\/account\/profile$/);
    await expect(page.getByLabel(/^email$/i)).toHaveValue(ctx.newEmail);
  });
});
