import { expect, test } from "@playwright/test";
import {
  DEMO_PASSWORD,
  expectEmptyWebStorage,
  expectNoHorizontalOverflow,
  signInViaUi,
} from "./helpers/auth-ui.js";
import {
  waitForCredentialChangeNoticeEmail,
  waitForPasswordResetEmail,
  waitForVerificationEmail,
} from "./helpers/mailpit.js";

/**
 * Rewrite container-origin reset/verification URLs to the Playwright BASE_URL origin
 * while preserving exact pathname and `#token=` fragment.
 * @param {string} rawUrl
 * @param {string} baseUrl
 */
function toBaseUrl(rawUrl, baseUrl) {
  const parsed = new URL(rawUrl);
  const base = new URL(baseUrl);
  return `${base.origin}${parsed.pathname}${parsed.search}${parsed.hash}`;
}

test.describe("Password Management E2E Journeys (Issue #38, FR-10, BR-109/110, SEC-02/08)", () => {
  test("Customer password change (SCR-ACC-01) and password recovery (/forgot-password -> Mailpit -> /reset-password) revoke cross-sessions, enforce Nginx proof headers, and stay responsive", async ({
    browser,
    baseURL,
  }) => {
    const resolvedBase = baseURL ?? "http://localhost:3000";
    const uniqueId = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;
    const customerEmail = `e2e.pw.customer.${uniqueId}@example.com`;
    const customerName = "Nguyễn Mật Khẩu E2E";
    const initialPassword = "InitialPass!2026";
    const changedPassword = "ChangedPass!2026";
    const resetPassword = "RecoveredPass!2026";

    const contextA = await browser.newContext({
      viewport: { width: 1280, height: 800 },
    });
    const contextB = await browser.newContext({
      viewport: { width: 1280, height: 800 },
    });
    const contextC = await browser.newContext({
      viewport: { width: 360, height: 800 },
    });

    try {
      const pageA = await contextA.newPage();

      // 1. Register & verify a fresh isolated Customer via Mailpit (never mutates shared demo accounts)
      await pageA.goto("/register");
      await pageA.getByLabel(/họ tên/i).fill(customerName);
      await pageA.getByLabel(/email/i).fill(customerEmail);
      await pageA.getByRole("button", { name: /^đăng ký$/i }).click();
      await expect(pageA.getByRole("status")).toContainText(/kiểm tra email/i);

      const verifyEmail = await waitForVerificationEmail({
        recipientEmail: customerEmail,
      });
      await pageA.goto(toBaseUrl(verifyEmail.verificationUrl, resolvedBase));
      await expect(pageA).not.toHaveURL(/#token=/);
      await pageA.getByLabel(/^mật khẩu mới/i).fill(initialPassword);
      await pageA.getByLabel(/xác nhận mật khẩu/i).fill(initialPassword);
      await pageA.getByRole("button", { name: /kích hoạt tài khoản/i }).click();
      await expect(pageA.getByRole("status")).toContainText(
        /xác thực thành công/i,
      );

      // 2. Sign in on TWO separate browser contexts (session A and session B)
      await signInViaUi(pageA, {
        email: customerEmail,
        password: initialPassword,
      });
      await expect(pageA).toHaveURL(/\/$/);

      const pageB = await contextB.newPage();
      await signInViaUi(pageB, {
        email: customerEmail,
        password: initialPassword,
      });
      await expect(pageB).toHaveURL(/\/$/);
      await pageB.goto("/account/bookings");
      await expect(
        pageB.getByRole("heading", { name: /lịch sử đặt vé/i }),
      ).toBeVisible();

      // 3. Session A changes password on SCR-ACC-01 (/account/profile)
      await pageA.goto("/account/profile");
      await expect(
        pageA.getByRole("heading", { name: /hồ sơ cá nhân/i }),
      ).toBeVisible();
      await expectNoHorizontalOverflow(pageA);

      await pageA.getByLabel(/mật khẩu hiện tại/i).fill(initialPassword);
      await pageA.getByLabel(/^mật khẩu mới/i).fill(changedPassword);
      await pageA.getByLabel(/xác nhận mật khẩu mới/i).fill(changedPassword);
      await pageA.getByRole("button", { name: /cập nhật mật khẩu/i }).click();

      await expect(pageA).toHaveURL(/\/sign-in$/);
      await expect(pageA.getByRole("status")).toContainText(
        /đổi mật khẩu thành công/i,
      );
      await expectEmptyWebStorage(pageA);

      // 4. Mailpit receives credential_change_notice (password_changed) with zero links/proofs
      const changeNotice = await waitForCredentialChangeNoticeEmail({
        recipientEmail: customerEmail,
        expectedSubjectPattern: /thay đổi mật khẩu/i,
      });
      expect(changeNotice.html).not.toContain("href=");

      // 5. Session B is immediately revoked on reload -> redirected to /sign-in
      await pageB.reload();
      await expect(pageB).toHaveURL(/\/sign-in/);

      // 6. Session A re-signs in with changedPassword (confirming active session before recovery)
      await signInViaUi(pageA, {
        email: customerEmail,
        password: changedPassword,
      });
      await expect(pageA).toHaveURL(/\/$/);

      // 7. Mobile (360px) Guest initiates recovery via /sign-in -> Quên mật khẩu? -> /forgot-password
      const pageC = await contextC.newPage();
      await pageC.goto("/sign-in");
      await expectNoHorizontalOverflow(pageC);
      await pageC.getByRole("link", { name: /quên mật khẩu/i }).click();
      await expect(pageC).toHaveURL(/\/forgot-password$/);
      await expectNoHorizontalOverflow(pageC);

      await pageC.getByLabel(/email/i).fill(customerEmail);
      await pageC
        .getByRole("button", { name: /gửi hướng dẫn đặt lại mật khẩu/i })
        .click();
      await expect(pageC.getByRole("status")).toContainText(/30 phút/i);
      await expect(
        pageC.getByRole("button", { name: /gửi lại hướng dẫn/i }),
      ).toBeDisabled();

      // 8. Fetch real Mailpit password_reset email and assert Nginx proof headers on /reset-password
      const resetEmail = await waitForPasswordResetEmail({
        recipientEmail: customerEmail,
        excludeMessageIds: [verifyEmail.messageId, changeNotice.messageId],
      });
      expect(resetEmail.resetUrl).toContain("/reset-password#token=");

      let resetApiCalls = 0;
      pageC.on("request", (req) => {
        if (
          req.method() === "POST" &&
          req.url().includes("/api/v1/auth/reset-password")
        ) {
          resetApiCalls += 1;
        }
      });

      const resetDocResponse = await pageC.goto(
        toBaseUrl(resetEmail.resetUrl, resolvedBase),
      );
      expect(resetDocResponse).not.toBeNull();
      const resetHeaders = resetDocResponse?.headers() ?? {};
      expect(resetHeaders["cache-control"]).toContain("no-store");
      expect(resetHeaders["referrer-policy"]).toBe("no-referrer");

      await expect(
        pageC.getByRole("heading", { name: /đặt lại mật khẩu/i }),
      ).toBeVisible();
      await expect(pageC).not.toHaveURL(/#token=/);
      await expectNoHorizontalOverflow(pageC);
      expect(resetApiCalls).toBe(0);

      // 9. 422 identity match preserves proof in RAM, then compliant password succeeds without auto-login
      await pageC.getByLabel(/^mật khẩu mới/i).fill(customerEmail);
      await pageC.getByLabel(/xác nhận mật khẩu/i).fill(customerEmail);
      await pageC.getByRole("button", { name: /đặt lại mật khẩu/i }).click();
      await expect(
        pageC.getByText(/không được trùng với email hoặc họ tên/i),
      ).toBeVisible();

      await pageC.getByLabel(/^mật khẩu mới/i).fill(resetPassword);
      await pageC.getByLabel(/xác nhận mật khẩu/i).fill(resetPassword);
      await pageC.getByRole("button", { name: /đặt lại mật khẩu/i }).click();

      await expect(pageC.getByRole("status")).toContainText(
        /đặt lại mật khẩu thành công/i,
      );
      await expect(
        pageC.getByRole("link", { name: /đến trang đăng nhập/i }),
      ).toBeVisible();
      await expectEmptyWebStorage(pageC);

      // 10. Mailpit receives credential_change_notice (password_reset)
      const resetNotice = await waitForCredentialChangeNoticeEmail({
        recipientEmail: customerEmail,
        expectedSubjectPattern: /đặt lại mật khẩu/i,
        excludeMessageIds: [
          verifyEmail.messageId,
          changeNotice.messageId,
          resetEmail.messageId,
        ],
      });
      expect(resetNotice.html).not.toContain("href=");

      // 11. Prior Session A is revoked immediately on reload
      await pageA.goto("/account/bookings");
      await expect(pageA).toHaveURL(/\/sign-in/);

      // 12. Replaying consumed reset link fails safely with invalid/used alert
      await pageC.goto(toBaseUrl(resetEmail.resetUrl, resolvedBase));
      await expect(pageC).not.toHaveURL(/#token=/);
      await pageC.getByLabel(/^mật khẩu mới/i).fill("AnotherValidPass!99");
      await pageC.getByLabel(/xác nhận mật khẩu/i).fill("AnotherValidPass!99");
      await pageC.getByRole("button", { name: /đặt lại mật khẩu/i }).click();
      await expect(pageC.getByRole("alert")).toContainText(
        /không hợp lệ|sử dụng|hết hạn/i,
      );

      // 13. Sign in with the new recovered password succeeds cleanly
      await signInViaUi(pageC, {
        email: customerEmail,
        password: resetPassword,
      });
      await expect(pageC).toHaveURL(/\/$/);
      await expectEmptyWebStorage(pageC);
    } finally {
      await contextA.close();
      await contextB.close();
      await contextC.close();
    }
  });

  test("Isolated Staff account changes password from OpsAdminShell lazy dialog without mutating shared demo accounts (768px & 1280px)", async ({
    page,
  }) => {
    const staffEmail = "staff.pwtest@cinema.local";
    const newStaffPassword = `StaffUpdated!${Date.now()}`;

    await page.setViewportSize({ width: 1280, height: 800 });
    await signInViaUi(page, {
      email: staffEmail,
      password: DEMO_PASSWORD,
    });

    await expect(page).toHaveURL(/\/operations\/showtimes$/);
    await expectNoHorizontalOverflow(page);

    // OpsAdminShell <nav> preserves exact Staff link list
    const nav = page.getByRole("navigation", { name: /điều hướng vận hành/i });
    await expect(nav.getByRole("link")).toHaveText(["Suất chiếu"]);

    // Open lazy ChangePasswordDialog from SidebarAccountFooter
    await page.getByRole("button", { name: /đổi mật khẩu/i }).click();
    const dialog = page.getByRole("dialog", { name: /đổi mật khẩu/i });
    await expect(dialog).toBeVisible();

    await dialog.getByLabel(/mật khẩu hiện tại/i).fill(DEMO_PASSWORD);
    await dialog.getByLabel(/^mật khẩu mới/i).fill(newStaffPassword);
    await dialog.getByLabel(/xác nhận mật khẩu mới/i).fill(newStaffPassword);
    await dialog.getByRole("button", { name: /cập nhật mật khẩu/i }).click();

    await expect(page).toHaveURL(/\/sign-in$/);
    await expect(page.getByRole("status")).toContainText(
      /đổi mật khẩu thành công/i,
    );
    await expectEmptyWebStorage(page);

    const notice = await waitForCredentialChangeNoticeEmail({
      recipientEmail: staffEmail,
      expectedSubjectPattern: /thay đổi mật khẩu/i,
    });
    expect(notice.html).not.toContain("href=");

    // Sign back in at 768px tablet viewport with new password
    await page.setViewportSize({ width: 768, height: 900 });
    await signInViaUi(page, {
      email: staffEmail,
      password: newStaffPassword,
    });
    await expect(page).toHaveURL(/\/operations\/showtimes$/);
    await expectNoHorizontalOverflow(page);
  });
});
