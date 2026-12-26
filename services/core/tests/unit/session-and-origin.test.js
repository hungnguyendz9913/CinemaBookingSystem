import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import bcrypt from "bcrypt";
import { ERROR_CODES, ROLES } from "@cinema-booking-system/shared/contracts";
import {
  createOriginCheck,
  extractTrustedOrigin,
} from "../../src/middlewares/origin-check.js";
import {
  buildClearRefreshCookieOptions,
  buildRefreshCookieOptions,
  createSessionService,
  generateRefreshToken,
  toAuthUserDto,
} from "../../src/services/session-service.js";
import { buildCoreOpenApiDocument } from "../../src/openapi/spec.js";
import { toYaml, writeCoreOpenApiFile } from "../../src/openapi/generate.js";

const ALLOWED_ORIGINS = new Set(["http://localhost:3000", "http://web:3000"]);

describe("Core Origin/Referer check, session helpers & OpenAPI unit tests", () => {
  it("accepts exact allowlisted Origin header", () => {
    expect(
      extractTrustedOrigin({
        originHeader: "http://localhost:3000",
        refererHeader: undefined,
        allowedOrigins: ALLOWED_ORIGINS,
      }),
    ).toBe("http://localhost:3000");

    expect(
      extractTrustedOrigin({
        originHeader: "http://web:3000",
        refererHeader: undefined,
        allowedOrigins: ALLOWED_ORIGINS,
      }),
    ).toBe("http://web:3000");
  });

  it("rejects untrusted or null Origin even when Referer is allowlisted", () => {
    expect(
      extractTrustedOrigin({
        originHeader: "https://evil.example",
        refererHeader: "http://localhost:3000/sign-in",
        allowedOrigins: ALLOWED_ORIGINS,
      }),
    ).toBeNull();

    expect(
      extractTrustedOrigin({
        originHeader: "null",
        refererHeader: "http://localhost:3000/sign-in",
        allowedOrigins: ALLOWED_ORIGINS,
      }),
    ).toBeNull();

    expect(
      extractTrustedOrigin({
        originHeader: "http://localhost:3000/extra-path",
        refererHeader: undefined,
        allowedOrigins: ALLOWED_ORIGINS,
      }),
    ).toBeNull();
  });

  it("falls back to allowlisted Referer origin only when Origin header is absent", () => {
    expect(
      extractTrustedOrigin({
        originHeader: undefined,
        refererHeader: "http://localhost:3000/sign-in?returnUrl=%2Fbookings",
        allowedOrigins: ALLOWED_ORIGINS,
      }),
    ).toBe("http://localhost:3000");
  });

  it("rejects when both Origin and Referer are missing or Referer is untrusted/non-http", () => {
    expect(
      extractTrustedOrigin({
        originHeader: undefined,
        refererHeader: undefined,
        allowedOrigins: ALLOWED_ORIGINS,
      }),
    ).toBeNull();

    expect(
      extractTrustedOrigin({
        originHeader: undefined,
        refererHeader: "https://attacker.test/csrf",
        allowedOrigins: ALLOWED_ORIGINS,
      }),
    ).toBeNull();

    expect(
      extractTrustedOrigin({
        originHeader: undefined,
        refererHeader: "javascript:alert(1)",
        allowedOrigins: ALLOWED_ORIGINS,
      }),
    ).toBeNull();
  });

  it("createOriginCheck middleware passes trusted requests and rejects untrusted with 403 AUTH_ORIGIN_FORBIDDEN", () => {
    const middleware = createOriginCheck(ALLOWED_ORIGINS);

    const okNext = vi.fn();
    middleware(
      /** @type {any} */ ({
        get: (name) =>
          name.toLowerCase() === "origin" ? "http://localhost:3000" : undefined,
      }),
      /** @type {any} */ ({}),
      okNext,
    );
    expect(okNext).toHaveBeenCalledWith();

    const failNext = vi.fn();
    middleware(
      /** @type {any} */ ({
        get: () => undefined,
      }),
      /** @type {any} */ ({}),
      failNext,
    );
    expect(failNext).toHaveBeenCalledTimes(1);
    const err = failNext.mock.calls[0][0];
    expect(err.statusCode).toBe(403);
    expect(err.code).toBe(ERROR_CODES.AUTH_ORIGIN_FORBIDDEN);
  });

  it("toAuthUserDto exposes strictly allowlisted fields and omits sensitive columns", () => {
    const dto = toAuthUserDto({
      id: "aaaa1111-1111-4111-8111-111111111111",
      email: "staff.q1@cinema.local",
      full_name: "Trần Nhân Viên Q1",
      role_code: ROLES.STAFF,
      cinema_cluster_id: "11111111-1111-4111-8111-111111111111",
      password_hash: "$2b$10$secret",
      token_hash: "deadbeef",
      session_version: 3,
      is_locked: false,
      phone: "0901000002",
    });

    expect(dto).toEqual({
      id: "aaaa1111-1111-4111-8111-111111111111",
      email: "staff.q1@cinema.local",
      fullName: "Trần Nhân Viên Q1",
      role: ROLES.STAFF,
      cinemaClusterId: "11111111-1111-4111-8111-111111111111",
      hasLocalPassword: true,
    });
    expect("password_hash" in dto).toBe(false);
    expect("token_hash" in dto).toBe(false);
    expect("session_version" in dto).toBe(false);
    expect("is_locked" in dto).toBe(false);
    expect("phone" in dto).toBe(false);

    const googleOnlyDto = toAuthUserDto({
      id: "bbbb2222-2222-4222-8222-222222222222",
      email: "google@cinema.local",
      full_name: "Khách Google",
      role_code: ROLES.CUSTOMER,
      cinema_cluster_id: null,
      password_hash: null,
    });
    expect(googleOnlyDto.hasLocalPassword).toBe(false);
  });

  it("builds strict HttpOnly SameSite=Strict refresh cookie options and CSPRNG base64url tokens", () => {
    const setOpts = buildRefreshCookieOptions({ COOKIE_SECURE: true });
    expect(setOpts).toMatchObject({
      httpOnly: true,
      sameSite: "strict",
      path: "/api/v1/auth",
      secure: true,
      maxAge: 7 * 24 * 60 * 60 * 1000,
    });

    const clearOpts = buildClearRefreshCookieOptions({ COOKIE_SECURE: false });
    expect(clearOpts).toMatchObject({
      httpOnly: true,
      sameSite: "strict",
      path: "/api/v1/auth",
      secure: false,
      maxAge: 0,
    });
    expect(clearOpts.expires).toBeInstanceOf(Date);
    expect(clearOpts.expires.getTime()).toBe(0);

    const tokenA = generateRefreshToken();
    const tokenB = generateRefreshToken();
    expect(tokenA).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(tokenB).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(tokenA).not.toBe(tokenB);
  });

  it("executes consistent bcrypt password comparison on unknown, unverified, wrong-password, and locked logins", async () => {
    const validHash = await bcrypt.hash("CorrectPass123", 4);
    const compareSpy = vi.fn((plain, hash) => bcrypt.compare(plain, hash));

    const usersByEmail = new Map([
      [
        "unverified@cinema.local",
        {
          id: "bbbb1111-1111-4111-8111-111111111111",
          email: "unverified@cinema.local",
          full_name: "Unverified User",
          password_hash: null,
          role_code: ROLES.CUSTOMER,
          cinema_cluster_id: null,
          email_verified_at: null,
          session_version: 1,
          is_locked: false,
        },
      ],
      [
        "locked@cinema.local",
        {
          id: "bbbb2222-2222-4111-8111-111111111111",
          email: "locked@cinema.local",
          full_name: "Locked User",
          password_hash: validHash,
          role_code: ROLES.CUSTOMER,
          cinema_cluster_id: null,
          email_verified_at: new Date(),
          session_version: 1,
          is_locked: true,
        },
      ],
    ]);

    const fakeRepo = /** @type {any} */ ({
      findUserByEmail: vi.fn(async (email) => usersByEmail.get(email) ?? null),
      insertRefreshToken: vi.fn(),
    });

    const service = createSessionService({
      db: /** @type {any} */ ({}),
      config: /** @type {any} */ ({
        NODE_ENV: "test",
        JWT_ACCESS_SECRET: "1".repeat(48),
        JWT_ISSUER: "cinema-core",
        JWT_AUDIENCE: "cinema-web",
        JWT_ACCESS_TTL_SECONDS: 900,
        REFRESH_TOKEN_PEPPER: "2".repeat(48),
      }),
      repository: fakeRepo,
      comparePassword: compareSpy,
    });

    // 1) Unknown email -> still runs comparePassword against dummy hash -> 401 AUTH_INVALID_CREDENTIALS
    await expect(
      service.login({ email: "ghost@cinema.local", password: "AnyPassword" }),
    ).rejects.toMatchObject({
      statusCode: 401,
      code: ERROR_CODES.AUTH_INVALID_CREDENTIALS,
    });
    expect(compareSpy).toHaveBeenCalledTimes(1);
    expect(compareSpy.mock.calls[0][1]).toMatch(/^\$2[aby]\$/);

    // 2) Unverified user (password_hash = null) -> still runs comparePassword against dummy hash -> 401
    await expect(
      service.login({
        email: "unverified@cinema.local",
        password: "AnyPassword",
      }),
    ).rejects.toMatchObject({
      statusCode: 401,
      code: ERROR_CODES.AUTH_INVALID_CREDENTIALS,
    });
    expect(compareSpy).toHaveBeenCalledTimes(2);

    // 3) Locked user with WRONG password -> 401 AUTH_INVALID_CREDENTIALS (no lock disclosure)
    await expect(
      service.login({
        email: "locked@cinema.local",
        password: "WrongPassword",
      }),
    ).rejects.toMatchObject({
      statusCode: 401,
      code: ERROR_CODES.AUTH_INVALID_CREDENTIALS,
    });
    expect(compareSpy).toHaveBeenCalledTimes(3);

    // 4) Locked user with CORRECT password -> 403 AUTH_ACCOUNT_LOCKED
    await expect(
      service.login({
        email: "locked@cinema.local",
        password: "CorrectPass123",
      }),
    ).rejects.toMatchObject({
      statusCode: 403,
      code: ERROR_CODES.AUTH_ACCOUNT_LOCKED,
    });
    expect(compareSpy).toHaveBeenCalledTimes(4);
    expect(fakeRepo.insertRefreshToken).not.toHaveBeenCalled();
  });

  it("serializes refresh rotation and logout revocation using family-level locking before mutating tokens", async () => {
    /** @type {string[]} */
    const callOrder = [];
    const familyId = "ffff1111-1111-4111-8111-111111111111";
    const tokenId = "tttt1111-1111-4111-8111-111111111111";

    const fakeTrx = { isTrx: true };
    const fakeDb = /** @type {any} */ ({
      transaction: vi.fn(async (cb) => cb(fakeTrx)),
    });

    const fakeRepo = /** @type {any} */ ({
      findRefreshTokenByHash: vi.fn(async () => {
        callOrder.push("findRefreshTokenByHash");
        return {
          id: tokenId,
          user_id: "aaaa1111-1111-4111-8111-111111111111",
          family_id: familyId,
        };
      }),
      lockRefreshFamily: vi.fn(async (_trx, fid) => {
        callOrder.push(`lockRefreshFamily:${fid}`);
      }),
      hasRevokedTokenInFamily: vi.fn(async () => {
        callOrder.push("hasRevokedTokenInFamily");
        return false;
      }),
      consumeRefreshTokenAtomically: vi.fn(async () => {
        callOrder.push("consumeRefreshTokenAtomically");
        return {
          id: tokenId,
          user_id: "aaaa1111-1111-4111-8111-111111111111",
          family_id: familyId,
        };
      }),
      findUserById: vi.fn(async () => ({
        id: "aaaa1111-1111-4111-8111-111111111111",
        email: "customer@cinema.local",
        full_name: "Nguyễn Khách Hàng",
        role_code: ROLES.CUSTOMER,
        cinema_cluster_id: null,
        email_verified_at: new Date(),
        session_version: 1,
        is_locked: false,
      })),
      insertRefreshToken: vi.fn(async () => {
        callOrder.push("insertRefreshToken");
        return { id: "tttt2222-2222-4222-8222-222222222222" };
      }),
      revokeRefreshFamily: vi.fn(async (_conn, fid, reason) => {
        callOrder.push(`revokeRefreshFamily:${fid}:${reason}`);
      }),
    });

    const service = createSessionService({
      db: fakeDb,
      config: /** @type {any} */ ({
        NODE_ENV: "test",
        JWT_ACCESS_SECRET: "1".repeat(48),
        JWT_ISSUER: "cinema-core",
        JWT_AUDIENCE: "cinema-web",
        JWT_ACCESS_TTL_SECONDS: 900,
        REFRESH_TOKEN_PEPPER: "2".repeat(48),
      }),
      repository: fakeRepo,
    });

    await service.refresh({ rawRefreshToken: "valid-raw-token-12345" });
    expect(callOrder).toEqual([
      "findRefreshTokenByHash",
      `lockRefreshFamily:${familyId}`,
      "hasRevokedTokenInFamily",
      "consumeRefreshTokenAtomically",
      "insertRefreshToken",
    ]);

    callOrder.length = 0;
    await service.logout({ rawRefreshToken: "valid-raw-token-12345" });
    expect(fakeDb.transaction).toHaveBeenCalledTimes(2);
    expect(callOrder).toEqual([
      "findRefreshTokenByHash",
      `lockRefreshFamily:${familyId}`,
      `revokeRefreshFamily:${familyId}:logout`,
    ]);

    // If family already has a revoked token under the lock, refresh refuses rotation without inserting
    callOrder.length = 0;
    fakeRepo.hasRevokedTokenInFamily.mockImplementationOnce(async () => {
      callOrder.push("hasRevokedTokenInFamily");
      return true;
    });
    await expect(
      service.refresh({ rawRefreshToken: "valid-raw-token-12345" }),
    ).rejects.toMatchObject({
      statusCode: 401,
      code: ERROR_CODES.AUTH_TOKEN_REUSED,
    });
    expect(callOrder).toEqual([
      "findRefreshTokenByHash",
      `lockRefreshFamily:${familyId}`,
      "hasRevokedTokenInFamily",
      `revokeRefreshFamily:${familyId}:reuse_detected`,
    ]);
  });

  it("issueSessionForUser inserts a new refresh family with peppered hash and returns signed access JWT + user DTO with hasLocalPassword", async () => {
    const fakeTrx = /** @type {any} */ ({ isTrx: true });
    const fakeRepo = /** @type {any} */ ({
      insertRefreshToken: vi.fn(async () => ({ id: "rt-1" })),
    });
    const config = /** @type {any} */ ({
      NODE_ENV: "test",
      JWT_ACCESS_SECRET: "1".repeat(48),
      JWT_ISSUER: "cinema-core",
      JWT_AUDIENCE: "cinema-web",
      JWT_ACCESS_TTL_SECONDS: 900,
      REFRESH_TOKEN_PEPPER: "2".repeat(48),
    });

    const service = /** @type {any} */ (
      createSessionService({
        db: /** @type {any} */ ({}),
        config,
        repository: fakeRepo,
      })
    );

    expect(typeof service.issueSessionForUser).toBe("function");

    const googleOnlyUser = {
      id: "cccc1111-1111-4111-8111-111111111111",
      email: "google.customer@gmail.com",
      full_name: "Nguyễn Google",
      role_code: ROLES.CUSTOMER,
      cinema_cluster_id: null,
      password_hash: null,
      session_version: 2,
    };

    const result = await service.issueSessionForUser(fakeTrx, googleOnlyUser);
    expect(fakeRepo.insertRefreshToken).toHaveBeenCalledTimes(1);
    const [calledTrx, insertArg] = fakeRepo.insertRefreshToken.mock.calls[0];
    expect(calledTrx).toBe(fakeTrx);
    expect(insertArg.userId).toBe(googleOnlyUser.id);
    expect(insertArg.familyId).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
    );
    expect(insertArg.tokenHash).toMatch(/^[0-9a-f]{64}$/);
    expect(insertArg.tokenHash).not.toBe(result.refreshToken);

    expect(result.refreshToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(result.expiresInSeconds).toBe(900);
    expect(result.accessToken.split(".")).toHaveLength(3);
    expect(result.user).toEqual({
      id: googleOnlyUser.id,
      email: googleOnlyUser.email,
      fullName: googleOnlyUser.full_name,
      role: ROLES.CUSTOMER,
      cinemaClusterId: null,
      hasLocalPassword: false,
    });
  });

  it("builds a complete Core OpenAPI 3.1.0 document and deterministic YAML covering all Auth endpoints", () => {
    const doc = buildCoreOpenApiDocument();
    expect(doc.openapi).toBe("3.1.0");
    expect(doc.paths?.["/health"]?.get).toBeDefined();
    expect(doc.paths?.["/api/v1/auth/register"]?.post).toBeDefined();
    expect(doc.paths?.["/api/v1/auth/resend-verification"]?.post).toBeDefined();
    expect(doc.paths?.["/api/v1/auth/verify-email"]?.post).toBeDefined();
    expect(doc.paths?.["/api/v1/auth/login"]?.post).toBeDefined();
    expect(doc.paths?.["/api/v1/auth/refresh"]?.post).toBeDefined();
    expect(doc.paths?.["/api/v1/auth/logout"]?.post).toBeDefined();
    expect(doc.paths?.["/api/v1/admin/genres"]?.get).toBeDefined();
    expect(doc.paths?.["/api/v1/admin/genres"]?.post).toBeDefined();
    expect(doc.paths?.["/api/v1/admin/movies"]?.get).toBeDefined();
    expect(doc.paths?.["/api/v1/admin/movies"]?.post).toBeDefined();
    expect(doc.paths?.["/api/v1/admin/movies/{movieId}"]?.get).toBeDefined();
    expect(doc.paths?.["/api/v1/admin/movies/{movieId}"]?.patch).toBeDefined();
    expect(doc.components?.schemas?.AuthSessionResponse).toBeDefined();
    expect(doc.components?.schemas?.AdminMovie).toBeDefined();
    expect(doc.components?.schemas?.Genre).toBeDefined();
    expect(doc.components?.schemas?.ErrorEnvelope).toBeDefined();
    expect(
      /** @type {any} */ (doc.components?.schemas?.ErrorEnvelope)?.properties
        ?.code?.enum,
    ).toContain("CATALOG_IN_USE");

    const yaml = toYaml(doc);
    expect(yaml).toContain('openapi: "3.1.0"');
    expect(yaml).toContain("/api/v1/auth/login");
    expect(yaml).toContain("/api/v1/auth/refresh");
    expect(yaml).toContain("/api/v1/auth/logout");

    const dir = mkdtempSync(join(tmpdir(), "core-openapi-test-"));
    try {
      const outFile = join(dir, "openapi.yaml");
      const { target } = writeCoreOpenApiFile(outFile);
      expect(target).toBe(outFile);
      const written = readFileSync(outFile, "utf8");
      expect(written).toContain('openapi: "3.1.0"');
      expect(written).toContain("RefreshCookieAuth");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
