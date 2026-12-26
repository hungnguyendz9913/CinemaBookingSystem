import { describe, expect, it } from "vitest";
import { buildCoreOpenApiDocument } from "../../src/openapi/spec.js";

describe("Core OpenAPI 3.1 contract for Google OAuth & Profile.googleAccount (EXT-04)", () => {
  it("declares OAU-00..OAU-03 paths, operationIds, security, Cache-Control: no-store, and 429 Retry-After headers", () => {
    const doc = buildCoreOpenApiDocument();
    const expectedOps = [
      ["/api/v1/auth/google/config", "get", "getGoogleOAuthConfig"],
      ["/api/v1/auth/google/start", "post", "startGoogleSignIn"],
      ["/api/v1/auth/google/link/start", "post", "startGoogleAccountLink"],
      ["/api/v1/auth/google/callback", "post", "completeGoogleOAuth"],
    ];

    for (const [path, method, operationId] of expectedOps) {
      const op = /** @type {any} */ (doc.paths?.[path]?.[method]);
      expect(op, `${method.toUpperCase()} ${path}`).toBeDefined();
      expect(op.operationId).toBe(operationId);
      expect(op.responses?.["200"]?.headers?.["Cache-Control"]).toBeDefined();
      if (method === "post") {
        expect(op.responses?.["429"]?.headers?.["Retry-After"]).toBeDefined();
      }
    }

    const startOp = /** @type {any} */ (
      doc.paths?.["/api/v1/auth/google/start"]?.post
    );
    expect(startOp.responses?.["200"]?.headers?.["Set-Cookie"]).toBeDefined();

    const linkStartOp = /** @type {any} */ (
      doc.paths?.["/api/v1/auth/google/link/start"]?.post
    );
    expect(linkStartOp.security).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ BearerAuth: [] }),
      ]),
    );
    expect(
      linkStartOp.responses?.["200"]?.headers?.["Set-Cookie"],
    ).toBeDefined();

    const callbackOp = /** @type {any} */ (
      doc.paths?.["/api/v1/auth/google/callback"]?.post
    );
    expect(
      callbackOp.responses?.["200"]?.headers?.["Set-Cookie"],
    ).toBeDefined();
    expect(callbackOp.responses?.["400"]).toBeDefined();
    expect(callbackOp.responses?.["401"]).toBeDefined();
    expect(callbackOp.responses?.["403"]).toBeDefined();
    expect(callbackOp.responses?.["409"]).toBeDefined();
    expect(callbackOp.responses?.["503"]).toBeDefined();
  });

  it("exposes GoogleAccountStatus on AccountProfile without providerSubject and includes all AUTH_OAUTH_* error codes", () => {
    const doc = buildCoreOpenApiDocument();
    const schemas = /** @type {any} */ (doc.components?.schemas ?? {});

    expect(schemas.GoogleAccountStatus).toBeDefined();
    expect(Object.keys(schemas.GoogleAccountStatus.properties ?? {}).sort()).toEqual([
      "canLink",
      "linked",
      "linkedAt",
    ]);
    expect(schemas.AccountProfile?.properties?.googleAccount).toBeDefined();

    const errorCodes = schemas.ErrorEnvelope?.properties?.code?.enum ?? [];
    for (const code of [
      "AUTH_OAUTH_INVALID",
      "AUTH_OAUTH_CANCELLED",
      "AUTH_OAUTH_INELIGIBLE",
      "AUTH_OAUTH_LINK_CONFLICT",
      "AUTH_OAUTH_UNAVAILABLE",
    ]) {
      expect(errorCodes).toContain(code);
    }
  });
});
