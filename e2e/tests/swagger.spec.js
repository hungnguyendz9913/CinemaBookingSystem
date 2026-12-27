import { expect, test } from "@playwright/test";

test("Core serves the OpenAPI contract through Web", async ({ request }) => {
  const response = await request.get("/openapi.json");
  expect(response.status()).toBe(200);
  expect(response.headers()["content-type"]).toMatch(/^application\/json\b/i);
  const contract = await response.json();
  expect(contract.openapi).toMatch(/^3\.1\./);
  expect(contract.paths["/api/v1/movies"].get.operationId).toBe(
    "listPublicMovies",
  );
});

test("Swagger assets load through Web", async ({ request }) => {
  const docs = await request.get("/docs/");
  expect(docs.status()).toBe(200);
  expect(docs.headers()["content-type"]).toMatch(/^text\/html\b/i);
  expect(await docs.text()).toContain('id="swagger-ui"');

  for (const [file, type, marker] of [
    ["swagger-ui.css", /^text\/css\b/i, ".swagger-ui"],
    [
      "swagger-ui-bundle.js",
      /^(application|text)\/javascript\b/i,
      "SwaggerUIBundle",
    ],
    [
      "swagger-ui-init.js",
      /^(application|text)\/javascript\b/i,
      "listPublicMovies",
    ],
  ]) {
    const asset = await request.get(`/docs/${file}`);
    expect(asset.status()).toBe(200);
    expect(asset.headers()["content-type"]).toMatch(type);
    expect(await asset.text()).toContain(marker);
  }
});

test("Swagger executes PUB-01 on the Web origin", async ({ page, baseURL }) => {
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const response = await page.goto("/docs");
  expect(response.status()).toBe(200);
  expect(response.headers()["content-type"]).toMatch(/^text\/html\b/i);
  expect(await response.text()).toContain('id="swagger-ui"');
  const operation = page.locator('[id$="-listPublicMovies"]');
  await operation.locator(".opblock-summary").click();
  await operation.getByRole("button", { name: "Try it out" }).click();
  const result = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return (
      url.origin === new URL(baseURL).origin &&
      url.pathname === "/api/v1/movies" &&
      response.request().method() === "GET"
    );
  });
  await operation.getByRole("button", { name: "Execute", exact: true }).click();
  const movies = await result;
  expect(movies.status()).toBe(200);
  expect(movies.headers()["content-type"]).toMatch(/^application\/json\b/i);
  await expect(
    operation
      .locator(".live-responses-table")
      .getByRole("cell", { name: "200", exact: true }),
  ).toBeVisible();
  expect(errors).toEqual([]);
});

test("documentation lookalikes retain the SPA fallback", async ({
  request,
}) => {
  const root = await request.get("/");
  expect(root.status()).toBe(200);
  const home = await root.text();
  expect(home).toContain('id="root"');
  for (const path of ["/docs-extra", "/openapi.json/extra", "/openapiXjson"]) {
    const response = await request.get(path);
    expect(response.status()).toBe(200);
    expect(await response.text()).toBe(home);
  }
});
