import { expect } from "@playwright/test";

export const DEMO_PASSWORD = "DemoPassword123!";

/**
 * Sign in through SCR-AUTH-01 using accessible Vietnamese labels.
 * @param {import("@playwright/test").Page} page
 * @param {{ email: string, password: string, query?: string }} creds
 */
export async function signInViaUi(page, { email, password, query = "" }) {
  await page.goto(`/sign-in${query}`);
  await expect(
    page.getByRole("heading", { name: /đăng nhập tài khoản/i }),
  ).toBeVisible();
  await page.getByLabel(/email/i).fill(email);
  await page.getByLabel(/^mật khẩu/i).fill(password);
  await page.getByRole("button", { name: /^đăng nhập$/i }).click();
}

/**
 * Assert that neither localStorage nor sessionStorage holds any token or session flags (SEC-01/02).
 * @param {import("@playwright/test").Page} page
 */
export async function expectEmptyWebStorage(page) {
  const sizes = await page.evaluate(() => ({
    local: window.localStorage.length,
    session: window.sessionStorage.length,
  }));
  expect(sizes).toEqual({ local: 0, session: 0 });
}

/**
 * Assert zero page-wide horizontal overflow at the current viewport width (UI-03).
 * @param {import("@playwright/test").Page} page
 */
export async function expectNoHorizontalOverflow(page) {
  const fits = await page.evaluate(
    () => document.documentElement.scrollWidth <= window.innerWidth,
  );
  expect(fits).toBe(true);
}
