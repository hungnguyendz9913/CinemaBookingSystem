import { expect, test } from "@playwright/test";

const spaPaths = ["/", "/login", "/reset-password", "/auth/google/callback"];

for (const path of spaPaths) {
  test(`SPA ${path} sends browser protection headers`, async ({ request }) => {
    const response = await request.get(path);
    expect(response.status()).toBe(200);
    const headers = response.headers();
    expect(headers["content-type"]).toContain("text/html");
    const csp = headers["content-security-policy"] ?? "";
    for (const directive of ["default-src 'self'", "script-src 'self'", "object-src 'none'", "base-uri 'self'", "frame-ancestors 'none'"])
      expect(csp).toContain(directive);
    expect(csp).not.toMatch(/script-src[^;]*unsafe/);
    expect(headers["x-frame-options"]).toBe("DENY");
    expect(headers["x-content-type-options"]).toBe("nosniff");
    if (["/reset-password", "/auth/google/callback"].includes(path)) {
      expect(headers["cache-control"]).toBe("no-store");
      expect(headers["referrer-policy"]).toBe("no-referrer");
    }
  });
}

test("JS and CSS assets are compressed, including behind another proxy", async ({ request }) => {
  const html = await (await request.get("/")).text();
  const assets = [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+\.(?:js|css))"/g)].map(([, asset]) => asset);
  expect(assets.some((asset) => asset.endsWith(".js"))).toBe(true);
  expect(assets.some((asset) => asset.endsWith(".css"))).toBe(true);
  for (const asset of assets) {
    for (const via of [undefined, "1.1 Caddy"]) {
      const response = await request.get(asset, { headers: { "Accept-Encoding": "gzip", ...(via ? { Via: via } : {}) } });
      expect(response.headers()["content-encoding"], asset).toBe("gzip");
      expect(response.headers().vary).toContain("Accept-Encoding");
      expect(response.headers()["x-content-type-options"]).toBe("nosniff");
    }
  }
});

test("Core keeps ownership of API and SSR headers", async ({ request }) => {
  for (const path of ["/api/v1/auth/google/config", "/share/unknown"]) {
    const response = await request.get(path);
    const policies = response.headersArray().filter(({ name }) => name.toLowerCase() === "content-security-policy");
    expect(policies, path).toHaveLength(1);
    expect(policies[0].value).not.toContain("api.cloudinary.com");
  }
});

test("the SPA renders and allows only its Cloudinary integrations under the policy", async ({ page }) => {
  await page.addInitScript(() => {
    /** @type {any} */ (window).cspViolations = [];
    document.addEventListener("securitypolicyviolation", (event) =>
      /** @type {any} */ (window).cspViolations.push(event.effectiveDirective + " " + event.blockedURI));
  });
  await page.route("https://*.cloudinary.com/**", (route) => route.fulfill({ status: 200, body: "{}",
    headers: { "Access-Control-Allow-Origin": "*" } }));
  await page.goto("/");
  await expect(page.locator("#root")).not.toBeEmpty();
  await page.evaluate(() => fetch("https://api.cloudinary.com/v1_1/demo/image/upload", { method: "POST" }));
  expect(await page.evaluate(() => /** @type {any} */ (window).cspViolations)).toEqual([]);
  const blocked = await page.evaluate(() => fetch("https://outside.example.test/").then(() => false, () => true));
  expect(blocked).toBe(true);
  await expect.poll(() => page.evaluate(() => /** @type {any} */ (window).cspViolations.join())).toContain("connect-src");
});
