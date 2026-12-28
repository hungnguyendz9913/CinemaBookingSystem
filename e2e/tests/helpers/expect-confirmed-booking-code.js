import { expect } from "@playwright/test";

/** @param {import("@playwright/test").Page} page */
export async function expectConfirmedBookingCodeAfterReload(page) {
  const bookingId = new URL(page.url()).pathname.split("/")[2];
  const bookingPath = "/api/v1/bookings/" + bookingId;
  const responsePromise = page.waitForResponse((response) =>
    new URL(response.url()).pathname === bookingPath &&
    response.request().method() === "GET" &&
    response.ok(),
  );
  await page.reload();
  const { bookingCode, status } = await (await responsePromise).json();
  expect(status).toBe("confirmed");
  expect(typeof bookingCode === "string" && bookingCode.length > 0).toBe(true);
  await expect(page.getByText(bookingCode, { exact: true })).toBeVisible();
  expect(page.url().includes(bookingCode)).toBe(false);
}
