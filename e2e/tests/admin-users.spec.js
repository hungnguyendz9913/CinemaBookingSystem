import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import {
  DEMO_PASSWORD,
  expectNoHorizontalOverflow,
  signInViaUi,
} from "./helpers/auth-ui.js";
import { waitForVerificationEmail } from "./helpers/mailpit.js";

test("UC-21 Administrator invites, resends and locks an operational account", async ({
  page,
  browser,
}) => {
  test.setTimeout(135_000);
  const email = `staff-${randomUUID()}@example.test`;
  const password = "E2eInvitationPassword!39";
  await page.setViewportSize({ width: 768, height: 850 });
  await signInViaUi(page, {
    email: "admin@cinema.local",
    password: DEMO_PASSWORD,
    query: "?returnTo=/admin/users",
  });
  await page.getByRole("link", { name: "Mời nhân viên" }).click();
  await page.getByLabel("Họ và tên").fill("Nguyễn Nhân Viên");
  await page.getByLabel("Email", { exact: true }).fill(email);
  const cluster = page.getByLabel("Cụm rạp");
  const available = cluster.locator("option").nth(1);
  await expect(available).toHaveCount(1);
  await cluster.selectOption({ index: 1 });
  await page.getByRole("button", { name: "Gửi lời mời" }).click();
  await expect(page.getByText("Lời mời đã được tiếp nhận.")).toBeVisible();
  await expectNoHorizontalOverflow(page);
  const first = await waitForVerificationEmail({ recipientEmail: email });
  expect(first.subject).toContain("Lời mời");

  const resend = page.getByRole("button", { name: "Gửi lại lời mời" });
  async function sendResend() {
    const [response] = await Promise.all([
      page.waitForResponse((response) =>
        response.request().method() === "POST" &&
        /^\/api\/v1\/admin\/users\/[^/]+\/invitations\/resend$/.test(new URL(response.url()).pathname)
      ),
      resend.click(),
    ]);
    return response;
  }

  let response = await sendResend();
  expect(response.status()).toBe(429);
  const cooldown = page.getByRole("alert");
  await expect(cooldown).toContainText(/Thử lại sau \d+ giây/);
  const name = page.getByLabel("Họ và tên");
  await name.fill("Nguyễn Nhân Viên Chưa Lưu");

  // Core and the test runner can measure elapsed time differently.
  const resendDeadline = performance.now() + 90_000;
  while (response.status() === 429) {
    const seconds = Number(await response.headerValue("retry-after"));
    expect(Number.isSafeInteger(seconds) && seconds > 0).toBe(true);
    const delayMs = (seconds + 1) * 1_000;
    expect(delayMs).toBeLessThanOrEqual(resendDeadline - performance.now());
    await new Promise((resolve) => setTimeout(resolve, delayMs));
    response = await sendResend();
  }
  expect(response.status()).toBe(202);
  await expect(
    page.getByText("Yêu cầu gửi lại lời mời đã được tiếp nhận."),
  ).toBeVisible();
  await expect(name).toHaveValue("Nguyễn Nhân Viên Chưa Lưu");
  const replacement = await waitForVerificationEmail({
    recipientEmail: email,
    excludeMessageId: first.messageId,
  });
  expect(replacement.verificationUrl).not.toEqual(first.verificationUrl);

  const staffContext = await browser.newContext({
    viewport: { width: 360, height: 800 },
  });
  try {
    const staff = await staffContext.newPage();
    await staff.goto(replacement.verificationUrl);
    await expect(
      staff.getByRole("heading", { name: /xác thực email/i }),
    ).toBeVisible();
    await expect(staff).not.toHaveURL(/#token=/);
    for (const width of [360, 768, 1280, 360]) {
      await staff.setViewportSize({ width, height: 800 });
      await expectNoHorizontalOverflow(staff);
    }
    await staff.getByLabel(/^mật khẩu mới/i).fill(password);
    await staff.getByLabel(/xác nhận mật khẩu/i).fill(password);
    await staff.getByRole("button", { name: /kích hoạt tài khoản/i }).click();
    await expect(
      staff.getByRole("link", { name: /đến trang đăng nhập/i }),
    ).toBeVisible();
    await signInViaUi(staff, { email, password });
    await expect(staff).toHaveURL(/\/operations\/showtimes/);

    await page.setViewportSize({ width: 1280, height: 850 });
    await page.reload();
    await page.getByLabel("Khóa tài khoản").check();
    await page.getByLabel(/các phiên đăng nhập hiện tại sẽ kết thúc/i).check();
    await page.getByRole("button", { name: "Lưu thay đổi" }).click();
    await expect(page.getByText(/đã lưu tài khoản.*kết thúc/i)).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await staff.reload();
    await expect(staff).toHaveURL(/\/sign-in/);
  } finally {
    await staffContext.close();
  }
});
