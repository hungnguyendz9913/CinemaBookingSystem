import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { DEMO_PASSWORD, expectNoHorizontalOverflow, signInViaUi } from "./helpers/auth-ui.js";
import { adminFixtureHeaders, publishSchedulingRoom } from "./helpers/showtime-fixtures.js";

/** @param {import("@playwright/test").APIRequestContext} request @param {string} origin */
async function openShowtime(request, origin) {
  const headers = await adminFixtureHeaders(request, origin);
  const cluster = await request.post("/api/v1/admin/cinema-clusters", {
    headers, data: { name: `Seats ${randomUUID()}`, location: "Quận 1" },
  });
  expect(cluster.status()).toBe(201);
  const { id: clusterId } = await cluster.json();
  const room = await publishSchedulingRoom(request, headers, clusterId);
  const options = await request.get("/api/v1/operations/showtime-options?type=movie", { headers });
  expect(options.ok()).toBe(true);
  const { items: [movie] } = await options.json();
  const showtime = await request.post("/api/v1/operations/showtimes", { headers,
    data: { movieId: movie.id, roomId: room.id, format: "2d", scheduledStart: new Date(Date.now() + 3_600_000).toISOString() },
  });
  expect(showtime.status()).toBe(201);
  const { id } = await showtime.json();
  const opened = await request.post(`/api/v1/operations/showtimes/${id}/transitions`, {
    headers: { ...headers, "Idempotency-Key": randomUUID() }, data: { action: "open_sales" },
  });
  expect(opened.ok()).toBe(true);
  return `/showtimes/${id}/seats`;
}

test("Guest reserves a seat while a second browser sees the committed hold", async ({ page, browser, request, baseURL }) => {
  const path = await openShowtime(request, new URL(baseURL).origin);
  const watcherContext = await browser.newContext({ baseURL });
  try {
    const watcher = await watcherContext.newPage();
    await watcher.goto(path);
    await expect(watcher.getByText("Đang đồng bộ trực tiếp")).toBeVisible();
    await page.setViewportSize({ width: 360, height: 760 });
    await page.goto(path);
    await page.getByRole("button", { name: /A1.*Còn trống/i }).click();
    await page.getByRole("button", { name: "Giữ ghế" }).click();
    await expect(page.getByText("Thời gian giữ ghế")).toBeVisible();
    if (new URL(baseURL).protocol === "http:") {
      const cookies = await page.context().cookies(new URL("/api/v1", baseURL).href);
      expect(cookies).toContainEqual(expect.objectContaining({ name: "guest_checkout", secure: false }));
    }
    await expect(watcher.getByRole("button", { name: /A1.*Đang được giữ/i })).toBeDisabled({ timeout: 5000 });
    for (const width of [360, 768, 1280]) {
      await page.setViewportSize({ width, height: 760 });
      await expectNoHorizontalOverflow(page);
    }
  } finally {
    await watcherContext.close();
  }
});

test("Customer holds a seat and a browser with WebSocket blocked recovers through REST", async ({ page, browser, request, baseURL }) => {
  const path = await openShowtime(request, new URL(baseURL).origin);
  const watcherContext = await browser.newContext({ baseURL });
  try {
    const watcher = await watcherContext.newPage();
    await watcher.routeWebSocket("**/ws", (socket) => socket.close());
    await watcher.goto(path);
    await expect(watcher.getByText("Đang cập nhật định kỳ")).toBeVisible();
    await signInViaUi(page, {
      email: "customer@cinema.local",
      password: DEMO_PASSWORD,
      query: `?returnTo=${encodeURIComponent(path)}`,
    });
    await expect(page).toHaveURL(new URL(path, baseURL).href);
    await page.getByRole("button", { name: /A1.*Còn trống/i }).click();
    const holdRequest = page.waitForRequest((request) =>
      request.method() === "POST" && new URL(request.url()).pathname.endsWith("/holds"));
    await page.getByRole("button", { name: "Giữ ghế" }).click();
    const authorization = await (await holdRequest).headerValue("authorization");
    expect(authorization?.startsWith("Bearer ")).toBe(true);
    await expect(page.getByText("Thời gian giữ ghế")).toBeVisible();
    await expect(watcher.getByRole("button", { name: /A1.*Đang được giữ/i })).toBeDisabled({ timeout: 7000 });
  } finally {
    await watcherContext.close();
  }
});
