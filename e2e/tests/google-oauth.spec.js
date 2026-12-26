import { expect, test } from "@playwright/test";
import {
  DEMO_PASSWORD,
  expectEmptyWebStorage,
  expectNoHorizontalOverflow,
  signInViaUi,
} from "./helpers/auth-ui.js";
import { waitForVerificationEmail } from "./helpers/mailpit.js";

const STUB_URL = process.env.GOOGLE_OIDC_STUB_URL ?? "http://google-oidc-stub:4099";

/**
 * Queue the next consent/ID-token response on the disposable local Google OIDC stub.
 * @param {import("@playwright/test").APIRequestContext} request
 * @param {Record<string, unknown>} directive
 */
async function setNextStubResponse(request, directive) {
  const res = await request.post(`${STUB_URL}/__stub/next`, {
    data: directive,
  });
  expect(res.ok()).toBe(true);
}

/**
 * Rewrite container-origin verification links to Playwright BASE_URL origin.
 * @param {string} rawUrl
 * @param {string} baseUrl
 */
function toBaseUrl(rawUrl, baseUrl) {
  const parsed = new URL(rawUrl);
  const base = new URL(baseUrl);
  return `${base.origin}${parsed.pathname}${parsed.search}${parsed.hash}`;
}

test.describe("Google Sign-in & Explicit Profile Linking E2E (Issue #75, EXT-04, BR-104)", () => {
  test("New Gmail Customer sign-in, Nginx callback headers, empty Web Storage, Google-only profile & responsive viewports", async ({
    page,
    request,
    baseURL,
  }) => {
    const resolvedBase = baseURL ?? "http://localhost:3000";
    const uniqueId = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;
    const gmailAddress = `e2e.google.new.${uniqueId}@gmail.com`;
    const googleSub = `e2e-sub-new-${uniqueId}`;

    // Verify Nginx sets Cache-Control: no-store and Referrer-Policy: no-referrer on /auth/google/callback
    const callbackDocRes = await request.get(`${resolvedBase}/auth/google/callback`);
    expect(callbackDocRes.status()).toBe(200);
    expect(callbackDocRes.headers()["cache-control"]).toContain("no-store");
    expect(callbackDocRes.headers()["referrer-policy"]).toBe("no-referrer");

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/sign-in");
    await expect(
      page.getByRole("button", { name: /tiếp tục với google/i }),
    ).toBeVisible();
    await expectNoHorizontalOverflow(page);

    // Also verify SCR-AUTH-02 (/register) shows Tiếp tục với Google cleanly
    await page.goto("/register");
    await expect(
      page.getByRole("button", { name: /tiếp tục với google/i }),
    ).toBeVisible();
    await expectNoHorizontalOverflow(page);

    await setNextStubResponse(request, {
      action: "approve",
      sub: googleSub,
      email: gmailAddress,
      email_verified: true,
      name: "Nguyễn Google Mới",
    });

    await page.getByRole("button", { name: /tiếp tục với google/i }).click();

    // Lands cleanly on Customer home "/" with zero code/state in URL and zero Web Storage
    await expect(page).toHaveURL(/\/$/);
    await expect(page).not.toHaveURL(/[?&](code|state)=/);
    await expectEmptyWebStorage(page);

    const nav = page.getByRole("navigation", { name: /điều hướng chính/i });
    await expect(nav.getByRole("link", { name: "Hồ sơ" })).toBeVisible();

    // Navigate to SCR-ACC-01 -> shows linked Google-only state with local password/email-change hidden
    await nav.getByRole("link", { name: "Hồ sơ" }).click();
    await expect(page).toHaveURL(/\/account\/profile$/);
    await expect(page.getByText(/đã liên kết google/i)).toBeVisible();
    await expect(page.getByLabel(/^email$/i)).toHaveValue(gmailAddress);
    await expect(
      page.getByRole("button", { name: /^liên kết google$/i }),
    ).toHaveCount(0);
    await expect(page.getByRole("button", { name: /đổi email/i })).toHaveCount(
      0,
    );
    await expectEmptyWebStorage(page);

    // Responsive checks at 1280px, 768px, 360px
    await expectNoHorizontalOverflow(page);
    await page.setViewportSize({ width: 768, height: 1024 });
    await expectNoHorizontalOverflow(page);
    await page.setViewportSize({ width: 360, height: 800 });
    await expectNoHorizontalOverflow(page);
  });

  test("Local email collision, non-authoritative domain, and consent cancellation return safe non-enumerating feedback with zero session", async ({
    page,
    request,
  }) => {
    const uniqueId = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;

    // 1. Local email collision (demo Customer exists locally, not linked) -> 403 AUTH_OAUTH_INELIGIBLE
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/sign-in");
    await setNextStubResponse(request, {
      action: "approve",
      sub: `e2e-sub-collision-${uniqueId}`,
      email: "customer@cinema.local",
      email_verified: true,
      name: "Collision User",
    });
    await page.getByRole("button", { name: /tiếp tục với google/i }).click();

    await expect(page).toHaveURL(/\/auth\/google\/callback$/);
    const collisionAlert = page.getByRole("alert");
    await expect(collisionAlert).toBeVisible();
    const collisionText = (await collisionAlert.textContent()) ?? "";
    expect(collisionText).toMatch(/không thể đăng nhập bằng google/i);
    await expectEmptyWebStorage(page);
    await expect(
      page.getByRole("button", { name: /đăng xuất/i }),
    ).toHaveCount(0);

    // 2. Non-authoritative domain without Workspace hd -> identical safe 403 guidance
    await page.getByRole("link", { name: /quay lại đăng nhập/i }).click();
    await expect(page).toHaveURL(/\/sign-in$/);
    await setNextStubResponse(request, {
      action: "approve",
      sub: `e2e-sub-nonauth-${uniqueId}`,
      email: `nonauth.${uniqueId}@example.org`,
      email_verified: true,
      name: "Non Auth User",
    });
    await page.getByRole("button", { name: /tiếp tục với google/i }).click();

    await expect(page).toHaveURL(/\/auth\/google\/callback$/);
    const nonAuthAlert = page.getByRole("alert");
    await expect(nonAuthAlert).toBeVisible();
    expect(await nonAuthAlert.textContent()).toBe(collisionText);
    await expect(
      page.getByRole("button", { name: /đăng xuất/i }),
    ).toHaveCount(0);

    // 3. Consent cancellation at mobile 360x800 clears URL and offers safe return to /sign-in
    await page.setViewportSize({ width: 360, height: 800 });
    await page.getByRole("link", { name: /quay lại đăng nhập/i }).click();
    await expect(page).toHaveURL(/\/sign-in$/);
    await expectNoHorizontalOverflow(page);

    await setNextStubResponse(request, { action: "cancel" });
    await page.getByRole("button", { name: /tiếp tục với google/i }).click();

    await expect(page).toHaveURL(/\/auth\/google\/callback$/);
    await expect(page).not.toHaveURL(/[?&](error|state)=/);
    await expect(page.getByText(/đã hủy xác thực google/i)).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await page.getByRole("link", { name: /quay lại đăng nhập/i }).click();
    await expect(page).toHaveURL(/\/sign-in$/);
  });

  test("Explicit profile linking preserves booking history & session across errors, enforces unique subject, and survives provider email change", async ({
    page,
    request,
    baseURL,
  }) => {
    const resolvedBase = baseURL ?? "http://localhost:3000";
    const uniqueId = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;
    const linkedSub = `e2e-sub-demo-customer-${uniqueId}`;

    await page.setViewportSize({ width: 1280, height: 800 });

    // 1. Sign in as demo Customer who already has 2 seeded bookings
    await signInViaUi(page, {
      email: "customer@cinema.local",
      password: DEMO_PASSWORD,
    });
    await expect(page).toHaveURL(/\/$/);

    await page.goto("/account/bookings");
    await expect(page.locator("tbody tr")).toHaveCount(2);

    // 2. Open SCR-ACC-01 -> Chưa liên kết Google -> wrong password preserves session
    await page.goto("/account/profile");
    await expect(page.getByText(/chưa liên kết google/i)).toBeVisible();
    await page.getByRole("button", { name: /^liên kết google$/i }).click();
    await page.getByLabel(/mật khẩu hiện tại/i).fill("WrongPassword!999");
    await page
      .getByRole("button", { name: /tiếp tục xác nhận với google/i })
      .click();
    await expect(page.getByText(/mật khẩu hiện tại không đúng/i)).toBeVisible();
    await expect(
      page.getByRole("button", { name: /đăng xuất/i }),
    ).toBeVisible();

    // 3. Valid password + mismatched Google email -> 409 AUTH_OAUTH_LINK_CONFLICT preserves active session
    await setNextStubResponse(request, {
      action: "approve",
      sub: `e2e-sub-mismatch-${uniqueId}`,
      email: `mismatch.${uniqueId}@gmail.com`,
      email_verified: true,
      name: "Mismatched Email",
    });
    await page.getByLabel(/mật khẩu hiện tại/i).fill(DEMO_PASSWORD);
    await page
      .getByRole("button", { name: /tiếp tục xác nhận với google/i })
      .click();

    await expect(page).toHaveURL(/\/auth\/google\/callback$/);
    await expect(page.getByRole("alert")).toContainText(
      /không thể liên kết tài khoản google/i,
    );
    await expect(
      page.getByRole("button", { name: /đăng xuất/i }),
    ).toBeVisible();
    await page.getByRole("link", { name: /quay lại hồ sơ/i }).click();
    await expect(page).toHaveURL(/\/account\/profile$/);
    await expect(page.getByText(/chưa liên kết google/i)).toBeVisible();

    // 4. Valid password + matching verified non-Gmail email -> links cleanly & preserves bookings + session
    await setNextStubResponse(request, {
      action: "approve",
      sub: linkedSub,
      email: "customer@cinema.local",
      email_verified: true,
      name: "Demo Customer Google",
    });
    await page.getByRole("button", { name: /^liên kết google$/i }).click();
    await page.getByLabel(/mật khẩu hiện tại/i).fill(DEMO_PASSWORD);
    await page
      .getByRole("button", { name: /tiếp tục xác nhận với google/i })
      .click();

    await expect(page).toHaveURL(/\/account\/profile$/);
    await expect(page.getByText(/đã liên kết google/i)).toBeVisible();
    await expect(
      page.getByRole("button", { name: /^liên kết google$/i }),
    ).toHaveCount(0);
    await expectEmptyWebStorage(page);

    await page.goto("/account/bookings");
    await expect(page.locator("tbody tr")).toHaveCount(2);

    // 5. Logout & verify second Customer cannot hijack the already-linked (google, sub)
    await page.getByRole("button", { name: /đăng xuất/i }).click();
    await expect(page).toHaveURL(/\/sign-in$/);

    const secondEmail = `e2e.second.${uniqueId}@example.com`;
    const secondPass = "SecondCustomer!2026";
    await page.goto("/register");
    await page.getByLabel(/họ tên/i).fill("Khách Hàng Thứ Hai");
    await page.getByLabel(/email/i).fill(secondEmail);
    await page.getByRole("button", { name: /^đăng ký$/i }).click();
    await expect(page.getByRole("status")).toContainText(/kiểm tra email/i);
    const verifyMail = await waitForVerificationEmail({
      recipientEmail: secondEmail,
    });
    await page.goto(toBaseUrl(verifyMail.verificationUrl, resolvedBase));
    await page.getByLabel(/^mật khẩu mới/i).fill(secondPass);
    await page.getByLabel(/xác nhận mật khẩu/i).fill(secondPass);
    await page.getByRole("button", { name: /kích hoạt tài khoản/i }).click();
    await expect(page.getByRole("status")).toContainText(/xác thực thành công/i);

    await signInViaUi(page, { email: secondEmail, password: secondPass });
    await expect(page).toHaveURL(/\/$/);
    await page.goto("/account/profile");
    await setNextStubResponse(request, {
      action: "approve",
      sub: linkedSub,
      email: secondEmail,
      email_verified: true,
      name: "Duplicate Sub Attempt",
    });
    await page.getByRole("button", { name: /^liên kết google$/i }).click();
    await page.getByLabel(/mật khẩu hiện tại/i).fill(secondPass);
    await page
      .getByRole("button", { name: /tiếp tục xác nhận với google/i })
      .click();

    await expect(page).toHaveURL(/\/auth\/google\/callback$/);
    await expect(page.getByRole("alert")).toContainText(
      /không thể liên kết tài khoản google/i,
    );
    await expect(
      page.getByRole("button", { name: /đăng xuất/i }),
    ).toBeVisible();
    await page.getByRole("link", { name: /quay lại hồ sơ/i }).click();
    await expect(page).toHaveURL(/\/account\/profile$/);
    await expect(page.getByText(/chưa liên kết google/i)).toBeVisible();

    // 6. Logout second Customer -> sign in via Google with linkedSub AND changed provider email
    await page.getByRole("button", { name: /đăng xuất/i }).click();
    await expect(page).toHaveURL(/\/sign-in$/);

    await setNextStubResponse(request, {
      action: "approve",
      sub: linkedSub,
      email: `changed.provider.${uniqueId}@gmail.com`,
      email_verified: true,
      name: "Changed Provider Name",
    });
    await page.getByRole("button", { name: /tiếp tục với google/i }).click();
    await expect(page).toHaveURL(/\/$/);
    await expectEmptyWebStorage(page);

    // Local email & booking history remain strictly unchanged!
    await page.goto("/account/profile");
    await expect(page.getByLabel(/^email$/i)).toHaveValue(
      "customer@cinema.local",
    );
    await expect(page.getByText(/đã liên kết google/i)).toBeVisible();
    await page.goto("/account/bookings");
    await expect(page.locator("tbody tr")).toHaveCount(2);
  });
});
